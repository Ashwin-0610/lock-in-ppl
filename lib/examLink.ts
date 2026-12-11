/**
 * Links the Exams page to the Planner: exams are matched to planner subjects by name and added to the plan *in memory*.
 * Nothing is written back to the saved plan, so editing or deleting an exam can never leave a stale copy behind.
 */
import { ds, type Plan } from "./timeplan";
import type { ExamView } from "./types";

const key = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** Exams that count for me: my own, plus shared ones I said I'm preparing for. Passed and archived ones are dropped. */
export function relevantExams(mine: ExamView[], shared: ExamView[]): ExamView[] {
  return [...mine, ...shared.filter((e) => e.my?.preparing)].filter((e) => !e.archived && e.days_left >= 0);
}

export function linkExams(plan: Plan, exams: ExamView[]): { plan: Plan; unmatched: ExamView[] } {
  const p = structuredClone(plan); const matched = new Set<string>();
  for (const syl of p.syllabuses) for (const sub of syl.subjects) {
    const hits = exams.filter((e) => key(e.subject) === key(sub.name));
    if (!hits.length) continue;
    hits.forEach((e) => matched.add(e.id));
    sub.exams = [...(sub.exams ?? []), ...hits.map((e) => ({ id: e.id, name: e.name, date: ds(new Date(e.exam_at)) }))];
  }
  return { plan: p, unmatched: exams.filter((e) => !matched.has(e.id)) };
}
