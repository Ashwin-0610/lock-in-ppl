"use client";
import { useEffect } from "react";
import { Badge, Button } from "@/components/ui";
import { rpc, useQuery } from "@/lib/hooks";
import { PandaArt, usePandaState } from "@/components/Panda";
import { usePref } from "@/lib/prefs";
import { useActiveSession } from "@/lib/timer";
import { formatClock, formatDuration } from "@/lib/time";
import type { RoomSummary, Summary } from "@/lib/types";

/** Compact always-visible view: timer, controls, today's total and live room status. */
export function MiniTimer() {
  const t = useActiveSession();
  const summary = useQuery(() => rpc<Summary>("my_summary"), []);
  const rooms = useQuery(() => rpc<RoomSummary[]>("my_rooms"), []);
  useEffect(() => { const i = setInterval(() => { summary.reload(true); rooms.reload(true); }, 30000); return () => clearInterval(i); }, []);
  useEffect(() => { summary.reload(true); }, [t.session?.status]);
  const panda = usePandaState(); const [pandaPref] = usePref<"on" | "min" | "off">("panda", "on");
  const s = t.session; const live = (rooms.data ?? []).filter((r) => r.status === "active");

  return (
    <div className="relative min-h-screen bg-bg p-3 text-ink">
      {pandaPref !== "off" && <div className="pointer-events-none absolute right-2 top-9" aria-hidden><PandaArt state={panda} size={68} /></div>}
      {s ? (
        <>
          <div className="flex items-center justify-between"><Badge tone={s.status === "active" ? (s.phase === "work" ? "good" : "warn") : "neutral"}>{s.status === "active" ? (s.phase === "work" ? "Running" : "Break") : "Paused"}</Badge><span className="num text-xs text-mute">Today {summary.data ? formatDuration(summary.data.today_seconds) : "…"}</span></div>
          <p className={`num mt-1 font-display text-4xl font-semibold tracking-tight ${t.display.kind === "break" ? "text-warn" : ""}`}>{formatClock(t.display.seconds)}</p><p className="text-[11px] text-mute">{t.display.label}{s.mode === "pomodoro" ? ` · ${s.pomo_completed} done` : ""}</p>
          <p className="truncate text-xs text-mute">{s.subject}{s.topic ? ` · ${s.topic}` : ""} · {s.activity}</p>
          <div className="mt-2 flex gap-2">
            {s.status === "active" ? <Button busy={t.busy} className="flex-1 py-1.5" onClick={() => t.act("pause_session")}>Pause</Button> : <Button busy={t.busy} className="flex-1 py-1.5" onClick={() => t.act("resume_session")}>Resume</Button>}
            <Button variant="secondary" busy={t.busy} className="flex-1 py-1.5" onClick={() => t.act("finish_session")}>Finish</Button>
          </div>
        </>
      ) : (
        <div><p className="text-sm font-medium">No timer running</p><p className="num mt-1 text-2xl font-semibold">{summary.data ? formatDuration(summary.data.today_seconds) : "…"}</p><p className="text-xs text-mute">studied today · start a timer in the main window</p></div>
      )}
      {live.length > 0 && <ul className="mt-3 space-y-1 border-t border-line pt-2 text-xs">{live.slice(0, 3).map((r) => <li key={r.id} className="flex justify-between"><span className="truncate">{r.name}</span><span className="num text-mute">{r.participants} in room</span></li>)}</ul>}
    </div>
  );
}
