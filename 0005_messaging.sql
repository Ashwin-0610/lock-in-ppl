-- Lock in ppl — room whispers (/w), message deletion, friend-to-friend direct messages.

-- ───────────── Whispers ─────────────
alter table public.room_messages add column to_user uuid references public.profiles(id) on delete cascade;
drop policy room_messages_read on public.room_messages;
create policy room_messages_read on public.room_messages for select to authenticated
  using (app_private.is_room_member(room_id) and (to_user is null or to_user = auth.uid() or user_id = auth.uid()));

create or replace function public.send_room_message(p_room uuid, p_body text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); b text := app_private.clean_text(p_body, 500, true, 'Message'); m text[]; tname text; target uuid; cnt int;
begin
  if not exists (select 1 from room_participants rp join group_rooms r on r.id = rp.room_id
                 where rp.room_id = p_room and rp.user_id = u and rp.left_at is null and r.status = 'active') then
    raise exception 'You are not in an active room';
  end if;
  if (select count(*) from room_messages where user_id = u and created_at > now() - interval '10 seconds') >= 8 then
    raise exception 'You are sending messages too quickly';
  end if;
  if b ~* '^/w(\s|$)' then
    m := regexp_match(b, '^/w\s+(?:"([^"]+)"|(\S+))\s+(\S.*)$', 'i');
    if m is null then raise exception 'Usage: /w name message (use quotes if the name has spaces)'; end if;
    tname := coalesce(m[1], m[2]);
    select count(*), (array_agg(rp.user_id))[1] into cnt, target from room_participants rp join profiles p on p.id = rp.user_id
      where rp.room_id = p_room and rp.left_at is null and lower(p.display_name) = lower(tname);
    if cnt = 0 then raise exception 'No one named "%" is in this room', tname; end if;
    if cnt > 1 then raise exception 'More than one person is named "%"', tname; end if;
    if target = u then raise exception 'You cannot whisper to yourself'; end if;
    insert into room_messages(room_id, user_id, body, to_user) values (p_room, u, btrim(m[3]), target);
  else
    insert into room_messages(room_id, user_id, body) values (p_room, u, b);
  end if;
end $$;

create function public.delete_room_message(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  delete from room_messages where id = p_id and user_id = app_private.uid();
  if not found then raise exception 'Message not found'; end if;
end $$;

-- ───────────── Direct messages (friends only) ─────────────
create table public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (sender_id <> recipient_id)
);
create index dm_pair_idx on public.direct_messages (least(sender_id, recipient_id), greatest(sender_id, recipient_id), created_at desc);
create index dm_unread_idx on public.direct_messages (recipient_id) where read_at is null;
alter table public.direct_messages enable row level security;
create policy dm_read on public.direct_messages for select to authenticated using (auth.uid() in (sender_id, recipient_id));

create function public.send_dm(p_to uuid, p_body text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); b text := app_private.clean_text(p_body, 500, true, 'Message');
begin
  if not app_private.are_friends(u, p_to) then raise exception 'You can only message friends'; end if;
  if (select count(*) from direct_messages where sender_id = u and created_at > now() - interval '10 seconds') >= 10 then
    raise exception 'You are sending messages too quickly';
  end if;
  insert into direct_messages(sender_id, recipient_id, body) values (u, p_to, b);
end $$;

create function public.my_conversations() returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  return (select coalesce(json_agg(x order by x.last_at desc), '[]'::json) from (
    select p.id as friend_id, p.display_name, p.avatar_url, l.body as last_body, l.created_at as last_at, (l.sender_id = u) as last_mine,
           (select count(*) from direct_messages d where d.sender_id = p.id and d.recipient_id = u and d.read_at is null) as unread
    from profiles p
    join lateral (select d.body, d.created_at, d.sender_id from direct_messages d
                  where (d.sender_id = u and d.recipient_id = p.id) or (d.sender_id = p.id and d.recipient_id = u)
                  order by d.created_at desc limit 1) l on true
    where app_private.are_friends(u, p.id)) x);
end $$;

create function public.mark_dm_read(p_friend uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  update direct_messages set read_at = now() where sender_id = p_friend and recipient_id = app_private.uid() and read_at is null;
end $$;

create function public.unread_dm_count() returns int language plpgsql stable security definer set search_path = public as $$
begin
  return (select count(*) from direct_messages where recipient_id = app_private.uid() and read_at is null);
end $$;

create function public.delete_dm(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  delete from direct_messages where id = p_id and sender_id = app_private.uid();
  if not found then raise exception 'Message not found'; end if;
end $$;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.direct_messages;
  end if;
end $$;

-- Privileges (same rules as before, re-applied for new objects)
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;
