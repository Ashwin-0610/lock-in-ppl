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

-- ───────────── Privileges (same pattern as 0003/0008/0012) ─────────────
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;
