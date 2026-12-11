-- Lock in ppl — notifications, room achievements, profile badges, weekly recap.
-- All writes go through SECURITY DEFINER functions with explicit authorization; clients only get RLS-filtered SELECT.

-- ───────────── Notifications ─────────────
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('room_achievement', 'badge', 'milestone', 'reaction', 'exam_reminder', 'exam_shared', 'recap')),
  title text not null check (char_length(title) between 1 and 160),
  body text check (body is null or char_length(body) <= 300),
  link text check (link is null or (char_length(link) <= 200 and link like '/%')),
  dedupe_key text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create unique index notifications_dedupe_idx on public.notifications (user_id, dedupe_key) where dedupe_key is not null;
create index notifications_user_idx on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;
create policy notifications_own on public.notifications for select to authenticated using (user_id = auth.uid());

create function app_private.notify(p_user uuid, p_kind text, p_title text, p_body text, p_link text, p_key text) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into notifications(user_id, kind, title, body, link, dedupe_key) values (p_user, p_kind, left(p_title, 160), left(p_body, 300), p_link, p_key)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
end $$;

-- ───────────── Badges ─────────────
create table public.badge_defs (
  id text primary key, name text not null, description text not null, icon text not null,
  category text not null check (category in ('hours', 'streak', 'sessions', 'goals', 'rooms', 'social', 'exams')), sort int not null
);
alter table public.badge_defs enable row level security;
create policy badge_defs_read on public.badge_defs for select to authenticated using (true);
insert into public.badge_defs(id, name, description, icon, category, sort) values
  ('hours-10', 'First 10 hours', 'Studied 10 hours in total', '⏱️', 'hours', 10),
  ('hours-50', '50 hours', 'Studied 50 hours in total', '📚', 'hours', 11),
  ('hours-100', 'Century', 'Studied 100 hours in total', '💯', 'hours', 12),
  ('hours-500', 'Marathon', 'Studied 500 hours in total', '🏅', 'hours', 13),
  ('hours-1000', 'Thousand club', 'Studied 1,000 hours in total', '🏆', 'hours', 14),
  ('streak-3', '3-day streak', 'Studied 3 days in a row', '🔥', 'streak', 20),
  ('streak-7', 'Week streak', 'Studied 7 days in a row', '⚡', 'streak', 21),
  ('streak-30', 'Month streak', 'Studied 30 days in a row', '🌋', 'streak', 22),
  ('streak-100', 'Unstoppable', 'Studied 100 days in a row', '👑', 'streak', 23),
  ('sessions-10', '10 sessions', 'Finished 10 study sessions', '🎯', 'sessions', 30),
  ('sessions-100', '100 sessions', 'Finished 100 study sessions', '🎖️', 'sessions', 31),
  ('goal-first', 'Goal getter', 'Reached your daily goal for the first time', '✅', 'goals', 40),
  ('goal-7', 'Goal habit', 'Reached your daily goal on 7 different days', '🌟', 'goals', 41),
  ('room-first', 'Study buddy', 'Studied together in a room', '🤝', 'rooms', 50),
  ('room-achiever', 'Room milestone', 'Was in a room when it unlocked a collective milestone', '🏠', 'rooms', 51),
  ('friends-5', 'Study circle', 'Made 5 friends', '👥', 'social', 60),
  ('shared-first', 'Cheerleader', 'Shared a milestone with friends or a group', '📣', 'social', 61),
  ('exam-first', 'Exam planner', 'Created your first exam countdown', '📝', 'exams', 70);

create table public.user_badges (
  user_id uuid not null references public.profiles(id) on delete cascade,
  badge_id text not null references public.badge_defs(id) on delete cascade,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, badge_id)
);
alter table public.user_badges enable row level security;
create policy user_badges_own on public.user_badges for select to authenticated using (user_id = auth.uid());
alter table public.profiles add column featured_badge text references public.badge_defs(id) on delete set null;

create function app_private.award(u uuid, b text) returns void language plpgsql security definer set search_path = public as $$
declare nm text; ds text;
begin
  insert into user_badges(user_id, badge_id) values (u, b) on conflict do nothing;
  if found then
    select name, description into nm, ds from badge_defs where id = b;
    perform app_private.notify(u, 'badge', 'Badge unlocked: ' || nm, ds, '/u/' || u, 'badge:' || b);
  end if;
end $$;

