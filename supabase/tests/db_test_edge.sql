-- Edge-case + privacy hardening checks for the v5 features (exams, shared milestones, notifications, badges).
-- Runs after db_test.sql in the same scratch database; creates its own users.
\set G 'a0a0a0a0-0000-0000-0000-0000000000a1'
\set H 'a0a0a0a0-0000-0000-0000-0000000000a2'
\set I 'a0a0a0a0-0000-0000-0000-0000000000a3'
insert into auth.users(id, email, raw_user_meta_data) values (:'G', 'gina@x.com', '{}'), (:'H', 'hugo@x.com', '{}'), (:'I', 'ivy@x.com', '{}');
select t.as_user(:'G'); select public.update_profile('Gina', null, 'Asia/Kolkata', 60);
select t.as_user(:'H'); select public.update_profile('Hugo', null, 'Asia/Kolkata', 60);
select t.as_user(:'I'); select public.update_profile('Ivy', null, 'Asia/Kolkata', 60);
select t.befriend(:'G', :'H');

-- ═══════ Unfriending revokes access immediately ═══════
select t.as_user(:'G');
select public.create_exam('Friends only', 'Maths', now() + interval '10 days', null, 'friends', '{}') as fx \gset
select t.as_user(:'H');
select t.assert(json_array_length(public.list_exams('shared')) = 1, 'edge: a friend sees a friends-only exam');
select public.set_exam_participation(:'fx', true, 'my goal', 5, 10);
select t.as_user(:'G'); select public.remove_friend(:'H');
select t.as_user(:'H');
select t.assert(json_array_length(public.list_exams('shared')) = 0, 'edge: unfriending hides the exam at once');
select t.fails($$select public.set_exam_participation('$$ || :'fx' || $$', true, 'x', 1, 1)$$, 'Exam not found');
select t.fails($$select public.toggle_exam_checklist(gen_random_uuid(), true)$$, 'Item not found');
select t.as_user(:'G');
select t.assert((public.list_exams('mine')->0->>'preparing_count')::int = 0, 'edge: a former friend no longer counts as preparing');
select t.befriend(:'G', :'H');

-- ═══════ Friend milestone feed + reactions respect unfriending ═══════
select t.as_user(:'G');
select public.add_manual_session('Maths', null, 'Theory', null, now() - interval '12 hours', now() - interval '1 hour');
select public.my_badges();
select public.share_milestone('hours-10', 'friends', '{}', 'ten hours!') as fms \gset
select t.as_user(:'H');
select t.assert(json_array_length(public.friends_feed()) = 1, 'edge: a friend sees the friends-only milestone');
select public.react_milestone(:'fms', '🔥', true);
select t.as_user(:'I');
select t.assert(json_array_length(public.friends_feed()) = 0, 'edge: a stranger sees no friends feed');
select t.fails($$select public.react_milestone('$$ || :'fms' || $$', '🎉', true)$$, 'not available');
select t.as_user(:'G'); select public.remove_friend(:'H');
select t.as_user(:'H');
select t.assert(json_array_length(public.friends_feed()) = 0, 'edge: unfriending removes the milestone from the feed');
select t.fails($$select public.react_milestone('$$ || :'fms' || $$', '🎉', true)$$, 'not available');
select t.as_user(:'G'); select t.befriend(:'G', :'H');

-- ═══════ A friends-only share can be withdrawn by switching to private ═══════
select public.share_milestone('hours-10', 'private', '{}', null);
select t.as_user(:'H'); select t.assert(json_array_length(public.friends_feed()) = 0, 'edge: switching to private withdraws the milestone');
select t.as_user(:'G'); select public.unshare_milestone('hours-10');
select t.assert(json_array_length(public.my_shared_milestones()) = 0, 'edge: unshare removes the record');

-- ═══════ Clients can never write the v5 tables or call private helpers ═══════
select t.as_user(:'G');
do $$
declare tb text; n int := 0;
begin
  set local role authenticated;
  foreach tb in array array['notifications','badge_defs','user_badges','room_achievements','exams','exam_shares','exam_participants','exam_checklist_items','exam_checklist_done','shared_milestones','shared_milestone_groups','milestone_reactions'] loop
    begin execute format('delete from public.%I', tb); raise exception 'delete allowed on %', tb;
    exception when insufficient_privilege then n := n + 1; end;
    begin execute format('update public.%I set ctid = ctid', tb); raise exception 'update allowed on %', tb;
    exception when insufficient_privilege then n := n + 1; when others then if sqlerrm like '%allowed on%' then raise; end if; n := n + 1; end;
  end loop;
  reset role;
  if n <> 24 then raise exception 'ASSERT FAILED: expected 24 blocked writes, got %', n; end if;
  raise notice 'ok - privacy: authenticated clients cannot delete/update any v5 table directly';
