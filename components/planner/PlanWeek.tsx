"use client";
import { useMemo } from "react";
import { Badge, Card } from "@/components/ui";
import { useTopicStats } from "@/lib/libraryHooks";
import type { useTimePlan } from "@/lib/plan";
import { hoursLabel, subjectColor } from "@/lib/planUi";
import { usePref } from "@/lib/prefs";
import { chapterWeakness } from "@/lib/targeting";
import { addDays, allSubjects, computeSchedule, dayName, ds, subjectOutlook, trackedHours } from "@/lib/timeplan";

export function PlanWeek({ tp }: { tp: ReturnType<typeof useTimePlan> }) {
  const { topics } = useTopicStats(); const [weakFirst] = usePref("plan-weak-first", true); const now = new Date();
  const view = useMemo(() => {
    const plan = tp.effective; const weakness = weakFirst ? chapterWeakness(plan, topics, now) : undefined; const logged = trackedHours(tp.tracked, ds(now));
    const sched = computeSchedule(plan, now, 14, { loggedTodayHours: logged, weakness });
    const outlook = allSubjects(plan).filter((x) => x.subject.active !== false && x.subject.chapters.length).map(({ subject }) => ({ subject, ...subjectOutlook(plan, subject, now) }));
    return { sched, outlook };
  }, [tp.effective, tp.tracked, topics, weakFirst]); // eslint-disable-line react-hooks/exhaustive-deps
  const days = Array.from({ length: 14 }, (_, i) => addDays(now, i));
  return (
    <div className="space-y-4">
      {view.outlook.length > 0 && <Card title="Are you on track?">
        <ul className="divide-y divide-line">{view.outlook.map(({ subject, left, planned, exam, onTrack }) => (
          <li key={subject.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span className="flex items-center gap-2"><span className="h-3 w-1 rounded-full" style={{ background: subjectColor(subject.color, subject.id) }} /><b>{subject.name}</b></span>
            <span className="text-mute">{hoursLabel(left)} left{exam ? ` · ${subject.exams?.find((e) => e.date === ds(exam))?.name ?? "exam"} ${ds(exam)}` : ""}</span>
            {left <= 0 ? <Badge tone="good">finished</Badge> : onTrack ? <Badge tone="good">on track</Badge> : <Badge tone="warn">{hoursLabel(left - planned)} short: add hours or move the exam date</Badge>}</li>))}</ul></Card>}
      {tp.unmatchedExams.length > 0 && <p className="text-xs text-mute">Not linked to a planner subject: {tp.unmatchedExams.map((e) => `${e.name} (${e.subject})`).join(", ")}. Give the exam and the planner subject the same name to link them.</p>}
      <Card title="Next 14 days">
        <ul className="divide-y divide-line">{days.map((d) => {
          const key = ds(d); const bl = view.sched[key] ?? []; const total = bl.reduce((a, b) => a + b.hours, 0); const bySub = new Map<string, { name: string; color: string; h: number; practice: boolean }>();
          for (const b of bl) { const e = bySub.get(b.subject_id) ?? { name: b.subject_name, color: subjectColor(b.color, b.subject_id), h: 0, practice: b.type !== "learn" }; e.h += b.hours; bySub.set(b.subject_id, e); }
          return (<li key={key} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
            <span className="w-28 shrink-0 text-sm"><b className="capitalize">{dayName(d).slice(0, 3)}</b> <span className="text-mute">{d.getDate()}/{d.getMonth() + 1}</span></span>
            <span className="num w-14 shrink-0 text-sm text-mute">{total ? hoursLabel(total) : "rest"}</span>
            <span className="flex flex-wrap gap-1.5">{[...bySub.values()].map((s) => <span key={s.name} className="inline-flex items-center gap-1.5 rounded-full bg-sunk px-2.5 py-1 text-xs"><span className="h-2 w-2 rounded-full" style={{ background: s.color }} />{s.name} {hoursLabel(s.h)}{s.practice && " · practice"}</span>)}</span></li>);
        })}</ul></Card>
    </div>
  );
}
