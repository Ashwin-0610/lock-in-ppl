\set A 'aaaaaaaa-0000-0000-0000-000000000001'
\set B 'bbbbbbbb-0000-0000-0000-000000000002'
\set C 'cccccccc-0000-0000-0000-000000000003'
\set D 'dddddddd-0000-0000-0000-000000000004'
insert into auth.users(id, email, raw_user_meta_data) values
  (:'A', 'alice@x.com', '{"full_name":"Alice"}'), (:'B', 'bob@x.com', '{}'), (:'C', 'cara@x.com', '{}'), (:'D', 'dan@x.com', '{}');
select t.assert((select display_name from profiles where id = :'A') = 'Alice', 'profile auto-created from signup metadata');
select t.assert((select display_name from profiles where id = :'B') = 'bob', 'profile display name falls back to email prefix');
update profiles set created_at = now() - interval '40 days' where id = :'A';

-- ── Profile ──
select t.as_user(:'A');
select public.update_profile('Alice', null, 'Asia/Kolkata', 60);
select t.assert((select timezone from profiles where id = :'A') = 'Asia/Kolkata', 'profile timezone updated');
select t.fails($$select public.update_profile('Alice', null, 'Mars/Olympus', 60)$$, 'Unknown timezone');
select t.fails($$select public.update_profile('Alice', null, 'UTC', 2)$$, 'Daily goal');
select t.fails($$select public.update_profile('Alice', 'http://x', 'UTC', 60)$$, 'https');
select t.fails($$select public.update_profile('  ', null, 'UTC', 60)$$, 'Display name is required');
select public.sync_timezone('Europe/Paris');
select t.assert((select timezone from profiles where id = :'A') = 'Asia/Kolkata', 'auto timezone sync does not override a manual choice');

-- ── Timer: start / pause / resume / switch / finish ──
select public.start_session('Physics', 'Kinematics', 'Numericals', null);
select t.fails($$select public.start_session('Maths', null, 'Theory', null)$$, 'already have a running session');
select t.assert((public.get_active_session()->>'status') = 'active', 'timer active');
select pg_sleep(2);
select public.pause_session();
select pg_sleep(2);
select t.assert((public.get_active_session()->>'elapsed_seconds')::int between 2 and 3, 'paused time is excluded (elapsed ~2s after 2s run + 2s pause)');
select t.fails($$select public.pause_session()$$, 'No running session');
select public.resume_session();
select t.fails($$select public.resume_session()$$, 'No paused session');
select pg_sleep(1);
select public.switch_session('Chemistry', 'Organic', 'Revision', 'alkenes');
select pg_sleep(1);
select t.assert(json_array_length(public.get_active_session()->'segments') = 3, 'activity switching stores separate segments');
select t.assert((public.get_active_session()->>'subject') = 'Chemistry', 'current activity switched');
select public.finish_session();
select t.assert(public.get_active_session() is null, 'no active session after finish');
select t.assert((select sum(extract(epoch from ended_at - started_at)) from session_segments where user_id = :'A') between 4 and 5.5, 'finished total ~4s');
select t.assert((select count(*) from session_segments where user_id = :'A' and ended_at is null) = 0, 'no open segments remain');
select t.assert((select 'Chemistry' = any (custom_subjects) from profiles where id = :'A') is not true, 'default subjects are not stored as custom');
select public.start_session('Astronomy', null, 'Stargazing', null);
select t.assert((select 'Astronomy' = any (custom_subjects) from profiles where id = :'A'), 'custom subject remembered');
select t.fails($$select public.add_manual_session('Physics', null, 'Theory', null, now() - interval '10 minutes', now())$$, 'overlaps');
select public.discard_session();
select t.assert(public.get_active_session() is null, 'discard removes unfinished session');
select t.assert((select count(*) from study_sessions where user_id = :'A' and status <> 'finished') = 0, 'discard leaves no unfinished rows');
select t.fails($$select public.finish_session()$$, 'No session in progress');

-- ── Manual records, validation, overlap, midnight split ──
select public.add_manual_session('Mathematics', 'Calculus', 'Past papers', null,
  ((date_trunc('day', now() at time zone 'Asia/Kolkata') - interval '1 day' + interval '10 hours') at time zone 'Asia/Kolkata'),
  ((date_trunc('day', now() at time zone 'Asia/Kolkata') - interval '1 day' + interval '11 hours 30 minutes') at time zone 'Asia/Kolkata'));
select t.fails($$select public.add_manual_session('Mathematics', null, 'Theory', null,
  ((date_trunc('day', now() at time zone 'Asia/Kolkata') - interval '1 day' + interval '10 hours 30 minutes') at time zone 'Asia/Kolkata'),
  ((date_trunc('day', now() at time zone 'Asia/Kolkata') - interval '1 day' + interval '11 hours') at time zone 'Asia/Kolkata'))$$, 'overlaps');
select t.fails($$select public.add_manual_session('Physics', null, 'Theory', null, now() + interval '1 hour', now() + interval '2 hours')$$, 'future');
select t.fails($$select public.add_manual_session('Physics', null, 'Theory', null, now() - interval '20 hours', now() - interval '1 hour')$$, '16 hours');
select t.fails($$select public.add_manual_session('Physics', null, 'Theory', null, now() - interval '1 hour', now() - interval '2 hours')$$, 'after start');
select t.fails($$select public.add_manual_session('', null, 'Theory', null, now() - interval '2 hours', now() - interval '1 hour')$$, 'Subject is required');
select t.fails($$select public.add_manual_session('Physics', null, 'Theory', null, now() - interval '2 hours', now() - interval '2 hours' + interval '20 seconds')$$, '1 minute');
-- crosses local (IST) midnight: 23:30 three days ago → 00:30 two days ago
select public.add_manual_session('Computer Science', 'Graphs', 'Programming', null,
  ((date_trunc('day', now() at time zone 'Asia/Kolkata') - interval '3 days' + interval '23 hours 30 minutes') at time zone 'Asia/Kolkata'),
  ((date_trunc('day', now() at time zone 'Asia/Kolkata') - interval '2 days' + interval '30 minutes') at time zone 'Asia/Kolkata'));
