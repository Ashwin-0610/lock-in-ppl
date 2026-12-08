-- Lock in ppl — timer modes (stopwatch / countdown / pomodoro), retroactive pause, topic completion, statistics helpers.
-- Timer truth stays server-side: phase progress = base seconds + (now − phase_run_started). Credited study time is still only session_segments.

alter table public.study_sessions
  add column mode text not null default 'stopwatch' check (mode in ('stopwatch', 'countdown', 'pomodoro')),
  add column phase text not null default 'work' check (phase in ('work', 'short', 'long')),
  add column phase_target_seconds int check (phase_target_seconds is null or phase_target_seconds between 60 and 43200),
  add column phase_elapsed_base int not null default 0 check (phase_elapsed_base >= 0),
  add column phase_run_started timestamptz,
  add column pomo_work int, add column pomo_short int, add column pomo_long int, add column pomo_every int,
  add column pomo_completed int not null default 0;

create table public.topic_done (
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject text not null check (char_length(subject) between 1 and 40),
  topic text not null check (char_length(topic) between 1 and 80),
  done_at timestamptz not null default now(),
  primary key (user_id, subject, topic)
);
alter table public.topic_done enable row level security;
create policy topic_done_own on public.topic_done for select to authenticated using (user_id = auth.uid());

-- Rooms: a running break is shown as "paused" to the room.
create or replace function app_private.sync_participant() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if r.room_id is not null then
    update room_participants set
      status = case when tg_op = 'DELETE' then 'idle' when r.status = 'active' and r.phase = 'work' then 'studying' when r.status in ('active', 'paused') then 'paused' else 'idle' end,
      subject = r.subject, topic = r.topic, activity = r.activity, updated_at = now()
    where room_id = r.room_id and user_id = r.user_id;
  end if;
  return null;
end $$;

-- Applies any countdown / pomodoro expiry that happened while nobody was looking, at the exact instant it happened.
-- Work time is credited only up to the expiry. A pomodoro break never creates a segment. If the user was away when a break ended,
-- the next work interval waits (paused) instead of silently crediting unconfirmed time.
create function app_private.settle_session(p_user uuid) returns void language plpgsql as $$
declare s study_sessions; rem numeric; t timestamptz; n int; nxt text; len int; guard int := 0;
begin
  loop
    guard := guard + 1; exit when guard > 40;
    select * into s from study_sessions where user_id = p_user and status = 'active' and mode <> 'stopwatch' and phase_run_started is not null for update;
    exit when not found;
    rem := s.phase_target_seconds - s.phase_elapsed_base - extract(epoch from (now() - s.phase_run_started));
    exit when rem > 0;
    t := now() + make_interval(secs => rem);
    if s.phase = 'work' then
      update session_segments set ended_at = t where session_id = s.id and ended_at is null and t > started_at;
      delete from session_segments where session_id = s.id and ended_at is null;
    end if;
    if s.mode = 'countdown' then perform app_private.finish_session_for(s.id); return; end if;
    if s.phase = 'work' then
      n := s.pomo_completed + 1; nxt := case when n % s.pomo_every = 0 then 'long' else 'short' end;
      len := case when nxt = 'long' then s.pomo_long else s.pomo_short end;
      update study_sessions set pomo_completed = n, phase = nxt, phase_target_seconds = len, phase_elapsed_base = 0, phase_run_started = t where id = s.id;
    elsif now() - t <= interval '30 seconds' then
      update study_sessions set phase = 'work', phase_target_seconds = s.pomo_work, phase_elapsed_base = 0, phase_run_started = now() where id = s.id;
      insert into session_segments(session_id, user_id, subject, topic, activity, description, started_at) values (s.id, s.user_id, s.subject, s.topic, s.activity, s.description, now());
    else
      update study_sessions set phase = 'work', phase_target_seconds = s.pomo_work, phase_elapsed_base = 0, phase_run_started = null, status = 'paused' where id = s.id;
    end if;
  end loop;
end $$;

