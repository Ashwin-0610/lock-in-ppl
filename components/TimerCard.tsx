"use client";
import Link from "next/link";
import { useState } from "react";
import { ActivityFields, emptyActivity, type ActivityValue } from "@/components/ActivityFields";
import { Badge, Button, Card, Field, Loading, Tabs, cn } from "@/components/ui";
import { usePref } from "@/lib/prefs";
import { useActiveSession } from "@/lib/timer";
import { formatClock, formatDuration } from "@/lib/time";

type Mode = "stopwatch" | "countdown" | "pomodoro";
type Setup = { mode: Mode; minutes: number; work: number; short: number; long: number; every: number };
const DEF: Setup = { mode: "stopwatch", minutes: 45, work: 25, short: 5, long: 15, every: 4 };
const args = (a: ActivityValue) => ({ p_subject: a.subject, p_topic: a.topic, p_activity: a.activity, p_description: a.description });
const clockTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const MODES: { value: Mode; label: string }[] = [{ value: "stopwatch", label: "Stopwatch" }, { value: "countdown", label: "Countdown" }, { value: "pomodoro", label: "Pomodoro" }];

function Num({ label, value, onChange, min, max, unit }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number; unit: string }) {
  return <Field label={`${label} (${unit})`}><input className="field num" type="number" min={min} max={max} value={value} onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))} /></Field>;
}

