"use client";
import { useState } from "react";
import { Bar, Card, Empty, ErrorNote, Loading, PageHeader, Stat, Tabs } from "@/components/ui";
import { rpc, useQuery } from "@/lib/hooks";
import { formatDuration } from "@/lib/time";
import type { Summary } from "@/lib/types";

type Day = { day: string; seconds: number };
type Break = { kind: "subject" | "activity"; label: string; seconds: number };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dayLabel = (d: string) => new Date(d + "T00:00:00").toLocaleDateString([], { month: "short", day: "numeric" });

function Breakdown({ title, rows }: { title: string; rows: Break[] }) {
  const max = Math.max(1, ...rows.map((r) => r.seconds)); const total = rows.reduce((a, r) => a + r.seconds, 0);
  return (
    <Card title={title}>
      {rows.length === 0 ? <p className="text-sm text-mute">No data in this period.</p> : (
        <ul className="space-y-3">{rows.map((r) => (
          <li key={r.label}><div className="mb-1 flex justify-between text-sm"><span>{r.label}</span><span className="num text-mute">{formatDuration(r.seconds)} · {Math.round((r.seconds / total) * 100)}%</span></div><Bar value={r.seconds} max={max} /></li>))}</ul>)}
    </Card>
  );
}

export default function StatsPage() {
  const [range, setRange] = useState<"7" | "30" | "90">("30"); const [bd, setBd] = useState<"7" | "30" | "730">("30");
  const summary = useQuery(() => rpc<Summary>("my_summary"), []);
  const daily = useQuery(() => rpc<Day[]>("my_daily_totals", { p_days: 365 }), []);
  const breakdown = useQuery(() => rpc<Break[]>("my_breakdown", { p_from: new Date(Date.now() - Number(bd) * 86400000).toISOString(), p_to: new Date(Date.now() + 60000).toISOString() }), [bd]);

  if (summary.loading && !summary.data) return <Loading />;
  const s = summary.data; const days = daily.data ?? [];
  const shown = days.slice(-Number(range)); const max = Math.max(1, ...shown.map((d) => d.seconds));
  const last7 = days.slice(-7).reduce((a, d) => a + d.seconds, 0); const prev7 = days.slice(-14, -7).reduce((a, d) => a + d.seconds, 0);
  const trend = prev7 > 0 ? Math.round(((last7 - prev7) / prev7) * 100) : null;
  const first = days.findIndex((d) => d.seconds > 0); const active = first >= 0 ? days.slice(first) : [];
  const wd = WEEKDAYS.map((name, i) => { const mine = active.filter((d) => (new Date(d.day + "T00:00:00").getDay() + 6) % 7 === i); return { name, avg: mine.length ? mine.reduce((a, d) => a + d.seconds, 0) / mine.length : 0 }; });
  const bestWd = wd.reduce((a, b) => (b.avg > a.avg ? b : a), wd[0]);
  const rows = breakdown.data ?? [];

  return (
    <>
      <PageHeader title="Statistics" subtitle="Based on your own records. Days follow your timezone." />
      <ErrorNote message={summary.error || daily.error} />
      {!s || s.total_seconds === 0 ? <Empty title="No statistics yet">Study for a few minutes and your numbers will appear here.</Empty> : (<>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Total study time" value={formatDuration(s.total_seconds)} />
          <Stat label="Today" value={formatDuration(s.today_seconds)} />
          <Stat label="This week" value={formatDuration(s.week_seconds)} sub="Monday to now" />
          <Stat label="This month" value={formatDuration(s.month_seconds)} />
          <Stat label="Daily average" value={formatDuration(s.avg_daily_seconds)} sub="last 30 days" />
          <Stat label="Best day" value={s.best_day ? formatDuration(s.best_day.seconds) : "—"} sub={s.best_day ? dayLabel(s.best_day.day) : undefined} />
          <Stat label="Best weekday" value={bestWd.avg > 0 ? bestWd.name : "—"} sub={bestWd.avg > 0 ? `${formatDuration(bestWd.avg)} on average` : undefined} />
          <Stat label="Trend" value={trend === null ? "—" : `${trend > 0 ? "+" : ""}${trend}%`} sub="last 7 days vs the 7 before" />
        </div>

        <Card className="mt-4" title="Study time per day" action={<Tabs value={range} onChange={setRange} options={[{ value: "7", label: "7d" }, { value: "30", label: "30d" }, { value: "90", label: "90d" }]} />}>
          <div className="flex h-44 items-end gap-[3px]" role="img" aria-label="Bar chart of daily study time">
            {shown.map((d) => <div key={d.day} title={`${dayLabel(d.day)}: ${formatDuration(d.seconds)}`} className="min-h-[2px] flex-1 rounded-t bg-accent/85" style={{ height: `${Math.max(1, (d.seconds / max) * 100)}%`, opacity: d.seconds === 0 ? 0.15 : 1 }} />)}
          </div>
          <div className="num mt-2 flex justify-between text-xs text-mute"><span>{shown[0] && dayLabel(shown[0].day)}</span><span>peak {formatDuration(max)}</span><span>{shown.length && dayLabel(shown[shown.length - 1].day)}</span></div>
        </Card>

        <div className="mt-4 flex justify-end"><Tabs value={bd} onChange={setBd} options={[{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "730", label: "All time" }]} /></div>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <Breakdown title="By subject" rows={rows.filter((r) => r.kind === "subject")} />
          <Breakdown title="By activity" rows={rows.filter((r) => r.kind === "activity")} />
        </div>

        <Card className="mt-4" title="Average by weekday">
          <ul className="grid gap-2 sm:grid-cols-7">{wd.map((w) => (
            <li key={w.name} className={`rounded-lg border p-2.5 text-center ${w.name === bestWd.name && w.avg > 0 ? "border-accent bg-accent/10" : "border-line"}`}><p className="text-xs text-mute">{w.name}</p><p className="num mt-0.5 text-sm font-medium">{formatDuration(w.avg)}</p></li>))}</ul>
        </Card>
      </>)}
    </>
  );
}