-- Longest run of consecutive active days (>= 1 minute), optionally only up to a date.
create function app_private.longest_streak(u uuid, upto date default null) returns int language sql stable security definer set search_path = public as $$
  with a as (select day from app_private.daily_study where user_id = u and seconds >= 60 and (upto is null or day <= upto)),
       g as (select day, day - (row_number() over (order by day))::int as grp from a)
  select coalesce(max(c), 0)::int from (select count(*) as c from g group by grp) x
$$;

create function app_private.evaluate_badges(u uuid) returns void language plpgsql security definer set search_path = public as $$
declare tot bigint; goal int; gd int; ls int; ses int; rooms int; fr int; ids text[] := '{}'; b text;
begin
  select coalesce(sum(seconds), 0) into tot from app_private.daily_study where user_id = u;
  select daily_goal_minutes * 60 into goal from profiles where id = u;
  select count(*) into gd from app_private.daily_study where user_id = u and seconds >= goal;
  ls := app_private.longest_streak(u);
  select count(*) into ses from study_sessions where user_id = u and status = 'finished';
  select count(*) into rooms from study_sessions where user_id = u and room_id is not null and status = 'finished';
  select count(*) into fr from friendships where u in (user_a, user_b);
  if tot >= 10 * 3600 then ids := array_append(ids, 'hours-10'); end if;   if tot >= 50 * 3600 then ids := array_append(ids, 'hours-50'); end if;
  if tot >= 100 * 3600 then ids := array_append(ids, 'hours-100'); end if; if tot >= 500 * 3600 then ids := array_append(ids, 'hours-500'); end if; if tot >= 1000 * 3600 then ids := array_append(ids, 'hours-1000'); end if;
  if ls >= 3 then ids := array_append(ids, 'streak-3'); end if; if ls >= 7 then ids := array_append(ids, 'streak-7'); end if; if ls >= 30 then ids := array_append(ids, 'streak-30'); end if; if ls >= 100 then ids := array_append(ids, 'streak-100'); end if;
  if ses >= 10 then ids := array_append(ids, 'sessions-10'); end if; if ses >= 100 then ids := array_append(ids, 'sessions-100'); end if;
  if gd >= 1 then ids := array_append(ids, 'goal-first'); end if; if gd >= 7 then ids := array_append(ids, 'goal-7'); end if;
  if rooms >= 1 then ids := array_append(ids, 'room-first'); end if; if fr >= 5 then ids := array_append(ids, 'friends-5'); end if;
  foreach b in array ids loop perform app_private.award(u, b); end loop;
end $$;

create function public.my_badges() returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  perform app_private.evaluate_badges(u);
  return json_build_object('featured', (select featured_badge from profiles where id = u),
    'badges', (select coalesce(json_agg(json_build_object('id', d.id, 'name', d.name, 'description', d.description, 'icon', d.icon, 'category', d.category, 'unlocked_at', b.unlocked_at) order by d.sort), '[]'::json)
               from badge_defs d left join user_badges b on b.badge_id = d.id and b.user_id = u));
end $$;

-- The server decides: you can only feature a badge you have actually unlocked.
create function public.set_featured_badge(p_badge text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  if p_badge is not null and not exists (select 1 from user_badges where user_id = u and badge_id = p_badge) then raise exception 'You have not unlocked that badge'; end if;
  update profiles set featured_badge = p_badge where id = u;
end $$;

-- ───────────── Room achievements ─────────────
create table public.room_achievements (
  room_id uuid not null references public.group_rooms(id) on delete cascade,
  milestone_hours int not null check (milestone_hours in (50, 100, 500, 1000)),
  unlocked_at timestamptz not null default now(),
  total_seconds bigint not null,
  primary key (room_id, milestone_hours)
);
alter table public.room_achievements enable row level security;
create policy room_achievements_read on public.room_achievements for select to authenticated using (app_private.is_room_member(room_id));

create function app_private.room_total_seconds(p_room uuid) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(extract(epoch from e.ended_at - e.started_at)), 0)::bigint from app_private.segment_effective e join study_sessions ss on ss.id = e.session_id where ss.room_id = p_room
$$;

-- Idempotent: the primary key makes a milestone unlock exactly once; only the inserting call sends notifications.
create function app_private.check_room_achievements(p_room uuid) returns void language plpgsql security definer set search_path = public as $$
declare tot bigint := app_private.room_total_seconds(p_room); m int; nm text; r record;
begin
  select name into nm from group_rooms where id = p_room;
  foreach m in array array[50, 100, 500, 1000] loop
    if tot >= m::bigint * 3600 then
      insert into room_achievements(room_id, milestone_hours, total_seconds) values (p_room, m, tot) on conflict do nothing;
      if found then
        for r in select user_id, left_at from room_participants where room_id = p_room loop
          perform app_private.award(r.user_id, 'room-achiever');
          if r.left_at is null then perform app_private.notify(r.user_id, 'room_achievement', 'Room milestone: ' || m || ' hours!', '"' || nm || '" has studied ' || m || ' hours together.', '/rooms/' || p_room, 'room-ach:' || p_room || ':' || m); end if;
        end loop;
      end if;
    end if;
  end loop;
