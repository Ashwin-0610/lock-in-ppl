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
