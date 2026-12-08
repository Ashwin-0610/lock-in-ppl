-- Lock in ppl — end-to-end encryption. The server only ever stores ciphertext, public keys and *passphrase-wrapped* private keys.
--  • DMs / whispers: AES-GCM key derived from ECDH(P-256) between the two users.
--  • Room chat + voice signalling: a random per-room AES-GCM key, wrapped separately for each member by another member.

create table public.user_keys (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  public_key text not null check (public_key ~ '^[A-Za-z0-9+/]{87}=$'),
  key_backup jsonb not null check (jsonb_typeof(key_backup) = 'object' and length(key_backup::text) < 3000),
  updated_at timestamptz not null default now()
);
alter table public.user_keys enable row level security;
create policy user_keys_own on public.user_keys for select to authenticated using (user_id = auth.uid());

create table public.room_keys (
  room_id uuid not null references public.group_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  wrapped text not null check (char_length(wrapped) between 40 and 400),
  iv text not null check (iv ~ '^[A-Za-z0-9+/]{16}$'),
  from_user uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
alter table public.room_keys enable row level security;
create policy room_keys_own on public.room_keys for select to authenticated using (user_id = auth.uid());

-- ───────────── Identity keys ─────────────
create function public.set_my_keys(p_public text, p_backup jsonb) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); old text;
begin
  if p_public is null or p_public !~ '^[A-Za-z0-9+/]{87}=$' then raise exception 'Invalid public key'; end if;
  if p_backup is null or jsonb_typeof(p_backup) <> 'object' or length(p_backup::text) >= 3000 then raise exception 'Invalid key backup'; end if;
  select public_key into old from user_keys where user_id = u;
  insert into user_keys(user_id, public_key, key_backup) values (u, p_public, p_backup)
  on conflict (user_id) do update set public_key = excluded.public_key, key_backup = excluded.key_backup, updated_at = now();
  if old is not null and old <> p_public then delete from room_keys where user_id = u; end if;   -- new identity: others must re-share room keys
end $$;

create function public.my_keys() returns json language plpgsql stable security definer set search_path = public as $$
begin
  return (select json_build_object('public_key', public_key, 'key_backup', key_backup) from user_keys where user_id = app_private.uid());
end $$;

-- Public keys only for yourself, friends and people you share (or shared) a room with.
create function public.public_keys(p_ids uuid[]) returns table(user_id uuid, public_key text) language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid();
begin
  if cardinality(p_ids) > 50 then raise exception 'Too many ids'; end if;
  return query select k.user_id, k.public_key from user_keys k where k.user_id = any (p_ids) and (
    k.user_id = u or app_private.are_friends(u, k.user_id)
    or exists (select 1 from room_participants a join room_participants b on a.room_id = b.room_id where a.user_id = u and b.user_id = k.user_id));
end $$;

-- ───────────── Room keys ─────────────
create function public.put_room_key(p_room uuid, p_user uuid, p_wrapped text, p_iv text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); r group_rooms;
begin
  select * into r from group_rooms where id = p_room and status = 'active';
  if not found then raise exception 'Room not found or ended'; end if;
  if not exists (select 1 from room_participants where room_id = p_room and user_id = u and left_at is null) then raise exception 'You are not in this room'; end if;
  if not exists (select 1 from room_participants where room_id = p_room and user_id = p_user and left_at is null) then raise exception 'That person is not in the room'; end if;
  if not exists (select 1 from room_keys where room_id = p_room) then
    if r.owner_id <> u or p_user <> u then raise exception 'The room key must be created by the room owner'; end if;
  elsif not exists (select 1 from room_keys where room_id = p_room and user_id = u) then
    raise exception 'You do not hold the room key';
  end if;
  insert into room_keys(room_id, user_id, wrapped, iv, from_user) values (p_room, p_user, p_wrapped, p_iv, u) on conflict do nothing;
end $$;

