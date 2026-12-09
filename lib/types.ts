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
export type HoursRow = { user_id: string; display_name: string; avatar_url: string | null; seconds: number; rank: number; badge_icon?: string | null; badge_name?: string | null };
export type ConsistencyRow = { user_id: string; display_name: string; avatar_url: string | null; score: number; days_studied: number; goals_met: number; streak: number; window_days: number; rank: number; badge_icon?: string | null; badge_name?: string | null };
export type Friend = { id: string; display_name: string; avatar_url: string | null; since: string };
export type Group = { id: string; name: string; owner_id: string; invite_code: string; members: { user_id: string; display_name: string; avatar_url: string | null; role: string }[] };
export type RoomSummary = { id: string; name: string; status: "active" | "ended"; started_at: string; ended_at: string | null; is_owner: boolean; participants: number };
export type Participant = {
  user_id: string; display_name: string; avatar_url: string | null; joined_at: string; left_at: string | null;
  badge_icon?: string | null; badge_name?: string | null; status: "idle" | "studying" | "paused"; subject: string | null; topic: string | null; activity: string | null; credited_seconds: number;
};
export type RoomState = {
  total_seconds: number; achievements: { milestone_hours: number; unlocked_at: string }[];
  server_now: string; is_owner: boolean; participants: Participant[];
  room: { id: string; name: string; status: "active" | "ended"; started_at: string; ended_at: string | null; owner_id: string; invite_code: string | null; meet_url: string | null };
};
export type SegmentRow = {
  id: string; session_id: string; subject: string; topic: string | null; activity: string; description: string | null;
  is_manual: boolean; started_at: string; ended_at: string | null; study_sessions: { room_id: string | null; status: string } | null;
};
export const DEFAULT_SUBJECTS = ["Physics", "Chemistry", "Mathematics", "Computer Science", "English", "Other"];
export const DEFAULT_ACTIVITIES = ["Theory", "Numericals", "Past papers", "Revision", "Exercises", "Programming", "Practical work", "Other"];

export type Badge = { id: string; name: string; description: string; icon: string; category?: string; unlocked_at: string | null };
export type ExamView = {
  id: string; name: string; subject: string; exam_at: string; description: string | null; visibility: "private" | "friends" | "groups"; archived: boolean; days_left: number; is_owner: boolean;
  owner: { id: string; display_name: string; avatar_url: string | null; badge_icon: string | null };
  groups: { id: string; name: string }[] | null; prep_progress: number | null; target_hours: number | null; daily_target_minutes: number | null; studied_seconds: number | null;
  preparing_count: number; preparing: string[]; my: { preparing: boolean; goal_text: string | null; goal_hours: number | null; progress: number } | null;
  checklist: { id: string; text: string; done: boolean; done_count: number }[];
};
export type FeedItem = { id: string; user_id: string; display_name: string; avatar_url: string | null; message: string | null; created_at: string; badge: { id: string; name: string; icon: string; description: string }; reactions: { emoji: string; count: number; mine: boolean }[] };
export type Notification = { id: string; kind: string; title: string; body: string | null; link: string | null; created_at: string; read_at: string | null };
