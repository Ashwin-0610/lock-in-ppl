/**
 * Time plan engine — a TypeScript port of the StudyCard "Time Manager" (timeplan.json, schema v5).
 * Pure functions only: no React, no network, no clock (callers pass the dates), so it is unit-testable and
 * imports/exports the same JSON the local Python planner uses.
 *
 * Model:  syllabus → subject → chapter (→ subtopic), each with learning hours; daily hours by weekday (+ rules,
 * holidays, rest days); a split between syllabuses/subjects; day_config (sleep + fixed periods) that leaves the
 * free slots the day's study blocks are placed into. Sundays and holidays are practice/revision days.
 */

export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export const MIN_LEARN = 10 / 60, MIN_REV = 5 / 60, MAX_DAILY = 16, HOLIDAY_H = 16;

export type Subtopic = { id: string; name: string; hours_learn: number; hours_spent?: number; status?: string };
export type Chapter = {
  id: string; name: string; hours_learn?: number; hours_spent?: number; status?: "pending" | "learning" | "done" | string;
  priority?: number; weightage?: number; subtopics?: Subtopic[]; [k: string]: unknown;
};
export type Subject = {
  id: string; name: string; color?: string; hours_daily_frac?: number; active?: boolean;
  exams?: { id?: string; name: string; date: string; weight?: number }[]; chapters: Chapter[]; [k: string]: unknown;
};
export type Syllabus = { id: string; name: string; color?: string; active?: boolean; subjects: Subject[]; [k: string]: unknown };
type DateRange = { start: string; end: string };
export type FixedPeriod = { id?: string; name: string; type?: string; start: string; end: string; weekdays?: string[]; date_ranges?: DateRange[]; note?: string };
export type TimeBlockCfg = { id?: string; name: string; counts?: boolean; study_hours?: number; ranges?: DateRange[]; weekdays?: string[]; [k: string]: unknown };
export type ScoreEntry = {
  id: string; date: string; name: string; scope?: string; syllabus_id?: string; subject_id?: string; subject_name?: string; chapter_id?: string; chapter_name?: string;
  type?: string; score: number; max_score: number; pct?: number; topic_breakdown?: { topic: string; score: number; max: number }[]; notes?: string;
};
export type PqEntry = { id: string; date: string; chapter_id: string; subject_id?: string; syllabus_id?: string; alone?: number; notes?: number; solution?: number; source?: string };
export type TimeLogEntry = { subject_id: string; subject_name: string; chapter_id: string | null; chapter_name: string; subtopic_id?: string | null; hours: number; type: string; note?: string };
export type Plan = {
  version: number; daily_hours: Record<string, number>;
  hours_rules: { start: string; end: string; hours: number }[]; syl_rules: { start: string; end: string; syl_id: string; frac: number }[]; sub_rules: { start: string; end: string; sub_id: string; frac: number }[];
  holidays: string[]; no_study_days: string[]; syllabuses: Syllabus[]; time_blocks: TimeBlockCfg[];
  phases: { id?: string; name: string; start: string; end: string; subject_weights?: Record<string, number> }[]; milestones: unknown[];
  day_rotation: Record<string, Record<string, string | null>>; time_log: Record<string, { journal: string; entries: TimeLogEntry[] }>;
  score_log: ScoreEntry[]; pq_log: PqEntry[]; pq_cfg?: Record<string, unknown>;
  day_config: { sleep_start: string; sleep_end: string; fixed_periods: FixedPeriod[] };
  [k: string]: unknown;
};

export type PlanBlock = {
  type: "learn" | "revision" | "overflow_practice"; syllabus_id: string; syllabus_name: string; subject_id: string; subject_name: string;
  chapter_id: string | null; chapter_name: string; subtopic_id: string | null; hours: number; color?: string;
};
export type TimedBlock = { kind: "study" | "fixed" | "sleep"; name: string; start_min: number; end_min: number; block?: PlanBlock; key: string };
export type TrackedRow = { day: string; subject_id: string; chapter_id: string | null; subtopic_id: string | null; kind: string; seconds: number };

