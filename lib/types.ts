export type Profile = {
  id: string; display_name: string; avatar_url: string | null; timezone: string; timezone_manual: boolean;
  daily_goal_minutes: number; friend_code: string; custom_subjects: string[]; custom_activities: string[]; short_id: string; bio: string | null; profile_visibility: "friends" | "extended"; created_at: string;
};
export type Segment = { id: string; subject: string; topic: string | null; activity: string; started_at: string; ended_at: string | null };
export type ActiveSession = {
  id: string; status: "active" | "paused"; subject: string; topic: string | null; activity: string; description: string | null;
  room_id: string | null; started_at: string; elapsed_seconds: number; segment_seconds: number; server_now: string; segments: Segment[];
  mode: "stopwatch" | "countdown" | "pomodoro"; phase: "work" | "short" | "long"; phase_target_seconds: number | null; phase_remaining_seconds: number | null;
  pomo_completed: number; pomo_every: number | null; pomo_work: number | null; pomo_short: number | null; pomo_long: number | null;
};
export type Summary = {
  today_seconds: number; week_seconds: number; month_seconds: number; total_seconds: number; avg_daily_seconds: number;
  best_day: { day: string; seconds: number } | null; streak: number; consistency_score: number; timezone: string;
};
export type HoursRow = { user_id: string; display_name: string; avatar_url: string | null; seconds: number; rank: number };
export type ConsistencyRow = { user_id: string; display_name: string; avatar_url: string | null; score: number; days_studied: number; goals_met: number; streak: number; window_days: number; rank: number };
export type Friend = { id: string; display_name: string; avatar_url: string | null; since: string };
export type Group = { id: string; name: string; owner_id: string; invite_code: string; members: { user_id: string; display_name: string; avatar_url: string | null; role: string }[] };
export type RoomSummary = { id: string; name: string; status: "active" | "ended"; started_at: string; ended_at: string | null; is_owner: boolean; participants: number };
export type Participant = {
  user_id: string; display_name: string; avatar_url: string | null; joined_at: string; left_at: string | null;
  status: "idle" | "studying" | "paused"; subject: string | null; topic: string | null; activity: string | null; credited_seconds: number;
};
export type RoomState = {
  server_now: string; is_owner: boolean; participants: Participant[];
  room: { id: string; name: string; status: "active" | "ended"; started_at: string; ended_at: string | null; owner_id: string; invite_code: string | null; meet_url: string | null };
};
export type SegmentRow = {
  id: string; session_id: string; subject: string; topic: string | null; activity: string; description: string | null;
  is_manual: boolean; started_at: string; ended_at: string | null; study_sessions: { room_id: string | null; status: string } | null;
};
export const DEFAULT_SUBJECTS = ["Physics", "Chemistry", "Mathematics", "Computer Science", "English", "Other"];
export const DEFAULT_ACTIVITIES = ["Theory", "Numericals", "Past papers", "Revision", "Exercises", "Programming", "Practical work", "Other"];
