import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ExamCard, countdown } from "@/components/Exams";
import { RoomAchievements } from "@/components/RoomAchievements";
import type { ExamView, RoomState } from "@/lib/types";

const exam = (over: Partial<ExamView>): ExamView => ({
  id: "e1", name: "Mock paper", subject: "Physics", exam_at: "2030-01-01T10:00:00Z", description: "Ch 1-4", visibility: "groups", archived: false, days_left: 5, is_owner: true,
  owner: { id: "u1", display_name: "Alice", avatar_url: null, badge_icon: "🏆" }, groups: [{ id: "g1", name: "Squad" }], prep_progress: 40, target_hours: 20, daily_target_minutes: 60, studied_seconds: 7200,
  preparing_count: 1, preparing: ["Bob"], my: null, checklist: [{ id: "c1", text: "Past paper", done: true, done_count: 2 }], ...over,
});

describe("exam UI", () => {
  it("formats the countdown", () => { expect(countdown(5)).toBe("5 days"); expect(countdown(1)).toBe("Tomorrow"); expect(countdown(0)).toBe("Today"); expect(countdown(-2)).toBe("Passed"); });
  it("shows owner controls and private targets to the owner", () => {
    const html = renderToStaticMarkup(<ExamCard exam={exam({})} onChange={() => {}} onEdit={() => {}} />);
    expect(html).toContain("Mock paper"); expect(html).toContain("Preparation progress"); expect(html).toContain("Edit / share"); expect(html).toContain("2.0 / 20 h"); expect(html).toContain("Squad");
  });
  it("shows only the shared facts and the participant's own controls to others", () => {
    const html = renderToStaticMarkup(<ExamCard exam={exam({ is_owner: false, groups: null, prep_progress: null, target_hours: null, daily_target_minutes: null, studied_seconds: null, my: { preparing: true, goal_text: "Finish papers", goal_hours: 5, progress: 20 } })} onChange={() => {}} />);
    expect(html).toContain("Mock paper"); expect(html).toContain("You are preparing"); expect(html).toContain("Finish papers"); expect(html).not.toContain("Preparation progress"); expect(html).not.toContain("Edit / share"); expect(html).not.toContain("Study target");
  });
});

describe("room achievements UI", () => {
  const state = { total_seconds: 60 * 3600, achievements: [{ milestone_hours: 50, unlocked_at: "2030-01-01T00:00:00Z" }], participants: [
    { user_id: "a", display_name: "Alice", avatar_url: null, badge_icon: "🏆", joined_at: "", left_at: null, status: "idle", subject: null, topic: null, activity: null, credited_seconds: 40 * 3600 },
    { user_id: "b", display_name: "Bob", avatar_url: null, joined_at: "", left_at: null, status: "idle", subject: null, topic: null, activity: null, credited_seconds: 20 * 3600 }] } as unknown as RoomState;
  it("renders unlocked milestones, progress to the next one and contributions", () => {
    const html = renderToStaticMarkup(<RoomAchievements state={state} />);
    expect(html).toContain("60.0 h together"); expect(html).toContain("Next: 100 hours"); expect(html).toContain("Unlocked"); expect(html).toContain("67%"); expect(html).toContain("33%");
  });
});
