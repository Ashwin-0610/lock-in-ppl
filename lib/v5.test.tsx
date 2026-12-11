import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ExamCard, countdown } from "@/components/Exams";
import { RoomAchievements } from "@/components/RoomAchievements";
import { BadgeMark } from "@/components/BadgeMark";
import type { ExamView, RoomState } from "@/lib/types";

const exam = (over: Partial<ExamView> = {}): ExamView => ({
  id: "e1", name: "Mock paper", subject: "Physics", exam_at: "2030-01-01T10:00:00Z", description: null, visibility: "friends", archived: false, days_left: 5, is_owner: false,
  owner: { id: "u1", display_name: "Alice", avatar_url: null, badge_icon: null }, groups: null, prep_progress: null, target_hours: null, daily_target_minutes: null, studied_seconds: null,
  preparing_count: 0, preparing: [], my: { preparing: false, goal_text: null, goal_hours: null, progress: 0 }, checklist: [], ...over,
});
const render = (e: ExamView) => renderToStaticMarkup(<ExamCard exam={e} onChange={() => {}} onEdit={() => {}} />);

describe("exam countdown boundaries", () => {
  it("covers today, tomorrow, far away and passed", () => {
    expect(countdown(0)).toBe("Today"); expect(countdown(1)).toBe("Tomorrow"); expect(countdown(2)).toBe("2 days"); expect(countdown(365)).toBe("365 days"); expect(countdown(-1)).toBe("Passed");
  });
  it("renders 'Today' and 'Tomorrow' instead of a bare number, and 'Passed' for finished exams", () => {
    expect(render(exam({ days_left: 0 }))).toContain("Today");
    expect(render(exam({ days_left: 1 }))).toContain("Tomorrow");
    const past = render(exam({ days_left: -3 })); expect(past).toContain("Passed"); expect(past).toContain("opacity-70");
    expect(render(exam({ days_left: 9 }))).toContain("days left");
  });
  it("flags exams within three days as urgent", () => {
    expect(render(exam({ days_left: 2 }))).toContain("text-warn"); expect(render(exam({ days_left: 10 }))).not.toContain("text-warn");
  });
});

describe("exam card — shared preparation", () => {
  it("never shows a 'preparing' line for a private exam", () => {
    const html = render(exam({ visibility: "private", is_owner: true, my: null, prep_progress: 0 }));
    expect(html).not.toContain("Preparing:"); expect(html).not.toContain("Nobody has joined");
  });
  it("says so when nobody has joined a shared exam", () => { expect(render(exam({ visibility: "groups" }))).toContain("Nobody has joined the preparation yet."); });
  it("lists participants and summarises overflow", () => {
    const html = render(exam({ preparing_count: 11, preparing: ["Bob", "Cara", "Dan", "Eve", "Fay", "Gus", "Hal", "Ivy"] }));
    expect(html).toContain("Preparing: Bob, Cara"); expect(html).toContain("+3");
  });
  it("offers a participant to join, and hides goal inputs until they do", () => {
    const html = render(exam());
    expect(html).toContain("Are you preparing for this exam?"); expect(html).toContain("I&#x27;m preparing"); expect(html).not.toContain("My goal"); expect(html).not.toContain("Save my goals");
  });
  it("shows a participant their private goal form once they are preparing, with the privacy note", () => {
    const html = render(exam({ my: { preparing: true, goal_text: "Past papers", goal_hours: 4, progress: 35 } }));
    expect(html).toContain("Your goals are private"); expect(html).toContain("Save my goals"); expect(html).toContain("35%");
  });
});

describe("exam card — privacy of owner-only data", () => {
  it("does not render targets, progress controls or edit controls for a viewer", () => {
    const html = render(exam({ visibility: "groups" }));
    for (const s of ["Preparation progress", "Study target", "Daily target", "Edit / share", "Archive", "Delete"]) expect(html).not.toContain(s);
  });
  it("shows the owner's targets and controls only to the owner", () => {
    const html = render(exam({ is_owner: true, my: null, prep_progress: 55, target_hours: 10, daily_target_minutes: 90, studied_seconds: 3600, groups: [{ id: "g", name: "Squad" }], visibility: "groups" }));
    expect(html).toContain("Preparation progress"); expect(html).toContain("55%"); expect(html).toContain("1.0 / 10 h"); expect(html).toContain("Daily target"); expect(html).toContain("Squad"); expect(html).toContain("Edit / share");
  });
  it("shows the exam owner's name to viewers but not to the owner", () => {
    expect(render(exam())).toContain("Alice"); expect(render(exam({ is_owner: true, my: null }))).not.toContain("Alice");
  });
  it("escapes user-supplied text (no HTML injection through names, descriptions or checklist items)", () => {
    const html = render(exam({ name: "<script>alert(1)</script>", description: "<img src=x onerror=alert(1)>", checklist: [{ id: "c", text: "<b>bold</b>", done: false, done_count: 0 }] }));
    expect(html).not.toContain("<script>"); expect(html).not.toContain("<img"); expect(html).not.toContain("<b>bold</b>"); expect(html).toContain("&lt;script&gt;");
  });
});

