import { describe, expect, it } from "vitest";
import type { Card } from "./srs";
import { chapterWeakness, flashTopics, rankChapters, wilsonLower } from "./targeting";
import { blankPlan, parseDs } from "./timeplan";

const T = parseDs("2026-12-09")!;
const card = (topic: string, o: Partial<Card> = {}): Card => ({ id: topic + Math.random(), q: "q", a: "a", topic, chapter: "", image_q: null, image_a: null, interval: 1, reps: 0, ease: 2.5, last_review: null, ...o });
function plan() {
  const p = blankPlan();
  p.syllabuses = [{ id: "s", name: "JEE", subjects: [{ id: "phy", name: "Physics", chapters: [{ id: "kin", name: "Kinematics", hours_learn: 2, weightage: 10 }, { id: "opt", name: "Optics", hours_learn: 2, weightage: 10 }, { id: "wav", name: "Waves", hours_learn: 2, weightage: 10 }] }] }];
  return p;
}

describe("wilson", () => {
  it("is conservative with little data and approaches the true rate with a lot", () => {
    expect(wilsonLower(1, 1)!).toBeLessThan(0.7); expect(wilsonLower(90, 100)!).toBeGreaterThan(0.8); expect(wilsonLower(0, 0)).toBeNull(); expect(wilsonLower(5, 5)!).toBeLessThan(wilsonLower(50, 50)!);
  });
});
describe("ranking", () => {
  it("ranks weak, heavy chapters first; unscored chapters are listed separately", () => {
    const p = plan(); p.score_log = [{ id: "1", date: "2026-12-08", name: "t", chapter_id: "kin", score: 20, max_score: 100 }, { id: "2", date: "2026-12-08", name: "t", chapter_id: "opt", score: 90, max_score: 100 }];
    const r = rankChapters(p, T); expect(r.ranked.map((x) => x.chapter_id)).toEqual(["kin", "opt"]); expect(r.untested.map((x) => x.chapter_id)).toEqual(["wav"]);
  });
  it("old evidence decays", () => {
    const p = plan(); p.score_log = [{ id: "1", date: "2025-01-01", name: "old", chapter_id: "kin", score: 0, max_score: 100 }, { id: "2", date: "2026-12-08", name: "new", chapter_id: "kin", score: 100, max_score: 100 }];
    expect(rankChapters(p, T).ranked[0].avg_pct).toBeGreaterThan(95);
  });
  it("PYQ practice counts as weaker evidence", () => {
    const p = plan(); p.pq_log = [{ id: "a", date: "2026-12-08", chapter_id: "kin", alone: 2, notes: 0, solution: 8 }]; const r = rankChapters(p, T).ranked[0]; expect(r.pq).toBe(10); expect(r.avg_pct).toBe(20);
  });
});
describe("flashcards feed targeting", () => {
  it("not-yet-reviewed topics first, then weakest recall", () => {
    const rows = flashTopics([{ name: "d", cards: [card("Waves"), card("Waves"), card("Kinematics", { last_review: "2026-12-01", ease: 1.3 }), card("Optics", { last_review: "2026-12-01", ease: 2.4 })] }]);
    expect(rows.map((x) => x.topic)).toEqual(["Waves", "Kinematics", "Optics"]); expect(rows[1].weakness).toBe(1);
  });
  it("blends test and flashcard weakness per chapter", () => {
    const p = plan(); p.score_log = [{ id: "1", date: "2026-12-08", name: "t", chapter_id: "kin", score: 90, max_score: 100 }];
    const w = chapterWeakness(p, flashTopics([{ name: "d", cards: [card("Kinematics", { last_review: "2026-12-01", ease: 1.3 }), card("Optics", { last_review: "2026-12-01", ease: 1.3 })] }]), T);
    expect(w.opt).toBeGreaterThan(w.kin); expect(w.wav).toBe(0.35);
  });
});
