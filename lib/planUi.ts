import type { PlanBlock } from "./timeplan";

export const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + "…");
export type BlockKind = "learn" | "revision" | "practice";
export const kindOfBlock = (b: PlanBlock): BlockKind => (b.type === "learn" ? "learn" : b.type === "revision" ? "revision" : "practice");
/** The labels a plan block is timed/logged under. Time is credited back to the plan item only for segments carrying exactly these labels. */
export function blockLabels(b: PlanBlock) {
  const learn = b.type === "learn";
  return { subject: clip(b.subject_name, 40), topic: learn ? clip(b.chapter_name, 80) : null, activity: learn ? "Theory" : b.type === "revision" ? "Revision" : "Exercises" };
}
export const hoursLabel = (h: number) => { const m = Math.round(h * 60); return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`; };
export const clock = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const PAL: Record<string, string> = { BCYN: "#22d3ee", BBLU: "#60a5fa", BMAG: "#e879f9", BGRN: "#4ade80", BYLW: "#facc15", BRED: "#f87171", BWHT: "#a3a3a3", BORG: "#fb923c" };
const FALL = ["#60a5fa", "#4ade80", "#e879f9", "#facc15", "#22d3ee", "#fb923c", "#f87171", "#a78bfa"];
/** StudyCard colour names (BCYN…) map to hex; anything else falls back to a stable colour from the id. */
export function subjectColor(color: string | undefined, id: string) { if (color && PAL[color]) return PAL[color]; if (color && /^#[0-9a-f]{3,8}$/i.test(color)) return color; let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return FALL[h % FALL.length]; }