describe("exam card — checklist", () => {
  it("hides the checklist section for viewers when there are no items, but gives the owner an add form", () => {
    expect(render(exam())).not.toContain("Preparation checklist");
    const own = render(exam({ is_owner: true, my: null, prep_progress: 0 })); expect(own).toContain("Preparation checklist"); expect(own).toContain("Add a checklist item");
  });
  it("shows per-item completion counts only for shared exams, and delete buttons only to the owner", () => {
    const items = [{ id: "c1", text: "Chapter 1", done: true, done_count: 3 }];
    const shared = render(exam({ checklist: items })); expect(shared).toContain("3 done"); expect(shared).toContain("line-through"); expect(shared).not.toContain("Delete Chapter 1");
    expect(render(exam({ visibility: "private", is_owner: true, my: null, prep_progress: 0, checklist: items }))).not.toContain("3 done");
    expect(render(exam({ is_owner: true, my: null, prep_progress: 0, checklist: items }))).toContain("Delete Chapter 1");
  });
});

describe("room achievements — edge cases", () => {
  const p = (id: string, name: string, secs: number, icon?: string) => ({ user_id: id, display_name: name, avatar_url: null, badge_icon: icon ?? null, joined_at: "", left_at: null, status: "idle", subject: null, topic: null, activity: null, credited_seconds: secs });
  const st = (total: number, ach: number[], parts: ReturnType<typeof p>[]) => ({ total_seconds: total, achievements: ach.map((m) => ({ milestone_hours: m, unlocked_at: "2030-01-01T00:00:00Z" })), participants: parts }) as unknown as RoomState;

  it("handles an empty room without dividing by zero", () => {
    const html = renderToStaticMarkup(<RoomAchievements state={st(0, [], [p("a", "Alice", 0)])} />);
    expect(html).toContain("0.0 h together"); expect(html).toContain("Next: 50 hours"); expect(html).not.toContain("NaN"); expect(html).not.toMatch(/·\s*\d+%/); expect(html.match(/Locked/g)?.length).toBeGreaterThanOrEqual(4);
  });
  it("shows all four milestones and the celebration line when everything is unlocked", () => {
    const html = renderToStaticMarkup(<RoomAchievements state={st(1200 * 3600, [50, 100, 500, 1000], [p("a", "Alice", 1200 * 3600)])} />);
    expect(html).toContain("Every milestone unlocked"); expect(html).not.toContain("Next:"); expect(html).toContain("1,000 h"); expect(html).toContain("100%");
  });
  it("treats exactly 50 hours as reaching the first milestone (matches the server's >= rule)", () => {
    const html = renderToStaticMarkup(<RoomAchievements state={st(50 * 3600, [50], [p("a", "Alice", 50 * 3600)])} />); expect(html).toContain("Next: 100 hours");
  });
  it("orders members by contribution and shows each member's share", () => {
    const html = renderToStaticMarkup(<RoomAchievements state={st(100 * 3600, [50], [p("a", "Low", 10 * 3600), p("b", "High", 90 * 3600, "🏆")])} />);
    expect(html.indexOf("High")).toBeLessThan(html.indexOf("Low")); expect(html).toContain("90%"); expect(html).toContain("10%"); expect(html).toContain("High 🏆");
  });
  it("escapes member names", () => {
    const html = renderToStaticMarkup(<RoomAchievements state={st(3600, [], [p("a", "<img src=x onerror=1>", 3600)])} />); expect(html).not.toContain("<img"); expect(html).toContain("&lt;img");
  });
});

describe("featured badge marker", () => {
  it("renders nothing without a badge and an accessible label with one", () => {
    expect(renderToStaticMarkup(<BadgeMark icon={null} />)).toBe(""); expect(renderToStaticMarkup(<BadgeMark />)).toBe("");
    const html = renderToStaticMarkup(<BadgeMark icon="🏆" name="Thousand club" />); expect(html).toContain("🏆"); expect(html).toContain('aria-label="Thousand club"'); expect(html).toContain('role="img"');
  });
});
