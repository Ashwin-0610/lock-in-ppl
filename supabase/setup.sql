-- Lock in ppl — schema, constraints, indexes, Row Level Security.
-- All writes go through SECURITY DEFINER functions (0002); clients only get SELECT on their own / shared data.

create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;
create schema if not exists app_private;

-- ───────────── Tables ─────────────
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  avatar_url text check (avatar_url is null or char_length(avatar_url) <= 500),
  timezone text not null default 'UTC',
  timezone_manual boolean not null default false,
  daily_goal_minutes int not null default 120 check (daily_goal_minutes between 5 and 1440),
  friend_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 20),
  custom_subjects text[] not null default '{}',
  custom_activities text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  user_a uuid not null references public.profiles(id) on delete cascade,
  user_b uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (user_a < user_b),
  unique (user_a, user_b)
);
create index friendships_b_idx on public.friendships(user_b);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  invite_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 24),
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_idx on public.group_members(user_id);

create table public.group_rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  invite_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 24),
  status text not null default 'active' check (status in ('active', 'ended')),
  started_at timestamptz not null default now(),   -- shared room timer start (server time)
  ended_at timestamptz,                            -- shared room timer end
  check ((status = 'ended') = (ended_at is not null))
);
create index group_rooms_owner_idx on public.group_rooms(owner_id);

create table public.room_participants (
  room_id uuid not null references public.group_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  status text not null default 'idle' check (status in ('idle', 'studying', 'paused')),
  subject text, topic text, activity text,
  updated_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index room_participants_user_idx on public.room_participants(user_id);

create table public.study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('timer', 'manual')),
  status text not null check (status in ('active', 'paused', 'finished')),
  subject text not null check (char_length(subject) between 1 and 40),
  topic text check (topic is null or char_length(topic) <= 80),
  activity text not null check (char_length(activity) between 1 and 40),
  description text check (description is null or char_length(description) <= 300),
  room_id uuid references public.group_rooms(id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status = 'finished') = (ended_at is not null))
);
-- At most one running/paused session per user.
create unique index one_unfinished_session_per_user on public.study_sessions(user_id) where status <> 'finished';
create index study_sessions_room_idx on public.study_sessions(room_id) where room_id is not null;

create table public.session_segments (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.study_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject text not null check (char_length(subject) between 1 and 40),
  topic text check (topic is null or char_length(topic) <= 80),
  activity text not null check (char_length(activity) between 1 and 40),
  description text check (description is null or char_length(description) <= 300),
  is_manual boolean not null default false,
  started_at timestamptz not null,
  ended_at timestamptz,                        -- null = currently running
  check (ended_at is null or ended_at > started_at),
  -- A user can never have two overlapping segments (prevents double counting).
  constraint segments_no_overlap exclude using gist (
    user_id with =,
    tstzrange(started_at, coalesce(ended_at, 'infinity'::timestamptz)) with &&
  )
);
create unique index one_open_segment_per_session on public.session_segments(session_id) where ended_at is null;
create index segments_user_time_idx on public.session_segments(user_id, started_at desc);
create index segments_session_idx on public.session_segments(session_id);

