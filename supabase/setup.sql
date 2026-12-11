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
-- Lock in ppl — exam countdowns, group/friend sharing, shared milestones + reactions, reminders.
-- Sharing an exam or milestone exposes ONLY that item (name, subject, date, description / badge, message) — never sessions, goals or statistics.

-- ───────────── Exams ─────────────
create table public.exams (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  subject text not null check (char_length(subject) between 1 and 40),
  exam_at timestamptz not null,
  description text check (description is null or char_length(description) <= 500),
  visibility text not null default 'private' check (visibility in ('private', 'friends', 'groups')),
  prep_progress int not null default 0 check (prep_progress between 0 and 100),
  target_hours int check (target_hours is null or target_hours between 1 and 2000),
  daily_target_minutes int check (daily_target_minutes is null or daily_target_minutes between 5 and 1440),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index exams_owner_idx on public.exams (owner_id, exam_at);
create table public.exam_shares (
  exam_id uuid not null references public.exams(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  shared_at timestamptz not null default now(),
  primary key (exam_id, group_id)
);
create index exam_shares_group_idx on public.exam_shares (group_id);
create table public.exam_participants (
  exam_id uuid not null references public.exams(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  preparing boolean not null default true,
  goal_text text check (goal_text is null or char_length(goal_text) <= 200),
  goal_hours int check (goal_hours is null or goal_hours between 1 and 2000),
  progress int not null default 0 check (progress between 0 and 100),
  updated_at timestamptz not null default now(),
  primary key (exam_id, user_id)
);
create index exam_participants_user_idx on public.exam_participants (user_id);
create table public.exam_checklist_items (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  text text not null check (char_length(text) between 1 and 120),
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index exam_checklist_exam_idx on public.exam_checklist_items (exam_id);
create table public.exam_checklist_done (
  item_id uuid not null references public.exam_checklist_items(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  done_at timestamptz not null default now(),
  primary key (item_id, user_id)
);

-- ───────────── Shared milestones (a milestone = an unlocked badge) ─────────────
create table public.shared_milestones (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  badge_id text not null references public.badge_defs(id) on delete cascade,
  visibility text not null default 'private' check (visibility in ('private', 'friends', 'groups')),
  message text check (message is null or char_length(message) <= 140),
  created_at timestamptz not null default now(),
  unique (user_id, badge_id)
);
create table public.shared_milestone_groups (
  milestone_id uuid not null references public.shared_milestones(id) on delete cascade,
  group_id uuid not null references public.groups(id) on delete cascade,
  primary key (milestone_id, group_id)
);
create index shared_milestone_groups_group_idx on public.shared_milestone_groups (group_id);
create table public.milestone_reactions (
  milestone_id uuid not null references public.shared_milestones(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (emoji in ('🎉', '🔥', '👏', '💪', '❤️')),
  created_at timestamptz not null default now(),
  primary key (milestone_id, user_id, emoji)
);

-- RLS: clients can only read their OWN rows directly. Everything shared with others is served by the functions below.
alter table public.exams enable row level security;
alter table public.exam_shares enable row level security;
alter table public.exam_participants enable row level security;
alter table public.exam_checklist_items enable row level security;
alter table public.exam_checklist_done enable row level security;
alter table public.shared_milestones enable row level security;
alter table public.shared_milestone_groups enable row level security;
alter table public.milestone_reactions enable row level security;
create policy exams_own on public.exams for select to authenticated using (owner_id = auth.uid());
create policy exam_shares_own on public.exam_shares for select to authenticated using (exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = auth.uid()));
create policy exam_participants_own on public.exam_participants for select to authenticated using (user_id = auth.uid());
create policy exam_checklist_items_own on public.exam_checklist_items for select to authenticated using (exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = auth.uid()));
create policy exam_checklist_done_own on public.exam_checklist_done for select to authenticated using (user_id = auth.uid());
create policy shared_milestones_own on public.shared_milestones for select to authenticated using (user_id = auth.uid());
create policy shared_milestone_groups_own on public.shared_milestone_groups for select to authenticated using (exists (select 1 from public.shared_milestones m where m.id = milestone_id and m.user_id = auth.uid()));
create policy milestone_reactions_own on public.milestone_reactions for select to authenticated using (user_id = auth.uid());

-- ───────────── Visibility rules ─────────────
create function app_private.can_view_exam(p_exam uuid, v uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from exams e where e.id = p_exam and (e.owner_id = v or (not e.archived and (
    (e.visibility = 'friends' and app_private.are_friends(v, e.owner_id))
    or (e.visibility = 'groups' and exists (select 1 from exam_shares s join group_members m on m.group_id = s.group_id where s.exam_id = e.id and m.user_id = v))))))
$$;
create function app_private.can_view_milestone(p_id uuid, v uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from shared_milestones s where s.id = p_id and (s.user_id = v
    or (s.visibility = 'friends' and app_private.are_friends(v, s.user_id))
    or (s.visibility = 'groups' and exists (select 1 from shared_milestone_groups g join group_members m on m.group_id = g.group_id where g.milestone_id = s.id and m.user_id = v))))
$$;
create function app_private.check_groups(u uuid, p_groups uuid[]) returns uuid[] language plpgsql stable security definer set search_path = public as $$
declare g uuid;
begin
  p_groups := coalesce(p_groups, '{}');
  if cardinality(p_groups) > 20 then raise exception 'Too many groups selected'; end if;
  foreach g in array p_groups loop
    if not exists (select 1 from group_members where group_id = g and user_id = u) then raise exception 'You can only share with groups you belong to'; end if;
  end loop;
  return p_groups;
end $$;
create function app_private.audience(u uuid, p_visibility text, p_groups uuid[]) returns setof uuid language sql stable security definer set search_path = public as $$
  select case when f.user_a = u then f.user_b else f.user_a end from friendships f where p_visibility = 'friends' and u in (f.user_a, f.user_b)
  union select m.user_id from group_members m where p_visibility = 'groups' and m.group_id = any (p_groups) and m.user_id <> u
$$;

-- If someone leaves (or is removed from) a group, everything they shared into it disappears from it. Nothing else is exposed.
create function app_private.on_group_member_removed() returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from exam_shares where group_id = old.group_id and exam_id in (select id from exams where owner_id = old.user_id);
  delete from shared_milestone_groups where group_id = old.group_id and milestone_id in (select id from shared_milestones where user_id = old.user_id);
  return old;
end $$;
create trigger group_members_cleanup after delete on public.group_members for each row execute function app_private.on_group_member_removed();

-- ───────────── Exam API ─────────────
create function app_private.apply_exam_audience(u uuid, p_exam uuid, p_visibility text, p_groups uuid[]) returns void language plpgsql security definer set search_path = public as $$
declare nm text; sj text; r uuid; groups uuid[];
begin
  groups := case when p_visibility = 'groups' then app_private.check_groups(u, p_groups) else '{}' end;
  if p_visibility = 'groups' and cardinality(groups) = 0 then raise exception 'Choose at least one group to share with'; end if;
  delete from exam_shares where exam_id = p_exam and group_id <> all (groups);
  insert into exam_shares(exam_id, group_id) select p_exam, g from unnest(groups) g on conflict do nothing;
  select name, subject into nm, sj from exams where id = p_exam;
  for r in select distinct a from app_private.audience(u, p_visibility, groups) a loop
    perform app_private.notify(r, 'exam_shared', (select display_name from profiles where id = u) || ' shared an exam', nm || ' · ' || sj, '/exams', 'exam-shared:' || p_exam || ':' || r);
  end loop;
end $$;

create function public.create_exam(p_name text, p_subject text, p_exam_at timestamptz, p_description text, p_visibility text, p_groups uuid[],
  p_target_hours int default null, p_daily_minutes int default null) returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); new_id uuid;
  nm text := app_private.clean_text(p_name, 80, true, 'Exam name'); sj text := app_private.clean_text(p_subject, 40, true, 'Subject'); ds text := app_private.clean_text(p_description, 500, false, 'Description');
begin
  if p_exam_at is null or p_exam_at <= now() then raise exception 'The exam date must be in the future'; end if;
  if p_exam_at > now() + interval '5 years' then raise exception 'That date is too far away'; end if;
  if p_visibility not in ('private', 'friends', 'groups') then raise exception 'Unknown visibility'; end if;
  if (select count(*) from exams where owner_id = u and not archived) >= 30 then raise exception 'You can have at most 30 active exams'; end if;
  insert into exams(owner_id, name, subject, exam_at, description, visibility, target_hours, daily_target_minutes)
  values (u, nm, sj, p_exam_at, ds, p_visibility, p_target_hours, p_daily_minutes) returning exams.id into new_id;
  perform app_private.apply_exam_audience(u, new_id, p_visibility, p_groups);
  perform app_private.award(u, 'exam-first');
  return new_id;
end $$;

create function public.update_exam(p_id uuid, p_name text, p_subject text, p_exam_at timestamptz, p_description text, p_visibility text, p_groups uuid[],
  p_target_hours int default null, p_daily_minutes int default null) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
  nm text := app_private.clean_text(p_name, 80, true, 'Exam name'); sj text := app_private.clean_text(p_subject, 40, true, 'Subject'); ds text := app_private.clean_text(p_description, 500, false, 'Description');
begin
  if p_exam_at is null or p_exam_at > now() + interval '5 years' then raise exception 'Invalid exam date'; end if;
  if p_visibility not in ('private', 'friends', 'groups') then raise exception 'Unknown visibility'; end if;
  update exams set name = nm, subject = sj, exam_at = p_exam_at, description = ds, visibility = p_visibility, target_hours = p_target_hours, daily_target_minutes = p_daily_minutes, updated_at = now()
   where id = p_id and owner_id = u;
  if not found then raise exception 'Exam not found'; end if;
  perform app_private.apply_exam_audience(u, p_id, p_visibility, p_groups);
end $$;

create function public.set_exam_progress(p_id uuid, p_progress int) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_progress is null or p_progress < 0 or p_progress > 100 then raise exception 'Progress must be between 0 and 100'; end if;
  update exams set prep_progress = p_progress, updated_at = now() where id = p_id and owner_id = app_private.uid();
  if not found then raise exception 'Exam not found'; end if;
end $$;
create function public.archive_exam(p_id uuid, p_archived boolean) returns void language plpgsql security definer set search_path = public as $$
begin update exams set archived = p_archived, updated_at = now() where id = p_id and owner_id = app_private.uid(); if not found then raise exception 'Exam not found'; end if; end $$;
create function public.delete_exam(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin delete from exams where id = p_id and owner_id = app_private.uid(); if not found then raise exception 'Exam not found'; end if; end $$;

-- Your own preparation: whether you are preparing, and your private goals. Only your own row can be written.
create function public.set_exam_participation(p_exam uuid, p_preparing boolean, p_goal_text text, p_goal_hours int, p_progress int) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); gt text := app_private.clean_text(p_goal_text, 200, false, 'Goal');
begin
  if not app_private.can_view_exam(p_exam, u) then raise exception 'Exam not found'; end if;
  if exists (select 1 from exams where id = p_exam and owner_id = u) then raise exception 'Use your exam settings for your own exam'; end if;
  if p_goal_hours is not null and p_goal_hours not between 1 and 2000 then raise exception 'Goal hours must be between 1 and 2000'; end if;
  if p_progress is null or p_progress not between 0 and 100 then raise exception 'Progress must be between 0 and 100'; end if;
  insert into exam_participants(exam_id, user_id, preparing, goal_text, goal_hours, progress) values (p_exam, u, coalesce(p_preparing, true), gt, p_goal_hours, p_progress)
  on conflict (exam_id, user_id) do update set preparing = excluded.preparing, goal_text = excluded.goal_text, goal_hours = excluded.goal_hours, progress = excluded.progress, updated_at = now();
end $$;

create function public.add_exam_checklist_item(p_exam uuid, p_text text) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); t text := app_private.clean_text(p_text, 120, true, 'Item');
begin
  if not exists (select 1 from exams where id = p_exam and owner_id = u) then raise exception 'Exam not found'; end if;
  if (select count(*) from exam_checklist_items where exam_id = p_exam) >= 20 then raise exception 'A checklist can have at most 20 items'; end if;
  insert into exam_checklist_items(exam_id, text, position) values (p_exam, t, (select count(*) from exam_checklist_items where exam_id = p_exam));
end $$;
create function public.delete_exam_checklist_item(p_item uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  delete from exam_checklist_items where id = p_item and exam_id in (select id from exams where owner_id = app_private.uid());
  if not found then raise exception 'Item not found'; end if;
end $$;
create function public.toggle_exam_checklist(p_item uuid, p_done boolean) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); ex uuid;
begin
  select exam_id into ex from exam_checklist_items where id = p_item;
  if ex is null or not app_private.can_view_exam(ex, u) then raise exception 'Item not found'; end if;
  if p_done then insert into exam_checklist_done(item_id, user_id) values (p_item, u) on conflict do nothing; else delete from exam_checklist_done where item_id = p_item and user_id = u; end if;
end $$;

create function app_private.exam_json(e exams, v uuid) returns json language plpgsql stable security definer set search_path = public as $$
declare tz text; own boolean := e.owner_id = v; mine record;
begin
  select timezone into tz from profiles where id = v;
  select * into mine from exam_participants where exam_id = e.id and user_id = v;
  return json_build_object('id', e.id, 'name', e.name, 'subject', e.subject, 'exam_at', e.exam_at, 'description', e.description, 'visibility', e.visibility, 'archived', e.archived,
    'days_left', ((e.exam_at at time zone tz)::date - (now() at time zone tz)::date), 'is_owner', own,
    'owner', (select json_build_object('id', p.id, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'badge_icon', bd.icon) from profiles p left join badge_defs bd on bd.id = p.featured_badge where p.id = e.owner_id),
    'groups', case when own then (select coalesce(json_agg(json_build_object('id', g.id, 'name', g.name)), '[]'::json) from exam_shares s join groups g on g.id = s.group_id where s.exam_id = e.id) end,
    'prep_progress', case when own then e.prep_progress end, 'target_hours', case when own then e.target_hours end, 'daily_target_minutes', case when own then e.daily_target_minutes end,
    'studied_seconds', case when own then (select coalesce(sum(extract(epoch from se.ended_at - se.started_at)), 0)::int from app_private.segment_effective se where se.user_id = e.owner_id and se.subject = e.subject and se.ended_at > e.created_at) end,
    'preparing_count', (select count(*) from exam_participants p where p.exam_id = e.id and p.preparing and app_private.can_view_exam(e.id, p.user_id)),
    'preparing', (select coalesce(json_agg(x.display_name), '[]'::json) from (select pr.display_name from exam_participants p join profiles pr on pr.id = p.user_id
                  where p.exam_id = e.id and p.preparing and app_private.can_view_exam(e.id, p.user_id) order by pr.display_name limit 8) x),
    'my', case when own then null else json_build_object('preparing', coalesce(mine.preparing, false), 'goal_text', mine.goal_text, 'goal_hours', mine.goal_hours, 'progress', coalesce(mine.progress, 0)) end,
    'checklist', (select coalesce(json_agg(json_build_object('id', i.id, 'text', i.text, 'done', exists (select 1 from exam_checklist_done d where d.item_id = i.id and d.user_id = v),
                  'done_count', (select count(*) from exam_checklist_done d where d.item_id = i.id and app_private.can_view_exam(e.id, d.user_id))) order by i.position, i.created_at), '[]'::json)
                  from exam_checklist_items i where i.exam_id = e.id));
end $$;

-- scope: 'mine' | 'shared' (others' exams visible to me via friends/groups) | 'group' (exams shared into one group)
create function public.list_exams(p_scope text, p_group uuid default null, p_archived boolean default false) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  if p_scope = 'mine' then
    return (select coalesce(json_agg(app_private.exam_json(e, u) order by e.exam_at), '[]'::json) from exams e where e.owner_id = u and e.archived = coalesce(p_archived, false));
  elsif p_scope = 'shared' then
    return (select coalesce(json_agg(app_private.exam_json(e, u) order by e.exam_at), '[]'::json) from exams e where e.owner_id <> u and app_private.can_view_exam(e.id, u) and e.exam_at > now() - interval '7 days');
  elsif p_scope = 'group' then
    if not exists (select 1 from group_members where group_id = p_group and user_id = u) then raise exception 'You are not a member of this group'; end if;
    return (select coalesce(json_agg(app_private.exam_json(e, u) order by e.exam_at), '[]'::json) from exams e join exam_shares s on s.exam_id = e.id and s.group_id = p_group
            where e.visibility = 'groups' and not e.archived and e.exam_at > now() - interval '7 days');
  end if;
  raise exception 'Unknown scope';
end $$;

-- ───────────── Shared milestones API ─────────────
create function public.share_milestone(p_badge text, p_visibility text, p_groups uuid[], p_message text) returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); ms_id uuid; msg text := app_private.clean_text(p_message, 140, false, 'Message'); groups uuid[]; r uuid; bn text; bi text;
begin
  if not exists (select 1 from user_badges where user_id = u and badge_id = p_badge) then raise exception 'You have not unlocked that badge'; end if;
  if p_visibility not in ('private', 'friends', 'groups') then raise exception 'Unknown visibility'; end if;
  groups := case when p_visibility = 'groups' then app_private.check_groups(u, p_groups) else '{}' end;
  if p_visibility = 'groups' and cardinality(groups) = 0 then raise exception 'Choose at least one group to share with'; end if;
  insert into shared_milestones(user_id, badge_id, visibility, message) values (u, p_badge, p_visibility, msg)
  on conflict (user_id, badge_id) do update set visibility = excluded.visibility, message = excluded.message returning shared_milestones.id into ms_id;
  delete from shared_milestone_groups where milestone_id = ms_id and group_id <> all (groups);
  insert into shared_milestone_groups(milestone_id, group_id) select ms_id, g from unnest(groups) g on conflict do nothing;
  select name, icon into bn, bi from badge_defs where id = p_badge;
  for r in select distinct a from app_private.audience(u, p_visibility, groups) a loop
    perform app_private.notify(r, 'milestone', (select display_name from profiles where id = u) || ' reached a milestone', bi || ' ' || bn, '/groups', 'ms:' || ms_id || ':' || r);
  end loop;
  if p_visibility <> 'private' then perform app_private.award(u, 'shared-first'); end if;
  return ms_id;
end $$;
create function public.unshare_milestone(p_badge text) returns void language plpgsql security definer set search_path = public as $$
begin delete from shared_milestones where user_id = app_private.uid() and badge_id = p_badge; end $$;
create function public.my_shared_milestones() returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  return (select coalesce(json_agg(json_build_object('badge_id', s.badge_id, 'visibility', s.visibility, 'message', s.message,
    'groups', (select coalesce(json_agg(g.group_id), '[]'::json) from shared_milestone_groups g where g.milestone_id = s.id))), '[]'::json) from shared_milestones s where s.user_id = u);
end $$;

create function app_private.feed_item(s shared_milestones, v uuid) returns json language sql stable security definer set search_path = public as $$
  select json_build_object('id', s.id, 'user_id', s.user_id, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'message', s.message, 'created_at', s.created_at,
    'badge', json_build_object('id', d.id, 'name', d.name, 'icon', d.icon, 'description', d.description),
    'reactions', (select coalesce(json_agg(json_build_object('emoji', x.emoji, 'count', x.c, 'mine', x.mine)), '[]'::json) from (
        select r.emoji, count(*) as c, bool_or(r.user_id = v) as mine from milestone_reactions r where r.milestone_id = s.id group by r.emoji) x))
  from profiles p, badge_defs d where p.id = s.user_id and d.id = s.badge_id
$$;
create function public.group_feed(p_group uuid, p_limit int default 30) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  if not exists (select 1 from group_members where group_id = p_group and user_id = u) then raise exception 'You are not a member of this group'; end if;
  return (select coalesce(json_agg(app_private.feed_item(s, u) order by s.created_at desc), '[]'::json) from (
    select m.* from shared_milestones m join shared_milestone_groups g on g.milestone_id = m.id and g.group_id = p_group
    where m.visibility = 'groups' order by m.created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) s);
end $$;
create function public.friends_feed(p_limit int default 30) returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  return (select coalesce(json_agg(app_private.feed_item(s, u) order by s.created_at desc), '[]'::json) from (
    select m.* from shared_milestones m where m.visibility = 'friends' and (m.user_id = u or app_private.are_friends(u, m.user_id)) order by m.created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 100)) s);
end $$;
create function public.react_milestone(p_id uuid, p_emoji text, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); owner uuid;
begin
  if not app_private.can_view_milestone(p_id, u) then raise exception 'Milestone not available'; end if;
  if p_emoji not in ('🎉', '🔥', '👏', '💪', '❤️') then raise exception 'Unknown reaction'; end if;
  if p_on then
    insert into milestone_reactions(milestone_id, user_id, emoji) values (p_id, u, p_emoji) on conflict do nothing;
    if found then
      select user_id into owner from shared_milestones where id = p_id;
      if owner <> u then perform app_private.notify(owner, 'reaction', (select display_name from profiles where id = u) || ' reacted ' || p_emoji, 'to your shared milestone', '/groups', 'react:' || p_id || ':' || u || ':' || p_emoji); end if;
    end if;
  else delete from milestone_reactions where milestone_id = p_id and user_id = u and emoji = p_emoji; end if;
end $$;

-- ───────────── Exam reminders (generated when notifications are opened/polled) ─────────────
create or replace function app_private.generate_notifications(u uuid) returns void language plpgsql security definer set search_path = public as $$
declare tz text; ws date; t int; e record; left_s numeric; k text; d int;
begin
  select timezone into tz from profiles where id = u;
  ws := date_trunc('week', ((now() at time zone tz)::date)::timestamp)::date - 7;
  select coalesce(sum(seconds), 0) into t from app_private.daily_study where user_id = u and day >= ws and day < ws + 7;
  if t >= 60 then perform app_private.notify(u, 'recap', 'Your weekly recap is ready', round(t / 3600.0, 1) || ' hours studied last week', '/recap', 'recap:' || ws); end if;
  for e in select x.id, x.name, x.subject, x.exam_at from exams x
           where not x.archived and x.exam_at > now() and x.exam_at <= now() + interval '7 days'
             and (x.owner_id = u or exists (select 1 from exam_participants p where p.exam_id = x.id and p.user_id = u and p.preparing)) and app_private.can_view_exam(x.id, u) loop
    left_s := extract(epoch from e.exam_at - now());
    k := case when left_s <= 3 * 3600 then '3h' when left_s <= 86400 then '1d' else '7d' end;
    d := ((e.exam_at at time zone tz)::date - (now() at time zone tz)::date);
    perform app_private.notify(u, 'exam_reminder', case k when '3h' then 'Exam in under 3 hours: ' when '1d' then 'Exam within 24 hours: ' else 'Exam in ' || d || ' days: ' end || e.name,
      e.subject || ' · ' || to_char(e.exam_at at time zone tz, 'Dy DD Mon HH24:MI'), '/exams', 'exam:' || e.id || ':' || k);
  end loop;
end $$;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.shared_milestones, public.milestone_reactions;
  end if;
end $$;

revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;

-- Lock in ppl — exam hardening: readable validation errors for study targets, case-insensitive subject matching for exam progress.
-- Idempotent (create or replace); signatures are unchanged so existing grants are preserved.

-- Targets are validated here so callers get a clear message instead of a raw CHECK-constraint error.
create function app_private.check_exam_targets(p_hours int, p_minutes int) returns void language plpgsql immutable as $$
begin
  if p_hours is not null and p_hours not between 1 and 2000 then raise exception 'Study target must be between 1 and 2000 hours'; end if;
  if p_minutes is not null and p_minutes not between 5 and 1440 then raise exception 'Daily target must be between 5 and 1440 minutes'; end if;
end $$;

create or replace function public.create_exam(p_name text, p_subject text, p_exam_at timestamptz, p_description text, p_visibility text, p_groups uuid[],
  p_target_hours int default null, p_daily_minutes int default null) returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); new_id uuid;
  nm text := app_private.clean_text(p_name, 80, true, 'Exam name'); sj text := app_private.clean_text(p_subject, 40, true, 'Subject'); ds text := app_private.clean_text(p_description, 500, false, 'Description');
