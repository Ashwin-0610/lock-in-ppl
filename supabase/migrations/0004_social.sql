-- Lock in ppl — profiles, room chat, Google Meet link, voice-channel authorization.
-- Safe to run once on top of 0001–0003.

alter table public.profiles add column profile_visibility text not null default 'extended' check (profile_visibility in ('friends', 'extended'));
alter table public.group_rooms add column meet_url text check (meet_url is null or meet_url ~ '^https://meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}$');

create table public.room_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.group_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index room_messages_room_idx on public.room_messages(room_id, created_at desc);
alter table public.room_messages enable row level security;
create policy room_messages_read on public.room_messages for select to authenticated using (app_private.is_room_member(room_id));

-- ───────────── Profile visibility ─────────────
create function app_private.are_friends(a uuid, b uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from friendships where user_a = least(a, b) and user_b = greatest(a, b)) $$;

-- How viewer v may see target t: self, friend, or (if t allows) friend_of_friend / group_member. NULL = not allowed.
create function app_private.profile_relation(v uuid, t uuid) returns text language plpgsql stable security definer set search_path = public as $$
declare vis text;
begin
  if v = t then return 'self'; end if;
  if app_private.are_friends(v, t) then return 'friend'; end if;
  select profile_visibility into vis from profiles where id = t;
  if vis is distinct from 'extended' then return null; end if;
  if exists (select 1 from friendships f where (f.user_a = v or f.user_b = v)
             and app_private.are_friends(case when f.user_a = v then f.user_b else f.user_a end, t)) then return 'friend_of_friend'; end if;
  if exists (select 1 from group_members a join group_members b on a.group_id = b.group_id where a.user_id = v and b.user_id = t) then return 'group_member'; end if;
  return null;
end $$;

create function app_private.user_summary(p_user uuid) returns json language plpgsql stable security definer set search_path = public as $$
declare tz text; today date; wk date; mo date; first_day date; n int; t int; w int; m int; tot int; l30 int; best record; c record;
begin
  select timezone into tz from profiles where id = p_user;
  today := (now() at time zone tz)::date;
  wk := date_trunc('week', today::timestamp)::date; mo := date_trunc('month', today::timestamp)::date;
  select coalesce(sum(seconds) filter (where day = today), 0), coalesce(sum(seconds) filter (where day >= wk), 0),
         coalesce(sum(seconds) filter (where day >= mo), 0), coalesce(sum(seconds), 0),
         coalesce(sum(seconds) filter (where day > today - 30), 0), min(day)
    into t, w, m, tot, l30, first_day from app_private.daily_study where user_id = p_user;
  n := greatest(1, least(30, today - coalesce(first_day, today) + 1));
  select day, seconds into best from app_private.daily_study where user_id = p_user order by seconds desc, day desc limit 1;
  select * into c from app_private.user_consistency(p_user);
  return json_build_object('today_seconds', t, 'week_seconds', w, 'month_seconds', m, 'total_seconds', tot, 'avg_daily_seconds', (l30 / n),
    'best_day', case when best.day is null then null else json_build_object('day', best.day, 'seconds', best.seconds) end,
    'streak', c.streak, 'consistency_score', c.score, 'days_studied', c.days_studied, 'goals_met', c.goals_met, 'timezone', tz);
end $$;

create or replace function public.my_summary() returns json language plpgsql stable security definer set search_path = public as $$
begin return app_private.user_summary(app_private.uid()); end $$;

create function public.user_profile(p_user uuid) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); rel text := app_private.profile_relation(app_private.uid(), p_user); p profiles; today date;
begin
  if rel is null then raise exception 'This profile is not available'; end if;
  select * into p from profiles where id = p_user;
  today := (now() at time zone p.timezone)::date;
  return json_build_object('id', p.id, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'relation', rel,
    'visibility', p.profile_visibility, 'goal_minutes', p.daily_goal_minutes, 'joined', p.created_at,
    'stats', app_private.user_summary(p_user),
    'daily', (select coalesce(json_agg(json_build_object('day', g::date, 'seconds', coalesce(d.seconds, 0)) order by g), '[]'::json)
              from generate_series((today - 13)::timestamp, today::timestamp, interval '1 day') g
              left join app_private.daily_study d on d.user_id = p_user and d.day = g::date),
    'friends', (select coalesce(json_agg(json_build_object('id', q.id, 'display_name', q.display_name, 'avatar_url', q.avatar_url,
                  'viewable', app_private.profile_relation(u, q.id) is not null, 'mutual', app_private.are_friends(u, q.id)) order by q.display_name), '[]'::json)
                from friendships f join profiles q on q.id = case when f.user_a = p_user then f.user_b else f.user_a end
                where p_user in (f.user_a, f.user_b)));