-- ───────────── New-user profile ─────────────
create function app_private.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  nm := left(btrim(coalesce(nullif(new.raw_user_meta_data->>'display_name', ''), nullif(new.raw_user_meta_data->>'full_name', ''),
        nullif(new.raw_user_meta_data->>'name', ''), split_part(coalesce(new.email, 'student'), '@', 1))), 40);
  if nm is null or nm = '' then nm := 'Student'; end if;
  insert into public.profiles(id, display_name, avatar_url)
  values (new.id, nm, left(coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture'), 500));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function app_private.handle_new_user();

-- ───────────── RLS helpers (used inside policies) ─────────────
create function app_private.is_group_member(g uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from group_members where group_id = g and user_id = auth.uid()) $$;

create function app_private.is_room_member(r uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (
     select 1 from room_participants rp join group_rooms gr on gr.id = rp.room_id
     where rp.room_id = r and rp.user_id = auth.uid() and (rp.left_at is null or gr.status = 'ended')) $$;

create function app_private.shares_circle(u uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from friendships f where (f.user_a = auth.uid() and f.user_b = u) or (f.user_b = auth.uid() and f.user_a = u))
   or exists (select 1 from group_members a join group_members b on a.group_id = b.group_id
              where a.user_id = auth.uid() and b.user_id = u) $$;

-- ───────────── Row Level Security (read-only for clients) ─────────────
alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.group_rooms enable row level security;
alter table public.room_participants enable row level security;
alter table public.study_sessions enable row level security;
alter table public.session_segments enable row level security;

create policy profiles_read on public.profiles for select to authenticated using (id = auth.uid() or app_private.shares_circle(id));
create policy friendships_read on public.friendships for select to authenticated using (auth.uid() in (user_a, user_b));
create policy groups_read on public.groups for select to authenticated using (app_private.is_group_member(id));
create policy group_members_read on public.group_members for select to authenticated using (app_private.is_group_member(group_id));
create policy rooms_read on public.group_rooms for select to authenticated using (app_private.is_room_member(id));
create policy room_participants_read on public.room_participants for select to authenticated using (app_private.is_room_member(room_id));
create policy sessions_read on public.study_sessions for select to authenticated using (user_id = auth.uid());
create policy segments_read on public.session_segments for select to authenticated using (user_id = auth.uid());

-- Realtime: room state changes are pushed to room members (RLS-filtered).
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.room_participants, public.group_rooms;
  end if;
end $$;
-- Lock in ppl — server-side logic. Every public function validates auth.uid() and its inputs.
-- Timer truth = server timestamps (now()) stored in session_segments. The client clock is never used.

-- ───────────── Internal helpers ─────────────
create function app_private.uid() returns uuid language plpgsql stable as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'Not authenticated' using errcode = '28000'; end if;
  return u;
end $$;

create function app_private.clean_text(t text, maxlen int, required boolean, field text) returns text
language plpgsql immutable as $$
declare v text := nullif(btrim(t), '');
begin
  if v is null then
    if required then raise exception '% is required', field; end if;
    return null;
  end if;
  if char_length(v) > maxlen then raise exception '% must be at most % characters', field, maxlen; end if;
  return v;
end $$;

create function app_private.valid_tz(t text) returns boolean language sql stable as
$$ select t is not null and exists (select 1 from pg_timezone_names where name = t) $$;

-- Effective segment end: open segments are capped at 12h so a forgotten timer cannot credit days.
create view app_private.segment_effective as
select s.id, s.user_id, s.session_id, s.subject, s.topic, s.activity, s.started_at,
       coalesce(s.ended_at, least(now(), s.started_at + interval '12 hours')) as ended_at
from public.session_segments s;

-- Seconds per user per local day (day boundaries in the user's own timezone; segments crossing midnight are split).
create view app_private.daily_study as
select e.user_id, g.day,
       sum(greatest(0, extract(epoch from least(e.ended_at, ((g.day + 1)::timestamp at time zone p.timezone))
                                         - greatest(e.started_at, (g.day::timestamp at time zone p.timezone)))))::int as seconds
from app_private.segment_effective e
join public.profiles p on p.id = e.user_id
cross join lateral (
  select d::date as day from generate_series((e.started_at at time zone p.timezone)::date::timestamp,
                                             (e.ended_at at time zone p.timezone)::date::timestamp, interval '1 day') d
) g
group by e.user_id, g.day;

create function app_private.remember_labels(p_user uuid, p_subject text, p_activity text) returns void
language sql security definer set search_path = public as $$
  update profiles set
    custom_subjects = case when lower(p_subject) = any (array['physics','chemistry','mathematics','computer science','english','other'])
        or p_subject = any (custom_subjects) or cardinality(custom_subjects) >= 30 then custom_subjects else array_append(custom_subjects, p_subject) end,
    custom_activities = case when lower(p_activity) = any (array['theory','numericals','past papers','revision','exercises','programming','practical work','other'])
        or p_activity = any (custom_activities) or cardinality(custom_activities) >= 30 then custom_activities else array_append(custom_activities, p_activity) end
  where id = p_user $$;

create function app_private.check_range(p_start timestamptz, p_end timestamptz) returns void language plpgsql as $$
begin
  if p_start is null or p_end is null then raise exception 'Start and end times are required'; end if;
  if p_end <= p_start then raise exception 'End time must be after start time'; end if;
  if p_end - p_start < interval '1 minute' then raise exception 'A study record must be at least 1 minute long'; end if;
  if p_end > now() + interval '1 minute' then raise exception 'You cannot log study time in the future'; end if;
  if p_end - p_start > interval '16 hours' then raise exception 'A single record cannot be longer than 16 hours'; end if;
  if p_start < now() - interval '2 years' then raise exception 'That date is too far in the past'; end if;
end $$;

-- Close the open segment of a session at server time (capped at 12h; zero-length segments are dropped).
create function app_private.close_open_segment(p_session uuid) returns void language plpgsql as $$
begin
  update session_segments set ended_at = least(now(), started_at + interval '12 hours')
   where session_id = p_session and ended_at is null and least(now(), started_at + interval '12 hours') > started_at;
  delete from session_segments where session_id = p_session and ended_at is null;
end $$;

create function app_private.finish_session_for(p_session uuid) returns void language plpgsql as $$
begin
  perform app_private.close_open_segment(p_session);
  if not exists (select 1 from session_segments where session_id = p_session) then
    delete from study_sessions where id = p_session;
  else
    update study_sessions set status = 'finished', ended_at = (select max(ended_at) from session_segments where session_id = p_session)
     where id = p_session;
  end if;
end $$;

-- Mirror a room member's session state into room_participants so Realtime can notify the room.
create function app_private.sync_participant() returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if r.room_id is not null then
    update room_participants set
      status = case when tg_op = 'DELETE' then 'idle' when r.status = 'active' then 'studying' when r.status = 'paused' then 'paused' else 'idle' end,
      subject = r.subject, topic = r.topic, activity = r.activity, updated_at = now()
    where room_id = r.room_id and user_id = r.user_id;
  end if;
  return null;
end $$;
create trigger study_sessions_sync after insert or update or delete on public.study_sessions
  for each row execute function app_private.sync_participant();

-- ───────────── Profile ─────────────
create function public.update_profile(p_display_name text, p_avatar_url text, p_timezone text, p_goal_minutes int)
returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); nm text := app_private.clean_text(p_display_name, 40, true, 'Display name');
        av text := app_private.clean_text(p_avatar_url, 500, false, 'Avatar URL');
begin
  if av is not null and av !~* '^https://' then raise exception 'Avatar URL must start with https://'; end if;
  if not app_private.valid_tz(p_timezone) then raise exception 'Unknown timezone'; end if;
  if p_goal_minutes is null or p_goal_minutes < 5 or p_goal_minutes > 1440 then raise exception 'Daily goal must be between 5 and 1440 minutes'; end if;
  update profiles set display_name = nm, avatar_url = av, daily_goal_minutes = p_goal_minutes,
    timezone_manual = timezone_manual or timezone <> p_timezone, timezone = p_timezone where id = u;
end $$;

create function public.sync_timezone(p_tz text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  if app_private.valid_tz(p_tz) then update profiles set timezone = p_tz where id = u and not timezone_manual and timezone <> p_tz; end if;
end $$;

create function public.remove_custom_label(p_kind text, p_label text) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  if p_kind = 'subject' then update profiles set custom_subjects = array_remove(custom_subjects, p_label) where id = u;
  elsif p_kind = 'activity' then update profiles set custom_activities = array_remove(custom_activities, p_label) where id = u;
  else raise exception 'Unknown label kind'; end if;
end $$;

-- ───────────── Timer ─────────────
create function public.get_active_session() returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions; el int; cur int;
begin
  select * into s from study_sessions where user_id = u and status <> 'finished';
  if not found then return null; end if;
  select coalesce(sum(extract(epoch from e.ended_at - e.started_at)), 0)::int into el from app_private.segment_effective e where e.session_id = s.id;
  cur := coalesce((select extract(epoch from e.ended_at - e.started_at)::int from app_private.segment_effective e
                    join session_segments g on g.id = e.id where e.session_id = s.id and g.ended_at is null), 0);
  return json_build_object('id', s.id, 'status', s.status, 'subject', s.subject, 'topic', s.topic, 'activity', s.activity,
    'description', s.description, 'room_id', s.room_id, 'started_at', s.started_at, 'elapsed_seconds', el, 'segment_seconds', cur,
    'server_now', now(),
    'segments', (select coalesce(json_agg(json_build_object('id', g.id, 'subject', g.subject, 'topic', g.topic, 'activity', g.activity,
       'started_at', g.started_at, 'ended_at', g.ended_at) order by g.started_at), '[]'::json) from session_segments g where g.session_id = s.id));
end $$;

create function public.start_session(p_subject text, p_topic text, p_activity text, p_description text, p_room uuid default null)
returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); sid uuid;
  sub text := app_private.clean_text(p_subject, 40, true, 'Subject'); top text := app_private.clean_text(p_topic, 80, false, 'Topic');
  act text := app_private.clean_text(p_activity, 40, true, 'Activity'); des text := app_private.clean_text(p_description, 300, false, 'Description');
begin
  if p_room is not null and not exists (select 1 from room_participants rp join group_rooms r on r.id = rp.room_id
       where rp.room_id = p_room and rp.user_id = u and rp.left_at is null and r.status = 'active') then
    raise exception 'You are not in an active room';
  end if;
  begin
    insert into study_sessions(user_id, kind, status, subject, topic, activity, description, room_id)
    values (u, 'timer', 'active', sub, top, act, des, p_room) returning id into sid;
    insert into session_segments(session_id, user_id, subject, topic, activity, description, started_at)
    values (sid, u, sub, top, act, des, now());
  exception
    when unique_violation then raise exception 'You already have a running session. Finish or discard it first.';
    when exclusion_violation then raise exception 'This overlaps with another study record';
  end;
  perform app_private.remember_labels(u, sub, act);
  return public.get_active_session();
end $$;

create function public.pause_session() returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions;
begin
  select * into s from study_sessions where user_id = u and status = 'active' for update;
  if not found then raise exception 'No running session to pause'; end if;
  perform app_private.close_open_segment(s.id);
  update study_sessions set status = 'paused' where id = s.id;
  return public.get_active_session();
end $$;

create function public.resume_session() returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions;
begin
  select * into s from study_sessions where user_id = u and status = 'paused' for update;
  if not found then raise exception 'No paused session to resume'; end if;
  if s.room_id is not null and not exists (select 1 from group_rooms where id = s.room_id and status = 'active') then
    raise exception 'The room has ended';
  end if;
  begin
    insert into session_segments(session_id, user_id, subject, topic, activity, description, started_at)
    values (s.id, u, s.subject, s.topic, s.activity, s.description, now());
  exception when exclusion_violation then raise exception 'This overlaps with another study record'; end;
  update study_sessions set status = 'active' where id = s.id;
  return public.get_active_session();
end $$;

-- Switch subject/activity without ending the overall session: closes the current segment and opens a new one.
create function public.switch_session(p_subject text, p_topic text, p_activity text, p_description text)
returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions;
  sub text := app_private.clean_text(p_subject, 40, true, 'Subject'); top text := app_private.clean_text(p_topic, 80, false, 'Topic');
  act text := app_private.clean_text(p_activity, 40, true, 'Activity'); des text := app_private.clean_text(p_description, 300, false, 'Description');
begin
  select * into s from study_sessions where user_id = u and status <> 'finished' for update;
  if not found then raise exception 'No session in progress'; end if;
  if s.status = 'active' then
    perform app_private.close_open_segment(s.id);
    begin
      insert into session_segments(session_id, user_id, subject, topic, activity, description, started_at) values (s.id, u, sub, top, act, des, now());
    exception when exclusion_violation then raise exception 'This overlaps with another study record'; end;
  end if;
  update study_sessions set subject = sub, topic = top, activity = act, description = des where id = s.id;
  perform app_private.remember_labels(u, sub, act);
  return public.get_active_session();
end $$;

create function public.finish_session() returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); s study_sessions;
begin
  select * into s from study_sessions where user_id = u and status <> 'finished' for update;
  if not found then raise exception 'No session in progress'; end if;
  perform app_private.finish_session_for(s.id);
end $$;

create function public.discard_session() returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  delete from study_sessions where user_id = u and status <> 'finished';
  if not found then raise exception 'No session in progress'; end if;
end $$;

-- ───────────── Manual records ─────────────
create function public.add_manual_session(p_subject text, p_topic text, p_activity text, p_description text, p_start timestamptz, p_end timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); sid uuid;
  sub text := app_private.clean_text(p_subject, 40, true, 'Subject'); top text := app_private.clean_text(p_topic, 80, false, 'Topic');
  act text := app_private.clean_text(p_activity, 40, true, 'Activity'); des text := app_private.clean_text(p_description, 300, false, 'Description');
begin
  perform app_private.check_range(p_start, p_end);
  begin
    insert into study_sessions(user_id, kind, status, subject, topic, activity, description, started_at, ended_at)
    values (u, 'manual', 'finished', sub, top, act, des, p_start, p_end) returning id into sid;
    insert into session_segments(session_id, user_id, subject, topic, activity, description, is_manual, started_at, ended_at)
    values (sid, u, sub, top, act, des, true, p_start, p_end);
  exception when exclusion_violation then raise exception 'This overlaps with another study record';
  end;
  perform app_private.remember_labels(u, sub, act);
  return sid;
end $$;

create function public.edit_segment(p_id uuid, p_subject text, p_topic text, p_activity text, p_description text, p_start timestamptz, p_end timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); g session_segments; ss study_sessions;
  sub text := app_private.clean_text(p_subject, 40, true, 'Subject'); top text := app_private.clean_text(p_topic, 80, false, 'Topic');
  act text := app_private.clean_text(p_activity, 40, true, 'Activity'); des text := app_private.clean_text(p_description, 300, false, 'Description');
begin
  select * into g from session_segments where id = p_id and user_id = u for update;
  if not found then raise exception 'Record not found'; end if;
  select * into ss from study_sessions where id = g.session_id;
  if ss.status <> 'finished' then raise exception 'Finish the running session before editing its records'; end if;
  perform app_private.check_range(p_start, p_end);
  begin
    update session_segments set subject = sub, topic = top, activity = act, description = des, started_at = p_start, ended_at = p_end where id = p_id;
  exception when exclusion_violation then raise exception 'This overlaps with another study record'; end;
  update study_sessions set
    started_at = (select min(started_at) from session_segments where session_id = ss.id),
    ended_at = (select max(ended_at) from session_segments where session_id = ss.id),
    subject = case when (select count(*) from session_segments where session_id = ss.id) = 1 then sub else subject end,
    topic = case when (select count(*) from session_segments where session_id = ss.id) = 1 then top else topic end,
    activity = case when (select count(*) from session_segments where session_id = ss.id) = 1 then act else activity end
  where id = ss.id;
  perform app_private.remember_labels(u, sub, act);
end $$;

create function public.delete_segment(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); g session_segments; ss study_sessions;
begin
  select * into g from session_segments where id = p_id and user_id = u for update;
  if not found then raise exception 'Record not found'; end if;
  select * into ss from study_sessions where id = g.session_id;
  if ss.status <> 'finished' then raise exception 'Finish the running session before deleting its records'; end if;
  delete from session_segments where id = p_id;
  if not exists (select 1 from session_segments where session_id = ss.id) then delete from study_sessions where id = ss.id;
  else update study_sessions set started_at = (select min(started_at) from session_segments where session_id = ss.id),
                                 ended_at = (select max(ended_at) from session_segments where session_id = ss.id) where id = ss.id;
  end if;
end $$;

-- ───────────── Statistics ─────────────
create function public.my_summary() returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); tz text; today date; wk date; mo date; first_day date; n int;
  t int; w int; m int; tot int; l30 int; best record; c record;
begin
  select timezone into tz from profiles where id = u;
  today := (now() at time zone tz)::date;
  wk := date_trunc('week', today::timestamp)::date; mo := date_trunc('month', today::timestamp)::date;
  select coalesce(sum(seconds) filter (where day = today), 0), coalesce(sum(seconds) filter (where day >= wk), 0),
         coalesce(sum(seconds) filter (where day >= mo), 0), coalesce(sum(seconds), 0),
         coalesce(sum(seconds) filter (where day > today - 30), 0), min(day)
    into t, w, m, tot, l30, first_day from app_private.daily_study where user_id = u;
  n := greatest(1, least(30, today - coalesce(first_day, today) + 1));
  select day, seconds into best from app_private.daily_study where user_id = u order by seconds desc, day desc limit 1;
  select * into c from app_private.user_consistency(u);
  return json_build_object('today_seconds', t, 'week_seconds', w, 'month_seconds', m, 'total_seconds', tot,
    'avg_daily_seconds', (l30 / n), 'best_day', case when best.day is null then null else json_build_object('day', best.day, 'seconds', best.seconds) end,
    'streak', c.streak, 'consistency_score', c.score, 'timezone', tz);
end $$;

create function public.my_daily_totals(p_days int default 30) returns table(day date, seconds int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid(); today date; n int := least(greatest(coalesce(p_days, 30), 1), 730);
begin
  today := (now() at time zone (select timezone from profiles where id = u))::date;
  return query select g::date, coalesce(d.seconds, 0) from generate_series((today - (n - 1))::timestamp, today::timestamp, interval '1 day') g
    left join app_private.daily_study d on d.user_id = u and d.day = g::date order by 1;
end $$;

create function public.my_breakdown(p_from timestamptz, p_to timestamptz) returns table(kind text, label text, seconds int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid();
begin
  return query
    select 'subject'::text, e.subject, sum(extract(epoch from least(e.ended_at, p_to) - greatest(e.started_at, p_from)))::int
      from app_private.segment_effective e where e.user_id = u and e.started_at < p_to and e.ended_at > p_from group by e.subject
    union all
    select 'activity'::text, e.activity, sum(extract(epoch from least(e.ended_at, p_to) - greatest(e.started_at, p_from)))::int
      from app_private.segment_effective e where e.user_id = u and e.started_at < p_to and e.ended_at > p_from group by e.activity
    order by 1, 3 desc;
end $$;

-- ───────────── Consistency & leaderboards ─────────────
-- Consistency score (0–100), transparent:
--   Look at the previous 30 local days (or fewer if the account is newer) plus today only if it earns points.
--   Each day: +1 if you studied at least min(15 min, daily goal); +1 more if you reached your daily goal.
--   score = 100 × points ÷ (2 × days considered).   Ties are broken by current streak.
create function app_private.user_consistency(p_user uuid)
returns table(score int, days_studied int, goals_met int, streak int, window_days int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare tz text; goal int; thr int; created date; today date; first_day date; n_prior int; secs_today int;
        st_prior int; gm_prior int; today_counts boolean; anchor date; missing date; den int;
begin
  select p.timezone, p.daily_goal_minutes * 60, (p.created_at at time zone p.timezone)::date into tz, goal, created from profiles p where p.id = p_user;
  thr := least(900, goal);
  today := (now() at time zone tz)::date;
  first_day := greatest(today - 30, created);
  n_prior := greatest(0, today - first_day);
  select count(*) filter (where d.seconds >= thr), count(*) filter (where d.seconds >= goal) into st_prior, gm_prior
    from app_private.daily_study d where d.user_id = p_user and d.day >= first_day and d.day < today;
  secs_today := coalesce((select d.seconds from app_private.daily_study d where d.user_id = p_user and d.day = today), 0);
  today_counts := secs_today >= thr;
  days_studied := st_prior + case when today_counts then 1 else 0 end;
  goals_met := gm_prior + case when secs_today >= goal then 1 else 0 end;
  window_days := n_prior + case when today_counts then 1 else 0 end;
  den := 2 * window_days;
  score := case when den = 0 then 0 else round(100.0 * (days_studied + goals_met) / den)::int end;
  anchor := case when today_counts then today else today - 1 end;
  select max(g::date) into missing from generate_series((anchor - 365)::timestamp, anchor::timestamp, interval '1 day') g
    where not exists (select 1 from app_private.daily_study d where d.user_id = p_user and d.day = g::date and d.seconds >= thr);
  streak := anchor - coalesce(missing, anchor - 366);
  return next;
end $$;

-- Who appears on a board: yourself + friends (group = null) or the members of a group you belong to.
create function app_private.board_users(p_group uuid) returns setof uuid language sql stable security definer set search_path = public as $$
  select auth.uid() where p_group is null
  union select case when f.user_a = auth.uid() then f.user_b else f.user_a end from friendships f where p_group is null and auth.uid() in (f.user_a, f.user_b)
  union select gm.user_id from group_members gm where p_group is not null and gm.group_id = p_group
    and exists (select 1 from group_members x where x.group_id = p_group and x.user_id = auth.uid()) $$;

create function public.leaderboard_hours(p_group uuid, p_period text)
returns table(user_id uuid, display_name text, avatar_url text, seconds int, rank int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid(); tz text; ln timestamp; w_from timestamptz; w_to timestamptz;
begin
  if p_group is not null and not exists (select 1 from group_members gm where gm.group_id = p_group and gm.user_id = u) then
    raise exception 'You are not a member of this group';
  end if;
  select p.timezone into tz from profiles p where p.id = u;
  ln := now() at time zone tz;
  if p_period = 'daily' then w_from := date_trunc('day', ln) at time zone tz; w_to := (date_trunc('day', ln) + interval '1 day') at time zone tz;
  elsif p_period = 'weekly' then w_from := date_trunc('week', ln) at time zone tz; w_to := (date_trunc('week', ln) + interval '7 days') at time zone tz;
  elsif p_period = 'alltime' then w_from := '-infinity'; w_to := 'infinity';
  else raise exception 'Unknown period'; end if;
  return query
    with totals as (
      select p.id as uid, p.display_name as dn, p.avatar_url as av,
             coalesce(sum(case when e.id is null then 0 else greatest(0, extract(epoch from least(e.ended_at, w_to) - greatest(e.started_at, w_from))) end), 0)::int as secs
      from app_private.board_users(p_group) b join profiles p on p.id = b
      left join app_private.segment_effective e on e.user_id = p.id and e.started_at < w_to and e.ended_at > w_from
      group by p.id)
    select t.uid, t.dn, t.av, t.secs, (rank() over (order by t.secs desc))::int from totals t order by 5, 2;
end $$;

create function public.leaderboard_consistency(p_group uuid)
returns table(user_id uuid, display_name text, avatar_url text, score int, days_studied int, goals_met int, streak int, window_days int, rank int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid();
begin
  if p_group is not null and not exists (select 1 from group_members gm where gm.group_id = p_group and gm.user_id = u) then
    raise exception 'You are not a member of this group';
  end if;
  return query
    select p.id, p.display_name, p.avatar_url, c.score, c.days_studied, c.goals_met, c.streak, c.window_days,
           (rank() over (order by c.score desc, c.streak desc))::int
    from app_private.board_users(p_group) b join profiles p on p.id = b
    cross join lateral app_private.user_consistency(p.id) c order by 9, 2;
end $$;

-- ───────────── Friends ─────────────
create function public.add_friend(p_code text) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); f profiles;
begin
  select * into f from profiles where friend_code = btrim(p_code);
  if not found then raise exception 'That friend code is not valid'; end if;
  if f.id = u then raise exception 'You cannot add yourself'; end if;
  insert into friendships(user_a, user_b) values (least(u, f.id), greatest(u, f.id)) on conflict do nothing;
  return json_build_object('id', f.id, 'display_name', f.display_name);
end $$;

create function public.remove_friend(p_friend uuid) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  delete from friendships where user_a = least(u, p_friend) and user_b = greatest(u, p_friend);
end $$;

create function public.my_friends() returns table(id uuid, display_name text, avatar_url text, since timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid();
begin
  return query select p.id, p.display_name, p.avatar_url, f.created_at from friendships f
    join profiles p on p.id = case when f.user_a = u then f.user_b else f.user_a end
    where u in (f.user_a, f.user_b) order by p.display_name;
end $$;

-- ───────────── Groups ─────────────
create function public.create_group(p_name text) returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); nm text := app_private.clean_text(p_name, 60, true, 'Group name'); gid uuid;
begin
  if (select count(*) from groups where owner_id = u) >= 20 then raise exception 'You can own at most 20 groups'; end if;
  insert into groups(name, owner_id) values (nm, u) returning id into gid;
  insert into group_members(group_id, user_id, role) values (gid, u, 'owner');
  return gid;
end $$;

create function public.join_group(p_code text) returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); g groups;
begin
  select * into g from groups where invite_code = btrim(p_code);
  if not found then raise exception 'This invite link is not valid or has been reset'; end if;
  insert into group_members(group_id, user_id) values (g.id, u) on conflict do nothing;
  return g.id;
end $$;

create function public.leave_group(p_group uuid) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  if exists (select 1 from groups where id = p_group and owner_id = u) then raise exception 'Owners cannot leave. Delete the group instead.'; end if;
  delete from group_members where group_id = p_group and user_id = u;
end $$;

create function public.delete_group(p_group uuid) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  delete from groups where id = p_group and owner_id = u;
  if not found then raise exception 'Only the owner can delete this group'; end if;
end $$;

create function public.rotate_group_invite(p_group uuid) returns text language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); c text;
begin
  update groups set invite_code = substr(replace(gen_random_uuid()::text, '-', ''), 1, 24) where id = p_group and owner_id = u returning invite_code into c;
  if c is null then raise exception 'Only the owner can reset the invite link'; end if;
  return c;
end $$;

create function public.my_groups() returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  return (select coalesce(json_agg(json_build_object('id', g.id, 'name', g.name, 'owner_id', g.owner_id, 'invite_code', g.invite_code,
      'members', (select json_agg(json_build_object('user_id', p.id, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'role', m.role) order by m.joined_at)
                  from group_members m join profiles p on p.id = m.user_id where m.group_id = g.id)) order by g.created_at), '[]'::json)
          from groups g where exists (select 1 from group_members x where x.group_id = g.id and x.user_id = u));
end $$;

-- ───────────── Study rooms ─────────────
create function public.create_room(p_name text) returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); nm text := app_private.clean_text(p_name, 60, true, 'Room name'); r group_rooms;
begin
  if (select count(*) from group_rooms where owner_id = u and status = 'active') >= 5 then raise exception 'You can have at most 5 active rooms'; end if;
  insert into group_rooms(name, owner_id) values (nm, u) returning * into r;
  insert into room_participants(room_id, user_id) values (r.id, u);
  return json_build_object('id', r.id, 'invite_code', r.invite_code);
end $$;

create function public.join_room(p_code text) returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); r group_rooms;
begin
  select * into r from group_rooms where invite_code = btrim(p_code);
  if not found then raise exception 'This invite link is not valid'; end if;
  if r.status <> 'active' then raise exception 'This room has ended'; end if;
  insert into room_participants(room_id, user_id) values (r.id, u)
  on conflict (room_id, user_id) do update set left_at = null, status = 'idle', updated_at = now() where room_participants.left_at is not null;
  return r.id;
end $$;

create function public.leave_room(p_room uuid) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); sid uuid;
begin
  for sid in select id from study_sessions where user_id = u and room_id = p_room and status <> 'finished' loop
    perform app_private.finish_session_for(sid);
  end loop;
  update room_participants set left_at = now(), status = 'idle', updated_at = now() where room_id = p_room and user_id = u and left_at is null;
  if not found then raise exception 'You are not in this room'; end if;