begin
  perform app_private.check_exam_targets(p_target_hours, p_daily_minutes);
  if p_exam_at is null or p_exam_at <= now() then raise exception 'The exam date must be in the future'; end if;
  if p_exam_at > now() + interval '5 years' then raise exception 'That date is too far away'; end if;
  if p_visibility not in ('private', 'friends', 'groups') then raise exception 'Unknown visibility'; end if;
  if (select count(*) from exams where owner_id = u and not archived) >= 30 then raise exception 'You can have at most 30 active exams'; end if;
  insert into exams(owner_id, name, subject, exam_at, description, visibility, target_hours, daily_target_minutes)
  values (u, nm, sj, p_exam_at, ds, p_visibility, p_target_hours, p_daily_minutes) returning exams.id into new_id;
  perform app_private.apply_exam_audience(u, new_id, p_visibility, p_groups);
  perform app_private.award(u, 'exam-first');
  return new_id;
end $$;

create or replace function public.update_exam(p_id uuid, p_name text, p_subject text, p_exam_at timestamptz, p_description text, p_visibility text, p_groups uuid[],
  p_target_hours int default null, p_daily_minutes int default null) returns void language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid();
  nm text := app_private.clean_text(p_name, 80, true, 'Exam name'); sj text := app_private.clean_text(p_subject, 40, true, 'Subject'); ds text := app_private.clean_text(p_description, 500, false, 'Description');