create or replace function public.get_active_session() returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions; el int; cur int; rem int;
begin
  perform app_private.settle_session(u);
  select * into s from study_sessions where user_id = u and status <> 'finished';
  if not found then return null; end if;
  select coalesce(sum(extract(epoch from e.ended_at - e.started_at)), 0)::int into el from app_private.segment_effective e where e.session_id = s.id;
  cur := coalesce((select extract(epoch from e.ended_at - e.started_at)::int from app_private.segment_effective e
                    join session_segments g on g.id = e.id where e.session_id = s.id and g.ended_at is null), 0);
  rem := case when s.phase_target_seconds is null then null
         else greatest(0, s.phase_target_seconds - s.phase_elapsed_base - case when s.phase_run_started is not null then extract(epoch from now() - s.phase_run_started) else 0 end)::int end;
  return json_build_object('id', s.id, 'status', s.status, 'subject', s.subject, 'topic', s.topic, 'activity', s.activity,
    'description', s.description, 'room_id', s.room_id, 'started_at', s.started_at, 'elapsed_seconds', el, 'segment_seconds', cur,
    'mode', s.mode, 'phase', s.phase, 'phase_target_seconds', s.phase_target_seconds, 'phase_remaining_seconds', rem,
    'pomo_completed', s.pomo_completed, 'pomo_every', s.pomo_every, 'pomo_work', s.pomo_work, 'pomo_short', s.pomo_short, 'pomo_long', s.pomo_long,
    'server_now', now(),
    'segments', (select coalesce(json_agg(json_build_object('id', g.id, 'subject', g.subject, 'topic', g.topic, 'activity', g.activity,
       'started_at', g.started_at, 'ended_at', g.ended_at) order by g.started_at), '[]'::json) from session_segments g where g.session_id = s.id));
end $$;

drop function public.start_session(text, text, text, text, uuid);
create function public.start_session(p_subject text, p_topic text, p_activity text, p_description text, p_room uuid default null,
  p_mode text default 'stopwatch', p_minutes int default null, p_pomo jsonb default null)
returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); sid uuid; target int; w int; sh int; lg int; ev int;
  sub text := app_private.clean_text(p_subject, 40, true, 'Subject'); top text := app_private.clean_text(p_topic, 80, false, 'Topic');
  act text := app_private.clean_text(p_activity, 40, true, 'Activity'); des text := app_private.clean_text(p_description, 300, false, 'Description');
begin
  if p_mode not in ('stopwatch', 'countdown', 'pomodoro') then raise exception 'Unknown timer mode'; end if;
  if p_mode = 'countdown' then
    if p_minutes is null or p_minutes < 1 or p_minutes > 720 then raise exception 'Countdown must be between 1 minute and 12 hours'; end if;
    target := p_minutes * 60;
  elsif p_mode = 'pomodoro' then
    w := coalesce((p_pomo->>'work')::int, 25); sh := coalesce((p_pomo->>'short')::int, 5); lg := coalesce((p_pomo->>'long')::int, 15); ev := coalesce((p_pomo->>'every')::int, 4);
    if w not between 1 and 180 then raise exception 'Work interval must be 1–180 minutes'; end if;
    if sh not between 1 and 60 then raise exception 'Short break must be 1–60 minutes'; end if;
    if lg not between 1 and 120 then raise exception 'Long break must be 1–120 minutes'; end if;
    if ev not between 2 and 12 then raise exception 'Long break interval must be 2–12 sessions'; end if;
    target := w * 60;
  end if;
  if p_room is not null and not exists (select 1 from room_participants rp join group_rooms r on r.id = rp.room_id
       where rp.room_id = p_room and rp.user_id = u and rp.left_at is null and r.status = 'active') then
    raise exception 'You are not in an active room';
  end if;
  begin
    insert into study_sessions(user_id, kind, status, subject, topic, activity, description, room_id, mode, phase_target_seconds, phase_run_started, pomo_work, pomo_short, pomo_long, pomo_every)
    values (u, 'timer', 'active', sub, top, act, des, p_room, p_mode, target, case when p_mode = 'stopwatch' then null else now() end,
            w * 60, sh * 60, lg * 60, ev) returning id into sid;
    insert into session_segments(session_id, user_id, subject, topic, activity, description, started_at) values (sid, u, sub, top, act, des, now());
  exception
    when unique_violation then raise exception 'You already have a running session. Finish or discard it first.';
    when exclusion_violation then raise exception 'This overlaps with another study record';
  end;
  perform app_private.remember_labels(u, sub, act);
  return public.get_active_session();
