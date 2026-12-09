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