begin
  perform app_private.check_exam_targets(p_target_hours, p_daily_minutes);
  if p_exam_at is null or p_exam_at > now() + interval '5 years' then raise exception 'Invalid exam date'; end if;
  if p_visibility not in ('private', 'friends', 'groups') then raise exception 'Unknown visibility'; end if;
  update exams set name = nm, subject = sj, exam_at = p_exam_at, description = ds, visibility = p_visibility, target_hours = p_target_hours, daily_target_minutes = p_daily_minutes, updated_at = now()
   where id = p_id and owner_id = u;
  if not found then raise exception 'Exam not found'; end if;
  perform app_private.apply_exam_audience(u, p_id, p_visibility, p_groups);
end $$;

-- Subject matching for the owner's private study-progress bar is case-insensitive ("physics" == "Physics").
create or replace function app_private.exam_json(e exams, v uuid) returns json language plpgsql stable security definer set search_path = public as $$
declare tz text; own boolean := e.owner_id = v; mine record;
begin
  select timezone into tz from profiles where id = v;
  select * into mine from exam_participants where exam_id = e.id and user_id = v;
  return json_build_object('id', e.id, 'name', e.name, 'subject', e.subject, 'exam_at', e.exam_at, 'description', e.description, 'visibility', e.visibility, 'archived', e.archived,
    'days_left', ((e.exam_at at time zone tz)::date - (now() at time zone tz)::date), 'is_owner', own,
    'owner', (select json_build_object('id', p.id, 'display_name', p.display_name, 'avatar_url', p.avatar_url, 'badge_icon', bd.icon) from profiles p left join badge_defs bd on bd.id = p.featured_badge where p.id = e.owner_id),
    'groups', case when own then (select coalesce(json_agg(json_build_object('id', g.id, 'name', g.name)), '[]'::json) from exam_shares s join groups g on g.id = s.group_id where s.exam_id = e.id) end,
    'prep_progress', case when own then e.prep_progress end, 'target_hours', case when own then e.target_hours end, 'daily_target_minutes', case when own then e.daily_target_minutes end,
    'studied_seconds', case when own then (select coalesce(sum(extract(epoch from se.ended_at - se.started_at)), 0)::int from app_private.segment_effective se where se.user_id = e.owner_id and lower(se.subject) = lower(e.subject) and se.ended_at > e.created_at) end,
    'preparing_count', (select count(*) from exam_participants p where p.exam_id = e.id and p.preparing and app_private.can_view_exam(e.id, p.user_id)),
    'preparing', (select coalesce(json_agg(x.display_name), '[]'::json) from (select pr.display_name from exam_participants p join profiles pr on pr.id = p.user_id
                  where p.exam_id = e.id and p.preparing and app_private.can_view_exam(e.id, p.user_id) order by pr.display_name limit 8) x),
    'my', case when own then null else json_build_object('preparing', coalesce(mine.preparing, false), 'goal_text', mine.goal_text, 'goal_hours', mine.goal_hours, 'progress', coalesce(mine.progress, 0)) end,
    'checklist', (select coalesce(json_agg(json_build_object('id', i.id, 'text', i.text, 'done', exists (select 1 from exam_checklist_done d where d.item_id = i.id and d.user_id = v),
                  'done_count', (select count(*) from exam_checklist_done d where d.item_id = i.id and app_private.can_view_exam(e.id, d.user_id))) order by i.position, i.created_at), '[]'::json)
                  from exam_checklist_items i where i.exam_id = e.id));
