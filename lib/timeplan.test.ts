import { describe, expect, it } from "vitest";
import { applyTracked, availHours, blankPlan, buildTimedDay, computeSchedule, creditHours, ds, exportPlan, freeSlots, normalizePlan, parseDs, type Plan } from "./timeplan";

function jee(): Plan {
  const p = blankPlan();
  p.daily_hours = { monday: 6, tuesday: 6, wednesday: 6, thursday: 6, friday: 6, saturday: 6, sunday: 4 };
  p.syllabuses = [{ id: "syl", name: "JEE", subjects: [
    { id: "phy", name: "Physics", chapters: [{ id: "kin", name: "Kinematics", hours_learn: 4, hours_spent: 0, status: "pending" }, { id: "lom", name: "Laws of Motion", hours_learn: 6, hours_spent: 0 }] },
    { id: "mat", name: "Maths", chapters: [{ id: "cal", name: "Calculus", hours_learn: 5, hours_spent: 1 }] },
  ] }];
  return p;
}
const MON = parseDs("2026-12-07")!; // a Monday

describe("hours", () => {
  it("weekday hours, rest days, holidays, rules", () => {
    const p = jee(); expect(availHours(p, MON)).toBe(6);
    p.no_study_days.push("2026-12-07"); expect(availHours(p, MON)).toBe(0);
    p.no_study_days = []; p.hours_rules.push({ start: "2026-12-07", end: "2026-12-08", hours: 3 }); expect(availHours(p, MON)).toBe(3);
    p.holidays.push("2026-12-08"); expect(availHours(p, parseDs("2026-12-08")!)).toBe(16);
  });
});

describe("schedule", () => {
  it("splits a day between subjects and consumes chapters in order", () => {
    const s = computeSchedule(jee(), MON, 1)["2026-12-07"]; const sum = (id: string) => s.filter((b) => b.subject_id === id).reduce((a, b) => a + b.hours, 0);
    expect(sum("phy")).toBeCloseTo(3, 1); expect(sum("mat")).toBeCloseTo(3, 1);
    expect(s[0]).toMatchObject({ type: "learn", chapter_id: "kin" });
  });
  it("never schedules more learning than remains and overflows to practice", () => {
    const p = jee(); const sch = computeSchedule(p, MON, 14); let learn = 0, overflow = 0;
    for (const bl of Object.values(sch)) for (const b of bl) { if (b.type === "learn") learn += b.hours; if (b.type === "overflow_practice") overflow += b.hours; }
    expect(learn).toBeCloseTo(4 + 6 + 4, 1); expect(overflow).toBeGreaterThan(0);
  });
  it("Sunday is a practice day", () => { const sch = computeSchedule(jee(), parseDs("2026-12-13")!, 1)["2026-12-13"]; expect(sch.every((b) => b.type === "revision")).toBe(true); });
  it("already-logged hours today reduce today's plan", () => {
    const full = computeSchedule(jee(), MON, 1)["2026-12-07"].reduce((a, b) => a + b.hours, 0); const less = computeSchedule(jee(), MON, 1, { loggedTodayHours: 2 })["2026-12-07"].reduce((a, b) => a + b.hours, 0);
    expect(full - less).toBeCloseTo(2, 1);
  });
  it("weak chapters come first", () => { const s = computeSchedule(jee(), MON, 1, { weakness: { lom: 0.9, kin: 0.1 } })["2026-12-07"]; expect(s.find((b) => b.subject_id === "phy")!.chapter_id).toBe("lom"); });
  it("subject fractions and rotation", () => {
    const p = jee(); p.syllabuses[0].subjects[0].hours_daily_frac = 0.75; p.syllabuses[0].subjects[1].hours_daily_frac = 0.25;
    const s = computeSchedule(p, MON, 1)["2026-12-07"]; expect(s.filter((b) => b.subject_id === "phy").reduce((a, b) => a + b.hours, 0)).toBeCloseTo(4.5, 1);
    p.day_rotation = { syl: { monday: "mat" } }; p.syllabuses[0].subjects[1].chapters[0].hours_learn = 20; // enough Maths to fill the day, otherwise spare hours spill into Physics by design
    const r = computeSchedule(p, MON, 1)["2026-12-07"]; expect(new Set(r.map((b) => b.subject_id))).toEqual(new Set(["mat"]));
  });
});

describe("timed day", () => {
  it("keeps study blocks out of sleep and fixed periods", () => {
    const p = jee(); p.day_config.fixed_periods = [{ name: "School", start: "08:00", end: "15:00" }];
    const blocks = computeSchedule(p, MON, 1)["2026-12-07"]; const timed = buildTimedDay(p, MON, blocks);
    for (const t of timed.filter((x) => x.kind === "study")) { expect(t.start_min).toBeGreaterThanOrEqual(7 * 60); expect(t.end_min).toBeLessThanOrEqual(23 * 60); expect(t.start_min >= 15 * 60 || t.end_min <= 8 * 60).toBe(true); }
    expect(freeSlots(p, MON)).toEqual([[420, 480], [900, 1380]]);
  });
  it("today's plan starts after 'now'", () => {
    const p = jee(); const t = buildTimedDay(p, MON, computeSchedule(p, MON, 1)["2026-12-07"], 18 * 60 + 2).filter((x) => x.kind === "study");
    expect(Math.min(...t.map((x) => x.start_min))).toBeGreaterThanOrEqual(18 * 60 + 5);
  });
});

describe("tracking", () => {
  it("timer time reduces remaining learning and exports a time_log", () => {
    const p = jee(); const rows = [{ day: "2026-12-07", subject_id: "phy", chapter_id: "kin", subtopic_id: null, kind: "learn", seconds: 7200 }, { day: "2026-12-07", subject_id: "phy", chapter_id: "kin", subtopic_id: null, kind: "revision", seconds: 3600 }];
    const q = applyTracked(p, rows); expect(q.syllabuses[0].subjects[0].chapters[0].hours_spent).toBe(2); expect(p.syllabuses[0].subjects[0].chapters[0].hours_spent).toBe(0);
    const e = exportPlan(p, rows); expect(e.time_log["2026-12-07"].entries.map((x) => x.type).sort()).toEqual(["learn", "revision"]);
    expect(exportPlan(e, rows).time_log["2026-12-07"].entries.length).toBe(2);
  });
  it("subtopics fill in order and finish the chapter", () => {
    const ch: Parameters<typeof creditHours>[0] = { id: "c", name: "C", subtopics: [{ id: "a", name: "A", hours_learn: 1 }, { id: "b", name: "B", hours_learn: 2 }] };
    expect(creditHours(ch, 2)).toBe(2); expect(ch.subtopics![0].status).toBe("done"); expect(ch.subtopics![1].hours_spent).toBe(1); expect((ch as { status?: string }).status).toBe("learning");
    expect(creditHours(ch, 5)).toBe(1); expect((ch as { status?: string }).status).toBe("done");
  });
  it("normalizePlan repairs garbage", () => { const p = normalizePlan({ syllabuses: [{ id: "s", subjects: "nope" }, null], holidays: "x", day_config: 5 }); expect(p.syllabuses[0].subjects).toEqual([]); expect(p.holidays).toEqual([]); expect(ds(MON)).toBe("2026-12-07"); });
});
