import { describe, expect, it } from "vitest";
import type { Question } from "./ndjson";
import { pickQuestions, scoreTest, toScoreEntries } from "./testing";
import { blankPlan } from "./timeplan";

const q = (id: string, o: Partial<Question> = {}): Question => ({ id, q: id, type: "mcq", options: ["a", "b", "c", "d"], answer: [1], topic: "T", chapter: "", year: null, source: "", marks: 4, neg: -1, solution: "", difficulty: "", ...o });
describe("scoring", () => {
  it("JEE style: +4 correct, −1 wrong, 0 unanswered; numeric has no negative by default", () => {
    const qs = [q("1"), q("2"), q("3"), q("4", { type: "numeric", options: [], answer: 2.5, neg: 0 }), q("5", { type: "multi", answer: [0, 2] })];
    const r = scoreTest(qs, { "1": [1], "2": [0], "4": 2.5, "5": [2, 0] });
    expect(r.items.map((i) => i.marks)).toEqual([4, -1, 0, 4, 4]); expect(r.score).toBe(11); expect(r.max).toBe(20); expect([r.correct, r.wrong, r.skipped]).toEqual([3, 1, 1]);
    expect(scoreTest([q("n", { type: "numeric", options: [], answer: 2.5, neg: 0 })], { n: 9 }).score).toBe(0);
    expect(scoreTest([q("m", { type: "multi", answer: [0, 2] })], { m: [0] }).items[0].correct).toBe(false);
  });
  it("breaks scores down by topic, weakest first", () => {
    const r = scoreTest([q("1", { topic: "A" }), q("2", { topic: "B" })], { "1": [1], "2": [0] }); expect(r.byTopic.map((t) => t.topic)).toEqual(["B", "A"]);
  });
});
describe("selection", () => {
  it("filters and caps", () => {
    const pool = [q("1", { topic: "A", year: 2019 }), q("2", { topic: "B", year: 2020 }), q("3", { topic: "A", year: 2020 })];
    expect(pickQuestions(pool, { topics: ["A"], count: 10 }, () => 0.5).map((x) => x.id).sort()).toEqual(["1", "3"]); expect(pickQuestions(pool, { years: [2020], count: 1 }).length).toBe(1); expect(pickQuestions(pool, { count: 0 })).toEqual([]);
  });
});
describe("plan integration", () => {
  it("creates one score entry per matched chapter and counts unmatched questions", () => {
    const p = blankPlan(); p.syllabuses = [{ id: "s", name: "S", subjects: [{ id: "phy", name: "Physics", chapters: [{ id: "kin", name: "Kinematics", hours_learn: 1 }] }] }];
    const qs = [q("1", { chapter: "kinematics" }), q("2", { topic: "Kinematics" }), q("3", { topic: "Optics" })]; const res = scoreTest(qs, { "1": [1], "2": [0] });
    const out = toScoreEntries(p, qs, res, "Mock", "2026-12-10", () => "id1"); expect(out.unmatched).toBe(1); expect(out.entries).toHaveLength(1); expect(out.entries[0]).toMatchObject({ chapter_id: "kin", score: 4, max_score: 8 });
  });
});