end $$;

revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;

-- Lock in ppl — planner: the student's time plan (syllabus, hours, rules) + links from timer sessions to plan chapters + plan tiers.
-- The plan document uses the same shape as the StudyCard local planner's timeplan.json, so a student can import/export it.
-- Study time is still only ever credited by session_segments; plan_links merely tag a session with the plan item it was for.

-- ───────────── Plan document (one per user) ─────────────
create table public.time_plans (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  doc jsonb not null check (jsonb_typeof(doc) = 'object'),
  version int not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.time_plans enable row level security;
create policy time_plans_own on public.time_plans for select to authenticated using (user_id = auth.uid());

create function public.my_time_plan() returns json language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid(); r time_plans;
begin
  select * into r from time_plans where user_id = u;
  if not found then return null; end if;
  return json_build_object('doc', r.doc, 'version', r.version, 'updated_at', r.updated_at);
end $$;

-- Optimistic concurrency: p_expected is the version the client loaded (0 / null = "I expect no plan yet").
create function public.save_time_plan(p_doc jsonb, p_expected int default null) returns int
language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); cur int; nv int;
begin
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' then raise exception 'Plan must be a JSON object'; end if;
  if octet_length(p_doc::text) > 1500000 then raise exception 'Plan is too large (max about 1.5 MB)'; end if;
  select version into cur from time_plans where user_id = u for update;
  if cur is null then
    if coalesce(p_expected, 0) <> 0 then raise exception 'Your plan changed on another device. Reload and try again.'; end if;
    insert into time_plans(user_id, doc, version) values (u, p_doc, 1); return 1;
  end if;
  if p_expected is distinct from cur then raise exception 'Your plan changed on another device. Reload and try again.'; end if;
  nv := cur + 1;
  update time_plans set doc = p_doc, version = nv, updated_at = now() where user_id = u;
  return nv;
