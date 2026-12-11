/** Spaced repetition — the same rules as the StudyCard terminal/browser flashcards, so decks move between both unchanged. */

export const SRS_MAX = 64;       // longest interval in days
export const EASE_MIN = 1.3, EASE_MAX = 2.5;

export type Card = {
  id: string; q: string; a: string; topic: string; chapter: string; image_q: string | null; image_a: string | null;
  interval: number; reps: number; ease: number; last_review: string | null;
};

const p2 = (n: number) => String(n).padStart(2, "0");
export const dayStr = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
function parse(s: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
const diffDays = (a: Date, b: Date) => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);

/** Days until the card is due (≤0 = due now). `null` = never reviewed (new). */
export function daysUntilDue(c: Card, today: Date): number | null {
  const last = parse(c.last_review); if (!last) return null;
  return Math.max(1, Math.floor(c.interval || 1)) - diffDays(last, today);
}
export const isNew = (c: Card) => !c.last_review;
export const isDue = (c: Card, today: Date) => { const d = daysUntilDue(c, today); return d === null || d <= 0; };

/** Correct: 1 → 4 → interval × ease (max 64 days), ease +0.1 (max 2.5). Wrong: back to 1 day, ease −0.2 (min 1.3). */
export function review(c: Card, correct: boolean, today: Date): Card {
  const iv = Math.max(1, Math.floor(c.interval || 1)), ease = c.ease || EASE_MAX, reps = c.reps || 0;
  let nIv: number, nEase: number, nReps: number;
  if (correct) { nIv = reps === 0 ? 1 : reps === 1 ? 4 : Math.min(Math.round(iv * ease), SRS_MAX); nEase = Math.min(EASE_MAX, ease + 0.1); nReps = reps + 1; }
  else { nIv = 1; nEase = Math.max(EASE_MIN, ease - 0.2); nReps = 0; }
  return { ...c, interval: nIv, ease: Math.round(nEase * 100) / 100, reps: nReps, last_review: dayStr(today) };
}

export function nextLabel(c: Card, today: Date): string {
  const d = daysUntilDue(c, today); if (d === null) return "new"; if (d <= 0) return "now"; if (d === 1) return "tomorrow"; if (d < 30) return `${d}d`; if (d < 365) return `${Math.floor(d / 30)}mo`; return `${Math.floor(d / 365)}yr`;
}

/**
 * Smart study queue: reviews first (most overdue + shakiest ease first), then up to `newLimit` new cards.
 * `topicWeakness` (0..1, from test data / flashcard stats) nudges cards in weak topics earlier within each group.
 */
export function buildQueue(cards: Card[], today: Date, opts: { newLimit?: number; topicWeakness?: Record<string, number>; topic?: string } = {}): Card[] {
  const weak = (c: Card) => opts.topicWeakness?.[(c.topic || "").trim().toLowerCase()] ?? 0;
  const pool = opts.topic ? cards.filter((c) => (c.topic || "(general)") === opts.topic) : cards;
  const due = pool.filter((c) => !isNew(c) && isDue(c, today)).map((c) => ({ c, s: -(daysUntilDue(c, today) ?? 0) * 1 + (EASE_MAX - (c.ease || EASE_MAX)) * 4 + weak(c) * 3 }));
  due.sort((a, b) => b.s - a.s);
  const fresh = pool.filter(isNew).sort((a, b) => weak(b) - weak(a)).slice(0, opts.newLimit ?? 20);
  return [...due.map((x) => x.c), ...fresh];
}
