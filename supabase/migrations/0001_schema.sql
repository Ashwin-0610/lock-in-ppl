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