end $$;

-- ───────────── Session ↔ plan item links ─────────────
create table public.plan_links (
  session_id uuid primary key references public.study_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject_id text not null check (char_length(subject_id) between 1 and 64),
  chapter_id text check (chapter_id is null or char_length(chapter_id) <= 64),
  subtopic_id text check (subtopic_id is null or char_length(subtopic_id) <= 64),
  kind text not null default 'learn' check (kind in ('learn', 'revision', 'practice')),
  subject text not null,          -- labels the timer used; only segments with these exact labels are credited to the plan item
  topic text,
  created_at timestamptz not null default now()
);
create index plan_links_user_idx on public.plan_links(user_id);
alter table public.plan_links enable row level security;
create policy plan_links_own on public.plan_links for select to authenticated using (user_id = auth.uid());

create function app_private.link_plan(p_session uuid, p_subject_id text, p_chapter_id text, p_subtopic_id text, p_kind text, p_subject text, p_topic text)
returns void language plpgsql as $$
declare u uuid := app_private.uid();
begin
  if nullif(btrim(p_subject_id), '') is null then raise exception 'Plan subject is required'; end if;
  if char_length(p_subject_id) > 64 or char_length(coalesce(p_chapter_id, '')) > 64 or char_length(coalesce(p_subtopic_id, '')) > 64 then raise exception 'Plan id is too long'; end if;
  insert into plan_links(session_id, user_id, subject_id, chapter_id, subtopic_id, kind, subject, topic)
  values (p_session, u, btrim(p_subject_id), nullif(btrim(p_chapter_id), ''), nullif(btrim(p_subtopic_id), ''), coalesce(p_kind, 'learn'), btrim(p_subject), nullif(btrim(p_topic), ''));
end $$;

-- Start a timer for a plan item. Same validation/modes as start_session; additionally tags the new session.
create function public.start_plan_session(p_subject_id text, p_chapter_id text, p_subtopic_id text, p_kind text,
  p_subject text, p_topic text, p_activity text, p_mode text default 'stopwatch', p_minutes int default null, p_pomo jsonb default null)
returns json language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); res json; sid uuid;
begin
  if p_kind not in ('learn', 'revision', 'practice') then raise exception 'Unknown plan block type'; end if;
  res := public.start_session(p_subject, p_topic, p_activity, 'From your plan', null, p_mode, p_minutes, p_pomo);
  select id into sid from study_sessions where user_id = u and status <> 'finished';
  perform app_private.link_plan(sid, p_subject_id, p_chapter_id, p_subtopic_id, p_kind, p_subject, p_topic);
  return res;
end $$;