end $$;
select t.fails($$set local role authenticated; select app_private.notify(auth.uid(), 'badge', 'Fake', 'fake', null, null)$$, 'permission denied');
select t.fails($$set local role authenticated; select app_private.award(auth.uid(), 'hours-1000')$$, 'permission denied');
select t.fails($$set local role authenticated; select app_private.evaluate_badges(auth.uid())$$, 'permission denied');
select t.fails($$set local role authenticated; select app_private.can_view_exam(gen_random_uuid(), auth.uid())$$, 'permission denied');
reset role;
do $$ begin
  set local role anon;
  begin perform public.list_exams('mine'); raise exception 'anon could call list_exams'; exception when insufficient_privilege then null; end;
  begin perform public.weekly_recap(0); raise exception 'anon could call weekly_recap'; exception when insufficient_privilege then null; end;
  begin perform public.my_notifications(5); raise exception 'anon could call my_notifications'; exception when insufficient_privilege then null; end;
  reset role; raise notice 'ok - privacy: anonymous callers cannot reach any v5 function';
end $$;

-- ═══════ Input validation gives readable errors, never raw constraint text ═══════
select t.as_user(:'G');
select t.fails($$select public.create_exam('E', 'Maths', now() + interval '2 days', null, 'private', '{}', 0, null)$$, 'Study target');
select t.fails($$select public.create_exam('E', 'Maths', now() + interval '2 days', null, 'private', '{}', 5000, null)$$, 'Study target');
select t.fails($$select public.create_exam('E', 'Maths', now() + interval '2 days', null, 'private', '{}', null, 1)$$, 'Daily target');
select t.fails($$select public.create_exam('E', 'Maths', now() + interval '6 years', null, 'private', '{}')$$, 'too far');
select t.fails($$select public.create_exam(repeat('x', 81), 'Maths', now() + interval '2 days', null, 'private', '{}')$$, 'Exam name');
select t.fails($$select public.create_exam('E', 'Maths', null, null, 'private', '{}')$$, 'future');

-- ═══════ Ownership, archive and limits ═══════
select public.create_exam('Own', 'Maths', now() + interval '3 days', null, 'friends', '{}') as ox \gset
select t.as_user(:'H');
select t.fails($$select public.update_exam('$$ || :'ox' || $$', 'Hacked', 'Maths', now() + interval '3 days', null, 'private', '{}')$$, 'Exam not found');
select t.fails($$select public.set_exam_progress('$$ || :'ox' || $$', 50)$$, 'Exam not found');
select t.fails($$select public.archive_exam('$$ || :'ox' || $$', true)$$, 'Exam not found');
select t.fails($$select public.delete_exam('$$ || :'ox' || $$')$$, 'Exam not found');
select t.fails($$select public.add_exam_checklist_item('$$ || :'ox' || $$', 'sneaky')$$, 'Exam not found');
select t.as_user(:'G');
select public.archive_exam(:'ox', true);
select t.as_user(:'H'); select t.assert((select count(*) from json_array_elements(public.list_exams('shared')) x where x->>'id' = :'ox') = 0, 'edge: archived exams vanish for friends');
select t.fails($$select public.set_exam_participation('$$ || :'ox' || $$', true, null, null, 0)$$, 'Exam not found');
select t.as_user(:'G');
do $$ declare i int; begin for i in 1..21 loop perform public.add_exam_checklist_item((select id from exams where name = 'Friends only' and owner_id = auth.uid()), 'item ' || i); end loop; exception when others then
  if sqlerrm not like '%at most 20 items%' then raise; end if; raise notice 'ok - rejected: checklist capped at 20 items'; end $$;
do $$ declare i int; begin for i in 1..31 loop perform public.create_exam('Bulk ' || i, 'Maths', now() + interval '20 days', null, 'private', '{}'); end loop; exception when others then
  if sqlerrm not like '%at most 30%' then raise; end if; raise notice 'ok - rejected: at most 30 active exams'; end $$;

-- ═══════ Exam study progress ignores subject capitalisation ═══════
select t.as_user(:'I');
select public.create_exam('Case test', 'physics', now() + interval '9 days', null, 'private', '{}', 10, null) as cx \gset
select t.assert((select (x->>'studied_seconds')::int from json_array_elements(public.list_exams('mine')) x where x->>'id' = :'cx') = 0, 'edge: study before the exam was added is not counted');
-- a record made after the exam was added, logged under the picklist spelling "Physics"
update exams set created_at = now() - interval '3 hours' where id = :'cx';
select public.add_manual_session('Physics', null, 'Theory', null, now() - interval '2 hours', now() - interval '1 hour');
select t.assert((select (x->>'studied_seconds')::int from json_array_elements(public.list_exams('mine')) x where x->>'id' = :'cx') = 3600, 'edge: exam progress matches the subject regardless of capitalisation');
select t.assert((select (x->>'studied_seconds') is null from json_array_elements(public.list_exams('mine')) x where x->>'id' = :'cx') = false, 'edge: owner sees study progress');
