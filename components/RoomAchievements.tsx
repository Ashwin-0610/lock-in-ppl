"use client";
import { useEffect, useRef, useState } from "react";
import { useCelebrate } from "@/components/Celebration";
import { Bar, Card, cn } from "@/components/ui";
import { formatDuration } from "@/lib/time";
import type { RoomState } from "@/lib/types";

const MILESTONES = [50, 100, 500, 1000];

/** Collective study hours, milestone progress, unlocked achievements and each member's contribution. */
export function RoomAchievements({ state }: { state: RoomState }) {
  const { celebrate } = useCelebrate(); const seen = useRef<number | null>(null); const [fresh, setFresh] = useState<number[]>([]);
  const hours = state.total_seconds / 3600; const unlocked = new Map(state.achievements.map((a) => [a.milestone_hours, a.unlocked_at]));
  const next = MILESTONES.find((m) => hours < m); const prev = [...MILESTONES].reverse().find((m) => hours >= m) ?? 0;
  useEffect(() => { // animate achievements that unlock while you are looking at the room
    const n = state.achievements.length;
    if (seen.current !== null && n > seen.current) { setFresh(state.achievements.slice(seen.current).map((a) => a.milestone_hours)); celebrate("achievement"); setTimeout(() => setFresh([]), 4000); }
    seen.current = n;
  }, [state.achievements.length]);
  const rows = [...state.participants].sort((a, b) => b.credited_seconds - a.credited_seconds); const top = Math.max(1, ...rows.map((r) => r.credited_seconds));

  return (
    <Card title="Room achievements" action={<span className="num text-xs text-mute">{hours.toFixed(1)} h together</span>}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {MILESTONES.map((m) => (
          <div key={m} className={cn("rounded-md border p-3 text-center transition-colors", unlocked.has(m) ? "border-accent bg-accent/10" : "border-line opacity-60", fresh.includes(m) && "celebrate-pop-in ring-2 ring-accent")} title={unlocked.has(m) ? `Unlocked ${new Date(unlocked.get(m)!).toLocaleDateString()}` : "Locked"}>
            <p className="text-2xl" aria-hidden>{unlocked.has(m) ? "🏆" : "🔒"}</p><p className="num mt-1 text-sm font-semibold">{m.toLocaleString()} h</p>
            <p className="text-[11px] text-mute">{unlocked.has(m) ? "Unlocked" : "Locked"}</p>
          </div>))}
      </div>
      {next ? <div className="mt-3"><div className="mb-1 flex justify-between text-xs text-mute"><span>Next: {next} hours</span><span className="num">{formatDuration(Math.max(0, next * 3600 - state.total_seconds))} to go</span></div><Bar value={hours - prev} max={next - prev} /></div> : <p className="mt-3 text-sm text-good">Every milestone unlocked — legendary room!</p>}
      <h3 className="mb-2 mt-5 text-[11px] font-medium uppercase tracking-wider text-mute">Contributions</h3>
      <ul className="space-y-2.5">{rows.map((p) => (
        <li key={p.user_id}><div className="mb-1 flex justify-between text-sm"><span className="truncate">{p.display_name}{p.badge_icon ? ` ${p.badge_icon}` : ""}</span><span className="num text-mute">{formatDuration(p.credited_seconds)}{state.total_seconds > 0 ? ` · ${Math.round((p.credited_seconds / state.total_seconds) * 100)}%` : ""}</span></div><Bar value={p.credited_seconds} max={top} /></li>))}</ul>
      <p className="mt-3 text-xs text-mute">Only study time recorded inside this room counts toward its milestones.</p>
    </Card>
  );
}