-- Log a plan item you already did (same rules as a manual record: ≥1 min, ≤16 h, not in the future, no overlaps).
create function public.log_plan_session(p_subject_id text, p_chapter_id text, p_subtopic_id text, p_kind text,
  p_subject text, p_topic text, p_activity text, p_start timestamptz, p_end timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if p_kind not in ('learn', 'revision', 'practice') then raise exception 'Unknown plan block type'; end if;
  sid := public.add_manual_session(p_subject, p_topic, p_activity, 'From your plan', p_start, p_end);
  perform app_private.link_plan(sid, p_subject_id, p_chapter_id, p_subtopic_id, p_kind, p_subject, p_topic);
  return sid;
end $$;

-- Tracked study time per plan item per local day (user's timezone; a segment counts on the day it started).
create function public.plan_tracked(p_from date, p_to date)
returns table(day date, subject_id text, chapter_id text, subtopic_id text, kind text, seconds int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid(); tz text := (select timezone from profiles where id = u);
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 800 then raise exception 'Invalid date range'; end if;
  return query
    select (e.started_at at time zone tz)::date, l.subject_id, l.chapter_id, l.subtopic_id, l.kind,
           sum(extract(epoch from e.ended_at - e.started_at))::int
      from app_private.segment_effective e
      join plan_links l on l.session_id = e.session_id and l.user_id = u
     where e.user_id = u and e.subject = l.subject and coalesce(e.topic, '') = coalesce(l.topic, '')
       and (e.started_at at time zone tz)::date between p_from and p_to
     group by 1, 2, 3, 4, 5 order by 1;
end $$;

-- ───────────── Plan tiers (free / premium). Clients cannot write this table: set it from the Supabase dashboard or a payment webhook later. ─────────────
create table public.user_entitlements (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'premium')),
  valid_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.user_entitlements enable row level security;
create policy user_entitlements_own on public.user_entitlements for select to authenticated using (user_id = auth.uid());

create function public.my_plan() returns text language plpgsql stable security definer set search_path = public as $$
declare u uuid := app_private.uid();
begin
  return coalesce((select case when plan = 'premium' and (valid_until is null or valid_until > now()) then 'premium' else 'free' end
                     from user_entitlements where user_id = u), 'free');
end $$;

-- ───────────── Privileges (same pattern as 0003/0008) ─────────────
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;

-- ===== 0010_library.sql =====
-- Lock in ppl — study library, all stored on the server: flashcard decks (+ review state), question banks + test attempts (premium),
-- and the notes vault (Markdown in Postgres, PDFs/images in a private Storage bucket). Same pattern as the rest of the app:
-- clients can only SELECT their own rows; every write goes through a validating SECURITY DEFINER function.

create function app_private.is_premium(u uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select plan = 'premium' and (valid_until is null or valid_until > now()) from user_entitlements where user_id = u), false) $$;
create function app_private.require_premium() returns void language plpgsql security definer set search_path = public as $$
begin if not app_private.is_premium(app_private.uid()) then raise exception 'This is a premium feature'; end if; end $$;

-- ───────────── Flashcards ─────────────
create table public.decks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  subject text not null default '' check (char_length(subject) <= 40),
  header jsonb not null default '{}',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (user_id, name)
);
create table public.cards (
  id uuid primary key default gen_random_uuid(),
  deck_id uuid not null references public.decks(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  card_id text not null check (char_length(card_id) between 1 and 64),     -- the id inside the .ndjson file, so re-imports update in place
  q text not null check (char_length(q) between 1 and 6000), a text not null check (char_length(a) between 1 and 6000),
  topic text not null default '' check (char_length(topic) <= 80), chapter text not null default '' check (char_length(chapter) <= 80),
  image_q text check (image_q is null or char_length(image_q) <= 500), image_a text check (image_a is null or char_length(image_a) <= 500),
  interval int not null default 1 check (interval between 1 and 3650), reps int not null default 0 check (reps between 0 and 100000),
  ease numeric(3, 2) not null default 2.5 check (ease between 1.3 and 2.5), last_review date,
  unique (deck_id, card_id)
);
create index cards_deck_idx on public.cards(deck_id);
create index cards_user_idx on public.cards(user_id);
alter table public.decks enable row level security; alter table public.cards enable row level security;
create policy decks_own on public.decks for select to authenticated using (user_id = auth.uid());
create policy cards_own on public.cards for select to authenticated using (user_id = auth.uid());

-- Import (or merge into) a deck from a parsed .ndjson/.json file. Free for everyone. Send big decks in batches of ≤ 5000; pass p_deck for batches 2+.
create function public.import_deck(p_name text, p_subject text, p_header jsonb, p_cards jsonb, p_deck uuid default null) returns json
language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); did uuid; n int; total int;
begin
  if jsonb_typeof(p_cards) <> 'array' then raise exception 'Cards must be a list'; end if;
  if jsonb_array_length(p_cards) > 5000 then raise exception 'Send at most 5000 cards at a time'; end if;
  if p_deck is not null then
    select id into did from decks where id = p_deck and user_id = u; if did is null then raise exception 'Deck not found'; end if;
  else
    if nullif(btrim(p_name), '') is null or char_length(btrim(p_name)) > 80 then raise exception 'Deck name must be 1 to 80 characters'; end if;
    if char_length(coalesce(p_subject, '')) > 40 then raise exception 'Subject is too long'; end if;
    if octet_length(coalesce(p_header, '{}'::jsonb)::text) > 4000 then raise exception 'Deck header is too large'; end if;
    select id into did from decks where user_id = u and name = btrim(p_name);
    if did is null then
      if (select count(*) from decks where user_id = u) >= 60 then raise exception 'You can have at most 60 decks'; end if;
      insert into decks(user_id, name, subject, header) values (u, btrim(p_name), coalesce(btrim(p_subject), ''), coalesce(p_header, '{}'::jsonb)) returning id into did;
    end if;
  end if;
  insert into cards(deck_id, user_id, card_id, q, a, topic, chapter, image_q, image_a, interval, reps, ease, last_review)
  select did, u, left(x.id, 64), left(x.q, 6000), left(x.a, 6000), left(coalesce(x.topic, ''), 80), left(coalesce(x.chapter, ''), 80), left(x.image_q, 500), left(x.image_a, 500),
         least(3650, greatest(1, coalesce(x.interval, 1))), least(100000, greatest(0, coalesce(x.reps, 0))), least(2.5, greatest(1.3, coalesce(x.ease, 2.5))), x.last_review
    from jsonb_to_recordset(p_cards) as x(id text, q text, a text, topic text, chapter text, image_q text, image_a text, "interval" int, reps int, ease numeric, last_review date)
   where nullif(btrim(x.id), '') is not null and nullif(btrim(x.q), '') is not null and nullif(btrim(x.a), '') is not null
  on conflict (deck_id, card_id) do update set q = excluded.q, a = excluded.a, topic = excluded.topic, chapter = excluded.chapter, image_q = excluded.image_q, image_a = excluded.image_a,
    interval = excluded.interval, reps = excluded.reps, ease = excluded.ease, last_review = excluded.last_review;
  get diagnostics n = row_count;
  select count(*) into total from cards where user_id = u; if total > 100000 then raise exception 'You can store at most 100,000 cards'; end if;
  update decks set updated_at = now() where id = did;
  return json_build_object('deck_id', did, 'imported', n);
end $$;

create function public.delete_deck(p_deck uuid) returns void language plpgsql security definer set search_path = public as $$
begin delete from decks where id = p_deck and user_id = app_private.uid(); if not found then raise exception 'Deck not found'; end if; end $$;

-- A review result. The client computes the next state with the shared spaced-repetition rules; the server clamps it and pins the date to the student's own today.
create function public.save_card_review(p_card uuid, p_interval int, p_reps int, p_ease numeric, p_last date) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); today date := (now() at time zone (select timezone from profiles where id = u))::date;
begin
  if p_last is null or p_last not between today - 1 and today + 1 then raise exception 'Review date is out of range'; end if;
  update cards set interval = least(3650, greatest(1, p_interval)), reps = least(100000, greatest(0, p_reps)), ease = least(2.5, greatest(1.3, p_ease)), last_review = p_last where id = p_card and user_id = u;
  if not found then raise exception 'Card not found'; end if;
end $$;

-- Premium: write your own decks and cards.
create function public.create_deck(p_name text, p_subject text default '') returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); did uuid;
begin
  perform app_private.require_premium();
  if nullif(btrim(p_name), '') is null or char_length(btrim(p_name)) > 80 then raise exception 'Deck name must be 1 to 80 characters'; end if;
  if (select count(*) from decks where user_id = u) >= 60 then raise exception 'You can have at most 60 decks'; end if;
  begin insert into decks(user_id, name, subject, header) values (u, btrim(p_name), left(coalesce(btrim(p_subject), ''), 40), '{}') returning id into did;
  exception when unique_violation then raise exception 'You already have a deck with that name'; end;
  return did;
