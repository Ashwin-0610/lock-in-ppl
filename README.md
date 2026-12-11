# Lock in ppl

Private study tracking and competition for a group of friends: reliable timers, manual logging, activity segments, friends/groups, leaderboards (hours + consistency), statistics and live shared study rooms.

**Stack:** Next.js 16 (App Router, TypeScript) · Tailwind CSS · Supabase (Postgres, Auth, Realtime) · Vercel. No other services. The Supabase **service-role key is never used**.

## How it works (short)
- All timer logic lives in Postgres functions (`supabase/migrations/0002_functions.sql`). Start/pause/resume/switch/finish stamp **server time**; the browser clock is never trusted. The page only displays `server elapsed + monotonic time since the last fetch` and re-syncs on focus/visibility/every 60 s.
- Each activity is a row in `session_segments`; pausing closes the open segment, so paused time is never counted. An exclusion constraint makes overlapping segments for one user impossible; a unique index allows one unfinished session per user.
- Open segments are capped at 12 h so a forgotten timer cannot credit days. Manual records: ≥1 min, ≤16 h, not in the future, not older than 2 years.
- Clients only have `SELECT` (through Row Level Security). Every write goes through validated `SECURITY DEFINER` functions. No public user directory.
- Rooms: shared room clock = `group_rooms.started_at/ended_at`; individual credit = the user's own segments for sessions linked to the room (no double counting). Updates arrive via Supabase Realtime (+15 s polling fallback).
- **Consistency score** (0–100): over the last 30 local days (fewer for new accounts) each day earns 1 point for studying ≥ min(15 min, daily goal) and 1 more for reaching the daily goal; today counts only if it earns a point. Score = 100 × points ÷ (2 × days counted); ties → current streak. Uses your *current* daily goal.
- Daily/weekly hour windows use the viewer's timezone (weeks start Monday); all-time never resets. Timezone auto-syncs from the device unless you pick one in Settings.
- Friends connect via a personal friend link (opening it connects both people). Groups and rooms join through unguessable invite links; group owners can reset the link.

## Added in v2: room chat, voice, Google Meet, profiles
**Already deployed v1?** Run only `supabase/migrations/0004_social.sql` in the Supabase SQL editor, then push the new code. New projects just run `supabase/setup.sql`.

- **Room chat** (from the `chatroom` project, ported): text chat per room, stored in `room_messages`, visible only to room members, pushed over Realtime, rate-limited (8 msgs / 10 s). Read-only once a room ends.
- **Room voice**: audio-only WebRTC mesh. Signalling uses a *private* Realtime channel `voice:<room id>` that RLS limits to room members. Mute, deafen and speaking indicators. Works for a handful of people; for strict networks add optional Cloudflare TURN (`CLOUDFLARE_TURN_KEY_ID`, `CLOUDFLARE_TURN_API_TOKEN` in Vercel, server-side only).
- **Study meet**: the room host creates a Google Meet link with *their own* Google account (one click) or pastes one. Everyone in the room sees "Join Google Meet".
- **Mini window** (sidebar button, desktop): a small always-on-screen panel with your timer, today's total, pause/resume/finish and live room status. Chrome/Edge use a true always-on-top Picture-in-Picture window; Firefox/Safari open a normal pop-up (right-click its title bar → “Always on top” / “Keep above others”).
- **Profiles** (`/u/<id>`): hours (today/week/all-time), streak, consistency, 14-day chart and friends list for you, friends, friends of friends and group mates. Totals only. Each person can restrict this to friends only in Settings.
- Not ported from the Flask app: whispers, push-to-talk, per-person volume sliders, retro theme/backgrounds (Flask/Socket.IO cannot run on Vercel; the features above run on Supabase Realtime instead).