end $$;

create function public.set_profile_visibility(p_value text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  if p_value not in ('friends', 'extended') then raise exception 'Unknown visibility option'; end if;
  update profiles set profile_visibility = p_value where id = u;
end $$;

-- ───────────── Room chat ─────────────
create function public.send_room_message(p_room uuid, p_body text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); b text := app_private.clean_text(p_body, 500, true, 'Message');
begin
  if not exists (select 1 from room_participants rp join group_rooms r on r.id = rp.room_id
                 where rp.room_id = p_room and rp.user_id = u and rp.left_at is null and r.status = 'active') then
    raise exception 'You are not in an active room';
  end if;
  if (select count(*) from room_messages where user_id = u and created_at > now() - interval '10 seconds') >= 8 then
    raise exception 'You are sending messages too quickly';
  end if;
  insert into room_messages(room_id, user_id, body) values (p_room, u, b);
end $$;

-- ───────────── Google Meet link (host only) ─────────────
create function public.set_room_meet(p_room uuid, p_url text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); clean text := nullif(regexp_replace(btrim(coalesce(p_url, '')), '\?.*$', ''), '');
begin
  if clean is not null and clean !~ '^https://meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}$' then raise exception 'That is not a valid Google Meet link'; end if;
  update group_rooms set meet_url = clean where id = p_room and owner_id = u and status = 'active';
  if not found then raise exception 'Only the room owner can change the meeting link of a live room'; end if;
end $$;

create or replace function public.room_state(p_room uuid) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); r group_rooms;
begin
  if not app_private.is_room_member(p_room) then raise exception 'Room not found'; end if;
  select * into r from group_rooms where id = p_room;
  return json_build_object('server_now', now(), 'is_owner', r.owner_id = u,
    'room', json_build_object('id', r.id, 'name', r.name, 'status', r.status, 'started_at', r.started_at, 'ended_at', r.ended_at,
                              'owner_id', r.owner_id, 'invite_code', case when r.status = 'active' then r.invite_code end,
                              'meet_url', case when r.status = 'active' then r.meet_url end),
    'participants', (select coalesce(json_agg(json_build_object('user_id', rp.user_id, 'display_name', p.display_name, 'avatar_url', p.avatar_url,
        'joined_at', rp.joined_at, 'left_at', rp.left_at, 'status', rp.status, 'subject', rp.subject, 'topic', rp.topic, 'activity', rp.activity,
        'credited_seconds', (select coalesce(sum(extract(epoch from e.ended_at - e.started_at)), 0)::int from app_private.segment_effective e
                              join study_sessions ss on ss.id = e.session_id where ss.room_id = p_room and e.user_id = rp.user_id)
      ) order by rp.joined_at), '[]'::json) from room_participants rp join profiles p on p.id = rp.user_id where rp.room_id = p_room));
end $$;

-- ───────────── Realtime: message push + private voice-signalling channels ─────────────
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.room_messages;
  end if;
  -- Only members of a room may join the private broadcast/presence channel "voice:<room id>".
  if to_regclass('realtime.messages') is not null then
    execute $p$ create policy room_voice_read on realtime.messages for select to authenticated using (
      case when realtime.topic() ~ '^voice:[0-9a-f-]{36}$' then app_private.is_room_member(substr(realtime.topic(), 7)::uuid) else false end) $p$;
    execute $p$ create policy room_voice_write on realtime.messages for insert to authenticated with check (
      case when realtime.topic() ~ '^voice:[0-9a-f-]{36}$' then app_private.is_room_member(substr(realtime.topic(), 7)::uuid) else false end) $p$;
  end if;
end $$;

-- ───────────── Privileges (same rules as 0003, re-applied for the new objects) ─────────────
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;
