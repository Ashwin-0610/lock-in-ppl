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
select t.as_user(:'B');
select public.add_friend((select friend_code from profiles where id = :'A'));
select public.add_friend((select friend_code from profiles where id = :'A'));
select t.assert((select count(*) from friendships) = 1, 'friendship is not duplicated');
select t.fails($$select public.add_friend((select friend_code from profiles where id = 'bbbbbbbb-0000-0000-0000-000000000002'))$$, 'yourself');
select t.fails($$select public.add_friend('nope')$$, 'not valid');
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

-- ── Social: profiles, chat, Meet link, voice authorization ──
select t.as_user(:'C');
select public.add_friend((select friend_code from profiles where id = :'B'));
select t.as_user(:'A');
select t.assert((public.user_profile(:'A')->>'relation') = 'self', 'profile: self');
select t.assert((public.user_profile(:'B')->>'relation') = 'friend', 'profile: friend');
select t.assert((public.user_profile(:'C')->>'relation') = 'friend_of_friend', 'profile: friend of a friend is visible');
select t.assert((public.user_profile(:'C')->'stats'->>'total_seconds') is not null, 'profile: friend-of-friend sees hours');
select t.assert(json_array_length(public.user_profile(:'B')->'friends') = 2, 'profile: lists the friends of a friend');
select t.assert(json_array_length(public.user_profile(:'A')->'daily') = 14, 'profile: 14-day history');
select t.fails($$select public.user_profile('dddddddd-0000-0000-0000-000000000004')$$, 'not available');
select t.as_user(:'C'); select public.set_profile_visibility('friends');
select t.as_user(:'A');
select t.fails($$select public.user_profile('cccccccc-0000-0000-0000-000000000003')$$, 'not available');
select t.as_user(:'C'); select public.set_profile_visibility('extended');
select t.fails($$select public.set_profile_visibility('public')$$, 'Unknown');

select t.as_user(:'A');
with r as (select public.create_room('Chat room') j) select j->>'id' as rid2, j->>'invite_code' as rcode2 from r \gset
select t.as_user(:'B');
select public.join_room(:'rcode2');
select public.send_room_message(:'rid2', '  hello  ');
select t.assert((select body from room_messages where room_id = :'rid2') = 'hello', 'chat: message stored trimmed');
select t.fails($$select public.send_room_message('$$ || :'rid2' || $$', '   ')$$, 'required');
select t.fails($$select public.send_room_message('$$ || :'rid2' || $$', repeat('x', 501))$$, 'at most');
select t.as_user(:'C');
select t.fails($$select public.send_room_message('$$ || :'rid2' || $$', 'hi')$$, 'not in an active room');
select t.as_user(:'B');
select public.send_room_message(:'rid2', 'm' || g) from generate_series(1, 7) g;
select t.fails($$select public.send_room_message('$$ || :'rid2' || $$', 'one too many')$$, 'too quickly');

select t.as_user(:'B'); select t.fails($$select public.set_room_meet('$$ || :'rid2' || $$', 'https://meet.google.com/abc-defg-hij')$$, 'Only the room owner');
select t.as_user(:'A');
select t.fails($$select public.set_room_meet('$$ || :'rid2' || $$', 'https://evil.example/abc-defg-hij')$$, 'valid Google Meet');
select t.fails($$select public.set_room_meet('$$ || :'rid2' || $$', 'https://meet.google.com.evil.example/abc-defg-hij')$$, 'valid Google Meet');
select public.set_room_meet(:'rid2', 'https://meet.google.com/abc-defg-hij?authuser=0');
select t.assert((public.room_state(:'rid2')->'room'->>'meet_url') = 'https://meet.google.com/abc-defg-hij', 'meet link stored without query string');
select public.set_room_meet(:'rid2', null);
select t.assert((public.room_state(:'rid2')->'room'->>'meet_url') is null, 'meet link removed');

insert into realtime.messages(topic) values ('voice:' || :'rid2');
select set_config('app.topic', 'voice:' || :'rid2', false);
select t.as_user(:'B'); set role authenticated;
select t.assert((select count(*) from room_messages where room_id = (select split_part(current_setting('app.topic'), ':', 2)::uuid)) = 8, 'chat: member reads room messages');
select t.assert((select count(*) from realtime.messages) = 1, 'voice channel readable by a room member');
select t.as_user(:'C');
select t.assert((select count(*) from room_messages) = 0, 'chat: non-member cannot read messages');
select t.assert((select count(*) from realtime.messages) = 0, 'voice channel hidden from non-members');
select t.fails($$insert into realtime.messages(topic) values ('x')$$, 'row-level security');
select t.fails($$insert into room_messages(room_id, user_id, body) values (gen_random_uuid(), auth.uid(), 'x')$$, 'permission denied');
reset role;