// ───────────── dates (local calendar days as "YYYY-MM-DD") ─────────────
const p2 = (n: number) => String(n).padStart(2, "0");
export const ds = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export function parseDs(s: string | undefined | null): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? ""); if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]); return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null;
}
export const addDays = (d: Date, n: number) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };
export const dayName = (d: Date) => DAYS[(d.getDay() + 6) % 7];
export const daysBetween = (a: Date, b: Date) => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
export const hmToMin = (s: string | undefined, def = 0) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s ?? ""); return m ? Math.min(1440, +m[1] * 60 + +m[2]) : def; };
export const minToHm = (m: number) => `${p2(Math.floor(m / 60) % 24)}:${p2(m % 60)}`;
const uid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 10)}`;
export const newId = uid;

// ───────────── blank / normalise ─────────────
export function blankPlan(): Plan {
  return {
    version: 5, daily_hours: { monday: 4, tuesday: 4, wednesday: 4, thursday: 4, friday: 4, saturday: 5, sunday: 5 },
    hours_rules: [], syl_rules: [], sub_rules: [], holidays: [], no_study_days: [], syllabuses: [], time_blocks: [], phases: [], milestones: [],
    day_rotation: {}, time_log: {}, score_log: [], pq_log: [], day_config: { sleep_start: "23:00", sleep_end: "07:00", fixed_periods: [] },
  };
}
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const rec = <T>(v: unknown): Record<string, T> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, T>) : {});

/** Accepts anything (a parsed timeplan.json, a half-filled doc) and returns a safe, complete Plan. Unknown keys are kept. */
export function normalizePlan(raw: unknown): Plan {
  const b = blankPlan(); const r = rec<unknown>(raw);
  const p: Plan = { ...r, ...b, version: 5 } as Plan;
  p.daily_hours = { ...b.daily_hours, ...rec<number>(r.daily_hours) };
  for (const k of ["hours_rules", "syl_rules", "sub_rules", "holidays", "no_study_days", "time_blocks", "phases", "milestones", "score_log", "pq_log"] as const) (p as Record<string, unknown>)[k] = arr(r[k]);
  p.day_rotation = rec(r.day_rotation); p.time_log = rec(r.time_log);
  const dc = rec<unknown>(r.day_config);
  p.day_config = { sleep_start: typeof dc.sleep_start === "string" ? dc.sleep_start : "23:00", sleep_end: typeof dc.sleep_end === "string" ? dc.sleep_end : "07:00", fixed_periods: arr<FixedPeriod>(dc.fixed_periods) };
  p.syllabuses = arr<Syllabus>(r.syllabuses).filter((s) => s && typeof s.id === "string").map((s) => ({
    ...s, subjects: arr<Subject>(s.subjects).filter((u) => u && typeof u.id === "string").map((u) => ({ ...u, chapters: arr<Chapter>(u.chapters).filter((c) => c && typeof c.id === "string") })),
  }));
  if (r.pq_cfg) p.pq_cfg = rec(r.pq_cfg);
  return p;
}

// ───────────── chapter helpers ─────────────
export const hasSt = (c: Chapter) => !!c.subtopics && c.subtopics.length > 0;
export const chLearn = (c: Chapter) => (hasSt(c) ? c.subtopics!.reduce((a, s) => a + (s.hours_learn || 0), 0) : c.hours_learn || 0);
export const chSpent = (c: Chapter) => (hasSt(c) ? c.subtopics!.reduce((a, s) => a + (s.hours_spent || 0), 0) : c.hours_spent || 0);
export const chRemaining = (c: Chapter) => (c.status === "done" ? 0 : Math.max(0, chLearn(c) - chSpent(c)));
function chSync(c: Chapter) {
  if (!hasSt(c)) return; c.hours_learn = chLearn(c); c.hours_spent = chSpent(c);
  const sts = c.subtopics!; c.status = sts.every((s) => s.status === "done") ? "done" : sts.some((s) => s.status === "done" || s.status === "learning") ? "learning" : "pending";
}
const r2 = (n: number) => Math.round(n * 100) / 100;
export function allChapters(plan: Plan) {
  const out: { syllabus: Syllabus; subject: Subject; chapter: Chapter }[] = [];
  for (const syl of plan.syllabuses) for (const subject of syl.subjects) for (const chapter of subject.chapters) out.push({ syllabus: syl, subject, chapter });
  return out;
}
export const allSubjects = (plan: Plan) => plan.syllabuses.flatMap((syllabus) => syllabus.subjects.map((subject) => ({ syllabus, subject })));

/** Credit hours to a chapter or subtopic exactly like the local planner (subtopics fill in order, capped at what they still need). */
export function creditHours(ch: Chapter, h: number, subtopicId?: string | null): number {
  if (h <= 0.004) return 0;
  if (hasSt(ch)) {
    const sts = ch.subtopics!;
    if (subtopicId) {
      const st = sts.find((s) => s.id === subtopicId);
      if (st) { st.hours_spent = r2((st.hours_spent || 0) + h); st.status = st.hours_spent >= st.hours_learn ? "done" : "learning"; chSync(ch); return h; }
    }
    let left = h, used = 0;
    for (const st of sts) {
      if (left <= 0.004) break; if (st.status === "done") continue;
      const room = Math.max(0, st.hours_learn - (st.hours_spent || 0)); if (room <= 0.004) continue;
      const add = Math.min(left, room); st.hours_spent = r2((st.hours_spent || 0) + add); st.status = st.hours_spent >= st.hours_learn - 1e-9 ? "done" : "learning"; left -= add; used += add;
    }
    chSync(ch); return used;
  }
  ch.hours_spent = r2((ch.hours_spent || 0) + h); if (ch.status !== "done") ch.status = ch.hours_spent >= (ch.hours_learn || 0) ? "done" : "learning"; return h;
}

/** A copy of the plan with timer-tracked "learn" time added to chapter progress. Revision/practice time never reduces the learning queue. */
export function applyTracked(plan: Plan, rows: TrackedRow[]): Plan {
  const p = structuredClone(plan); const byId = new Map(allChapters(p).map((e) => [e.chapter.id, e.chapter]));
  for (const r of rows) { if (r.kind !== "learn" || !r.chapter_id) continue; const ch = byId.get(r.chapter_id); if (ch) creditHours(ch, r.seconds / 3600, r.subtopic_id); }
  return p;
}

// ───────────── hours, rules, fractions ─────────────
const ruleVal = <K extends string>(rules: ({ start: string; end: string } & Record<K, unknown>)[], key: K, d: string): unknown => {
  let out: unknown; for (const r of rules) if (r.start <= d && d <= r.end) out = r[key]; return out;
};
export function hoursForDay(plan: Plan, d: Date): number {
  const s = ds(d); if (plan.no_study_days.includes(s)) return 0; if (plan.holidays.includes(s)) return HOLIDAY_H;
  const rule = ruleVal(plan.hours_rules, "hours", s); const h = rule !== undefined ? Number(rule) : Number(plan.daily_hours[dayName(d)] ?? 0);
  return Math.min(Number.isFinite(h) ? Math.max(0, h) : 0, MAX_DAILY);
}
function blockActive(b: TimeBlockCfg, d: Date) {
  if (!(b.weekdays ?? []).includes(dayName(d))) return false; const s = ds(d); return (b.ranges ?? []).some((r) => r.start <= s && s <= r.end);
}
export function availHours(plan: Plan, d: Date): number {
  const s = ds(d); if (plan.no_study_days.includes(s)) return 0; const base = hoursForDay(plan, d); if (plan.holidays.includes(s)) return base;
  const extra = plan.time_blocks.filter((b) => b.counts !== false && blockActive(b, d)).reduce((a, b) => a + Number(b.study_hours || 0), 0);
  return Math.min(base + extra, MAX_DAILY);
}
const activeSyls = (plan: Plan) => plan.syllabuses.filter((s) => s.active !== false);
const activeSubs = (syl: Syllabus) => syl.subjects.filter((s) => s.active !== false);
function sylFrac(plan: Plan, id: string, d: Date) {
  const syls = activeSyls(plan); if (!syls.length) return 0; const s = ds(d); let res: number | undefined;
  for (const r of plan.syl_rules) if (r.syl_id === id && r.start <= s && s <= r.end) res = Number(r.frac);
  return res ?? 1 / syls.length;
}
function subFrac(plan: Plan, subId: string, sylId: string, d: Date) {
  const syl = plan.syllabuses.find((x) => x.id === sylId); if (!syl) return 0; const subs = activeSubs(syl); const s = ds(d); let res: number | undefined;
  for (const r of plan.sub_rules) if (r.sub_id === subId && r.start <= s && s <= r.end) res = Number(r.frac);
  if (res !== undefined) return res; const sub = subs.find((x) => x.id === subId);
  return sub ? Number(sub.hours_daily_frac ?? 1 / Math.max(subs.length, 1)) : 0;
}
function normSylFracs(plan: Plan, d: Date): Record<string, number> {
  const syls = activeSyls(plan); if (!syls.length) return {};
  const raw = Object.fromEntries(syls.map((s) => [s.id, sylFrac(plan, s.id, d)])); const tot = Object.values(raw).reduce((a, b) => a + b, 0);
  return tot <= 0 ? Object.fromEntries(syls.map((s) => [s.id, 1 / syls.length])) : Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v / tot]));
}
function currentPhase(plan: Plan, d: Date) { let f; const s = ds(d); for (const ph of plan.phases) if (ph.start <= s && s <= ph.end) f = ph; return f; }
function phaseFracs(plan: Plan, d: Date): Record<string, number> | null {
  const ph = currentPhase(plan, d); if (!ph || !ph.subject_weights || !Object.keys(ph.subject_weights).length) return null;
  const sf = normSylFracs(plan, d); const raw: Record<string, number> = {};
  for (const syl of activeSyls(plan)) for (const sub of activeSubs(syl)) { const w = ph.subject_weights[sub.id]; raw[sub.id] = w !== undefined ? Math.max(0, Number(w)) : (sf[syl.id] ?? 0) * subFrac(plan, sub.id, syl.id, d); }
  const tot = Object.values(raw).reduce((a, b) => a + b, 0);
  return tot <= 0 ? Object.fromEntries(Object.keys(raw).map((k) => [k, 0])) : Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v / tot]));
}
function rotationSubjects(plan: Plan, syl: Syllabus, d: Date): Subject[] {
  const subs = activeSubs(syl); const id = plan.day_rotation[syl.id]?.[dayName(d)]; if (!id) return subs; const m = subs.filter((s) => s.id === id); return m.length ? m : subs;
}

// ───────────── schedule ─────────────
type QItem = { name: string; id: string; ch_id: string | null; is_subtopic: boolean; hours_left: number };
export type ScheduleOpts = { loggedTodayHours?: number; weakness?: Record<string, number> };

function buildQueues(plan: Plan, weakness?: Record<string, number>): Record<string, QItem[]> {
  const q: Record<string, QItem[]> = {};
  for (const syl of plan.syllabuses) for (const sub of syl.subjects) {
    if (sub.active === false) continue; const items: QItem[] = [];
    const chs = weakness ? [...sub.chapters].map((c, i) => ({ c, i })).sort((a, b) => (weakness[b.c.id] ?? 0) - (weakness[a.c.id] ?? 0) || a.i - b.i).map((x) => x.c) : sub.chapters;
    for (const ch of chs) {
      if (ch.status === "done") continue;
      if (hasSt(ch)) { for (const st of ch.subtopics!) { if (st.status === "done") continue; const rem = Math.max(0, st.hours_learn - (st.hours_spent || 0)); if (rem >= MIN_LEARN) items.push({ name: `${ch.name}  ›  ${st.name}`, id: st.id, ch_id: ch.id, is_subtopic: true, hours_left: rem }); } }
      else { const rem = chRemaining(ch); if (rem >= MIN_LEARN) items.push({ name: ch.name, id: ch.id, ch_id: null, is_subtopic: false, hours_left: rem }); }
    }
    q[sub.id] = items;
  }
  return q;
}
const qLeft = (q: QItem[] | undefined) => (q ?? []).reduce((a, c) => a + c.hours_left, 0);

function assignHours(syl: Syllabus, sub: Subject, hours: number, queues: Record<string, QItem[]>, out: PlanBlock[]) {
  let left = hours; const tried = new Set<string>();
  while (left >= MIN_LEARN) {
    let src: Subject | undefined = !tried.has(sub.id) && queues[sub.id]?.length ? sub : undefined;
    if (!src) { let best = -1; for (const s of syl.subjects) { if (tried.has(s.id) || !queues[s.id]?.length) continue; const l = qLeft(queues[s.id]); if (l > best) { best = l; src = s; } } }
    if (!src) break; tried.add(src.id); const queue = queues[src.id];
    while (left >= MIN_LEARN && queue.length) {
      const it = queue[0]; const assign = Math.min(left, it.hours_left); if (assign < MIN_LEARN) break;
      out.push({ type: "learn", syllabus_id: syl.id, syllabus_name: syl.name, subject_id: src.id, subject_name: src.name, chapter_id: it.ch_id ?? it.id, chapter_name: it.name, subtopic_id: it.is_subtopic ? it.id : null, hours: r2(assign), color: src.color ?? syl.color });
      left -= assign; it.hours_left -= assign; if (it.hours_left < MIN_LEARN) queue.shift();
    }
  }
  if (left >= MIN_LEARN) out.push({ type: "overflow_practice", syllabus_id: syl.id, syllabus_name: syl.name, subject_id: sub.id, subject_name: sub.name, chapter_id: null, chapter_name: "Practice / Revision", subtopic_id: null, hours: r2(left), color: sub.color ?? syl.color });
}

/** Day-by-day plan: { "YYYY-MM-DD": blocks }. Learning chapters are consumed in order; Sundays/holidays are practice days. */
export function computeSchedule(plan: Plan, from: Date, days: number, opts: ScheduleOpts = {}): Record<string, PlanBlock[]> {
  const out: Record<string, PlanBlock[]> = {}; if (!plan.syllabuses.length) return out;
  const queues = buildQueues(plan, opts.weakness);
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i); const s = ds(d); let avail = availHours(plan, d);
    if (i === 0 && opts.loggedTodayHours) avail = Math.max(0, avail - opts.loggedTodayHours);
    if (avail <= 0) continue;
    const isRev = d.getDay() === 0 || plan.holidays.includes(s); const blocks: PlanBlock[] = []; const sf = normSylFracs(plan, d); const pf = phaseFracs(plan, d);
    if (isRev) {
      for (const syl of activeSyls(plan)) {
        const subs = activeSubs(syl); if (!subs.length) continue;
        const shares: Record<string, number> = pf ? Object.fromEntries(subs.map((u) => [u.id, avail * (pf[u.id] ?? 0)])) : (() => {
          const raw = Object.fromEntries(subs.map((u) => [u.id, subFrac(plan, u.id, syl.id, d)])); const tot = Object.values(raw).reduce((a, b) => a + b, 0) || 1; const sh = avail * (sf[syl.id] ?? 0);
          return Object.fromEntries(subs.map((u) => [u.id, sh * (raw[u.id] / tot)]));
        })();
        for (const u of subs) { const h = r2(shares[u.id]); if (h >= MIN_REV) blocks.push({ type: "revision", syllabus_id: syl.id, syllabus_name: syl.name, subject_id: u.id, subject_name: u.name, chapter_id: null, chapter_name: "Practice · Revision · Tests", subtopic_id: null, hours: h, color: u.color ?? syl.color }); }
      }
    } else if (pf) {
      const today: [Syllabus, Subject][] = []; for (const syl of activeSyls(plan)) for (const u of rotationSubjects(plan, syl, d)) today.push([syl, u]);
      const raw = Object.fromEntries(today.map(([, u]) => [u.id, pf[u.id] ?? 0])); const tot = Object.values(raw).reduce((a, b) => a + b, 0) || 1; let used = 0;
      for (const [syl, u] of today) { let h = r2(avail * (raw[u.id] / tot)); h = Math.min(h, avail - used); if (h < MIN_LEARN) continue; assignHours(syl, u, h, queues, blocks); used += h; }
    } else {
      let used = 0;
      for (const syl of activeSyls(plan)) {
        let sh = r2(avail * (sf[syl.id] ?? 0)); sh = Math.min(sh, avail - used); if (sh < MIN_LEARN) continue;
        const subs = rotationSubjects(plan, syl, d); if (!subs.length) { used += sh; continue; }
        const raw = Object.fromEntries(subs.map((u) => [u.id, subFrac(plan, u.id, syl.id, d)])); const tot = Object.values(raw).reduce((a, b) => a + b, 0) || 1;
        for (const u of subs) { if (u.active === false) continue; const h = r2(sh * (raw[u.id] / tot)); if (h < MIN_LEARN) continue; assignHours(syl, u, h, queues, blocks); }
        used += sh;
      }
    }
    if (blocks.length) out[s] = blocks;
  }
  return out;
}

// ───────────── timed day ─────────────
function fpActive(fp: FixedPeriod, d: Date) {
  if (!(fp.weekdays ?? [...DAYS]).includes(dayName(d))) return false; const r = fp.date_ranges ?? []; if (!r.length) return true; const s = ds(d); return r.some((x) => x.start <= s && s <= x.end);
}
/** Free study slots [start,end) in minutes after removing sleep and fixed periods (and, for today, everything before `fromMin`). */
export function freeSlots(plan: Plan, d: Date, fromMin = 0): [number, number][] {
  const cfg = plan.day_config; const wake = hmToMin(cfg.sleep_end, 420); let bed = hmToMin(cfg.sleep_start, 1380); if (bed <= wake) bed += 1440;
  const blocked: [number, number][] = []; if (wake > 0) blocked.push([0, wake]); if (bed < 1440) blocked.push([bed, 1440]); if (fromMin > 0) blocked.push([0, fromMin]);
  for (const fp of cfg.fixed_periods) { if (!fpActive(fp, d)) continue; const a = hmToMin(fp.start), b = hmToMin(fp.end); if (b > a) blocked.push([a, b]); }
  blocked.sort((a, b) => a[0] - b[0]); const merged: [number, number][] = [];
  for (const [a, b] of blocked) { const l = merged[merged.length - 1]; if (l && a <= l[1]) l[1] = Math.max(l[1], b); else merged.push([a, b]); }
  const free: [number, number][] = []; let prev = 0; for (const [a, b] of merged) { if (a > prev) free.push([prev, a]); prev = Math.max(prev, b); } if (prev < 1440) free.push([prev, 1440]);
  return free.filter(([a, b]) => b - a >= Math.max(1, Math.round(MIN_LEARN * 60)));
}

/** Places a day's blocks into its free slots (learning first, practice after; scaled down if the day is too full). */
export function buildTimedDay(plan: Plan, d: Date, blocks: PlanBlock[], nowMin = 0): TimedBlock[] {
  const res: TimedBlock[] = []; const s = ds(d); const cfg = plan.day_config;
  for (const fp of cfg.fixed_periods) if (fpActive(fp, d)) { const a = hmToMin(fp.start), b = hmToMin(fp.end); if (b > a) res.push({ kind: "fixed", name: fp.name, start_min: a, end_min: b, key: `${s}:fixed:${fp.name}:${a}` }); }
  const wake = hmToMin(cfg.sleep_end, 420), bed = hmToMin(cfg.sleep_start, 1380);
  if (wake > 0) res.push({ kind: "sleep", name: "Sleep", start_min: 0, end_min: wake, key: `${s}:sleep:0` }); if (bed < 1440 && bed > wake) res.push({ kind: "sleep", name: "Sleep", start_min: bed, end_min: 1440, key: `${s}:sleep:1` });
  const from = nowMin > 0 ? Math.ceil(nowMin / 5) * 5 : 0; const slots = freeSlots(plan, d, from); const totalFree = slots.reduce((a, [x, y]) => a + (y - x), 0) / 60;
  const learnFirst = d.getDay() !== 0 && !plan.holidays.includes(s); const ordered = learnFirst ? [...blocks.filter((b) => b.type === "learn"), ...blocks.filter((b) => b.type !== "learn")] : blocks;
  const sched = ordered.reduce((a, b) => a + b.hours, 0); const scale = Math.min(1, totalFree / Math.max(sched, 0.001));
  let si = 0, pos = slots[0]?.[0] ?? 0, end = slots[0]?.[1] ?? 0; let n = 0;
  for (const b of ordered) {
    let need = Math.max(Math.round(MIN_LEARN * 60), Math.round(b.hours * scale * 60));
    while (need > 0 && si < slots.length) {
      const avail = end - pos; if (avail < Math.round(MIN_LEARN * 60)) { si++; if (si >= slots.length) break; pos = slots[si][0]; end = slots[si][1]; continue; }
      const take = Math.min(need, avail); res.push({ kind: "study", name: b.subject_name, start_min: pos, end_min: pos + take, block: b, key: `${s}:${b.subject_id}:${b.subtopic_id ?? b.chapter_id ?? b.type}:${n++}` });
      pos += take; need -= take;
    }
  }
  return res.sort((a, b) => a.start_min - b.start_min);
}

// ───────────── logs / export ─────────────
export const trackedHours = (rows: TrackedRow[], day?: string, subjectId?: string) => rows.filter((r) => (!day || r.day === day) && (!subjectId || r.subject_id === subjectId)).reduce((a, r) => a + r.seconds, 0) / 3600;

/** The plan including timer-tracked time, with time_log entries so the local StudyCard planner shows the same history. */
export function exportPlan(plan: Plan, rows: TrackedRow[]): Plan {
  const p = applyTracked(plan, rows); const names = new Map<string, string>(); const chs = new Map<string, string>();
  for (const e of allChapters(p)) { names.set(e.subject.id, e.subject.name); chs.set(e.chapter.id, e.chapter.name); }
  for (const e of allSubjects(p)) names.set(e.subject.id, e.subject.name);
  for (const r of rows) {
    const day = (p.time_log[r.day] ??= { journal: "", entries: [] });
    day.entries = day.entries.filter((x) => !(x.note === "Lock in timer" && x.subject_id === r.subject_id && x.chapter_id === r.chapter_id && (x.subtopic_id ?? null) === r.subtopic_id && x.type === r.kind));
    day.entries.push({ subject_id: r.subject_id, subject_name: names.get(r.subject_id) ?? r.subject_id, chapter_id: r.chapter_id, chapter_name: r.chapter_id ? chs.get(r.chapter_id) ?? r.chapter_id : "General", subtopic_id: r.subtopic_id, hours: r2(r.seconds / 3600), type: r.kind, note: "Lock in timer" });
  }
  return p;
}

/** Hours left vs hours available until the subject's next exam (or all remaining days): a plain "are you on track" signal. */
export function subjectOutlook(plan: Plan, subject: Subject, from: Date, horizon = 365) {
  const left = subject.chapters.reduce((a, c) => a + chRemaining(c), 0);
  const exam = (subject.exams ?? []).map((e) => parseDs(e.date)).filter((x): x is Date => !!x && x >= from).sort((a, b) => +a - +b)[0] ?? null;
  const sched = computeSchedule(plan, from, Math.min(horizon, exam ? Math.max(1, daysBetween(from, exam)) : horizon)); let planned = 0;
  for (const bl of Object.values(sched)) for (const b of bl) if (b.subject_id === subject.id && b.type === "learn") planned += b.hours;
  return { left: r2(left), planned: r2(planned), exam, onTrack: left <= planned + 0.01 };
}