end $$;

create or replace function app_private.finish_session_for(p_session uuid) returns void language plpgsql as $$
declare s study_sessions;
begin
  select * into s from study_sessions where id = p_session;
  perform app_private.close_open_segment(p_session);
  if not exists (select 1 from session_segments where session_id = p_session) then
    delete from study_sessions where id = p_session;
  else
    update study_sessions set status = 'finished', ended_at = (select max(ended_at) from session_segments where session_id = p_session) where id = p_session;
    perform app_private.evaluate_badges(s.user_id);
    if s.room_id is not null then perform app_private.check_room_achievements(s.room_id); end if;
  end if;
end $$;

create or replace function public.room_state(p_room uuid) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); r group_rooms;
begin
  if not app_private.is_room_member(p_room) then raise exception 'Room not found'; end if;
  select * into r from group_rooms where id = p_room;
  if r.status = 'active' then perform app_private.check_room_achievements(p_room); end if;
  return json_build_object('server_now', now(), 'is_owner', r.owner_id = u, 'total_seconds', app_private.room_total_seconds(p_room),
    'achievements', (select coalesce(json_agg(json_build_object('milestone_hours', a.milestone_hours, 'unlocked_at', a.unlocked_at) order by a.milestone_hours), '[]'::json) from room_achievements a where a.room_id = p_room),
    'room', json_build_object('id', r.id, 'name', r.name, 'status', r.status, 'started_at', r.started_at, 'ended_at', r.ended_at, 'owner_id', r.owner_id,
                              'invite_code', case when r.status = 'active' then r.invite_code end, 'meet_url', case when r.status = 'active' then r.meet_url end),
    'participants', (select coalesce(json_agg(json_build_object('user_id', rp.user_id, 'display_name', p.display_name, 'avatar_url', p.avatar_url,
        'badge_icon', bd.icon, 'badge_name', bd.name, 'joined_at', rp.joined_at, 'left_at', rp.left_at, 'status', rp.status, 'subject', rp.subject, 'topic', rp.topic, 'activity', rp.activity,
        'credited_seconds', (select coalesce(sum(extract(epoch from e.ended_at - e.started_at)), 0)::int from app_private.segment_effective e
                              join study_sessions ss on ss.id = e.session_id where ss.room_id = p_room and e.user_id = rp.user_id)
      ) order by rp.joined_at), '[]'::json) from room_participants rp join profiles p on p.id = rp.user_id left join badge_defs bd on bd.id = p.featured_badge where rp.room_id = p_room));
end $$;

