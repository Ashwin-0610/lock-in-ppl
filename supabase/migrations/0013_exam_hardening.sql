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