end $$;

create function public.end_room(p_room uuid) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); r group_rooms; sid uuid;
begin
  select * into r from group_rooms where id = p_room for update;
  if not found or r.owner_id <> u then raise exception 'Only the room owner can end the room'; end if;
  if r.status = 'ended' then raise exception 'This room has already ended'; end if;
  for sid in select id from study_sessions where room_id = p_room and status <> 'finished' loop
    perform app_private.finish_session_for(sid);
  end loop;
  update room_participants set left_at = now(), status = 'idle', updated_at = now() where room_id = p_room and left_at is null;
  update group_rooms set status = 'ended', ended_at = now() where id = p_room;
end $$;

create function public.room_state(p_room uuid) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); r group_rooms;
begin
  if not app_private.is_room_member(p_room) then raise exception 'Room not found'; end if;
  select * into r from group_rooms where id = p_room;
  return json_build_object('server_now', now(), 'is_owner', r.owner_id = u,
    'room', json_build_object('id', r.id, 'name', r.name, 'status', r.status, 'started_at', r.started_at, 'ended_at', r.ended_at,
                              'owner_id', r.owner_id, 'invite_code', case when r.status = 'active' then r.invite_code end),
    'participants', (select coalesce(json_agg(json_build_object('user_id', rp.user_id, 'display_name', p.display_name, 'avatar_url', p.avatar_url,
        'joined_at', rp.joined_at, 'left_at', rp.left_at, 'status', rp.status, 'subject', rp.subject, 'topic', rp.topic, 'activity', rp.activity,
        'credited_seconds', (select coalesce(sum(extract(epoch from e.ended_at - e.started_at)), 0)::int from app_private.segment_effective e
                              join study_sessions ss on ss.id = e.session_id where ss.room_id = p_room and e.user_id = rp.user_id)
      ) order by rp.joined_at), '[]'::json) from room_participants rp join profiles p on p.id = rp.user_id where rp.room_id = p_room));
