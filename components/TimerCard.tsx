"use client";
import Link from "next/link";
import { useState } from "react";
import { ActivityFields, emptyActivity, type ActivityValue } from "@/components/ActivityFields";
import { Badge, Button, Card, Loading } from "@/components/ui";
import { useActiveSession } from "@/lib/hooks";
import { formatClock, formatDuration } from "@/lib/time";

const args = (a: ActivityValue) => ({ p_subject: a.subject, p_topic: a.topic, p_activity: a.activity, p_description: a.description });
const clockTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Full live timer. `roomId` makes a newly started session count inside that study room. */
export function TimerCard({ roomId }: { roomId?: string }) {
  const t = useActiveSession();
  const [form, setForm] = useState<ActivityValue>(emptyActivity);
  const [switching, setSwitching] = useState(false); const [confirmDiscard, setConfirmDiscard] = useState(false);
  const s = t.session;

  if (t.loading) return <Card><Loading /></Card>;

  if (!s) {
    return (
      <Card title={roomId ? "Your timer in this room" : "Start studying"}>
        <ActivityFields value={form} onChange={setForm} />
        <div className="mt-4"><Button busy={t.busy} onClick={() => t.act("start_session", { ...args(form), p_room: roomId ?? null })}>Start studying</Button></div>
      </Card>
    );
  }
  if (roomId && s.room_id !== roomId) {
    return <Card title="Your timer"><p className="text-sm text-mute">You have a {s.room_id ? "session running in another room" : "solo session running"}. Finish it before starting a timer here.</p><Link href={s.room_id ? `/rooms/${s.room_id}` : "/study"} className="mt-3 inline-block text-sm font-medium text-accent">Open that session</Link></Card>;
  }

  const running = s.status === "active";
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={running ? "good" : "warn"}>{running ? "Running" : "Paused"}</Badge>
        {s.room_id && <Link href={`/rooms/${s.room_id}`}><Badge tone="accent">In a room</Badge></Link>}
      </div>
      <p className="num mt-2 text-5xl font-semibold tracking-tight sm:text-6xl" aria-live="off">{formatClock(t.elapsed)}</p>
      <p className="mt-2 text-sm"><span className="font-medium">{s.subject}</span>{s.topic ? ` · ${s.topic}` : ""} · {s.activity}{running && <span className="num text-mute"> · this activity {formatDuration(t.segmentElapsed)}</span>}</p>
      {s.description && <p className="mt-0.5 text-sm text-mute">{s.description}</p>}

      <div className="mt-4 flex flex-wrap gap-2">
        {running ? <Button busy={t.busy} onClick={() => t.act("pause_session")}>Pause</Button> : <Button busy={t.busy} onClick={() => t.act("resume_session")}>Resume</Button>}
        <Button variant="secondary" onClick={() => { setForm({ subject: s.subject, topic: s.topic ?? "", activity: s.activity, description: s.description ?? "" }); setSwitching((v) => !v); }}>Switch activity</Button>
        <Button variant="secondary" busy={t.busy} onClick={() => t.act("finish_session", undefined, `Saved ${formatDuration(t.elapsed)} of study`)}>Finish</Button>
        {confirmDiscard
          ? <><Button variant="danger" busy={t.busy} onClick={async () => { await t.act("discard_session", undefined, "Session discarded"); setConfirmDiscard(false); }}>Yes, discard</Button><Button variant="ghost" onClick={() => setConfirmDiscard(false)}>Keep</Button></>
          : <Button variant="ghost" onClick={() => setConfirmDiscard(true)}>Discard</Button>}
      </div>

      {switching && (
        <div className="mt-4 rounded-lg bg-sunk p-4">
          <p className="mb-3 text-sm text-mute">Switch without ending your session — each activity is recorded as its own segment.</p>
          <ActivityFields value={form} onChange={setForm} />
          <div className="mt-3"><Button busy={t.busy} onClick={async () => { if (await t.act("switch_session", args(form), "Switched activity")) setSwitching(false); }}>Switch now</Button></div>
        </div>
      )}

      <div className="mt-5 border-t border-line pt-4">
        <h3 className="mb-2 text-xs font-medium text-mute">Segments in this session</h3>
        <ul className="space-y-1.5 text-sm">
          {s.segments.map((g) => (
            <li key={g.id} className="flex flex-wrap items-baseline justify-between gap-2">
              <span><span className="font-medium">{g.subject}</span>{g.topic ? ` · ${g.topic}` : ""} · {g.activity}</span>
              <span className="num text-mute">{clockTime(g.started_at)}–{g.ended_at ? clockTime(g.ended_at) : "now"} · {g.ended_at ? formatDuration((Date.parse(g.ended_at) - Date.parse(g.started_at)) / 1000) : formatDuration(t.segmentElapsed)}</span>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}
