"use client";
import { useState } from "react";
import { Badge, Bar, Button, Card, Empty, ErrorNote, Loading, PageHeader, Stat } from "@/components/ui";
import { rpc, useQuery } from "@/lib/hooks";
import { formatDuration } from "@/lib/time";

type Recap = {
  week_start: string; week_end: string; is_current: boolean; total_seconds: number; sessions: number; active_days: number; best_day: { day: string; seconds: number } | null;
  subjects: { subject: string; seconds: number }[]; daily: { day: string; seconds: number }[]; goal_days: number; goal_minutes: number; records: string[];
  previous: { total_seconds: number; sessions: number; goal_days: number }; delta_pct: number | null;
};
const D = (s: string) => new Date(s + "T00:00:00Z");
const fmt = (s: string, o: Intl.DateTimeFormatOptions) => D(s).toLocaleDateString(undefined, { ...o, timeZone: "UTC" });
const REC: Record<string, string> = { best_day: "Best single day ever", best_week: "Best week ever", longest_streak: "Longest streak ever" };

export default function RecapPage() {
  const [off, setOff] = useState(-1); const q = useQuery(() => rpc<Recap>("weekly_recap", { p_offset: off }), [off]); const r = q.data;
  const max = Math.max(1, ...(r?.daily ?? []).map((d) => d.seconds)); const topMax = Math.max(1, ...(r?.subjects ?? []).map((s) => s.seconds));
  return (
    <>
      <PageHeader title="Weekly recap" subtitle={r ? `${fmt(r.week_start, { month: "short", day: "numeric" })} – ${fmt(r.week_end, { month: "short", day: "numeric", year: "numeric" })}${r.is_current ? " · this week so far" : ""}` : "Your week in numbers"}
        action={<div className="flex gap-2"><Button variant="secondary" onClick={() => setOff((o) => Math.max(-104, o - 1))}>← Earlier</Button><Button variant="secondary" disabled={off >= 0} onClick={() => setOff((o) => Math.min(0, o + 1))}>Later →</Button>{off !== -1 && <Button variant="ghost" onClick={() => setOff(-1)}>Last week</Button>}</div>} />
      <ErrorNote message={q.error} />
      {q.loading && !r ? <Loading /> : r && r.total_seconds === 0 ? <Empty title="No study recorded this week">Weeks are calculated in your timezone from your finished sessions and logged time.</Empty> : r && (<>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Total study time" value={formatDuration(r.total_seconds)} sub={r.delta_pct === null ? "No earlier week to compare" : `${r.delta_pct > 0 ? "+" : ""}${r.delta_pct}% vs previous week`} />
          <Stat label="Sessions completed" value={r.sessions} sub={`previous week: ${r.previous.sessions}`} />
          <Stat label="Goals reached" value={`${r.goal_days} / 7`} sub={`daily goal ${formatDuration(r.goal_minutes * 60)} · previous ${r.previous.goal_days}`} />
          <Stat label="Most productive day" value={r.best_day ? fmt(r.best_day.day, { weekday: "short" }) : "—"} sub={r.best_day ? `${formatDuration(r.best_day.seconds)} · ${fmt(r.best_day.day, { month: "short", day: "numeric" })}` : undefined} />
        </div>
        {r.records.length > 0 && <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 p-3"><span aria-hidden>🏅</span><span className="text-sm font-medium">New personal records:</span>{r.records.map((x) => <Badge key={x} tone="accent">{REC[x] ?? x}</Badge>)}</div>}
        <div className="mt-4 grid gap-4 lg:grid-cols-5">
          <Card className="lg:col-span-3" title="Daily breakdown">
            <div className="flex h-40 items-end gap-2" role="img" aria-label="Study time per day">{r.daily.map((d) => (
              <div key={d.day} className="flex h-full min-w-0 flex-1 flex-col justify-end text-center" title={`${fmt(d.day, { weekday: "long", month: "short", day: "numeric" })}: ${formatDuration(d.seconds)}`}>
                <span className="num mb-1 text-[11px] text-mute">{d.seconds ? +(d.seconds / 3600).toFixed(1) : ""}</span><div className="rounded-t bg-accent" style={{ height: `${Math.max(2, (d.seconds / max) * 85)}%`, opacity: d.seconds ? 1 : 0.2 }} /></div>))}</div>
            <div className="mt-1.5 flex gap-2">{r.daily.map((d) => <span key={d.day} className="min-w-0 flex-1 truncate text-center text-[11px] text-mute">{fmt(d.day, { weekday: "short" })}</span>)}</div>
            <p className="mt-2 text-xs text-mute">{r.active_days} active day{r.active_days === 1 ? "" : "s"} · hours per day</p>
          </Card>
          <Card className="lg:col-span-2" title="Most studied subjects">
            {r.subjects.length === 0 ? <p className="text-sm text-mute">No subjects recorded.</p> : <ul className="space-y-3">{r.subjects.map((s) => <li key={s.subject}><div className="mb-1 flex justify-between text-sm"><span>{s.subject}</span><span className="num text-mute">{formatDuration(s.seconds)}</span></div><Bar value={s.seconds} max={topMax} /></li>)}</ul>}
          </Card>
        </div>
      </>)}
    </>
  );
}