select t.assert((select seconds from public.my_daily_totals(5) where day = (now() at time zone 'Asia/Kolkata')::date - 3) = 1800, 'midnight-crossing record: 30 min on day -3');
select t.assert((select seconds from public.my_daily_totals(5) where day = (now() at time zone 'Asia/Kolkata')::date - 2) = 1800, 'midnight-crossing record: 30 min on day -2');
select t.assert((select seconds from public.my_daily_totals(5) where day = (now() at time zone 'Asia/Kolkata')::date - 1) = 5400, 'yesterday total 90 min');
-- edit + delete update statistics
select public.edit_segment((select id from session_segments where user_id = :'A' and subject = 'Mathematics'), 'Mathematics', 'Calculus', 'Past papers', null,
  ((date_trunc('day', now() at time zone 'Asia/Kolkata') - interval '1 day' + interval '10 hours') at time zone 'Asia/Kolkata'),
  ((date_trunc('day', now() at time zone 'Asia/Kolkata') - interval '1 day' + interval '11 hours') at time zone 'Asia/Kolkata'));
select t.assert((select seconds from public.my_daily_totals(5) where day = (now() at time zone 'Asia/Kolkata')::date - 1) = 3600, 'edit updates daily statistics');
select public.add_manual_session('Physics', null, 'Theory', null, now() - interval '5 days', now() - interval '5 days' + interval '1 hour');
select public.delete_segment((select id from session_segments where user_id = :'A' and subject = 'Physics' and is_manual));
select t.assert((select count(*) from session_segments where user_id = :'A' and is_manual and subject = 'Physics') = 0, 'delete removes the record');
select t.assert((select count(*) from study_sessions where user_id = :'A' and kind = 'manual' and subject = 'Physics') = 0, 'delete removes the empty session');
select t.assert((select count(*) from public.my_breakdown(now() - interval '30 days', now()) where kind = 'subject') >= 3, 'subject breakdown available');
select t.assert((public.my_summary()->>'total_seconds')::int > 0, 'summary available');

-- ── Consistency (A: -1 day 60m (goal met), -2 day 30m, -3 day 30m; goal 60m; window 30 days) ──
select t.assert((select score from public.leaderboard_consistency(null) where user_id = :'A') = 7, 'consistency score = 100 × 4 pts ÷ 60 = 7');
select t.assert((select streak from public.leaderboard_consistency(null) where user_id = :'A') = 3, 'streak = 3 days');
select t.assert((select goals_met from public.leaderboard_consistency(null) where user_id = :'A') = 1, 'goals met = 1');

-- ── Friends & leaderboards ──
select t.assert((select count(*) from profiles where short_id ~ '^LP-[A-HJKMNP-Z2-9]{8}$') = 4, 'friends: every profile has a short ID');
select t.as_user(:'B');
select t.assert((public.send_friend_request((select short_id from profiles where id = :'A'))->>'status') = 'sent', 'request: sent by ID');
select t.assert((public.send_friend_request(lower((select short_id from profiles where id = :'A')))->>'status') = 'already_sent', 'request: duplicate is idempotent (case-insensitive)');
select t.assert((public.search_user((select short_id from profiles where id = :'A'))->>'state') = 'sent', 'search: shows the pending request');
select t.assert(json_array_length(public.my_friend_requests()->'outgoing') = 1, 'request: listed as outgoing');
select t.fails($$select public.send_friend_request((select short_id from profiles where id = 'bbbbbbbb-0000-0000-0000-000000000002'))$$, 'yourself');
select t.fails($$select public.send_friend_request('LP-NOPE0000')$$, 'No one found');
select t.assert(public.search_user('LP-NOPE0000') is null, 'search: unknown ID returns nothing');
select t.as_user(:'A');
select t.assert(public.friend_request_count() = 1 and json_array_length(public.my_friend_requests()->'incoming') = 1, 'request: recipient sees it as incoming');
select t.as_user(:'C');
select t.fails($$select public.respond_friend_request((select id from friend_requests limit 1), true)$$, 'Request not found');
select t.as_user(:'A');
select public.respond_friend_request((select id from friend_requests where from_user = 'bbbbbbbb-0000-0000-0000-000000000002'), true);
select t.assert((select count(*) from friendships) = 1, 'request: accepting creates exactly one friendship');
select t.assert((select count(*) from friend_requests) = 0, 'request: accepted request is removed');
select t.assert((public.send_friend_request((select short_id from profiles where id = :'B'))->>'status') = 'already_friends', 'request: already friends');
-- reject, then 7-day cooldown
select t.as_user(:'D'); select public.send_friend_request((select short_id from profiles where id = :'A'));
select t.as_user(:'A'); select public.respond_friend_request((select id from friend_requests where from_user = 'dddddddd-0000-0000-0000-000000000004'), false);
select t.assert((select count(*) from friendships) = 1, 'request: rejecting creates no friendship');
select t.as_user(:'D'); select t.fails($$select public.send_friend_request((select short_id from profiles where id = 'aaaaaaaa-0000-0000-0000-000000000001'))$$, 'not accepting');
-- both asked each other → auto-accept
insert into auth.users(id, email) values ('eeeeeeee-0000-0000-0000-000000000005', 'eve@x.com');
select public.send_friend_request((select short_id from profiles where id = 'eeeeeeee-0000-0000-0000-000000000005'));
select t.as_user('eeeeeeee-0000-0000-0000-000000000005'); select t.assert((public.send_friend_request((select short_id from profiles where id = 'dddddddd-0000-0000-0000-000000000004'))->>'status') = 'accepted', 'request: mutual requests become a friendship');
select t.assert((select count(*) from friendships) = 2, 'request: friendship from mutual requests');
select t.as_user(:'D'); select public.remove_friend('eeeeeeee-0000-0000-0000-000000000005');
select t.assert((select count(*) from friendships) = 1, 'friends: removed again (D has no friends for later tests)');
select t.as_user(:'B');
select public.update_profile('bob', null, (select name from pg_timezone_names where name !~ '^(posix|right|Etc)' and extract(hour from now() at time zone name) between 8 and 20 limit 1), 120);  -- local midday, so the test is not time-of-day dependent
select public.add_manual_session('Physics', null, 'Theory', null, now() - interval '210 minutes', now() - interval '30 minutes');  -- 3h, above default goal
select t.assert((select rank from public.leaderboard_hours(null, 'alltime') where user_id = :'B') = 1, 'B ranks 1st all-time (3h)');
select t.assert((select rank from public.leaderboard_hours(null, 'alltime') where user_id = :'A') = 2, 'A ranks 2nd all-time');
select t.assert((select seconds from public.leaderboard_hours(null, 'weekly') where user_id = :'B') between 10500 and 10800, 'weekly seconds counted (unless run in the first 2.5h of a UTC Monday)');
select t.assert((select score from public.leaderboard_consistency(null) where user_id = :'B') = 100, 'B consistency 100 (studied + goal met today)');
select public.edit_segment((select id from session_segments where user_id = :'B'), 'Physics', null, 'Theory', null, now() - interval '210 minutes', now() - interval '180 minutes');
select t.assert((select rank from public.leaderboard_hours(null, 'alltime') where user_id = :'A') = 1, 'edit re-ranks leaderboard (A now 1st)');
select t.assert((select score from public.leaderboard_consistency(null) where user_id = :'B') = 50, 'B consistency 50 after edit (studied, goal not met)');
select t.assert((select count(*) from public.leaderboard_hours(null, 'daily')) = 2, 'daily board lists me + friends');
select t.fails($$select * from public.leaderboard_hours(null, 'monthly')$$, 'Unknown period');
select t.as_user(:'C');
select t.assert((select count(*) from public.leaderboard_hours(null, 'alltime')) = 1, 'unrelated user sees only themselves on the friends board');
select t.assert((select count(*) from public.my_friends()) = 0, 'unrelated user has no friends');