create function public.room_key_info(p_room uuid) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  if not app_private.is_room_member(p_room) then raise exception 'Room not found'; end if;
  return json_build_object(
    'is_owner', exists (select 1 from group_rooms where id = p_room and owner_id = u),
    'any_keys', exists (select 1 from room_keys where room_id = p_room),
    'mine', (select json_build_object('wrapped', wrapped, 'iv', iv, 'from_user', from_user) from room_keys where room_id = p_room and user_id = u),
    'keys', (select coalesce(json_object_agg(rp.user_id, k.public_key), '{}'::json) from room_participants rp join user_keys k on k.user_id = rp.user_id where rp.room_id = p_room),
    'needs', (select coalesce(json_agg(json_build_object('user_id', rp.user_id, 'public_key', k.public_key)), '[]'::json)
              from room_participants rp join user_keys k on k.user_id = rp.user_id
              where rp.room_id = p_room and rp.left_at is null and not exists (select 1 from room_keys x where x.room_id = p_room and x.user_id = rp.user_id)));
end $$;

-- ───────────── Encrypted messages (plaintext sending is removed) ─────────────
alter table public.room_messages add column ciphertext text, add column iv text;
alter table public.room_messages alter column body drop not null;
alter table public.room_messages add constraint room_messages_content check (body is not null or (ciphertext is not null and iv is not null));
alter table public.direct_messages add column ciphertext text, add column iv text;
alter table public.direct_messages alter column body drop not null;
alter table public.direct_messages add constraint dm_content check (body is not null or (ciphertext is not null and iv is not null));

drop function public.send_room_message(uuid, text);
drop function public.send_dm(uuid, text);

create function app_private.check_cipher(c text, i text) returns void language plpgsql immutable as $$
begin
  if c is null or i is null or c !~ '^[A-Za-z0-9+/]+=*$' or char_length(c) not between 24 and 1400 or i !~ '^[A-Za-z0-9+/]{16}$' then raise exception 'Invalid encrypted message'; end if;
end $$;

create function public.send_room_message(p_room uuid, p_ciphertext text, p_iv text, p_to uuid default null) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  perform app_private.check_cipher(p_ciphertext, p_iv);
  if not exists (select 1 from room_participants rp join group_rooms r on r.id = rp.room_id
                 where rp.room_id = p_room and rp.user_id = u and rp.left_at is null and r.status = 'active') then raise exception 'You are not in an active room'; end if;
  if (select count(*) from room_messages where user_id = u and created_at > now() - interval '10 seconds') >= 8 then raise exception 'You are sending messages too quickly'; end if;
  if p_to is not null then
    if p_to = u then raise exception 'You cannot whisper to yourself'; end if;
    if not exists (select 1 from room_participants where room_id = p_room and user_id = p_to and left_at is null) then raise exception 'That person is not in this room'; end if;
  end if;
  insert into room_messages(room_id, user_id, ciphertext, iv, to_user) values (p_room, u, p_ciphertext, p_iv, p_to);
end $$;

create function public.send_dm(p_to uuid, p_ciphertext text, p_iv text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  perform app_private.check_cipher(p_ciphertext, p_iv);
  if not app_private.are_friends(u, p_to) then raise exception 'You can only message friends'; end if;
  if (select count(*) from direct_messages where sender_id = u and created_at > now() - interval '10 seconds') >= 10 then raise exception 'You are sending messages too quickly'; end if;
  insert into direct_messages(sender_id, recipient_id, ciphertext, iv) values (u, p_to, p_ciphertext, p_iv);
end $$;

create or replace function public.my_conversations() returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  return (select coalesce(json_agg(x order by x.last_at desc), '[]'::json) from (
    select p.id as friend_id, p.display_name, p.avatar_url, l.body as last_body, l.ciphertext as last_ciphertext, l.iv as last_iv, l.created_at as last_at, (l.sender_id = u) as last_mine,
           (select count(*) from direct_messages d where d.sender_id = p.id and d.recipient_id = u and d.read_at is null) as unread
    from profiles p
    join lateral (select d.body, d.ciphertext, d.iv, d.created_at, d.sender_id from direct_messages d
                  where (d.sender_id = u and d.recipient_id = p.id) or (d.sender_id = p.id and d.recipient_id = u) order by d.created_at desc limit 1) l on true
    where app_private.are_friends(u, p.id)) x);
end $$;

-- Optional: wipe any plaintext messages sent before encryption existed (uncomment to run)
-- delete from public.room_messages where ciphertext is null;
-- delete from public.direct_messages where ciphertext is null;

revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;
