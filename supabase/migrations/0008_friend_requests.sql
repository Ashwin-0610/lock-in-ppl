-- Lock in ppl — add friends by short ID, friend requests (accept / reject / cancel), richer profiles.

-- ───────────── Short, shareable user ID ─────────────
create function app_private.gen_short_id() returns text language plpgsql volatile as $$
declare alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; s text; i int;
begin
  loop
    s := 'LP-'; for i in 1..8 loop s := s || substr(alphabet, 1 + floor(random() * 31)::int, 1); end loop;
    exit when not exists (select 1 from public.profiles where short_id = s);
  end loop;
  return s;
end $$;

alter table public.profiles add column short_id text;
update public.profiles set short_id = app_private.gen_short_id();
alter table public.profiles alter column short_id set default app_private.gen_short_id(), alter column short_id set not null, add constraint profiles_short_id_key unique (short_id);
alter table public.profiles add column bio text check (bio is null or char_length(bio) <= 160);

create function public.set_bio(p_bio text) returns void language plpgsql security definer set search_path = public as $$
begin update profiles set bio = app_private.clean_text(p_bio, 160, false, 'Bio') where id = app_private.uid(); end $$;

-- ───────────── Requests ─────────────
create table public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'rejected')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (from_user <> to_user),
  unique (from_user, to_user)
);
create index friend_requests_to_idx on public.friend_requests(to_user) where status = 'pending';
alter table public.friend_requests enable row level security;
create policy friend_requests_read on public.friend_requests for select to authenticated using (auth.uid() in (from_user, to_user));

-- Instant, secret-link friending is replaced by requests.
drop function public.add_friend(text);

create function app_private.find_user(p_text text) returns uuid language plpgsql stable security definer set search_path = public as $$
declare c text := upper(regexp_replace(coalesce(p_text, ''), '\s', '', 'g')); r uuid;
begin
  if c ~ '^[A-Z2-9]{8}$' then c := 'LP-' || c; end if;
  select id into r from profiles where short_id = c or friend_code = lower(btrim(coalesce(p_text, ''))) limit 1;
  return r;
end $$;

-- 'friends' | 'sent' | 'received' | 'none' | 'self'  (+ request id)
create function app_private.request_state(u uuid, t uuid) returns table(state text, request_id uuid) language plpgsql stable security definer set search_path = public as $$
declare r friend_requests;
begin
  if u = t then return query select 'self'::text, null::uuid; return; end if;
  if app_private.are_friends(u, t) then return query select 'friends'::text, null::uuid; return; end if;
  select * into r from friend_requests where from_user = u and to_user = t and status = 'pending';
  if found then return query select 'sent'::text, r.id; return; end if;
  select * into r from friend_requests where from_user = t and to_user = u and status = 'pending';
  if found then return query select 'received'::text, r.id; return; end if;
  return query select 'none'::text, null::uuid;
end $$;

create function app_private.mutual_count(a uuid, b uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from friendships f where a in (f.user_a, f.user_b) and app_private.are_friends(case when f.user_a = a then f.user_b else f.user_a end, b) and b not in (f.user_a, f.user_b)
$$;

create function app_private.do_send_request(u uuid, t uuid) returns json language plpgsql security definer set search_path = public as $$
declare r friend_requests; nm text;
begin
  if t is null then raise exception 'No one found with that ID'; end if;
  if t = u then raise exception 'You cannot add yourself'; end if;
  select display_name into nm from profiles where id = t;
  if app_private.are_friends(u, t) then return json_build_object('status', 'already_friends', 'id', t, 'display_name', nm); end if;
  select * into r from friend_requests where from_user = t and to_user = u and status = 'pending';
  if found then   -- they already asked you: this accepts it
    insert into friendships(user_a, user_b) values (least(u, t), greatest(u, t)) on conflict do nothing;
    delete from friend_requests where (from_user = u and to_user = t) or (from_user = t and to_user = u);
    return json_build_object('status', 'accepted', 'id', t, 'display_name', nm);
  end if;
  select * into r from friend_requests where from_user = u and to_user = t;
  if found and r.status = 'pending' then return json_build_object('status', 'already_sent', 'id', t, 'display_name', nm); end if;
  if found and r.responded_at > now() - interval '7 days' then raise exception 'This person is not accepting requests from you right now'; end if;
  if (select count(*) from friend_requests where from_user = u and created_at > now() - interval '1 hour') >= 20 then raise exception 'Too many requests — try again later'; end if;
  if found then update friend_requests set status = 'pending', created_at = now(), responded_at = null where id = r.id;
  else insert into friend_requests(from_user, to_user) values (u, t); end if;
  return json_build_object('status', 'sent', 'id', t, 'display_name', nm);
end $$;

create function public.send_friend_request(p_target text) returns json language plpgsql security definer set search_path = public as $$
begin return app_private.do_send_request(app_private.uid(), app_private.find_user(p_target)); end $$;

-- From someone's profile (only people whose profile you may see).
create function public.send_friend_request_to(p_user uuid) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  if app_private.profile_relation(u, p_user) is null then raise exception 'This profile is not available'; end if;
  return app_private.do_send_request(u, p_user);
end $$;

create function public.search_user(p_id text) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); t uuid := app_private.find_user(p_id); p profiles; st record;
begin
  if t is null then return null; end if;
  select * into p from profiles where id = t; select * into st from app_private.request_state(u, t);
  return json_build_object('id', p.id, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'short_id', p.short_id, 'bio', p.bio,
    'state', st.state, 'request_id', st.request_id, 'mutual', app_private.mutual_count(u, t));