-- ── Groups ──
select t.as_user(:'A');
select public.create_group('Study squad') as gid \gset
select invite_code as gcode from groups where id = :'gid' \gset
select t.as_user(:'B');
select public.join_group(:'gcode');
select t.as_user(:'C');
select t.fails($$select public.join_group('bad')$$, 'not valid');
select t.fails($$select * from public.leaderboard_hours('$$ || :'gid' || $$', 'alltime')$$, 'not a member');
select t.fails($$select public.delete_group('$$ || :'gid' || $$')$$, 'Only the owner');
select public.join_group(:'gcode');
select t.assert((select count(*) from public.leaderboard_hours(:'gid', 'weekly')) = 3, 'group board lists all 3 members');
select t.assert((select count(*) from public.leaderboard_consistency(:'gid')) = 3, 'group consistency board lists all members');
select public.leave_group(:'gid');
select t.as_user(:'A');
select t.fails($$select public.leave_group('$$ || :'gid' || $$')$$, 'Owners cannot leave');
select public.rotate_group_invite(:'gid') as newcode \gset
select t.as_user(:'C');
select t.fails($$select public.join_group('$$ || :'gcode' || $$')$$, 'not valid');
select t.as_user(:'A');
select t.assert((select json_array_length(public.my_groups()) = 1), 'my_groups lists the group');
select public.delete_group(:'gid');
select t.assert((select count(*) from groups) = 0, 'owner deleted the group');

-- ── Rooms: shared timer + individual timers ──
select t.as_user(:'A');
with r as (select public.create_room('Night owls') j) select j->>'id' as rid, j->>'invite_code' as rcode from r \gset
select t.as_user(:'B');
select public.join_room(:'rcode');
select t.as_user(:'C');
select t.fails($$select public.room_state('$$ || :'rid' || $$')$$, 'Room not found');
select t.fails($$select public.start_session('Physics', null, 'Theory', null, '$$ || :'rid' || $$')$$, 'not in an active room');
select pg_sleep(3);
select t.as_user(:'A');
select public.start_session('Physics', 'Optics', 'Theory', null, :'rid');
select t.as_user(:'B');
select public.start_session('Chemistry', 'Bonding', 'Revision', null, :'rid');
select public.pause_session();
select t.assert((select status from room_participants where room_id = :'rid' and user_id = :'B') = 'paused', 'participant status mirrors paused timer');
select t.assert((public.room_state(:'rid')->'room'->>'status') = 'active', 'pausing an individual timer does not pause the room');
select t.assert((select status from room_participants where room_id = :'rid' and user_id = :'A') = 'studying', 'other participant still studying');
select t.assert((select (p->>'credited_seconds')::int from json_array_elements(public.room_state(:'rid')->'participants') p where p->>'user_id' = :'A') <
                (select extract(epoch from now() - started_at)::int - 2 from group_rooms where id = :'rid'), 'room duration is not auto-credited to participants (A joined late)');