/** Study timer: stopwatch, countdown or Pomodoro. `roomId` makes a new session count inside that study room. */
export function TimerCard({ roomId }: { roomId?: string }) {
  const t = useActiveSession(); const s = t.session;
  const [form, setForm] = useState<ActivityValue>(emptyActivity); const [setup, setSetup] = usePref<Setup>("timer-setup", DEF);
  const [switching, setSwitching] = useState(false); const [confirmDiscard, setConfirmDiscard] = useState(false);
  const set = (p: Partial<Setup>) => setup && setSetup({ ...setup, ...p });
  if (t.loading) return <Card><Loading /></Card>;

  if (!s) {
    const start = () => t.act("start_session", { ...args(form), p_room: roomId ?? null, p_mode: setup.mode, p_minutes: setup.mode === "countdown" ? setup.minutes : null,
      p_pomo: setup.mode === "pomodoro" ? { work: setup.work, short: setup.short, long: setup.long, every: setup.every } : null });
    return (
      <Card title={roomId ? "Your timer in this room" : "Start studying"} action={<Tabs value={setup.mode} onChange={(mode) => set({ mode })} options={MODES} />}>
        <ActivityFields value={form} onChange={setForm} />
        {setup.mode === "countdown" && (
          <div className="mt-4 rounded-md bg-sunk p-3"><p className="mb-2 text-xs text-mute">The timer counts down and finishes by itself. Only the time you actually studied is recorded.</p>
            <div className="flex flex-wrap items-end gap-3"><div className="w-28"><Num label="Duration" unit="min" min={1} max={720} value={setup.minutes} onChange={(minutes) => set({ minutes })} /></div>
              <div className="flex gap-1.5 pb-0.5">{[15, 25, 45, 60, 90].map((m) => <button key={m} onClick={() => set({ minutes: m })} className={cn("rounded-full border px-2.5 py-1 text-xs", setup.minutes === m ? "border-accent bg-accent/10 text-accent" : "border-line text-mute hover:text-ink")}>{m}m</button>)}</div></div></div>)}
        {setup.mode === "pomodoro" && (
          <div className="mt-4 rounded-md bg-sunk p-3"><p className="mb-2 text-xs text-mute">Work → short break, with a long break after every few sessions. Breaks never count as study time.</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><Num label="Work" unit="min" min={1} max={180} value={setup.work} onChange={(work) => set({ work })} /><Num label="Short break" unit="min" min={1} max={60} value={setup.short} onChange={(short) => set({ short })} /><Num label="Long break" unit="min" min={1} max={120} value={setup.long} onChange={(long) => set({ long })} /><Num label="Long break every" unit="sessions" min={2} max={12} value={setup.every} onChange={(every) => set({ every })} /></div></div>)}
        <div className="mt-4"><Button busy={t.busy} onClick={start}>{setup.mode === "stopwatch" ? "Start studying" : setup.mode === "countdown" ? `Start ${setup.minutes}-minute countdown` : "Start Pomodoro"}</Button></div>
      </Card>
    );
  }
  if (roomId && s.room_id !== roomId) {
    return <Card title="Your timer"><p className="text-sm text-mute">You have a {s.room_id ? "session running in another room" : "solo session running"}. Finish it before starting a timer here.</p><Link href={s.room_id ? `/rooms/${s.room_id}` : "/study"} className="mt-3 inline-block text-sm font-medium text-accent">Open that session</Link></Card>;
  }

  const running = s.status === "active"; const inBreak = s.phase !== "work"; const d = t.display;
  const filled = s.pomo_every ? (s.phase === "long" ? s.pomo_every : s.pomo_completed % s.pomo_every) : 0;
  const waiting = s.mode === "pomodoro" && !running && s.phase === "work" && s.pomo_completed > 0 && (s.phase_remaining_seconds ?? 0) === s.phase_target_seconds;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={inBreak ? "warn" : running ? "good" : "neutral"}>{!running ? (waiting ? "Ready for next session" : "Paused") : inBreak ? d.label : s.mode === "pomodoro" ? "Focus" : "Running"}</Badge>
        <Badge>{s.mode === "stopwatch" ? "Stopwatch" : s.mode === "countdown" ? "Countdown" : "Pomodoro"}</Badge>
        {s.room_id && <Link href={`/rooms/${s.room_id}`}><Badge tone="accent">In a room</Badge></Link>}
      </div>
      <p className={cn("num mt-3 font-display text-6xl font-semibold tracking-tight sm:text-7xl", inBreak && "text-warn")}>{formatClock(d.seconds)}</p>
      <p className="mt-1 text-xs text-mute">{s.mode === "stopwatch" ? "Time studied" : inBreak ? "Break — not counted as study time" : s.mode === "countdown" ? `Remaining · ${formatDuration(t.elapsed)} studied so far` : `Remaining in this focus session · ${formatDuration(t.elapsed)} studied`}</p>
      {s.mode === "pomodoro" && (
        <div className="mt-3 flex items-center gap-3" aria-label={`Cycle ${filled} of ${s.pomo_every}, ${s.pomo_completed} focus sessions completed`}>
          <div className="flex gap-1.5">{Array.from({ length: s.pomo_every ?? 4 }, (_, i) => <span key={i} className={cn("h-2.5 w-2.5 rounded-full border", i < filled ? "border-accent bg-accent" : "border-line")} />)}</div>
          <span className="text-xs text-mute">{s.pomo_completed} completed · long break after {s.pomo_every}</span>
        </div>)}
      <p className="mt-3 text-sm"><span className="font-medium">{s.subject}</span>{s.topic ? ` · ${s.topic}` : ""} · {s.activity}</p>
      {s.description && <p className="mt-0.5 text-sm text-mute">{s.description}</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        {running ? <Button busy={t.busy} onClick={() => t.act("pause_session")}>Pause</Button> : <Button busy={t.busy} onClick={() => t.act(waiting ? "pomodoro_skip" : "resume_session")}>{waiting ? "Start next session" : "Resume"}</Button>}
        {s.mode === "pomodoro" && <Button variant="secondary" busy={t.busy} onClick={() => t.act("pomodoro_skip")}>{inBreak ? "Skip break" : "Next session"}</Button>}
        {s.mode === "countdown" && <Button variant="secondary" busy={t.busy} onClick={() => t.act("countdown_reset", undefined, "Countdown reset")}>Reset</Button>}
        <Button variant="secondary" onClick={() => { setForm({ subject: s.subject, topic: s.topic ?? "", activity: s.activity, description: s.description ?? "" }); setSwitching((v) => !v); }}>Switch activity</Button>
        <Button variant="secondary" busy={t.busy} onClick={() => t.act("finish_session", undefined, `Saved ${formatDuration(t.elapsed)} of study`)}>Finish</Button>
        {confirmDiscard
          ? <><Button variant="danger" busy={t.busy} onClick={async () => { await t.act("discard_session", undefined, "Session discarded"); setConfirmDiscard(false); }}>Yes, discard</Button><Button variant="ghost" onClick={() => setConfirmDiscard(false)}>Keep</Button></>
          : <Button variant="ghost" onClick={() => setConfirmDiscard(true)}>Discard</Button>}
      </div>

      {switching && (
        <div className="mt-4 rounded-md bg-sunk p-4">
          <p className="mb-3 text-sm text-mute">Switch without ending your session — each activity is recorded as its own segment.</p>
          <ActivityFields value={form} onChange={setForm} />
          <div className="mt-3"><Button busy={t.busy} onClick={async () => { if (await t.act("switch_session", args(form), "Switched activity")) setSwitching(false); }}>Switch now</Button></div>
        </div>
      )}

      <div className="mt-5 border-t border-line pt-4">
        <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wider text-mute">Study segments in this session</h3>
        <ul className="space-y-1.5 text-sm">
          {s.segments.map((g) => (
            <li key={g.id} className="flex flex-wrap items-baseline justify-between gap-2">
              <span><span className="font-medium">{g.subject}</span>{g.topic ? ` · ${g.topic}` : ""} · {g.activity}</span>
              <span className="num text-mute">{clockTime(g.started_at)}–{g.ended_at ? clockTime(g.ended_at) : "now"} · {g.ended_at ? formatDuration((Date.parse(g.ended_at) - Date.parse(g.started_at)) / 1000) : formatDuration(t.segmentElapsed)}</span>
            </li>))}
          {s.segments.length === 0 && <li className="text-mute">No study time yet.</li>}
        </ul>
      </div>
    </Card>
  );
}