end $$;
create function public.add_card(p_deck uuid, p_q text, p_a text, p_topic text default '', p_chapter text default '') returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); cid uuid;
begin
  perform app_private.require_premium();
  if not exists (select 1 from decks where id = p_deck and user_id = u) then raise exception 'Deck not found'; end if;
  if nullif(btrim(p_q), '') is null or nullif(btrim(p_a), '') is null then raise exception 'Both sides need some text'; end if;
  if char_length(p_q) > 6000 or char_length(p_a) > 6000 then raise exception 'Card text is too long'; end if;
  if (select count(*) from cards where user_id = u) >= 100000 then raise exception 'You can store at most 100,000 cards'; end if;
  insert into cards(deck_id, user_id, card_id, q, a, topic, chapter) values (p_deck, u, 'fc_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10), btrim(p_q), btrim(p_a), left(coalesce(btrim(p_topic), ''), 80), left(coalesce(btrim(p_chapter), ''), 80)) returning id into cid;
  update decks set updated_at = now() where id = p_deck; return cid;
end $$;
create function public.delete_card(p_card uuid) returns void language plpgsql security definer set search_path = public as $$
begin perform app_private.require_premium(); delete from cards where id = p_card and user_id = app_private.uid(); if not found then raise exception 'Card not found'; end if; end $$;

-- Per-topic and per-chapter recall, for the planner's targeting.
create function public.flash_topic_stats() returns table(kind text, name text, n int, reviewed int, avg_ease numeric, decks text[])
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid();
begin
  return query
    select 'topic'::text, coalesce(nullif(c.topic, ''), '(general)'), count(*)::int, count(c.last_review)::int, round(avg(c.ease) filter (where c.last_review is not null), 2), array_agg(distinct d.name)
      from cards c join decks d on d.id = c.deck_id where c.user_id = u group by 2
    union all
    select 'chapter'::text, c.chapter, count(*)::int, count(c.last_review)::int, round(avg(c.ease) filter (where c.last_review is not null), 2), array_agg(distinct d.name)
      from cards c join decks d on d.id = c.deck_id where c.user_id = u and c.chapter <> '' group by 2;
end $$;


-- Deck list with live counts (due = scheduled for today or earlier, in the student's own timezone).
create function public.deck_summary() returns table(id uuid, name text, subject text, header jsonb, total int, fresh int, due int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid(); today date := (now() at time zone (select timezone from profiles where id = u))::date;
begin
  return query select d.id, d.name, d.subject, d.header, count(c.id)::int, (count(c.id) filter (where c.last_review is null))::int,
                      (count(c.id) filter (where c.last_review is not null and c.last_review + c.interval <= today))::int
                 from decks d left join cards c on c.deck_id = d.id where d.user_id = u group by d.id order by d.name;
end $$;

-- Cards to review now: everything due (up to 3000) plus up to 500 new cards, optionally for one deck and/or topic.
create function public.review_cards(p_deck uuid default null, p_topic text default null) returns table(id uuid, deck_id uuid, card_id text, q text, a text, topic text, chapter text, image_q text, image_a text, "interval" int, reps int, ease numeric, last_review date)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare u uuid := app_private.uid(); today date := (now() at time zone (select timezone from profiles where id = u))::date;
begin
  return query
  (select c.id, c.deck_id, c.card_id, c.q, c.a, c.topic, c.chapter, c.image_q, c.image_a, c.interval, c.reps, c.ease, c.last_review from cards c
    where c.user_id = u and c.last_review is not null and c.last_review + c.interval <= today and (p_deck is null or c.deck_id = p_deck) and (p_topic is null or coalesce(nullif(c.topic, ''), '(general)') = p_topic)
    order by c.last_review + c.interval limit 3000)
  union all
  (select c.id, c.deck_id, c.card_id, c.q, c.a, c.topic, c.chapter, c.image_q, c.image_a, c.interval, c.reps, c.ease, c.last_review from cards c
    where c.user_id = u and c.last_review is null and (p_deck is null or c.deck_id = p_deck) and (p_topic is null or coalesce(nullif(c.topic, ''), '(general)') = p_topic)
    order by c.deck_id, c.card_id limit 500);
end $$;

-- ───────────── Question banks, tests, attempts (premium) ─────────────
create table public.banks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80), subject text not null default '' check (char_length(subject) <= 40),
  header jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (user_id, name)
);
create table public.questions (
  id uuid primary key default gen_random_uuid(),
  bank_id uuid not null references public.banks(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  qid text not null check (char_length(qid) between 1 and 64),
  q text not null check (char_length(q) between 1 and 6000),
  type text not null check (type in ('mcq', 'multi', 'numeric')),
  options jsonb not null default '[]' check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) <= 10),
  answer jsonb not null,
  topic text not null default '' check (char_length(topic) <= 80), chapter text not null default '' check (char_length(chapter) <= 80),
  year int check (year is null or year between 1900 and 2100), source text not null default '' check (char_length(source) <= 80),
  marks numeric(6, 2) not null default 4 check (marks between 0 and 100), neg numeric(6, 2) not null default -1 check (neg between -100 and 0),
  solution text not null default '' check (char_length(solution) <= 6000), difficulty text not null default '' check (char_length(difficulty) <= 40),
  unique (bank_id, qid)
);
create index questions_bank_idx on public.questions(bank_id);
create table public.test_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  bank_id uuid references public.banks(id) on delete set null, bank_name text not null default '',
  name text not null check (char_length(name) between 1 and 120), taken_on date not null, duration_sec int not null check (duration_sec between 0 and 86400),
  score numeric(8, 2) not null, max_score numeric(8, 2) not null check (max_score >= 0),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 300), created_at timestamptz not null default now()
);
create index test_attempts_user_idx on public.test_attempts(user_id, taken_on desc);
alter table public.banks enable row level security; alter table public.questions enable row level security; alter table public.test_attempts enable row level security;
create policy banks_own on public.banks for select to authenticated using (user_id = auth.uid());
create policy questions_own on public.questions for select to authenticated using (user_id = auth.uid());
create policy test_attempts_own on public.test_attempts for select to authenticated using (user_id = auth.uid());

