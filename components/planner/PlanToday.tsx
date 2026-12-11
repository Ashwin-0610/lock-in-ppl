"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, Empty, ErrorNote, Field, Loading, Modal, Tabs, cn } from "@/components/ui";
import { errMsg, rpc, useToast } from "@/lib/hooks";
import { useTopicStats } from "@/lib/libraryHooks";
import { useTimePlan } from "@/lib/plan";
import { blockLabels, clock, hoursLabel, kindOfBlock, subjectColor } from "@/lib/planUi";
import { usePref } from "@/lib/prefs";
import { chapterWeakness } from "@/lib/targeting";
import { useActiveSession } from "@/lib/timer";
import { buildTimedDay, computeSchedule, ds, trackedHours, type TimedBlock } from "@/lib/timeplan";
import { localDateStr, localTimeStr, localToIso } from "@/lib/time";

type Mode = "stopwatch" | "countdown" | "pomodoro";
export function usePlanToday() {
  const tp = useTimePlan(); const { topics } = useTopicStats(); const [weakFirst] = usePref("plan-weak-first", true);
  const [now, setNow] = useState(() => new Date()); useEffect(() => { const i = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(i); }, []);
  const day = ds(now); const nowMin = now.getHours() * 60 + now.getMinutes();
  const view = useMemo(() => {
    const plan = tp.effective; const weakness = weakFirst ? chapterWeakness(plan, topics, now) : undefined; const logged = trackedHours(tp.tracked, day);
    const blocks = computeSchedule(plan, now, 1, { loggedTodayHours: logged, weakness })[day] ?? []; const timed = buildTimedDay(plan, now, blocks, nowMin);
    return { logged, blocks, timed, hasPlan: plan.syllabuses.some((s) => s.subjects.length > 0) };
  }, [tp.effective, tp.tracked, topics, weakFirst, day, nowMin]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...tp, ...view, now, day, nowMin };
}

function StartModal({ tb, onClose }: { tb: TimedBlock; onClose: () => void }) {
  const t = useActiveSession(); const b = tb.block!; const L = blockLabels(b); const mins = Math.max(1, tb.end_min - tb.start_min);
  const [mode, setMode] = useState<Mode>("stopwatch"); const [pomo] = usePref("timer-setup", { work: 25, short: 5, long: 15, every: 4 } as { work: number; short: number; long: number; every: number });
  const go = async () => {
    const ok = await t.act("start_plan_session", { p_subject_id: b.subject_id, p_chapter_id: b.chapter_id, p_subtopic_id: b.subtopic_id, p_kind: kindOfBlock(b), p_subject: L.subject, p_topic: L.topic, p_activity: L.activity,
      p_mode: mode, p_minutes: mode === "countdown" ? Math.min(720, mins) : null, p_pomo: mode === "pomodoro" ? { work: pomo.work, short: pomo.short, long: pomo.long, every: pomo.every } : null }, "Timer started");
    if (ok) onClose();
  };
  return (
    <Modal title="Start this block" onClose={onClose}>
      <p className="text-sm"><b>{b.subject_name}</b> · {b.chapter_name}</p><p className="mt-0.5 text-xs text-mute">{clock(tb.start_min)}–{clock(tb.end_min)} · {hoursLabel(b.hours)} planned</p>
      <div className="mt-4"><Tabs value={mode} onChange={setMode} options={[{ value: "stopwatch", label: "Stopwatch" }, { value: "countdown", label: `Countdown ${mins}m` }, { value: "pomodoro", label: "Pomodoro" }]} /></div>
      <p className="mt-3 text-xs text-mute">{mode === "stopwatch" ? "Runs until you finish it." : mode === "countdown" ? "Finishes by itself when the block is over." : `${pomo.work} min work / ${pomo.short} min break (change in Study → Pomodoro).`} Only the time you actually study counts.</p>
      {t.session && <p className="mt-3 rounded-md bg-warn/10 px-3 py-2 text-xs text-warn">A timer is already running. Finish it first, then start this block.</p>}
      <div className="mt-5 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={t.busy} disabled={!!t.session} onClick={go}>Start</Button></div>
    </Modal>
  );
}

