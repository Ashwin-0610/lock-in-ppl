import { describe, expect, it } from "vitest";
import { linkExams, relevantExams } from "./examLink";
import { blankPlan, parseDs, subjectOutlook } from "./timeplan";
import type { ExamView } from "./types";

const exam = (o: Partial<ExamView>) => ({ id: "e1", name: "Mock", subject: "Physics", exam_at: "2026-12-20T12:00:00", days_left: 13, archived: false, my: null, ...o }) as ExamView;
const plan = () => { const p = blankPlan(); p.syllabuses = [{ id: "s", name: "JEE", subjects: [{ id: "phy", name: "Physics", chapters: [{ id: "k", name: "Kinematics", hours_learn: 5 }] }] }]; return p; };

describe("exam ↔ planner link", () => {
  it("matches by subject ignoring case and spacing, and feeds the on-track check", () => {
    const r = linkExams(plan(), [exam({ subject: "  physics " })]);
    const sub = r.plan.syllabuses[0].subjects[0];
    expect(subjectOutlook(r.plan, sub, parseDs("2026-12-07")!).exam).toEqual(parseDs("2026-12-20"));
    expect(r.unmatched).toEqual([]);
  });
  it("does not modify the saved plan and reports unmatched exams", () => {
    const p = plan(); const r = linkExams(p, [exam({}), exam({ id: "e2", subject: "Biology" })]);
    expect(p.syllabuses[0].subjects[0].exams).toBeUndefined();
    expect(r.unmatched.map((e) => e.id)).toEqual(["e2"]);
  });
  it("counts shared exams only when preparing, and drops passed or archived ones", () => {
    const prep = { preparing: true, goal_text: null, goal_hours: null, progress: 0 };
    const got = relevantExams([exam({ id: "own" }), exam({ id: "past", days_left: -1 }), exam({ id: "arch", archived: true })], [exam({ id: "yes", my: prep }), exam({ id: "no" })]);
    expect(got.map((e) => e.id)).toEqual(["own", "yes"]);
  });
});