## Added in v3: whispers, direct messages, mini window
**Already deployed?** Run `supabase/migrations/0005_messaging.sql` in the Supabase SQL editor (after 0004), then push the new code.
- **Whisper** in a room: `/w name message` or `/w "Full Name" message`, or click *Whisper* next to a participant. Only sender and recipient can read it (RLS). You can delete your own messages.
- **Direct messages** (`/messages`): friends only, 500 chars, rate-limited, live, unread badge. Removing a friend stops messaging.
- **Mini window**: sidebar button. Chrome/Edge open an always-on-top Picture-in-Picture window (timer, pause/resume/finish, today's total, room status); other browsers get a small popup (`/mini`) that other windows can cover.

## Added in v4: timer modes, persistent voice, presence, panda, new Statistics, friend requests
**Already deployed?** In the Supabase SQL editor run, in order: `0007_timer_modes.sql`, then `0008_friend_requests.sql` (and `0006_e2ee.sql` first if you have not run it). Then push the code.
- **Timer modes**: Stopwatch, Countdown (finishes by itself) and Pomodoro (25/5/15, long break every 4 — all editable). State lives on the server (`phase_*` columns); expiries are applied at the exact instant they happened, even if the browser was closed. Breaks never create study segments; if you were away when a break ended, the next work interval waits for you instead of crediting unconfirmed time.
- **Voice** is an app-level provider (`lib/voice.tsx`) mounted in the layout, so it stays connected while you navigate. Floating panel with mute / deafen / leave. *Muted* = mic off, you still hear; *Deafened* = you hear nobody and your mic is off. Closing the tab ends the call (a web page cannot keep a connection after it closes).
- **Presence check** every 30 min (survives refreshes/tabs). "I'm taking a break" pauses the timer and excludes the time since the prompt came due; voice is never touched.
- **Themes**: Paper, Night desk, the original Classic light/dark, or your own colours (Settings → Appearance). **Celebrations**: short confetti + message + optional chime (Settings).
- **Statistics**: dark dashboard — 7/30-day totals, streaks, active days, best day, 26-week heatmap, weekly hours, clickable daily breakdown with "Mark done". All from `my_activity`, `my_daily_totals`, `my_day_breakdown`.
- **Friends**: every user has an ID like `LP-7K3M9QXA`. Add by ID → the other person gets a request and can accept or decline (declined senders wait 7 days). Profiles show bio, mutual friends, common groups, and an Add friend / Accept button where relevant. The old instant friend link was removed.
- **Chat scroll fix**: the page jumped because `scrollIntoView` scrolled every scrollable ancestor (including the window). Chat and DMs now set `scrollTop` on their own box only, and only when you are near the bottom.
- `/w` autocomplete: typing `/w` lists room members, filters as you type, arrow keys / Enter / Tab / Esc.

### Mini window
Sidebar → *Mini window*: timer controls, today's total and **voice controls** (mute / deafen / leave + who is in the call). It is resizable, adapts its layout to its size and remembers it. Chrome/Edge: always-on-top Picture-in-Picture window. Other browsers: a small popup that talks to the main window over BroadcastChannel (keep the main tab open — it owns the voice connection).

### One-click Google Meet setup (host's Google account)
1. Google Cloud → *APIs & Services → Library* → enable **Google Meet REST API**.
2. *OAuth consent screen / Data Access* → **Add scope** `https://www.googleapis.com/auth/meetings.space.created`.
3. Use the same OAuth Web client as Google sign-in; its **Authorized JavaScript origins** must contain your Vercel URL.
4. Vercel → Environment Variables → `NEXT_PUBLIC_GOOGLE_CLIENT_ID` = that client ID → redeploy.
5. While the consent screen is in *Testing*, hosts must be listed as test users. Without step 4 the host can still paste a Meet link.

## Added in v5: planner, flashcards, notes, tests (premium stubs)
**Already running the achievements/exams version (migrations up to `0011`)?** In the Supabase SQL editor run `0012_planner.sql`, then `0013_library.sql`, **before** pushing the code. Do not run `setup.sql` on an existing project. `0013` also creates the private `notes` Storage bucket and its per-user policies. Nothing is stored in the browser: everything lives in your Supabase project, behind the Vercel app.
- **Planner** (`/planner`, plus a "Today's plan" card on the dashboard and Study page): a port of the StudyCard Time Manager. Syllabus → subjects → chapters with hours, weekday hours, sleep and fixed commitments (school, coaching), rest days and holidays. It auto-schedules timed blocks into your free slots; Sundays/holidays are practice days. **Start** a block to run the normal timer (stopwatch, countdown or Pomodoro) tagged to that chapter, or **Log** time you already studied. Tracked time reduces what is left of the chapter, so the plan re-plans itself. The plan is stored as StudyCard's `timeplan.json` shape: import and export it from Planner → Setup.
- **Targeting**: test scores and PYQ practice (and flashcard recall) rank chapters by *exam weight × weakness* (Wilson lower bound, 45-day half-life, same as StudyCard). "Plan weak chapters first" makes the auto-schedule pick those chapters earlier.
- **Flashcards** (`/flashcards`, free): import StudyCard `.ndjson` decks or plain `.json` (review progress is kept), review with StudyCard's spaced-repetition rules, formulas via KaTeX, export back to `.ndjson`. Decks and review progress are stored on the server, so they follow the student across devices.
- **Notes** (`/notes`, free): open an Obsidian vault folder (or loose `.md` / `.pdf`); folder tree, search, `[[wikilinks]]`, tables, callouts, images from the vault, LaTeX. Markdown is stored in Postgres and searched on the server; PDFs and images go to the private `notes` bucket and open through short-lived signed links. Limits per student: 25 MB per file, 150 MB of files, 6000 files. Picking the folder again only uploads what changed.
- **Premium (not open yet)**: the custom flashcard maker and the test/PYQ maker (`/tests`: question-bank `.ndjson`, timed tests, JEE-style marking, results feed the planner). They are built but hidden behind a plan check. To enable one user for testing, in the SQL editor: `insert into user_entitlements(user_id, plan) values ('<their user id>', 'premium') on conflict (user_id) do update set plan = 'premium';`. Clients can never write that table; connect a payment webhook later.
- **Question bank format**: header line `{"name":"JEE PYQ","subject":"physics","kind":"questions"}`, then `{"q":"…","options":["…","…","…","…"],"answer":"B","topic":"Kinematics","chapter":"Kinematics","year":2019,"marks":4,"solution":"…"}`; `answer` may be a letter, index, option text, an array (`"type":"multi"`) or a number (`"type":"numeric"`).

## Also added: achievements, badges, recap, exams, sharing, notifications
**Migrations** `0009_achievements_badges.sql`, `0010_exams_sharing.sql`, `0011_exam_hardening.sql` (run after `0008`).
- `0011` (hardening): study/daily targets now return readable errors instead of raw constraint text, and the owner's private exam study-progress bar matches subjects case-insensitively ("physics" = "Physics").
- **Room achievements** (50 / 100 / 500 / 1,000 collective hours): unlock automatically from study time recorded in the room, exactly once, with a notification to members and per-member contribution bars.
- **Badges**: 18 milestone/streak/session/goal/social badges, awarded only by the server. Feature one on your profile; it shows next to your name in rooms and on leaderboards.
- **Weekly recap** (`/recap`): totals, sessions, best day, top subjects, daily breakdown, goals, personal records, comparison with the previous week — computed in your timezone from real records.
- **Exams** (`/exams`): countdown, progress, private targets, shared checklist. Visibility: only me / friends / selected groups. Group pages (`/groups/<id>`) have Activity (shared milestones + reactions), Exams and Members.
- **Privacy**: sharing exposes only the exam (name, subject, date, description) or the badge + message. Progress, targets, goals and study time stay private; leaving a group removes what you shared into it.
- **Notifications** (`/notifications`, bell badge, realtime toasts): room achievements, badges, shared exams/milestones, reactions, weekly recap, exam reminders (7 days, 24 hours, 3 hours). Reminders are generated when the app is open — there is no push while it is closed.
- **Planner link:** exams are matched to planner subjects by name and count toward the Planner’s on-track check. They do not change the order of the schedule.

## Deploy (about 15 minutes)

### 1. Supabase (you must do this)
1. Create a free project at <https://supabase.com>.
2. **SQL Editor → New query**, paste the whole of `supabase/setup.sql`, **Run**. (Or use the CLI: `supabase db push` with the files in `supabase/migrations/`.)
3. **Project Settings → API**: copy the *Project URL* and the *anon public* key.
4. Optional, simplest sign-up: **Authentication → Providers → Email → turn off “Confirm email”**. Leave it on if you want email verification (users then click a link first).
5. Realtime: the migration adds `room_participants` and `group_rooms` to the `supabase_realtime` publication. Check under **Database → Replication** that both are enabled.

### 2. GitHub
Create an empty repository, then from this folder:
```bash
git init && git add . && git commit -m "Lock in ppl NEW"
git branch -M main && git remote add origin https://github.com/YOU/lock-in-ppl.git && git push -u origin main
```

### 3. Vercel
1. <https://vercel.com> → **Add New → Project** → import the GitHub repo (framework is auto-detected as Next.js).
2. **Environment Variables**: add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (see `.env.example`).
3. **Deploy**. You get `https://<name>.vercel.app`.

### 4. Tell Supabase your site URL (required for login redirects)
**Authentication → URL Configuration**: *Site URL* = your Vercel URL; add `https://<name>.vercel.app/**` (and `http://localhost:3000/**` for local dev) to *Redirect URLs*.

### 5. Google sign-in (optional but recommended)
1. <https://console.cloud.google.com> → create a project → **APIs & Services → OAuth consent screen** (External, add your email) → **Credentials → Create credentials → OAuth client ID → Web application**.
2. *Authorized redirect URI*: `https://<PROJECT-REF>.supabase.co/auth/v1/callback` (shown on Supabase **Authentication → Providers → Google**).
3. Copy the Client ID and Client secret into that Supabase Google provider page, enable it, save.

A custom domain is optional: add it in Vercel → Domains, then update the Supabase Site/Redirect URLs.

## Local development (optional)
Needs Node 22 or newer (also check the Node version in Vercel → Settings).

```bash
cp .env.example .env.local   # fill in the two values
npm install && npm run dev
```

## Checks
```bash
npm run typecheck && npm run lint && npm test && npm run build
npm run test:db    # needs a local PostgreSQL 14+ with contrib; creates a throw-away cluster, no Supabase required
```
`test:db` applies all migrations to a scratch database and runs all behavioural checks (timers, overlaps, midnight splitting, leaderboards, consistency, groups, rooms, profiles, chat, Meet-link validation, voice-channel authorization, RLS/privileges).

## Troubleshooting
| Symptom | Fix |
|---|---|
| Redirected back to /login after Google/email link | Site URL / Redirect URLs not set in Supabase (step 4). |
| “Invalid API key” / blank data | Env vars missing or wrong in Vercel; redeploy after changing them. |
| “Database error saving new user” | Migration not (fully) run — re-run `supabase/setup.sql` on a fresh project. |
| Google: `redirect_uri_mismatch` | The Google redirect URI must be exactly the Supabase callback URL from step 5. |
| Sign-up says “check your inbox” but nothing arrives | Free Supabase email is rate limited; disable “Confirm email” (step 1.4) or configure SMTP. |
| Room doesn't update instantly | Realtime not enabled for the two tables; the page still refreshes every 15 s. |
| Voice says “Could not open the voice channel” | Run `0004_social.sql` (adds the private-channel policy); Realtime must be enabled for the project. |
| `permission denied` errors | Migration `0003_grants.sql` not applied. |

## Known limitations
- Friend connections are instant via the personal link (no request/accept step); treat the link like a key. Removing a friend is one-sided-visible but removes the connection for both.
- Avatars are URLs (Google photo is imported automatically); no file uploads.
- PWA-ready (manifest + icon, installable); no offline mode or service worker.
- Groups have no member-removal tool; reset the invite link and recreate if needed.
- Storage use is capped per student (100,000 cards, 50,000 questions, 150 MB of note files). Old PDFs replaced by a re-upload are not removed from the Storage bucket until the notes are removed.
- Plan time is credited only to timers started from a plan block (or logged from one). If you switch subject or topic mid-session, the time after the switch is not counted toward the chapter (it still counts as study time).
- Tests are marked per question (right = marks, wrong = negative, blank = 0; multi-answer is all-or-nothing). Negative marks are not carried into the planner's chapter scores.