select t.as_user(:'C');
select public.join_room(:'rcode');
select t.assert((select (p->>'credited_seconds')::int from json_array_elements(public.room_state(:'rid')->'participants') p where p->>'user_id' = :'C') = 0, 'late joiner starts at 0 credited seconds');
select t.assert(json_array_length(public.room_state(:'rid')->'participants') = 3, 'room lists 3 participants');
select t.as_user(:'B');
select public.leave_room(:'rid');
select t.assert((select status from study_sessions where user_id = :'B' and room_id = :'rid') = 'finished', 'leaving finishes that participant''s room session');
select t.fails($$select public.room_state('$$ || :'rid' || $$')$$, 'Room not found');
select t.fails($$select public.end_room('$$ || :'rid' || $$')$$, 'Only the room owner');
select t.as_user(:'A');
select public.end_room(:'rid');
select t.assert((public.room_state(:'rid')->'room'->>'status') = 'ended', 'owner ended the room');
select t.assert(public.get_active_session() is null, 'ending the room finishes the owner''s session');
select t.assert((select count(*) from session_segments where session_id in (select id from study_sessions where room_id = :'rid') and ended_at is null) = 0, 'no open segments after room end');
select t.fails($$select public.join_room('$$ || :'rcode' || $$')$$, 'ended');
select t.assert(json_array_length(public.my_rooms()) = 1, 'my_rooms lists the ended room for past participants');
select t.fails($$select public.end_room('$$ || :'rid' || $$')$$, 'already ended');

-- ── Row Level Security & privileges ──
select t.as_user(:'D');
set role authenticated;
select t.assert((select count(*) from study_sessions) = 0, 'RLS: unrelated user sees no sessions');
select t.assert((select count(*) from session_segments) = 0, 'RLS: unrelated user sees no segments');
select t.assert((select count(*) from profiles) = 1, 'RLS: no public user directory (only own profile visible)');
select t.assert((select count(*) from group_rooms) = 0, 'RLS: unrelated user sees no rooms');
select t.assert((select count(*) from room_participants) = 0, 'RLS: unrelated user sees no participants');
select t.fails($$select public.room_state('$$ || :'rid' || $$')$$, 'Room not found');
select t.fails($$insert into study_sessions(user_id, kind, status, subject, activity) values ('$$ || :'D' || $$', 'timer', 'active', 'x', 'y')$$, 'permission denied');
select t.fails($$update profiles set display_name = 'hax' where id = auth.uid()$$, 'permission denied');
select t.fails($$delete from session_segments$$, 'permission denied');
select t.fails($$select * from app_private.daily_study$$, 'permission denied');
select t.fails($$select * from app_private.board_users(null)$$, 'permission denied');
select t.as_user(:'A');
select t.assert((select count(*) from study_sessions where user_id <> auth.uid()) = 0, 'RLS: friends cannot read each other''s sessions');
select t.assert((select count(*) from profiles) = 2, 'RLS: friends can see each other''s profiles');
reset role;
set role anon;
select t.fails($$select * from profiles$$, 'permission denied');
select t.fails($$select public.get_active_session()$$, 'permission denied');
reset role;
select t.as_user(null);
select t.fails($$select public.get_active_session()$$, 'Not authenticated');

-- ── Social: profiles ──
select t.as_user(:'C'); select public.send_friend_request((select short_id from profiles where id = :'B'));
select t.as_user(:'B'); select public.respond_friend_request((select id from friend_requests where from_user = 'cccccccc-0000-0000-0000-000000000003'), true);
select t.as_user(:'A');
select t.assert((public.user_profile(:'A')->>'relation') = 'self', 'profile: self');
select t.assert((public.user_profile(:'B')->>'relation') = 'friend', 'profile: friend');
select t.assert((public.user_profile(:'C')->>'relation') = 'friend_of_friend', 'profile: friend of a friend is visible');
select t.assert((public.user_profile(:'C')->'stats'->>'total_seconds') is not null, 'profile: friend-of-friend sees hours');
select t.assert(json_array_length(public.user_profile(:'B')->'friends') = 2, 'profile: lists the friends of a friend');
select t.fails($$select public.user_profile('dddddddd-0000-0000-0000-000000000004')$$, 'not available');
select t.as_user(:'C'); select public.set_profile_visibility('friends');
select t.as_user(:'A');
select t.fails($$select public.user_profile('cccccccc-0000-0000-0000-000000000003')$$, 'not available');
select t.as_user(:'C'); select public.set_profile_visibility('extended');
select t.fails($$select public.set_profile_visibility('public')$$, 'Unknown');

-- ── E2EE: identity keys ──
select repeat('A', 87) || '=' as "PUBA", repeat('B', 87) || '=' as "PUBB", repeat('C', 87) || '=' as "PUBC", repeat('D', 87) || '=' as "PUBD", repeat('E', 87) || '=' as "PUBC2" \gset
\set BK '{"v":1,"salt":"s","iv":"i","ct":"c","iters":600000}'
select t.as_user(:'A'); select public.set_my_keys(:'PUBA', :'BK'::jsonb);
select t.fails($$select public.set_my_keys('abc', '{}'::jsonb)$$, 'Invalid public key');
select t.as_user(:'B'); select public.set_my_keys(:'PUBB', :'BK'::jsonb);
select t.as_user(:'C'); select public.set_my_keys(:'PUBC', :'BK'::jsonb);
select t.as_user(:'D'); select public.set_my_keys(:'PUBD', :'BK'::jsonb);
select t.assert((public.my_keys()->>'public_key') = :'PUBD', 'keys: own key and wrapped backup retrievable');
select t.as_user(:'A');
select t.assert((select count(*) from public.public_keys(array[:'B']::uuid[])) = 1, 'keys: a friend''s public key is available');
select t.assert((select count(*) from public.public_keys(array[:'D']::uuid[])) = 0, 'keys: a stranger''s public key is not available');
select t.as_user(:'C'); set role authenticated;
select t.assert((select count(*) from user_keys) = 1, 'keys: RLS exposes only your own key row (incl. backup)');
reset role;

