import { describe, expect, it } from "vitest";
import { displayElapsed, formatClock, formatDuration, isSafeNext, manualRange, roomElapsed } from "./time";

describe("formatting", () => {
  it("formats clock and duration", () => {
    expect(formatClock(3725)).toBe("1:02:05");
    expect(formatClock(-4)).toBe("0:00:00");
    expect(formatDuration(5400)).toBe("1h 30m");
    expect(formatDuration(3600)).toBe("1h");
    expect(formatDuration(20)).toBe("<1m");
    expect(formatDuration(0)).toBe("0m");
  });
});

describe("manualRange", () => {
  it("builds a same-day range", () => {
    const r = manualRange("2026-03-10", "16:00", { end: "16:45" });
    expect((Date.parse(r.end) - Date.parse(r.start)) / 60000).toBe(45);
  });
  it("treats an earlier end time as crossing midnight", () => {
    const r = manualRange("2026-03-10", "23:30", { end: "00:30" });
    expect((Date.parse(r.end) - Date.parse(r.start)) / 60000).toBe(60);
  });
  it("supports duration entry", () => {
    const r = manualRange("2026-03-10", "09:00", { durationMinutes: 90 });
    expect((Date.parse(r.end) - Date.parse(r.start)) / 60000).toBe(90);
  });
});

describe("timer display", () => {
  it("adds monotonic time only while running", () => {
    expect(displayElapsed(100, true, 1000, 4000)).toBe(103);
    expect(displayElapsed(100, false, 1000, 4000)).toBe(100);
    expect(displayElapsed(100, true, 5000, 4000)).toBe(100); // never negative
  });
  it("computes room elapsed from the server clock", () => {
    expect(roomElapsed("2026-01-01T10:00:00Z", null, "2026-01-01T10:10:00Z", 0, 2000)).toBe(602);
    expect(roomElapsed("2026-01-01T10:00:00Z", "2026-01-01T10:30:00Z", "2026-01-01T11:00:00Z", 0, 9000)).toBe(1800);
  });
});

describe("isSafeNext", () => {
  it("only allows same-site paths", () => {
    expect(isSafeNext("/dashboard")).toBe(true);
    expect(isSafeNext("//evil.com")).toBe(false);
    expect(isSafeNext("https://evil.com")).toBe(false);
    expect(isSafeNext(null)).toBe(false);
  });
});