end $$;

-- Pause. p_ago_seconds lets the "I'm taking a break" prompt exclude the unconfirmed time since the prompt appeared (max 2 h).
drop function public.pause_session();
create function public.pause_session(p_ago_seconds int default null) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions; at timestamptz := now();
begin
  perform app_private.settle_session(u);
  select * into s from study_sessions where user_id = u and status = 'active' for update;
  if not found then raise exception 'No running session to pause'; end if;
  if p_ago_seconds is not null and p_ago_seconds > 0 then at := now() - make_interval(secs => least(p_ago_seconds, 7200)); end if;
  update session_segments set ended_at = at where session_id = s.id and ended_at is null and at > started_at;
  perform app_private.close_open_segment(s.id);
  update study_sessions set status = 'paused',
    phase_elapsed_base = phase_elapsed_base + case when phase_run_started is null then 0 else greatest(0, extract(epoch from (least(at, now()) - phase_run_started)))::int end,
    phase_run_started = null where id = s.id;
  return public.get_active_session();
end $$;

create or replace function public.resume_session() returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions;
begin
  perform app_private.settle_session(u);
  select * into s from study_sessions where user_id = u and status = 'paused' for update;
  if not found then raise exception 'No paused session to resume'; end if;
  if s.room_id is not null and not exists (select 1 from group_rooms where id = s.room_id and status = 'active') then raise exception 'The room has ended'; end if;
  if s.phase = 'work' then
    begin
      insert into session_segments(session_id, user_id, subject, topic, activity, description, started_at) values (s.id, u, s.subject, s.topic, s.activity, s.description, now());
    exception when exclusion_violation then raise exception 'This overlaps with another study record'; end;
  end if;
  update study_sessions set status = 'active', phase_run_started = now() where id = s.id;
  return public.get_active_session();
end $$;

create or replace function public.switch_session(p_subject text, p_topic text, p_activity text, p_description text)
returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions;
  sub text := app_private.clean_text(p_subject, 40, true, 'Subject'); top text := app_private.clean_text(p_topic, 80, false, 'Topic');
  act text := app_private.clean_text(p_activity, 40, true, 'Activity'); des text := app_private.clean_text(p_description, 300, false, 'Description');
begin
  perform app_private.settle_session(u);
  select * into s from study_sessions where user_id = u and status <> 'finished' for update;
  if not found then raise exception 'No session in progress'; end if;
  if s.status = 'active' and s.phase = 'work' then
    perform app_private.close_open_segment(s.id);
    begin
      insert into session_segments(session_id, user_id, subject, topic, activity, description, started_at) values (s.id, u, sub, top, act, des, now());
    exception when exclusion_violation then raise exception 'This overlaps with another study record'; end;
  end if;
  update study_sessions set subject = sub, topic = top, activity = act, description = des where id = s.id;
  perform app_private.remember_labels(u, sub, act);
  return public.get_active_session();
end $$;

create or replace function public.finish_session() returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions;
begin
  perform app_private.settle_session(u);
  select * into s from study_sessions where user_id = u and status <> 'finished' for update;
  if not found then raise exception 'No session in progress'; end if;
  perform app_private.finish_session_for(s.id);
end $$;

-- Pomodoro: skip the break (or the rest of this work interval) and start the next work interval now. Time already worked stays credited.
create function public.pomodoro_skip() returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions;
begin
  perform app_private.settle_session(u);
  select * into s from study_sessions where user_id = u and status <> 'finished' and mode = 'pomodoro' for update;
  if not found then raise exception 'No Pomodoro session in progress'; end if;
  perform app_private.close_open_segment(s.id);
  begin
    insert into session_segments(session_id, user_id, subject, topic, activity, description, started_at) values (s.id, u, s.subject, s.topic, s.activity, s.description, now());
  exception when exclusion_violation then raise exception 'This overlaps with another study record'; end;
  update study_sessions set status = 'active', phase = 'work', phase_target_seconds = s.pomo_work, phase_elapsed_base = 0, phase_run_started = now() where id = s.id;
  return public.get_active_session();
