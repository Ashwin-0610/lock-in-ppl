import { describe, expect, it } from "vitest";
import { buildQueue, isDue, nextLabel, review, type Card } from "./srs";

const card = (o: Partial<Card> = {}): Card => ({ id: "1", q: "q", a: "a", topic: "T", chapter: "", image_q: null, image_a: null, interval: 1, reps: 0, ease: 2.5, last_review: null, ...o });
const D = (s: string) => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));

describe("review (StudyCard rules)", () => {
  it("correct answers go 1 → 4 → ×ease, capped at 64", () => {
    let c = review(card(), true, D("2026-01-01")); expect([c.interval, c.reps, c.last_review]).toEqual([1, 1, "2026-01-01"]);
    c = review(c, true, D("2026-01-02")); expect(c.interval).toBe(4);
    c = review(c, true, D("2026-01-06")); expect(c.interval).toBe(10); // 4 × 2.5
    for (let i = 0; i < 6; i++) c = review(c, true, D("2026-02-01")); expect(c.interval).toBe(64);
  });
  it("wrong answers reset to 1 day and lower ease (min 1.3)", () => {
    let c = card({ reps: 5, interval: 20, ease: 2.5 }); c = review(c, false, D("2026-01-01")); expect([c.interval, c.reps, c.ease]).toEqual([1, 0, 2.3]);
    for (let i = 0; i < 10; i++) c = review(c, false, D("2026-01-01")); expect(c.ease).toBe(1.3);
  });
  it("due dates", () => {
    const c = card({ last_review: "2026-01-01", interval: 4 }); expect(isDue(c, D("2026-01-04"))).toBe(false); expect(isDue(c, D("2026-01-05"))).toBe(true); expect(nextLabel(c, D("2026-01-04"))).toBe("tomorrow"); expect(nextLabel(card(), D("2026-01-04"))).toBe("new");
  });
});

describe("queue", () => {
  it("reviews before new cards; shaky and overdue first; respects the new-card limit", () => {
    const today = D("2026-01-20");
    const cards = [card({ id: "ok", last_review: "2026-01-15", interval: 4, ease: 2.5 }), card({ id: "shaky", last_review: "2026-01-15", interval: 4, ease: 1.3 }), card({ id: "old", last_review: "2026-01-01", interval: 4, ease: 2.5 }), card({ id: "n1" }), card({ id: "n2" }), card({ id: "n3" })];
    expect(buildQueue(cards, today, { newLimit: 2 }).map((c) => c.id)).toEqual(["old", "shaky", "ok", "n1", "n2"]);
  });
  it("weak topics jump ahead among new cards", () => {
    const q = buildQueue([card({ id: "a", topic: "Easy" }), card({ id: "b", topic: "Hard" })], D("2026-01-20"), { topicWeakness: { hard: 0.9 } }); expect(q[0].id).toBe("b");
  });
});
