import { Badge } from "@/components/ui";
import { formatDuration } from "@/lib/time";
import type { SegmentRow } from "@/lib/types";

export const segSeconds = (s: { started_at: string; ended_at: string | null }) => (s.ended_at ? (Date.parse(s.ended_at) - Date.parse(s.started_at)) / 1000 : 0);
const t = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function SegmentItem({ s, showDate, actions }: { s: SegmentRow; showDate?: boolean; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{s.subject}{s.topic ? <span className="font-normal text-mute"> · {s.topic}</span> : null}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-mute">
          <span>{s.activity}</span>
          <Badge tone={s.is_manual ? "warn" : "neutral"}>{s.is_manual ? "Manual" : "Timer"}</Badge>
          {s.study_sessions?.room_id && <Badge tone="accent">Room</Badge>}
          {!s.ended_at && <Badge tone="good">Running</Badge>}
        </p>
        {s.description && <p className="mt-1 text-xs text-mute">{s.description}</p>}
      </div>
      <div className="flex items-center gap-3 text-right">
        <div>
          <p className="num text-sm font-medium">{s.ended_at ? formatDuration(segSeconds(s)) : "—"}</p>
          <p className="num text-xs text-mute">{showDate ? new Date(s.started_at).toLocaleDateString([], { month: "short", day: "numeric" }) + " " : ""}{t(s.started_at)}{s.ended_at ? `–${t(s.ended_at)}` : ""}</p>
        </div>
        {actions}
      </div>
    </div>
  );
}
