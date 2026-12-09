"use client";
import { useEffect } from "react";
import { VoiceStatus } from "@/components/VoiceChat";
import { Badge, Button, Icon, cn } from "@/components/ui";
import { rpc, useQuery } from "@/lib/hooks";
import { useActiveSession } from "@/lib/timer";
import { formatClock, formatDuration } from "@/lib/time";
import type { RoomSummary, Summary } from "@/lib/types";
import { useVoiceView } from "@/lib/voice";

/** Compact always-visible view: timer + controls, voice controls, today's total and live rooms. Adapts to the window size (see .mini-* in globals.css). */
export function MiniTimer() {
  const t = useActiveSession(); const v = useVoiceView();
  const summary = useQuery(() => rpc<Summary>("my_summary"), []);
  const rooms = useQuery(() => rpc<RoomSummary[]>("my_rooms"), []);
  useEffect(() => { const i = setInterval(() => { summary.reload(true); rooms.reload(true); }, 30000); return () => clearInterval(i); }, []);
  useEffect(() => { summary.reload(true); }, [t.session?.status]);
  const s = t.session; const live = (rooms.data ?? []).filter((r) => r.status === "active");
  const inVoice = !!v.roomId; const peers = Object.entries(v.peers);
  const today = summary.data ? formatDuration(summary.data.today_seconds) : "…";

  const timer = (
    <section className="rounded-lg border border-line bg-surface p-3">
      {s ? (<>
        <div className="flex items-center justify-between gap-2">
          <Badge tone={s.status === "active" ? (s.phase === "work" ? "good" : "warn") : "neutral"}>{s.status === "active" ? (s.phase === "work" ? (s.mode === "pomodoro" ? "Focus" : "Running") : "Break") : "Paused"}</Badge>
          <span className="num truncate text-xs text-mute">Today {today}</span>
        </div>
        <p className={cn("num mini-clock mt-2 font-display font-semibold tracking-tight", t.display.kind === "break" && "text-warn")}>{formatClock(t.display.seconds)}</p>
        <p className="mt-1 truncate text-[11px] text-mute">{t.display.label}{s.mode === "pomodoro" ? ` · ${s.pomo_completed} done` : ""}<span className="mini-hide-short mini-hide-narrow"> · {s.subject}{s.topic ? ` · ${s.topic}` : ""}</span></p>
        <div className="mt-2.5 flex gap-2">
          {s.status === "active" ? <Button busy={t.busy} className="flex-1 py-1.5" onClick={() => t.act("pause_session")}>Pause</Button> : <Button busy={t.busy} className="flex-1 py-1.5" onClick={() => t.act("resume_session")}>Resume</Button>}
          <Button variant="secondary" busy={t.busy} className="flex-1 py-1.5" onClick={() => t.act("finish_session")}>Finish</Button>
        </div>
      </>) : (
        <div><p className="text-sm font-medium">No timer running</p><p className="num mini-clock mt-1 font-display font-semibold">{today}</p><p className="mt-1 text-xs text-mute">studied today · start a timer in the main window</p></div>
      )}
    </section>
  );

  const voice = inVoice && (
    <section className="rounded-lg border border-line bg-surface p-3">
      <div className="flex items-center gap-2"><span className={cn("h-2 w-2 shrink-0 rounded-full", v.status === "connected" ? "bg-good" : "animate-pulse bg-warn")} aria-hidden />
        <p className="min-w-0 flex-1 truncate text-sm font-medium">{v.roomName || "Voice"}</p><span className="num shrink-0 text-xs text-mute">{peers.length + 1} in call</span></div>
      <div className="mt-2 flex gap-1.5">
        <Button variant={v.muted && !v.deafened ? "danger" : "secondary"} className="h-9 flex-1 px-0" onClick={v.toggleMute} aria-label={v.muted ? "Unmute" : "Mute"} title={v.muted ? "Unmute" : "Mute microphone"}><Icon name={v.muted ? "micoff" : "mic"} className="h-4 w-4" /></Button>
        <Button variant={v.deafened ? "danger" : "secondary"} className="h-9 flex-1 px-0" onClick={v.toggleDeafen} aria-label={v.deafened ? "Undeafen" : "Deafen"} title={v.deafened ? "Undeafen" : "Deafen"}><Icon name={v.deafened ? "headphonesoff" : "headphones"} className="h-4 w-4" /></Button>
        <Button variant="danger" className="h-9 flex-1 px-0" onClick={() => void v.leave()} aria-label="Disconnect from voice" title="Disconnect"><Icon name="phone" className="h-4 w-4" /></Button>
      </div>
      <ul className="mini-hide-short mt-2 max-h-44 space-y-1 overflow-y-auto">
        <li><VoiceStatus peer={{ name: `${v.meName || "You"} (you)`, muted: v.muted, deafened: v.deafened }} speaking={!!v.speaking[v.selfId]} /></li>
        {peers.map(([id, p]) => <li key={id}><VoiceStatus peer={p} speaking={!!v.speaking[id]} /></li>)}
      </ul>
    </section>
  );

  return (
    <div className="min-h-screen bg-bg p-2.5 text-ink">
      <div className={cn("space-y-2.5", inVoice && "mini-cols")}>{timer}{voice}</div>
      {live.length > 0 && !inVoice && <ul className="mini-hide-short mini-hide-narrow mt-2.5 space-y-1 rounded-lg border border-line bg-surface p-3 text-xs">{live.slice(0, 3).map((r) => <li key={r.id} className="flex justify-between gap-2"><span className="truncate">{r.name}</span><span className="num shrink-0 text-mute">{r.participants} in room</span></li>)}</ul>}
    </div>
  );
}
