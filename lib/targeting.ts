/**
 * Targeting — what to study next, from test scores, PYQ practice and flashcard recall.
 * Same method as StudyCard: every question is a trial, older evidence decays (half-life 45 days), and chapters are ranked by the
 * Wilson lower bound so one lucky quiz can't make a chapter look strong. Priority = exam weightage × weakness ("marks at stake").
 */
import type { Card } from "./srs";
import { allChapters, parseDs, type Plan } from "./timeplan";

export const TG_HALFLIFE_DAYS = 45, TG_Z = 1.44;
export const PQ = { credit_notes: 0.5, credit_solution: 0, evidence_weight: 0.25, marks_per_q: 4, exam_max: 300 };

export function wilsonLower(succ: number, n: number, z = TG_Z): number | null {
  if (n <= 0) return null; const p = Math.max(0, Math.min(1, succ / n)); const denom = 1 + (z * z) / n; const center = p + (z * z) / (2 * n);
  const adj = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n); return Math.max(0, Math.min(1, (center - adj) / denom));
}
const daysAgo = (d: Date, today: Date) => Math.max(0, Math.round((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000));
const recency = (s: string | undefined, today: Date) => { const d = parseDs(s); return d ? 0.5 ** (daysAgo(d, today) / TG_HALFLIFE_DAYS) : 0.5; };

type Tot = { succ: number; n: number; tests: number; pq: number; last: string };
/** Per-chapter pooled evidence from the score log (chapter-linked entries) and the PYQ log. */
export function chapterTotals(plan: Plan, today: Date): Record<string, Tot> {
  const t: Record<string, Tot> = {}; const slot = (id: string) => (t[id] ??= { succ: 0, n: 0, tests: 0, pq: 0, last: "" });
  for (const e of plan.score_log) {
    if (!e.chapter_id) continue; const w = recency(e.date, today); const mx = Math.max(Number(e.max_score) || 0, 0.01); const sc = Math.max(0, Math.min(Number(e.score) || 0, mx));
    const s = slot(e.chapter_id); s.succ += w * sc; s.n += w * mx; s.tests++; if ((e.date ?? "") > s.last) s.last = e.date;
  }
  const unit = PQ.marks_per_q * PQ.evidence_weight;
  for (const e of plan.pq_log) {
    if (!e.chapter_id) continue; const alone = Math.max(0, +(e.alone ?? 0) || 0), notes = Math.max(0, +(e.notes ?? 0) || 0), sol = Math.max(0, +(e.solution ?? 0) || 0); const att = alone + notes + sol; if (att <= 0) continue;
    const w = recency(e.date, today); const s = slot(e.chapter_id); s.succ += w * unit * (alone + notes * PQ.credit_notes + sol * PQ.credit_solution); s.n += w * unit * att; s.pq += att; if ((e.date ?? "") > s.last) s.last = e.date;
  }
  return t;
}

export type ChapterRank = { chapter_id: string; name: string; subject_id: string; subject: string; weakness: number; avg_pct: number; tests: number; pq: number; last: string; weightage_share: number; impact: number };
/** Tested chapters, most "marks at stake" first. */
export function rankChapters(plan: Plan, today: Date): { ranked: ChapterRank[]; untested: { chapter_id: string; name: string; subject_id: string; subject: string; weightage_share: number }[] } {
  const tot = chapterTotals(plan, today); const ranked: ChapterRank[] = []; const untested: { chapter_id: string; name: string; subject_id: string; subject: string; weightage_share: number }[] = [];
  for (const sub of plan.syllabuses.flatMap((s) => s.subjects)) {
    if (sub.active === false || !sub.chapters.length) continue;
    const raw = sub.chapters.map((c) => (typeof c.weightage === "number" && c.weightage >= 0 ? c.weightage : null)); const pos = raw.filter((x): x is number => !!x); const fill = pos.length ? pos.reduce((a, b) => a + b, 0) / pos.length : 1;
    const eff = raw.map((x) => (x === null ? fill : x)); const sum = eff.reduce((a, b) => a + b, 0) || 1;
    sub.chapters.forEach((c, i) => {
      const share = eff[i] / sum; const t = tot[c.id];
      if (!t || t.n <= 0) { untested.push({ chapter_id: c.id, name: c.name, subject_id: sub.id, subject: sub.name, weightage_share: share }); return; }
      const wb = wilsonLower(t.succ, t.n) ?? 0; const weakness = 1 - wb;
      ranked.push({ chapter_id: c.id, name: c.name, subject_id: sub.id, subject: sub.name, weakness, avg_pct: Math.round((1000 * t.succ) / t.n) / 10, tests: t.tests, pq: t.pq, last: t.last, weightage_share: share, impact: weakness * share });
    });
  }
  ranked.sort((a, b) => b.impact - a.impact); untested.sort((a, b) => b.weightage_share - a.weightage_share); return { ranked, untested };
}

export type TopicStat = { topic: string; n: number; reviewed: number; avg_ease: number | null; weakness: number | null; decks: string[] };
/** Flashcard coverage + weakness per topic (weakness only counts cards that have been reviewed; ease 2.5 = solid, 1.3 = shaky). */
export function flashTopics(decks: { name: string; cards: Card[] }[]): TopicStat[] {
  const m = new Map<string, { n: number; eases: number[]; decks: Set<string> }>();
  for (const d of decks) for (const c of d.cards) { const k = c.topic.trim() || "(general)"; const e = m.get(k) ?? { n: 0, eases: [], decks: new Set<string>() }; e.n++; e.decks.add(d.name); if (c.last_review) e.eases.push(c.ease); m.set(k, e); }
  const rows: TopicStat[] = [...m.entries()].map(([topic, e]) => { const r = e.eases.length; const ae = r ? e.eases.reduce((a, b) => a + b, 0) / r : null; return { topic, n: e.n, reviewed: r, avg_ease: ae === null ? null : Math.round(ae * 100) / 100, weakness: ae === null ? null : Math.round(Math.max(0, Math.min(1, (2.5 - ae) / 1.2)) * 1000) / 1000, decks: [...e.decks].sort() }; });
  return rows.sort((a, b) => Number(a.reviewed > 0) - Number(b.reviewed > 0) || (a.reviewed === 0 ? b.n - a.n : (b.weakness ?? 0) - (a.weakness ?? 0)) || a.topic.localeCompare(b.topic));
}

/** Per-topic rows from the server (flash_topic_stats) → the same shape flashTopics() produces from raw cards. */
export type TopicRow = { kind: string; name: string; n: number; reviewed: number; avg_ease: number | null; decks: string[] };
export function topicStatsFromRows(rows: TopicRow[]): TopicStat[] {
  return rows.filter((r) => r.kind === "topic").map((r) => { const ae = r.reviewed > 0 && r.avg_ease !== null ? Number(r.avg_ease) : null; return { topic: r.name, n: r.n, reviewed: r.reviewed, avg_ease: ae, weakness: ae === null ? null : Math.round(Math.max(0, Math.min(1, (2.5 - ae) / 1.2)) * 1000) / 1000, decks: [...r.decks].sort() }; })
    .sort((a, b) => Number(a.reviewed > 0) - Number(b.reviewed > 0) || (a.reviewed === 0 ? b.n - a.n : (b.weakness ?? 0) - (a.weakness ?? 0)) || a.topic.localeCompare(b.topic));
}
/** Chapter-tagged cards count too: a card with chapter "Kinematics" informs that chapter even if its topic is something finer. */
export function chapterStatsFromRows(rows: TopicRow[]): TopicStat[] { return topicStatsFromRows(rows.map((r) => ({ ...r, kind: r.kind === "chapter" ? "topic" : "skip" }))); }

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/**
 * One 0..1 "study this soon" score per chapter id, blending test/PYQ weakness (weighted by exam share) with flashcard weakness for
 * cards whose chapter/topic matches the chapter name. Chapters with no evidence get a neutral 0.35 so they are neither buried nor pushed.
 * Feed the result to computeSchedule({weakness}) to make the auto-planner pick weak chapters first.
 */
export function chapterWeakness(plan: Plan, topics: TopicStat[], today: Date): Record<string, number> {
  const { ranked } = rankChapters(plan, today); const byCh = new Map(ranked.map((r) => [r.chapter_id, r])); const fl = new Map(topics.map((t) => [norm(t.topic), t])); const out: Record<string, number> = {};
  for (const { subject, chapter } of allChapters(plan)) {
    const nChap = subject.chapters.length || 1; const r = byCh.get(chapter.id); const f = fl.get(norm(chapter.name)); let w = 0.35;
    if (r) w = Math.min(1, r.weakness * (0.5 + 0.5 * Math.min(2, r.weightage_share * nChap)));
    if (f) { const fw = f.weakness ?? 0.5; w = r ? Math.min(1, 0.75 * w + 0.25 * fw) : f.weakness === null ? 0.45 : Math.max(0.2, fw); }
    out[chapter.id] = Math.round(w * 1000) / 1000;
  }
  return out;
}
/** Topic-name → weakness (lower-case) for ordering flashcard review. */
export function topicWeaknessMap(plan: Plan, topics: TopicStat[], today: Date): Record<string, number> {
  const cw = chapterWeakness(plan, topics, today); const out: Record<string, number> = {};
  for (const { chapter } of allChapters(plan)) out[chapter.name.trim().toLowerCase()] = cw[chapter.id] ?? 0;
  for (const t of topics) if (t.weakness !== null && out[t.topic.toLowerCase()] === undefined) out[t.topic.toLowerCase()] = t.weakness;
  return out;
}