-- ───────────── Leaderboards with featured badge ─────────────
drop function public.leaderboard_hours(uuid, text);
create function public.leaderboard_hours(p_group uuid, p_period text)
returns table(user_id uuid, display_name text, avatar_url text, seconds int, rank int, badge_icon text, badge_name text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid(); tz text; ln timestamp; w_from timestamptz; w_to timestamptz;
begin
  if p_group is not null and not exists (select 1 from group_members gm where gm.group_id = p_group and gm.user_id = u) then raise exception 'You are not a member of this group'; end if;
  select p.timezone into tz from profiles p where p.id = u;
  ln := now() at time zone tz;
  if p_period = 'daily' then w_from := date_trunc('day', ln) at time zone tz; w_to := (date_trunc('day', ln) + interval '1 day') at time zone tz;
  elsif p_period = 'weekly' then w_from := date_trunc('week', ln) at time zone tz; w_to := (date_trunc('week', ln) + interval '7 days') at time zone tz;
  elsif p_period = 'alltime' then w_from := '-infinity'; w_to := 'infinity';
  else raise exception 'Unknown period'; end if;
  return query
    with totals as (
      select p.id as uid, p.display_name as dn, p.avatar_url as av, p.featured_badge as fb,
             coalesce(sum(case when e.id is null then 0 else greatest(0, extract(epoch from least(e.ended_at, w_to) - greatest(e.started_at, w_from))) end), 0)::int as secs
      from app_private.board_users(p_group) b join profiles p on p.id = b
      left join app_private.segment_effective e on e.user_id = p.id and e.started_at < w_to and e.ended_at > w_from
      group by p.id)
    select t.uid, t.dn, t.av, t.secs, (rank() over (order by t.secs desc))::int, bd.icon, bd.name from totals t left join badge_defs bd on bd.id = t.fb order by 5, 2;
end $$;

drop function public.leaderboard_consistency(uuid);
create function public.leaderboard_consistency(p_group uuid)
returns table(user_id uuid, display_name text, avatar_url text, score int, days_studied int, goals_met int, streak int, window_days int, rank int, badge_icon text, badge_name text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid();
begin
  if p_group is not null and not exists (select 1 from group_members gm where gm.group_id = p_group and gm.user_id = u) then raise exception 'You are not a member of this group'; end if;
  return query
    select p.id, p.display_name, p.avatar_url, c.score, c.days_studied, c.goals_met, c.streak, c.window_days,
           (rank() over (order by c.score desc, c.streak desc))::int, bd.icon, bd.name
    from app_private.board_users(p_group) b join profiles p on p.id = b
    left join badge_defs bd on bd.id = p.featured_badge
    cross join lateral app_private.user_consistency(p.id) c order by 9, 2;
end $$;

-- ───────────── Profile with badges ─────────────
create or replace function public.user_profile(p_user uuid) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); rel text := app_private.profile_relation(app_private.uid(), p_user); p profiles; today date; st record;
begin
  if rel is null then raise exception 'This profile is not available'; end if;
  if p_user = u then perform app_private.evaluate_badges(u); end if;
  select * into p from profiles where id = p_user; select * into st from app_private.request_state(u, p_user);
  today := (now() at time zone p.timezone)::date;
  return json_build_object('id', p.id, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'relation', rel, 'bio', p.bio,
    'short_id', p.short_id, 'visibility', p.profile_visibility, 'goal_minutes', p.daily_goal_minutes, 'joined', p.created_at,
    'friend_state', st.state, 'request_id', st.request_id, 'mutual_count', case when p_user = u then 0 else app_private.mutual_count(u, p_user) end,
    'common_groups', (select coalesce(json_agg(g.name order by g.name), '[]'::json) from groups g
                      where p_user <> u and exists (select 1 from group_members a where a.group_id = g.id and a.user_id = u) and exists (select 1 from group_members b where b.group_id = g.id and b.user_id = p_user)),
    'featured_badge', (select json_build_object('id', d.id, 'icon', d.icon, 'name', d.name) from badge_defs d where d.id = p.featured_badge),
    'badges', (select coalesce(json_agg(json_build_object('id', d.id, 'name', d.name, 'description', d.description, 'icon', d.icon, 'unlocked_at', b.unlocked_at) order by d.sort), '[]'::json)
               from user_badges b join badge_defs d on d.id = b.badge_id where b.user_id = p_user),
    'stats', app_private.user_summary(p_user),
    'daily', (select coalesce(json_agg(json_build_object('day', g::date, 'seconds', coalesce(d.seconds, 0)) order by g), '[]'::json)
              from generate_series((today - 13)::timestamp, today::timestamp, interval '1 day') g
              left join app_private.daily_study d on d.user_id = p_user and d.day = g::date),
    'friends', (select coalesce(json_agg(json_build_object('id', q.id, 'display_name', q.display_name, 'avatar_url', q.avatar_url,
                  'viewable', app_private.profile_relation(u, q.id) is not null, 'mutual', app_private.are_friends(u, q.id)) order by q.display_name), '[]'::json)
                from friendships f join profiles q on q.id = case when f.user_a = p_user then f.user_b else f.user_a end
                where p_user in (f.user_a, f.user_b)));
end $$;

-- ───────────── Weekly recap (timezone-aware, from real records) ─────────────
create function public.weekly_recap(p_offset int default 0) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); tz text; goal int; today date; ws date; wst timestamptz; wet timestamptz; off int := least(0, greatest(coalesce(p_offset, 0), -104));
  total int; goals int; adays int; ses int; best record; subs json; daily json; ptotal int; pses int; pgoals int;
  prev_best int; wbest int; prev_week_max int; recs text[] := '{}';