end $$;

-- Countdown: restart the countdown from the full duration (paused). Time already studied stays credited.
create function public.countdown_reset() returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions;
begin
  perform app_private.settle_session(u);
  select * into s from study_sessions where user_id = u and status <> 'finished' and mode = 'countdown' for update;
  if not found then raise exception 'No countdown in progress'; end if;
  perform app_private.close_open_segment(s.id);
  update study_sessions set status = 'paused', phase_elapsed_base = 0, phase_run_started = null where id = s.id;
  return public.get_active_session();
end $$;

-- ───────────── Statistics ─────────────
-- Active day = at least 1 minute studied that local day (split at local midnight, user's timezone).
create function public.my_activity() returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); tz text; today date; best record; cur int; lng int; act int; l7 int; l30 int;
begin
  select timezone into tz from profiles where id = u; today := (now() at time zone tz)::date;
  select coalesce(sum(seconds) filter (where day > today - 7), 0), coalesce(sum(seconds) filter (where day > today - 30), 0), count(*) filter (where seconds >= 60)
    into l7, l30, act from app_private.daily_study where user_id = u;
  select day, seconds into best from app_private.daily_study where user_id = u order by seconds desc, day desc limit 1;
  with a as (select day from app_private.daily_study where user_id = u and seconds >= 60),
       g as (select day, day - (row_number() over (order by day))::int as grp from a),
       runs as (select count(*)::int as c, max(day) as last_day from g group by grp)
  select coalesce(max(c), 0), coalesce(max(c) filter (where last_day >= today - 1 and last_day = (select max(last_day) from runs)), 0) into lng, cur from runs;
  return json_build_object('last7_seconds', l7, 'last30_seconds', l30, 'current_streak', cur, 'longest_streak', lng, 'active_days', act,
    'best_day', case when best.day is null then null else json_build_object('day', best.day, 'seconds', best.seconds) end, 'today', today);
end $$;

create function public.my_day_breakdown(p_day date) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); tz text; ds timestamptz; de timestamptz;
begin
  select timezone into tz from profiles where id = u;
  ds := p_day::timestamp at time zone tz; de := (p_day + 1)::timestamp at time zone tz;
  return (with seg as (
      select e.subject, coalesce(e.topic, '') as topic, e.activity,
             sum(extract(epoch from least(e.ended_at, de) - greatest(e.started_at, ds)))::int as secs, min(e.started_at) as first_at
      from app_private.segment_effective e where e.user_id = u and e.started_at < de and e.ended_at > ds group by 1, 2, 3),
    grp as (select s.subject, s.topic, sum(s.secs)::int as secs, string_agg(distinct s.activity, ', ') as activities, min(s.first_at) as first_at,
                   exists (select 1 from topic_done d where d.user_id = u and d.subject = s.subject and d.topic = s.topic and s.topic <> '') as done
            from seg s group by s.subject, s.topic)
    select json_build_object('day', p_day, 'total_seconds', coalesce(sum(secs), 0)::int,
      'items', coalesce(json_agg(json_build_object('subject', subject, 'topic', topic, 'seconds', secs, 'activities', activities, 'done', done) order by first_at), '[]'::json)) from grp);
end $$;

create function public.set_topic_done(p_subject text, p_topic text, p_done boolean) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); sub text := app_private.clean_text(p_subject, 40, true, 'Subject'); top text := app_private.clean_text(p_topic, 80, true, 'Topic');
begin
  if p_done then insert into topic_done(user_id, subject, topic) values (u, sub, top) on conflict do nothing;
  else delete from topic_done where user_id = u and subject = sub and topic = top; end if;
end $$;

revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;