end $$;

create function public.my_rooms() returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  return (select coalesce(json_agg(x order by x.sort, x.started_at desc), '[]'::json) from (
    select r.id, r.name, r.status, r.started_at, r.ended_at, (r.owner_id = u) as is_owner, case when r.status = 'active' then 0 else 1 end as sort,
           (select count(*) from room_participants q where q.room_id = r.id and q.left_at is null) as participants
    from group_rooms r join room_participants rp on rp.room_id = r.id and rp.user_id = u
    where (r.status = 'active' and rp.left_at is null) or r.status = 'ended'
    order by 7, r.started_at desc limit 30) x);
end $$;

-- Room invite preview for the /join page (name only — no membership data leaks).
create function public.invite_preview(p_kind text, p_code text) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); n text; s text;
begin
  if p_kind = 'group' then select name, 'active' into n, s from groups where invite_code = btrim(p_code);
  elsif p_kind = 'room' then select name, status into n, s from group_rooms where invite_code = btrim(p_code);
  elsif p_kind = 'friend' then select display_name, 'active' into n, s from profiles where friend_code = btrim(p_code);
  else raise exception 'Unknown invite type'; end if;
  if n is null then return null; end if;
  return json_build_object('name', n, 'status', s);
end $$;
-- Lock down privileges: clients may only SELECT (through RLS) and call public RPC functions.
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;

-- app_private is not exposed through the API. Only the RLS helper functions need to be callable by policies.
revoke all on all functions in schema app_private from public, anon, authenticated;
revoke all on all tables in schema app_private from public, anon, authenticated;
grant usage on schema app_private to authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;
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