begin
  select timezone, daily_goal_minutes * 60 into tz, goal from profiles where id = u;
  today := (now() at time zone tz)::date;
  ws := date_trunc('week', today::timestamp)::date + off * 7;
  wst := ws::timestamp at time zone tz; wet := (ws + 7)::timestamp at time zone tz;
  select coalesce(sum(seconds), 0)::int, count(*) filter (where seconds >= goal)::int, count(*) filter (where seconds >= 60)::int into total, goals, adays
    from app_private.daily_study where user_id = u and day >= ws and day < ws + 7;
  select count(*)::int into ses from study_sessions where user_id = u and status = 'finished' and ended_at >= wst and ended_at < wet;
  select day, seconds into best from app_private.daily_study where user_id = u and day >= ws and day < ws + 7 order by seconds desc, day limit 1;
  select coalesce(json_agg(json_build_object('subject', subject, 'seconds', secs) order by secs desc), '[]'::json) into subs from (
    select e.subject, sum(extract(epoch from least(e.ended_at, wet) - greatest(e.started_at, wst)))::int as secs from app_private.segment_effective e
    where e.user_id = u and e.started_at < wet and e.ended_at > wst group by e.subject order by 2 desc limit 5) x;
  select json_agg(json_build_object('day', g::date, 'seconds', coalesce(d.seconds, 0)) order by g) into daily
    from generate_series(ws::timestamp, (ws + 6)::timestamp, interval '1 day') g left join app_private.daily_study d on d.user_id = u and d.day = g::date;
  select coalesce(sum(seconds), 0)::int, count(*) filter (where seconds >= goal)::int into ptotal, pgoals from app_private.daily_study where user_id = u and day >= ws - 7 and day < ws;
  select count(*)::int into pses from study_sessions where user_id = u and status = 'finished' and ended_at >= (ws - 7)::timestamp at time zone tz and ended_at < wst;
  select coalesce(max(seconds), 0) into prev_best from app_private.daily_study where user_id = u and day < ws;
  wbest := coalesce(best.seconds, 0);
  select coalesce(max(t), 0) into prev_week_max from (select sum(seconds) as t from app_private.daily_study where user_id = u and day < ws group by date_trunc('week', day::timestamp)) x;
  if wbest > 0 and prev_best > 0 and wbest > prev_best then recs := array_append(recs, 'best_day'); end if;
  if total > 0 and prev_week_max > 0 and total > prev_week_max then recs := array_append(recs, 'best_week'); end if;
  if app_private.longest_streak(u, ws + 6) > app_private.longest_streak(u, ws - 1) and app_private.longest_streak(u, ws - 1) > 0 then recs := array_append(recs, 'longest_streak'); end if;
  return json_build_object('week_start', ws, 'week_end', ws + 6, 'is_current', off = 0, 'timezone', tz, 'total_seconds', total, 'sessions', ses, 'active_days', adays,
    'best_day', case when best.day is null or best.seconds <= 0 then null else json_build_object('day', best.day, 'seconds', best.seconds) end,
    'subjects', subs, 'daily', daily, 'goal_days', goals, 'goal_minutes', goal / 60, 'records', to_json(recs),
    'previous', json_build_object('total_seconds', ptotal, 'sessions', pses, 'goal_days', pgoals),
    'delta_pct', case when ptotal > 0 then round((total - ptotal) * 100.0 / ptotal)::int end);
end $$;

-- ───────────── Notification generation + API ─────────────
create function app_private.generate_notifications(u uuid) returns void language plpgsql security definer set search_path = public as $$
declare tz text; ws date; t int;
begin
  select timezone into tz from profiles where id = u;
  ws := date_trunc('week', ((now() at time zone tz)::date)::timestamp)::date - 7;
  select coalesce(sum(seconds), 0) into t from app_private.daily_study where user_id = u and day >= ws and day < ws + 7;
  if t >= 60 then perform app_private.notify(u, 'recap', 'Your weekly recap is ready', round(t / 3600.0, 1) || ' hours studied last week', '/recap', 'recap:' || ws); end if;
end $$;

create function public.unread_notification_count() returns int language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin perform app_private.generate_notifications(u); return (select count(*)::int from notifications where user_id = u and read_at is null); end $$;

create function public.my_notifications(p_limit int default 40) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  perform app_private.generate_notifications(u);
  return (select coalesce(json_agg(x order by x.created_at desc), '[]'::json) from (
    select id, kind, title, body, link, created_at, read_at from notifications where user_id = u order by created_at desc limit least(greatest(coalesce(p_limit, 40), 1), 100)) x);
end $$;

create function public.mark_notifications_read(p_ids uuid[] default null) returns void language plpgsql security definer set search_path = public as $$
begin update notifications set read_at = now() where user_id = app_private.uid() and read_at is null and (p_ids is null or id = any (p_ids)); end $$;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications, public.room_achievements;
  end if;
end $$;

revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;