end $$;

create function public.respond_friend_request(p_id uuid, p_accept boolean) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); r friend_requests;
begin
  select * into r from friend_requests where id = p_id and to_user = u and status = 'pending' for update;
  if not found then raise exception 'Request not found'; end if;
  if p_accept then
    insert into friendships(user_a, user_b) values (least(u, r.from_user), greatest(u, r.from_user)) on conflict do nothing;
    delete from friend_requests where (from_user = u and to_user = r.from_user) or (from_user = r.from_user and to_user = u);
  else update friend_requests set status = 'rejected', responded_at = now() where id = r.id; end if;
end $$;

create function public.cancel_friend_request(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  delete from friend_requests where id = p_id and from_user = app_private.uid() and status = 'pending';
  if not found then raise exception 'Request not found'; end if;
end $$;

create function public.my_friend_requests() returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  return json_build_object(
    'incoming', (select coalesce(json_agg(json_build_object('id', r.id, 'user_id', p.id, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'short_id', p.short_id,
                   'created_at', r.created_at, 'mutual', app_private.mutual_count(u, p.id)) order by r.created_at desc), '[]'::json)
                 from friend_requests r join profiles p on p.id = r.from_user where r.to_user = u and r.status = 'pending'),
    'outgoing', (select coalesce(json_agg(json_build_object('id', r.id, 'user_id', p.id, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'short_id', p.short_id,
                   'created_at', r.created_at) order by r.created_at desc), '[]'::json)
                 from friend_requests r join profiles p on p.id = r.to_user where r.from_user = u and r.status = 'pending'));
end $$;

create function public.friend_request_count() returns int language plpgsql stable security definer set search_path = public as $$
begin return (select count(*)::int from friend_requests where to_user = app_private.uid() and status = 'pending'); end $$;

-- ───────────── Richer profile ─────────────
create or replace function public.user_profile(p_user uuid) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); rel text := app_private.profile_relation(app_private.uid(), p_user); p profiles; today date; st record;
begin
  if rel is null then raise exception 'This profile is not available'; end if;
  select * into p from profiles where id = p_user; select * into st from app_private.request_state(u, p_user);
  today := (now() at time zone p.timezone)::date;
  return json_build_object('id', p.id, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'relation', rel, 'bio', p.bio,
    'short_id', p.short_id, 'visibility', p.profile_visibility, 'goal_minutes', p.daily_goal_minutes, 'joined', p.created_at,
    'friend_state', st.state, 'request_id', st.request_id, 'mutual_count', case when p_user = u then 0 else app_private.mutual_count(u, p_user) end,
    'common_groups', (select coalesce(json_agg(g.name order by g.name), '[]'::json) from groups g
                      where p_user <> u and exists (select 1 from group_members a where a.group_id = g.id and a.user_id = u) and exists (select 1 from group_members b where b.group_id = g.id and b.user_id = p_user)),
    'stats', app_private.user_summary(p_user),
    'daily', (select coalesce(json_agg(json_build_object('day', g::date, 'seconds', coalesce(d.seconds, 0)) order by g), '[]'::json)
              from generate_series((today - 13)::timestamp, today::timestamp, interval '1 day') g
              left join app_private.daily_study d on d.user_id = p_user and d.day = g::date),
    'friends', (select coalesce(json_agg(json_build_object('id', q.id, 'display_name', q.display_name, 'avatar_url', q.avatar_url,
                  'viewable', app_private.profile_relation(u, q.id) is not null, 'mutual', app_private.are_friends(u, q.id)) order by q.display_name), '[]'::json)
                from friendships f join profiles q on q.id = case when f.user_a = p_user then f.user_b else f.user_a end
                where p_user in (f.user_a, f.user_b)));
end $$;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.friend_requests, public.friendships;
  end if;
end $$;

revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;
