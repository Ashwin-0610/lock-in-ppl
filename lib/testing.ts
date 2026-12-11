/** Test engine: choose questions from a bank, score with JEE-style marking, and turn results into plan score entries. */
import type { Question } from "./ndjson";
import type { Plan, ScoreEntry } from "./timeplan";
import { allChapters } from "./timeplan";

export type Response = number[] | number | null; // mcq/multi: chosen option indexes; numeric: the typed number
export type Item = { qid: string; topic: string; chapter: string; chosen: Response; correct: boolean; attempted: boolean; marks: number; max: number };
export type Result = { items: Item[]; score: number; max: number; correct: number; wrong: number; skipped: number; byTopic: { topic: string; score: number; max: number; correct: number; n: number }[] };

const same = (a: number[], b: number[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
export function isCorrect(q: Question, r: Response): boolean {
  if (r === null || r === undefined) return false;
  if (q.type === "numeric") { const a = Number(r), t = Number(q.answer); return Number.isFinite(a) && Math.abs(a - t) <= Math.max(0.01, Math.abs(t) * 1e-6); }
  return Array.isArray(r) && Array.isArray(q.answer) && same(r, q.answer);
}
export const isAttempted = (r: Response) => r !== null && r !== undefined && (Array.isArray(r) ? r.length > 0 : Number.isFinite(r));
export function scoreTest(qs: Question[], responses: Record<string, Response>): Result {
  const items: Item[] = qs.map((q) => {
    const r = responses[q.id] ?? null; const att = isAttempted(r); const ok = att && isCorrect(q, r);
    return { qid: q.id, topic: q.topic || "(general)", chapter: q.chapter, chosen: att ? r : null, correct: ok, attempted: att, marks: ok ? q.marks : att ? q.neg : 0, max: q.marks };
  });
  const by = new Map<string, { topic: string; score: number; max: number; correct: number; n: number }>();
  for (const it of items) { const e = by.get(it.topic) ?? { topic: it.topic, score: 0, max: 0, correct: 0, n: 0 }; e.score += it.marks; e.max += it.max; e.n++; if (it.correct) e.correct++; by.set(it.topic, e); }
  return { items, score: items.reduce((a, b) => a + b.marks, 0), max: items.reduce((a, b) => a + b.max, 0), correct: items.filter((i) => i.correct).length, wrong: items.filter((i) => i.attempted && !i.correct).length, skipped: items.filter((i) => !i.attempted).length, byTopic: [...by.values()].sort((a, b) => a.score / (a.max || 1) - b.score / (b.max || 1)) };
}

export type Filter = { topics?: string[]; chapters?: string[]; years?: number[]; count: number; types?: string[] };
export function pickQuestions(pool: Question[], f: Filter, rng: () => number = Math.random): Question[] {
  const ok = pool.filter((q) => (!f.topics?.length || f.topics.includes(q.topic || "(general)")) && (!f.chapters?.length || f.chapters.includes(q.chapter)) && (!f.years?.length || (q.year !== null && f.years.includes(q.year))) && (!f.types?.length || f.types.includes(q.type)));
  const a = [...ok]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, Math.max(0, f.count));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** One score_log entry per plan chapter the test touched (matched on the question's chapter, else topic, to a plan chapter name). Unmatched questions are reported. */
export function toScoreEntries(plan: Plan, qs: Question[], res: Result, name: string, date: string, id: () => string): { entries: ScoreEntry[]; unmatched: number } {
  const chs = allChapters(plan); const find = (q: Question) => chs.find((c) => norm(c.chapter.name) === norm(q.chapter || "") ) ?? chs.find((c) => norm(c.chapter.name) === norm(q.topic || ""));
  const groups = new Map<string, { e: ReturnType<typeof find> & object; score: number; max: number }>(); let unmatched = 0;
  qs.forEach((q, i) => { const c = find(q); if (!c) { unmatched++; return; } const g = groups.get(c.chapter.id) ?? { e: c, score: 0, max: 0 }; g.score += Math.max(0, res.items[i].marks); g.max += res.items[i].max; groups.set(c.chapter.id, g); });
  const entries: ScoreEntry[] = [...groups.values()].filter((g) => g.max > 0).map((g) => ({ id: id(), date, name, scope: "chapter", syllabus_id: g.e.syllabus.id, subject_id: g.e.subject.id, subject_name: g.e.subject.name, chapter_id: g.e.chapter.id, chapter_name: g.e.chapter.name, type: "chapter_test", score: Math.min(g.score, g.max), max_score: g.max, pct: Math.round((1000 * Math.min(g.score, g.max)) / g.max) / 10 }));
  return { entries, unmatched };
}