-- ── Rooms: encrypted chat, whispers, room keys ──
select t.as_user(:'A');
with r as (select public.create_room('Secure room') j) select j->>'id' as rid2, j->>'invite_code' as rcode2 from r \gset
select t.as_user(:'B'); select public.join_room(:'rcode2');
select t.as_user(:'C'); select public.join_room(:'rcode2');
select t.as_user(:'B');
select t.fails($$select public.put_room_key('$$ || :'rid2' || $$', 'bbbbbbbb-0000-0000-0000-000000000002', repeat('W', 64), 'AAAAAAAAAAAAAAAA')$$, 'created by the room owner');
select t.as_user(:'A');
select public.put_room_key(:'rid2', :'A', repeat('W', 64), 'AAAAAAAAAAAAAAAA');
select t.fails($$select public.put_room_key('$$ || :'rid2' || $$', 'dddddddd-0000-0000-0000-000000000004', repeat('W', 64), 'AAAAAAAAAAAAAAAA')$$, 'not in the room');
select t.assert(json_array_length(public.room_key_info(:'rid2')->'needs') = 2, 'room key: B and C are waiting for a key');
select public.put_room_key(:'rid2', :'B', repeat('X', 64), 'BBBBBBBBBBBBBBBB');
select t.as_user(:'C');
select t.fails($$select public.put_room_key('$$ || :'rid2' || $$', 'cccccccc-0000-0000-0000-000000000003', repeat('Y', 64), 'CCCCCCCCCCCCCCCC')$$, 'do not hold');
select t.as_user(:'B');
select public.put_room_key(:'rid2', :'C', repeat('Y', 64), 'CCCCCCCCCCCCCCCC');
select t.as_user(:'C');
select t.assert((public.room_key_info(:'rid2')->'mine'->>'from_user') = :'B', 'room key: C received a key wrapped by B');
select t.assert((select count(*) from json_object_keys(public.room_key_info(:'rid2')->'keys')) = 3, 'room key: public keys of all members available');
select t.as_user(:'D'); select t.fails($$select public.room_key_info('$$ || :'rid2' || $$')$$, 'Room not found');
select t.as_user(:'C'); select public.set_my_keys(:'PUBC2', :'BK'::jsonb);
select t.as_user(:'A');
select t.assert((select count(*) from json_array_elements(public.room_key_info(:'rid2')->'needs') n where n->>'user_id' = :'C') = 1, 'room key: a reset identity must be re-keyed by another member');