function LogModal({ tb, onClose }: { tb: TimedBlock; onClose: () => void }) {
  const toast = useToast(); const b = tb.block!; const L = blockLabels(b); const now = new Date();
  const [date, setDate] = useState(localDateStr(now)); const [minutes, setMinutes] = useState(String(Math.max(5, Math.min(480, tb.end_min - tb.start_min))));
  const [end, setEnd] = useState(localTimeStr(now)); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    const m = Number(minutes); if (!(m >= 1 && m <= 960)) return setErr("Enter between 1 and 960 minutes");
    const endIso = localToIso(date, end); const startIso = new Date(new Date(endIso).getTime() - m * 60000).toISOString();
    setBusy(true); setErr(null);
    try { await rpc("log_plan_session", { p_subject_id: b.subject_id, p_chapter_id: b.chapter_id, p_subtopic_id: b.subtopic_id, p_kind: kindOfBlock(b), p_subject: L.subject, p_topic: L.topic, p_activity: L.activity, p_start: startIso, p_end: endIso }); toast("Logged. Your plan has been updated."); window.dispatchEvent(new Event("study-changed")); onClose(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Log time for this block" onClose={onClose}>
      <p className="text-sm"><b>{b.subject_name}</b> · {b.chapter_name}</p>
      <div className="mt-4 grid grid-cols-3 gap-3"><Field label="Date"><input className="field" type="date" value={date} max={localDateStr(new Date())} onChange={(e) => setDate(e.target.value)} /></Field><Field label="Finished at"><input className="field" type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></Field><Field label="Minutes studied"><input className="field num" type="number" min={1} max={960} value={minutes} onChange={(e) => setMinutes(e.target.value)} /></Field></div>
      <div className="mt-3"><ErrorNote message={err} /></div><p className="mt-2 text-xs text-mute">This is saved as normal study time (it also counts on your leaderboard and statistics) and reduces what is left of this chapter.</p>
      <div className="mt-5 flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={go}>Save</Button></div>
    </Modal>
  );
}

function Row({ tb, nowMin, onStart, onLog }: { tb: TimedBlock; nowMin: number; onStart: () => void; onLog: () => void }) {
  const t = useActiveSession(); const b = tb.block; const current = nowMin >= tb.start_min && nowMin < tb.end_min;
  if (tb.kind !== "study" || !b) return <li className="flex items-center gap-3 py-1.5 text-xs text-mute"><span className="num w-24 shrink-0">{clock(tb.start_min)}–{clock(tb.end_min)}</span><span>{tb.name}</span></li>;
  const L = blockLabels(b); const running = !!t.session && t.session.subject === L.subject && (t.session.topic ?? null) === L.topic;
  return (
    <li className={cn("flex flex-wrap items-center gap-3 rounded-md px-2 py-2.5", current && "bg-accent/5")}>
      <span className="num w-24 shrink-0 text-sm text-mute">{clock(tb.start_min)}–{clock(tb.end_min)}</span>
      <span className="h-8 w-1 shrink-0 rounded-full" style={{ background: subjectColor(b.color, b.subject_id) }} />
      <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{b.subject_name}</p><p className="truncate text-xs text-mute">{b.chapter_name} · {hoursLabel((tb.end_min - tb.start_min) / 60)}{b.type !== "learn" && " · practice"}</p></div>
      {running ? <Badge tone="good">Running</Badge> : <div className="flex gap-1.5"><Button className="px-3 py-1.5" onClick={onStart}>Start</Button><Button variant="secondary" className="px-3 py-1.5" onClick={onLog}>Log</Button></div>}
    </li>
  );
}

export function PlanTodayCard({ compact = false }: { compact?: boolean }) {
  const p = usePlanToday(); const [start, setStart] = useState<TimedBlock | null>(null); const [log, setLog] = useState<TimedBlock | null>(null);
  if (p.loading) return <Card title="Today's plan"><Loading /></Card>;
  const study = p.timed.filter((x) => x.kind === "study"); const shown = compact ? study.slice(0, 3) : p.timed;
  const action = <Link href="/planner" className="text-xs font-medium text-accent">{compact ? "Open planner" : "Edit plan"}</Link>;
  return (
    <Card title="Today's plan" action={action}>
      {p.error ? <ErrorNote message={p.error} />
        : !p.hasPlan ? <Empty title="No plan yet" action={<Link href="/planner?tab=setup" className="btn bg-accent text-accent-ink hover:opacity-90">Set up my plan</Link>}>Add your subjects and chapters (or import your StudyCard timeplan.json) and the planner will schedule your days for you.</Empty>
        : study.length === 0 ? <p className="text-sm text-mute">{p.logged > 0 ? `Nothing left to schedule today. You have already studied ${hoursLabel(p.logged)} for your plan.` : "Nothing is planned for the rest of today (no free slot left, or a rest day)."}</p>
        : <>
          <p className="mb-2 text-xs text-mute">{study.length} block{study.length === 1 ? "" : "s"} left · {hoursLabel(study.reduce((a, x) => a + (x.end_min - x.start_min) / 60, 0))}{p.logged > 0 && ` · ${hoursLabel(p.logged)} done today`}</p>
          <ul className="divide-y divide-line">{shown.filter((x) => !compact || x.kind === "study").map((x) => <Row key={x.key} tb={x} nowMin={p.nowMin} onStart={() => setStart(x)} onLog={() => setLog(x)} />)}</ul>
          {compact && study.length > 3 && <p className="mt-2 text-xs text-mute">+{study.length - 3} more in the planner</p>}
        </>}
      {start && <StartModal tb={start} onClose={() => setStart(null)} />}{log && <LogModal tb={log} onClose={() => setLog(null)} />}
    </Card>
  );
}