-- ── Whispers, message deletion, direct messages ──
select t.as_user(:'A');
with r as (select public.create_room('Whisper room') j) select j->>'id' as rid3, j->>'invite_code' as rcode3 from r \gset
select t.as_user(:'B'); select public.join_room(:'rcode3');
select t.as_user(:'C'); select public.join_room(:'rcode3');
select t.as_user(:'A');
select public.send_room_message(:'rid3', 'hello everyone');
select public.send_room_message(:'rid3', '/w BOB secret plan');
select t.assert((select to_user from room_messages where body = 'secret plan') = :'B', 'whisper: stored for the named person (case-insensitive)');
select t.fails($$select public.send_room_message('$$ || :'rid3' || $$', '/w nobody hi')$$, 'No one named');
select t.fails($$select public.send_room_message('$$ || :'rid3' || $$', '/w')$$, 'Usage');
select t.fails($$select public.send_room_message('$$ || :'rid3' || $$', '/w alice hi')$$, 'yourself');
select t.as_user(:'C');
select public.send_room_message(:'rid3', '/w "alice" quoted whisper');
set role authenticated;
select t.assert((select count(*) from room_messages where body = 'secret plan') = 0, 'whisper: hidden from other room members');
select t.assert((select count(*) from room_messages where room_id = :'rid3') = 2, 'whisper: C sees the public message and the whisper they sent');
select t.as_user(:'B');
select t.assert((select count(*) from room_messages where body = 'secret plan') = 1, 'whisper: visible to the recipient');
reset role;
select t.as_user(:'A');
select t.as_user(:'B');
select t.fails($$select public.delete_room_message((select id from room_messages where body = 'hello everyone'))$$, 'not found');
select t.as_user(:'A');
select public.delete_room_message((select id from room_messages where body = 'hello everyone'));
select t.assert((select count(*) from room_messages where body = 'hello everyone') = 0, 'author deleted own room message');

-- DMs: A–B friends, B–C friends, A–C not friends, D nobody
select t.as_user(:'A');
select public.send_dm(:'B', 'hi bob');
select t.fails($$select public.send_dm('cccccccc-0000-0000-0000-000000000003', 'hi')$$, 'only message friends');
select t.fails($$select public.send_dm('dddddddd-0000-0000-0000-000000000004', 'hi')$$, 'only message friends');
select t.fails($$select public.send_dm('aaaaaaaa-0000-0000-0000-000000000001', 'me')$$, 'only message friends');
select t.fails($$select public.send_dm('bbbbbbbb-0000-0000-0000-000000000002', '   ')$$, 'required');
select t.as_user(:'B');
select t.assert(public.unread_dm_count() = 1, 'dm: recipient has 1 unread');
select t.assert((public.my_conversations()->0->>'unread')::int = 1, 'dm: conversation list shows unread');
select t.assert((public.my_conversations()->0->>'display_name') = 'Alice', 'dm: conversation list names the friend');
select public.mark_dm_read(:'A');
select t.assert(public.unread_dm_count() = 0, 'dm: reading clears unread');
select public.send_dm(:'A', 'hi alice');
select t.as_user(:'C'); set role authenticated;
select t.assert((select count(*) from direct_messages) = 0, 'dm: outsiders cannot read messages');
select t.fails($$insert into direct_messages(sender_id, recipient_id, body) values (auth.uid(), 'aaaaaaaa-0000-0000-0000-000000000001', 'x')$$, 'permission denied');
reset role;
select t.as_user(:'B');
select t.fails($$select public.delete_dm((select id from direct_messages where body = 'hi bob'))$$, 'not found');
select t.as_user(:'A');
select public.delete_dm((select id from direct_messages where body = 'hi bob'));
select t.assert((select count(*) from direct_messages where body = 'hi bob') = 0, 'dm: sender deleted own message');
select t.as_user(:'B');
select public.send_dm(:'A', 'spam' || g) from generate_series(1, 9) g;
select t.fails($$select public.send_dm('aaaaaaaa-0000-0000-0000-000000000001', 'one too many')$$, 'too quickly');
select public.remove_friend(:'A');
select t.fails($$select public.send_dm('aaaaaaaa-0000-0000-0000-000000000001', 'after unfriend')$$, 'only message friends');