create function app_private.valid_answer(t text, a jsonb, n int) returns boolean language sql immutable as $$
  select case when t = 'numeric' then jsonb_typeof(a) = 'number'
              else jsonb_typeof(a) = 'array' and jsonb_array_length(a) between 1 and n
                   and not exists (select 1 from jsonb_array_elements(a) e where jsonb_typeof(e) <> 'number' or (e #>> '{}')::numeric < 0 or (e #>> '{}')::numeric >= n or (e #>> '{}')::numeric <> floor((e #>> '{}')::numeric)) end $$;

create function public.import_bank(p_name text, p_subject text, p_header jsonb, p_questions jsonb, p_bank uuid default null) returns json
language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); bid uuid; r record; n int := 0; total int;
begin
  perform app_private.require_premium();
  if jsonb_typeof(p_questions) <> 'array' then raise exception 'Questions must be a list'; end if;
  if jsonb_array_length(p_questions) > 2000 then raise exception 'Send at most 2000 questions at a time'; end if;
  if p_bank is not null then select id into bid from banks where id = p_bank and user_id = u; if bid is null then raise exception 'Bank not found'; end if;
  else
    if nullif(btrim(p_name), '') is null or char_length(btrim(p_name)) > 80 then raise exception 'Bank name must be 1 to 80 characters'; end if;
    if octet_length(coalesce(p_header, '{}'::jsonb)::text) > 4000 then raise exception 'Bank header is too large'; end if;
    select id into bid from banks where user_id = u and name = btrim(p_name);
    if bid is null then
      if (select count(*) from banks where user_id = u) >= 40 then raise exception 'You can have at most 40 question banks'; end if;
      insert into banks(user_id, name, subject, header) values (u, btrim(p_name), left(coalesce(btrim(p_subject), ''), 40), coalesce(p_header, '{}'::jsonb)) returning id into bid;
    end if;
  end if;
  for r in select * from jsonb_to_recordset(p_questions) as x(id text, q text, type text, options jsonb, answer jsonb, topic text, chapter text, year int, source text, marks numeric, neg numeric, solution text, difficulty text) loop
    continue when nullif(btrim(r.id), '') is null or nullif(btrim(r.q), '') is null or r.type not in ('mcq', 'multi', 'numeric');
    continue when not app_private.valid_answer(r.type, r.answer, coalesce(jsonb_array_length(r.options), 0));
    insert into questions(bank_id, user_id, qid, q, type, options, answer, topic, chapter, year, source, marks, neg, solution, difficulty)
    values (bid, u, left(r.id, 64), left(r.q, 6000), r.type, coalesce(r.options, '[]'), r.answer, left(coalesce(r.topic, ''), 80), left(coalesce(r.chapter, ''), 80),
            case when r.year between 1900 and 2100 then r.year end, left(coalesce(r.source, ''), 80), least(100, greatest(0, coalesce(r.marks, 4))), least(0, greatest(-100, coalesce(r.neg, -1))), left(coalesce(r.solution, ''), 6000), left(coalesce(r.difficulty, ''), 40))
    on conflict (bank_id, qid) do update set q = excluded.q, type = excluded.type, options = excluded.options, answer = excluded.answer, topic = excluded.topic, chapter = excluded.chapter,
      year = excluded.year, source = excluded.source, marks = excluded.marks, neg = excluded.neg, solution = excluded.solution, difficulty = excluded.difficulty;
    n := n + 1;
  end loop;
  select count(*) into total from questions where user_id = u; if total > 50000 then raise exception 'You can store at most 50,000 questions'; end if;
  update banks set updated_at = now() where id = bid;
  return json_build_object('bank_id', bid, 'imported', n);
end $$;

create function public.delete_bank(p_bank uuid) returns void language plpgsql security definer set search_path = public as $$
begin delete from banks where id = p_bank and user_id = app_private.uid(); if not found then raise exception 'Bank not found'; end if; end $$;

create function public.save_attempt(p_bank uuid, p_name text, p_duration int, p_items jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); bn text := ''; s numeric; m numeric; aid uuid; today date := (now() at time zone (select timezone from profiles where id = u))::date;
begin
  perform app_private.require_premium();
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 300 then raise exception 'A test has 1 to 300 questions'; end if;
  if nullif(btrim(p_name), '') is null or char_length(p_name) > 120 then raise exception 'Test name must be 1 to 120 characters'; end if;
  if p_bank is not null then select name into bn from banks where id = p_bank and user_id = u; if not found then raise exception 'Bank not found'; end if; end if;
  if exists (select 1 from jsonb_array_elements(p_items) e where jsonb_typeof(e->'marks') <> 'number' or jsonb_typeof(e->'max') <> 'number') then raise exception 'Each result needs marks and max'; end if;
  select coalesce(sum((e->>'marks')::numeric), 0), coalesce(sum((e->>'max')::numeric), 0) into s, m from jsonb_array_elements(p_items) e;
  insert into test_attempts(user_id, bank_id, bank_name, name, taken_on, duration_sec, score, max_score, items)
  values (u, p_bank, bn, btrim(p_name), today, least(86400, greatest(0, p_duration)), s, m, p_items) returning id into aid;
  return aid;
end $$;

-- ───────────── Notes vault ─────────────
create table public.note_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  path text not null check (char_length(path) between 1 and 400 and path !~ '(^|/)\.\.?(/|$)' and path !~ '^/'),
  name text not null check (char_length(name) between 1 and 200),
  kind text not null check (kind in ('md', 'txt', 'pdf', 'img')),
  size int not null check (size between 0 and 26214400), mtime timestamptz,
  text_content text check (text_content is null or char_length(text_content) <= 1000000),
  storage_path text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (user_id, path)
);
create index note_files_user_idx on public.note_files(user_id);
alter table public.note_files enable row level security;
create policy note_files_own on public.note_files for select to authenticated using (user_id = auth.uid());

-- Markdown / text notes, in batches of ≤ 200.
create function public.upsert_notes(p_files jsonb) returns int language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); n int;
begin
  if jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) > 200 then raise exception 'Send at most 200 notes at a time'; end if;
  insert into note_files(user_id, path, name, kind, size, mtime, text_content)
  select u, x.path, x.name, x.kind, least(26214400, greatest(0, coalesce(x.size, 0))), x.mtime, x.text
    from jsonb_to_recordset(p_files) as x(path text, name text, kind text, size int, mtime timestamptz, text text)
   where x.kind in ('md', 'txt') and x.text is not null and char_length(x.text) <= 1000000 and char_length(x.path) between 1 and 400 and x.path !~ '(^|/)\.\.?(/|$)' and x.path !~ '^/' and char_length(x.name) between 1 and 200
  on conflict (user_id, path) do update set name = excluded.name, kind = excluded.kind, size = excluded.size, mtime = excluded.mtime, text_content = excluded.text_content, storage_path = null, updated_at = now();
  get diagnostics n = row_count;
  if (select count(*) from note_files where user_id = u) > 6000 then raise exception 'Your vault is limited to 6000 files'; end if;
  return n;
end $$;

-- PDFs and images: record the file first (returns where to upload it), then the browser uploads to Storage.
create function public.register_note_file(p_path text, p_name text, p_kind text, p_size int, p_mtime timestamptz) returns text
language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); sp text; used bigint; old int;
begin
  if p_kind not in ('pdf', 'img') then raise exception 'Only PDFs and images are stored as files'; end if;
  if p_size is null or p_size < 0 or p_size > 26214400 then raise exception 'Files can be up to 25 MB'; end if;
  if p_path is null or char_length(p_path) not between 1 and 400 or p_path ~ '(^|/)\.\.?(/|$)' or p_path ~ '^/' then raise exception 'Invalid file path'; end if;
  if p_name is null or char_length(p_name) not between 1 and 200 then raise exception 'Invalid file name'; end if;
  select coalesce(sum(size), 0) into used from note_files where user_id = u and path <> p_path;
  if used + p_size > 157286400 then raise exception 'Your vault is full (150 MB of files). Remove some files first'; end if;
  if (select count(*) from note_files where user_id = u and path <> p_path) >= 6000 then raise exception 'Your vault is limited to 6000 files'; end if;
  sp := u::text || '/' || replace(gen_random_uuid()::text, '-', '');
  insert into note_files(user_id, path, name, kind, size, mtime, text_content, storage_path) values (u, p_path, p_name, p_kind, p_size, p_mtime, null, sp)
  on conflict (user_id, path) do update set name = excluded.name, kind = excluded.kind, size = excluded.size, mtime = excluded.mtime, text_content = null, storage_path = excluded.storage_path, updated_at = now();
  return sp;
end $$;

-- Removes notes (all, or those whose path is listed) and returns the Storage objects the browser should delete.
create function public.delete_notes(p_paths text[] default null) returns text[] language plpgsql security definer set search_path = public as $$
declare u uuid := app_private.uid(); sp text[];
begin
  with d as (delete from note_files where user_id = u and (p_paths is null or path = any(p_paths)) returning storage_path)
  select coalesce(array_agg(storage_path) filter (where storage_path is not null), '{}') into sp from d;
  return sp;
end $$;

-- Private Storage bucket: each student can only touch objects under their own user-id folder. (Skipped where Supabase Storage isn't present, e.g. the test database.)
do $$ begin
  if to_regnamespace('storage') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('notes', 'notes', false, 26214400, array['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp'])
    on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
    drop policy if exists notes_read on storage.objects; drop policy if exists notes_insert on storage.objects; drop policy if exists notes_update on storage.objects; drop policy if exists notes_delete on storage.objects;
    create policy notes_read on storage.objects for select to authenticated using (bucket_id = 'notes' and (storage.foldername(name))[1] = auth.uid()::text);
    create policy notes_insert on storage.objects for insert to authenticated with check (bucket_id = 'notes' and (storage.foldername(name))[1] = auth.uid()::text);
    create policy notes_update on storage.objects for update to authenticated using (bucket_id = 'notes' and (storage.foldername(name))[1] = auth.uid()::text);
    create policy notes_delete on storage.objects for delete to authenticated using (bucket_id = 'notes' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
end $$;

-- ───────────── Privileges (same pattern as 0003/0008/0009) ─────────────
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;