select t.as_user(:'B');
select public.send_room_message(:'rid2', 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=', 'AAAAAAAAAAAAAAAA');
select t.fails($$select public.send_room_message('$$ || :'rid2' || $$', 'not base64 !!', 'AAAAAAAAAAAAAAAA')$$, 'Invalid encrypted');
select t.fails($$select public.send_room_message('$$ || :'rid2' || $$', 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=', 'short')$$, 'Invalid encrypted');
select t.fails($$select public.send_room_message('$$ || :'rid2' || $$', 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=', 'AAAAAAAAAAAAAAAA', 'bbbbbbbb-0000-0000-0000-000000000002')$$, 'yourself');
select t.fails($$select public.send_room_message('$$ || :'rid2' || $$', 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=', 'AAAAAAAAAAAAAAAA', 'dddddddd-0000-0000-0000-000000000004')$$, 'not in this room');
select public.send_room_message(:'rid2', 'V0hJU1BFUi1DSVBIRVJURVhULTAwMDAwMDAwMDA=', 'WWWWWWWWWWWWWWWW', :'A');
select t.as_user(:'D');
select t.fails($$select public.send_room_message('$$ || :'rid2' || $$', 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=', 'AAAAAAAAAAAAAAAA')$$, 'not in an active room');
select t.as_user(:'C'); set role authenticated;
select t.assert((select count(*) from room_messages where room_id = :'rid2') = 1, 'whisper: hidden from other room members');
select t.assert((select ciphertext from room_messages where room_id = :'rid2') = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=', 'chat: stored value is ciphertext only');
select t.as_user(:'A');
select t.assert((select count(*) from room_messages where room_id = :'rid2') = 2, 'whisper: visible to the recipient');
select t.as_user(:'D');
select t.assert((select count(*) from room_messages) = 0, 'chat: non-members read nothing');
reset role;
select t.as_user(:'B');
select public.send_room_message(:'rid2', 'bS1iLWctYS1iLWctYS1iLWctYS1iLWctYS1i', 'AAAAAAAAAAAAAAAA') from generate_series(1, 6);
select t.fails($$select public.send_room_message('$$ || :'rid2' || $$', 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=', 'AAAAAAAAAAAAAAAA')$$, 'too quickly');
select public.delete_room_message((select id from room_messages where user_id = 'bbbbbbbb-0000-0000-0000-000000000002' and to_user is null limit 1));
select t.assert((select count(*) from room_messages where room_id = :'rid2' and user_id = :'B' and to_user is null) = 6, 'author deleted own message');

-- Meet link
select t.as_user(:'B'); select t.fails($$select public.set_room_meet('$$ || :'rid2' || $$', 'https://meet.google.com/abc-defg-hij')$$, 'Only the room owner');
select t.as_user(:'A');
select t.fails($$select public.set_room_meet('$$ || :'rid2' || $$', 'https://meet.google.com.evil.example/abc-defg-hij')$$, 'valid Google Meet');
select public.set_room_meet(:'rid2', 'https://meet.google.com/abc-defg-hij?authuser=0');
select t.assert((public.room_state(:'rid2')->'room'->>'meet_url') = 'https://meet.google.com/abc-defg-hij', 'meet link stored without query string');

-- Voice channel authorization
insert into realtime.messages(topic) values ('voice:' || :'rid2');
select set_config('app.topic', 'voice:' || :'rid2', false);
select t.as_user(:'B'); set role authenticated;
select t.assert((select count(*) from realtime.messages) = 1, 'voice channel readable by a room member');
select t.as_user(:'D');
select t.assert((select count(*) from realtime.messages) = 0, 'voice channel hidden from non-members');
select t.fails($$insert into realtime.messages(topic) values ('x')$$, 'row-level security');
reset role;

-- ── Direct messages (encrypted, friends only) ──
select t.as_user(:'A');
select public.send_dm(:'B', 'RE0tY2lwaGVydGV4dC1vbmx5LW5vLXBsYWludGV4dA==', 'DDDDDDDDDDDDDDDD');
select t.fails($$select public.send_dm('cccccccc-0000-0000-0000-000000000003', 'RE0tY2lwaGVydGV4dC1vbmx5LW5vLXBsYWludGV4dA==', 'DDDDDDDDDDDDDDDD')$$, 'only message friends');
select t.fails($$select public.send_dm('bbbbbbbb-0000-0000-0000-000000000002', 'plaintext hello', 'DDDDDDDDDDDDDDDD')$$, 'Invalid encrypted');
select t.as_user(:'B');
select t.assert(public.unread_dm_count() = 1, 'dm: recipient has 1 unread');
select t.assert((public.my_conversations()->0->>'last_ciphertext') is not null and (public.my_conversations()->0->>'last_body') is null, 'dm: server returns ciphertext only');
select public.mark_dm_read(:'A');
select t.assert(public.unread_dm_count() = 0, 'dm: reading clears unread');
select t.as_user(:'C'); set role authenticated;
select t.assert((select count(*) from direct_messages) = 0, 'dm: outsiders cannot read messages');
select t.fails($$insert into direct_messages(sender_id, recipient_id, body) values (auth.uid(), 'aaaaaaaa-0000-0000-0000-000000000001', 'x')$$, 'permission denied');
reset role;
select t.as_user(:'B');
select t.fails($$select public.delete_dm((select id from direct_messages limit 1))$$, 'not found');
select t.as_user(:'A');
select public.delete_dm((select id from direct_messages limit 1));
select t.as_user(:'B');
select public.send_dm(:'A', 'RE0tY2lwaGVydGV4dC1vbmx5LW5vLXBsYWludGV4dA==', 'DDDDDDDDDDDDDDDD') from generate_series(1, 10);
select t.fails($$select public.send_dm('aaaaaaaa-0000-0000-0000-000000000001', 'RE0tY2lwaGVydGV4dC1vbmx5LW5vLXBsYWludGV4dA==', 'DDDDDDDDDDDDDDDD')$$, 'too quickly');
select public.remove_friend(:'A');
select t.fails($$select public.send_dm('aaaaaaaa-0000-0000-0000-000000000001', 'RE0tY2lwaGVydGV4dC1vbmx5LW5vLXBsYWludGV4dA==', 'DDDDDDDDDDDDDDDD')$$, 'only message friends');

-- ── Timer modes, retroactive pause, statistics ──
select t.as_user(:'D');
select t.fails($$select public.start_session('Physics', null, 'Theory', null, null, 'countdown', 0)$$, 'Countdown must be');
select t.fails($$select public.start_session('Physics', null, 'Theory', null, null, 'pomodoro', null, '{"every":0}'::jsonb)$$, 'Long break interval');
select t.fails($$select public.start_session('Physics', null, 'Theory', null, null, 'turbo')$$, 'Unknown timer mode');
select public.start_session('Physics', 'Waves', 'Theory', null, null, 'countdown', 1);
select t.assert((public.get_active_session()->>'mode') = 'countdown' and (public.get_active_session()->>'phase_remaining_seconds')::int between 55 and 60, 'countdown: starts with ~1 minute remaining');
select public.pause_session();
select t.assert((public.get_active_session()->>'status') = 'paused', 'countdown: pause freezes remaining time');
select public.countdown_reset();
select t.assert((public.get_active_session()->>'phase_remaining_seconds')::int = 60, 'countdown: reset restores full duration (paused)');
select public.resume_session();
delete from session_segments where user_id = :'D' and ended_at is not null;
update study_sessions set phase_run_started = now() - interval '2 minutes' where user_id = :'D' and status = 'active';
update session_segments set started_at = now() - interval '2 minutes' where user_id = :'D' and ended_at is null;
select t.assert(public.get_active_session() is null, 'countdown: finishes by itself at zero (settled after the fact)');
select t.assert((select round(sum(extract(epoch from ended_at - started_at))) from session_segments where user_id = :'D') = 60, 'countdown: credited exactly the countdown length');
select t.assert((select count(*) from study_sessions where user_id = :'D' and status = 'finished') = 1, 'countdown: exactly one finished session (no duplicates)');

select public.start_session('Chemistry', null, 'Revision', null, null, 'pomodoro', null, '{"work":1,"short":1,"long":2,"every":2}'::jsonb);
delete from session_segments where user_id = :'D' and ended_at is not null;
update study_sessions set phase_run_started = now() - interval '61 seconds' where user_id = :'D' and status = 'active';
update session_segments set started_at = now() - interval '61 seconds' where user_id = :'D' and ended_at is null;
select t.assert((public.get_active_session()->>'phase') = 'short' and (public.get_active_session()->>'pomo_completed')::int = 1, 'pomodoro: work → short break automatically');
select t.assert((select count(*) from session_segments where session_id = (select id from study_sessions where user_id = :'D' and status <> 'finished') and ended_at is null) = 0, 'pomodoro: no segment open during a break');
select t.assert((public.get_active_session()->>'elapsed_seconds')::int = 60, 'pomodoro: only the work interval is credited');
update study_sessions set phase_run_started = now() - interval '70 seconds' where user_id = :'D' and status = 'active';
select t.assert((public.get_active_session()->>'phase') = 'work' and (public.get_active_session()->>'status') = 'active', 'pomodoro: break → next work interval automatically when present');
select t.assert((public.get_active_session()->>'elapsed_seconds')::int between 60 and 62, 'pomodoro: break time was not credited');
select public.finish_session();

select t.as_user(:'C');
select public.start_session('Maths', null, 'Exercises', null, null, 'pomodoro', null, '{"work":1,"short":1,"long":2,"every":2}'::jsonb);
update study_sessions set phase_run_started = now() - interval '1000 seconds' where user_id = :'C' and status = 'active';
update session_segments set started_at = now() - interval '1000 seconds' where user_id = :'C' and ended_at is null;
select t.assert((public.get_active_session()->>'status') = 'paused' and (public.get_active_session()->>'phase') = 'work', 'pomodoro: away at break end → next work interval waits (paused)');
select t.assert((public.get_active_session()->>'elapsed_seconds')::int = 60, 'pomodoro: away time is never credited');
select public.pomodoro_skip();
select t.assert((public.get_active_session()->>'status') = 'active', 'pomodoro: skip starts the next work interval');
update session_segments set started_at = now() - interval '30 seconds' where user_id = :'C' and ended_at is null;
select public.pause_session(10);
select t.assert((select round(extract(epoch from ended_at - started_at)) from session_segments where user_id = :'C' order by started_at desc limit 1) between 19 and 21, 'retroactive pause excludes the unconfirmed time');
select public.discard_session();

-- statistics
select t.as_user(:'A');
select t.assert((public.my_activity()->>'current_streak')::int between 3 and 4 and (public.my_activity()->>'longest_streak')::int between 3 and 4, 'stats: streaks computed from consecutive active days');
select t.assert((public.my_activity()->>'active_days')::int between 3 and 4, 'stats: active day count');
select t.assert((public.my_activity()->'best_day'->>'seconds')::int = 3600, 'stats: best day');
select (now() at time zone 'Asia/Kolkata')::date - 1 as "YDAY" \gset
select t.assert((public.my_day_breakdown(:'YDAY')->>'total_seconds')::int = 3600, 'stats: day breakdown total');
select t.assert((public.my_day_breakdown(:'YDAY')->'items'->0->>'subject') = 'Mathematics', 'stats: day breakdown subject');
select public.set_topic_done('Mathematics', 'Calculus', true);
select t.assert((public.my_day_breakdown(:'YDAY')->'items'->0->>'done')::boolean, 'stats: topic marked done');
select public.set_topic_done('Mathematics', 'Calculus', false);
select t.assert(not (public.my_day_breakdown(:'YDAY')->'items'->0->>'done')::boolean, 'stats: topic unmarked');

-- ── Profile actions ──
select t.befriend(:'A', :'B');
select t.as_user(:'A');
select t.assert((public.user_profile(:'C')->>'friend_state') = 'none' and (public.user_profile(:'C')->>'mutual_count')::int = 1, 'profile: friend-of-friend shows mutual friend count and no request yet');
select t.assert((public.send_friend_request_to(:'C')->>'status') = 'sent', 'profile: send request from a profile');
select t.assert((public.user_profile(:'C')->>'friend_state') = 'sent', 'profile: shows request sent');
select t.fails($$select public.send_friend_request_to('dddddddd-0000-0000-0000-000000000004')$$, 'not available');
select t.as_user(:'C'); select t.assert((public.user_profile(:'A')->>'friend_state') = 'received', 'profile: recipient sees an incoming request');
select t.as_user(:'A'); select public.cancel_friend_request((select id from friend_requests where from_user = 'aaaaaaaa-0000-0000-0000-000000000001'));
select t.assert((select count(*) from friend_requests where from_user = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, 'request: sender can cancel');
select public.set_bio('Studying physics 📚');
select t.assert((public.user_profile(:'A')->>'bio') = 'Studying physics 📚', 'profile: bio saved');
select t.fails($$select public.set_bio(repeat('x', 161))$$, 'at most');

-- ── Planner: plan document, plan-linked sessions, tiers ──
select t.as_user(:'D');
select t.assert(public.my_time_plan() is null, 'plan: none yet');
select t.assert(public.save_time_plan('{"version":5,"syllabuses":[]}'::jsonb, 0) = 1, 'plan: first save gets version 1');
select t.assert(public.save_time_plan('{"version":5,"syllabuses":[{"id":"syl_1"}]}'::jsonb, 1) = 2, 'plan: save bumps the version');
select t.fails($$select public.save_time_plan('{"a":1}'::jsonb, 1)$$, 'changed on another device');
select t.fails($$select public.save_time_plan('[1,2]'::jsonb, 2)$$, 'JSON object');
select t.assert((public.my_time_plan()->>'version')::int = 2 and json_array_length(public.my_time_plan()->'doc'->'syllabuses') = 1, 'plan: reads back what was saved');
select t.as_user(:'C'); select t.assert(public.my_time_plan() is null, 'plan: another user cannot see it');
select t.as_user(:'D');
select t.assert(public.my_plan() = 'free', 'tier: defaults to free');
insert into user_entitlements(user_id, plan) values (:'D', 'premium');
select t.assert(public.my_plan() = 'premium', 'tier: premium entitlement honoured');
update user_entitlements set valid_until = now() - interval '1 day' where user_id = :'D';
select t.assert(public.my_plan() = 'free', 'tier: expired premium falls back to free');
select t.fails($$select public.start_plan_session('sub_1', 'ch_1', null, 'bogus', 'Physics', 'Kinematics', 'Theory')$$, 'Unknown plan block type');
select public.start_plan_session('sub_phy', 'ch_kin', null, 'learn', 'Physics', 'Kinematics', 'Theory');
select t.assert((select count(*) from plan_links where user_id = :'D' and chapter_id = 'ch_kin') = 1, 'plan: timer session is linked to the chapter');
select t.fails($$select public.start_plan_session('sub_phy', 'ch_kin', null, 'learn', 'Physics', 'Kinematics', 'Theory')$$, 'already have a running session');
select pg_sleep(2);
select public.switch_session('Chemistry', 'Organic', 'Theory', null);
select pg_sleep(1);
select public.finish_session();
select t.assert((select sum(seconds) from public.plan_tracked(current_date - 1, current_date + 1) where chapter_id = 'ch_kin') between 2 and 3, 'plan: only the planned subject/topic segment counts for the chapter (switch excluded)');
select public.log_plan_session('sub_mat', 'ch_cal', null, 'revision', 'Mathematics', 'Calculus', 'Revision', now() - interval '3 hours', now() - interval '2 hours');
select t.assert((select seconds from public.plan_tracked(current_date - 1, current_date + 1) where chapter_id = 'ch_cal' and kind = 'revision') = 3600, 'plan: logged block credits an hour to its chapter');
select t.fails($$select public.log_plan_session('sub_mat', 'ch_cal', null, 'learn', 'Mathematics', 'Calculus', 'Theory', now() - interval '2 hours 30 minutes', now() - interval '2 hours')$$, 'overlaps');
select t.fails($$select public.plan_tracked(current_date, current_date - 1)$$, 'Invalid date range');
select t.as_user(:'C'); select t.assert((select count(*) from public.plan_tracked(current_date - 1, current_date + 1)) = 0, 'plan: tracked time is private to its owner');
set role authenticated;
select t.fails($$insert into public.time_plans(user_id, doc) values ('cccccccc-0000-0000-0000-000000000003', '{}')$$, 'permission denied');
select t.fails($$update public.user_entitlements set plan = 'premium'$$, 'permission denied');
select t.fails($$insert into public.plan_links(session_id, user_id, subject_id, subject) values (gen_random_uuid(), 'cccccccc-0000-0000-0000-000000000003', 'x', 'x')$$, 'permission denied');
reset role;

-- ───── library (0010) ─────
select t.as_user(:'C');
select t.assert((public.import_deck('Phys', 'Physics', '{"latex":true}', '[{"id":"c1","q":"F=?","a":"ma","topic":"Dynamics","chapter":"Laws","interval":4,"reps":2,"ease":2.1,"last_review":"2020-01-01"},{"id":"c2","q":"v=?","a":"u+at","topic":"Kinematics"},{"id":"","q":"x","a":"y"}]'))->>'imported' = '2', 'lib: deck import skips invalid cards');
select t.assert((select count(*) from cards where user_id = :'C') = 2, 'lib: cards stored server-side');
select public.import_deck('Phys', 'Physics', '{}', '[{"id":"c1","q":"F = ?","a":"ma","topic":"Dynamics","interval":4,"reps":2,"ease":2.1,"last_review":"2020-01-01"}]');
select t.assert((select count(*) from cards where user_id = :'C') = 2 and (select q from cards where card_id = 'c1' and user_id = :'C') = 'F = ?', 'lib: re-import updates in place');
select t.assert((select count(*) from public.flash_topic_stats() where kind = 'topic') = 2, 'lib: topic stats');
select t.assert((select due from public.deck_summary() where name = 'Phys') = 1 and (select fresh from public.deck_summary() where name = 'Phys') = 1, 'lib: deck summary counts due and new');
select t.assert((select count(*) from public.review_cards(null, 'Dynamics')) = 1 and (select count(*) from public.review_cards()) = 2, 'lib: review queue = due + new, filterable by topic');
select public.save_card_review((select id from cards where card_id = 'c2' and user_id = :'C'), 4, 1, 2.6, current_date);
select t.assert((select ease from cards where card_id = 'c2' and user_id = :'C') = 2.5, 'lib: review ease clamped');
select t.fails($$select public.save_card_review((select id from cards where card_id = 'c2' limit 1), 4, 1, 2.0, date '2001-01-01')$$, 'out of range');
select t.fails($$select public.create_deck('Mine')$$, 'premium');
select t.fails($$select public.import_bank('B', '', '{}', '[]')$$, 'premium');
select t.fails($$select public.save_attempt(null, 'T', 10, '[{"marks":4,"max":4}]')$$, 'premium');
select t.as_user(:'B'); set role authenticated; select t.assert((select count(*) from cards) = 0, 'lib: cards private to owner'); reset role;
select t.as_user(:'D');
select t.fails($$select public.create_deck('Mine')$$, 'premium');
insert into user_entitlements(user_id, plan, valid_until) values (:'B', 'premium', null);
select t.as_user(:'B');
select public.create_deck('Mine');
select public.add_card((select id from decks where name = 'Mine' and user_id = :'B'), 'Q', 'A', 'T', 'C');
select t.assert((select count(*) from cards where user_id = :'B') = 1, 'lib: premium can add a card');
select t.assert((public.import_bank('PYQ', 'Physics', '{}', '[{"id":"q1","q":"?","type":"mcq","options":["a","b"],"answer":[1],"chapter":"Laws","marks":4,"neg":-1},{"id":"q2","q":"?","type":"numeric","answer":3.5},{"id":"bad","q":"?","type":"mcq","options":["a"],"answer":[5]}]'))->>'imported' = '2', 'lib: bank import validates answers');
select public.save_attempt((select id from banks where user_id = :'B' limit 1), 'Mock 1', 600, '[{"marks":4,"max":4},{"marks":-1,"max":4}]');
select t.assert((select score from test_attempts where user_id = :'B') = 3 and (select max_score from test_attempts where user_id = :'B') = 8, 'lib: attempt totals computed server-side');
select t.assert((public.upsert_notes('[{"path":"a/b.md","name":"b.md","kind":"md","size":5,"text":"hello"},{"path":"../x.md","name":"x.md","kind":"md","size":1,"text":"no"}]'))= 1, 'lib: notes upsert rejects traversal');
select t.assert(public.register_note_file('a/p.pdf', 'p.pdf', 'pdf', 1000, null) like (:'B' || '/%'), 'lib: pdf storage path under own folder');
select t.fails($$select public.register_note_file('a/big.pdf', 'big.pdf', 'pdf', 99999999, null)$$, '25 MB');
select t.assert(cardinality(public.delete_notes(null)) = 1, 'lib: delete notes returns storage objects');
select t.assert((select count(*) from note_files where user_id = :'B') = 0, 'lib: notes removed');
set role authenticated;
select t.fails($$insert into public.cards(deck_id, user_id, card_id, q, a) values (gen_random_uuid(), 'cccccccc-0000-0000-0000-000000000003', 'x', 'x', 'x')$$, 'permission denied');
reset role;
