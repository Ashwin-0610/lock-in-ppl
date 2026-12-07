"use client";
import { useState } from "react";
import { ActivityFields, emptyActivity, type ActivityValue } from "@/components/ActivityFields";
import { Button, ErrorNote, Field, Tabs } from "@/components/ui";
import { errMsg, rpc, useProfile, useToast } from "@/lib/hooks";
import { localDateStr, localTimeStr, manualRange } from "@/lib/time";
import type { SegmentRow } from "@/lib/types";

/** Add a past study record, or edit an existing one when `initial` is given. */
export function SegmentForm({ initial, onDone, onCancel }: { initial?: SegmentRow; onDone: () => void; onCancel?: () => void }) {
  const toast = useToast(); const { reload } = useProfile();
  const now = new Date(); const s0 = initial ? new Date(initial.started_at) : new Date(now.getTime() - 3600000); const e0 = initial?.ended_at ? new Date(initial.ended_at) : now;
  const [date, setDate] = useState(localDateStr(s0)); const [start, setStart] = useState(localTimeStr(s0));
  const [mode, setMode] = useState<"end" | "duration">("end"); const [end, setEnd] = useState(localTimeStr(e0));
  const [hours, setHours] = useState("1"); const [mins, setMins] = useState("0");
  const [act, setAct] = useState<ActivityValue>(initial ? { subject: initial.subject, topic: initial.topic ?? "", activity: initial.activity, description: initial.description ?? "" } : emptyActivity);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    const dur = Number(hours || 0) * 60 + Number(mins || 0);
    if (mode === "duration" && !(dur > 0)) return setError("Enter a duration greater than zero");
    const r = manualRange(date, start, mode === "duration" ? { durationMinutes: dur } : { end });
    const base = { p_subject: act.subject, p_topic: act.topic, p_activity: act.activity, p_description: act.description, p_start: r.start, p_end: r.end };
    setBusy(true);
    try {
      if (initial) await rpc("edit_segment", { p_id: initial.id, ...base }); else await rpc("add_manual_session", base);
      toast(initial ? "Record updated" : "Study time logged"); reload(); onDone();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Date"><input className="field" type="date" required value={date} max={localDateStr(new Date())} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Start time"><input className="field" type="time" required value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        {mode === "end"
          ? <Field label="End time" hint="Earlier than start = past midnight"><input className="field" type="time" required value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
          : <Field label="Duration"><div className="flex items-center gap-1.5"><input className="field" type="number" min={0} max={16} value={hours} onChange={(e) => setHours(e.target.value)} aria-label="Hours" /><span className="text-xs text-mute">h</span><input className="field" type="number" min={0} max={59} value={mins} onChange={(e) => setMins(e.target.value)} aria-label="Minutes" /><span className="text-xs text-mute">m</span></div></Field>}
      </div>
      <Tabs value={mode} onChange={setMode} options={[{ value: "end", label: "Start & end" }, { value: "duration", label: "Duration" }]} />
      <ActivityFields value={act} onChange={setAct} />
      <ErrorNote message={error} />
      <div className="flex gap-2"><Button type="submit" busy={busy}>{initial ? "Save changes" : "Log study time"}</Button>{onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}</div>
    </form>
  );
}
