"use client";
import { useEffect, useRef, useState } from "react";
import { Empty, ErrorNote, LinkButton, Loading, cn } from "@/components/ui";
import { errMsg, rpc, useQuery, useToast } from "@/lib/hooks";
import { formatDuration } from "@/lib/time";

type Activity = { last7_seconds: number; last30_seconds: number; current_streak: number; longest_streak: number; active_days: number; best_day: { day: string; seconds: number } | null; today: string };
type Day = { day: string; seconds: number };
type Breakdown = { day: string; total_seconds: number; items: { subject: string; topic: string; seconds: number; activities: string; done: boolean }[] };

const WEEKS = 26, BARS = 12, DAYS = WEEKS * 7 + 7;
const D = (s: string) => new Date(s + "T00:00:00Z");
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = D(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const monday = (s: string) => addDays(s, -((D(s).getUTCDay() + 6) % 7));
const fmtDate = (s: string, o: Intl.DateTimeFormatOptions) => D(s).toLocaleDateString(undefined, { ...o, timeZone: "UTC" });
const hrs = (sec: number) => `${+(sec / 3600).toFixed(1)}h`;
const level = (sec: number) => (sec <= 0 ? 0 : sec < 3600 ? 1 : sec < 7200 ? 2 : sec < 14400 ? 3 : 4);
const chapter = (topic: string) => { const m = topic.match(/^(?:ch(?:apter)?\.?\s*)?(\d+)\s*[:.\-–—]?\s*(.*)$/i); return m ? { no: m[1], name: m[2] } : { no: null, name: topic }; };

function Pill({ label, value, tone }: { label: string; value: string; tone?: "green" }) {
  return <div className="flex items-baseline gap-2 rounded-full border border-line bg-surface px-3.5 py-1.5 text-sm"><span className="text-mute">{label}</span><span className={cn("num font-semibold", tone === "green" && "text-good")}>{value}</span></div>;
}
function Panel({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return <section className="mt-4 rounded-xl border border-line bg-surface p-4 sm:p-5"><div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-sm font-semibold">{title}</h2>{right}</div>{children}</section>;
}
function useTip() {
  const box = useRef<HTMLDivElement>(null); const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const bind = (text: string) => ({
    onMouseEnter: (e: React.SyntheticEvent<HTMLElement>) => show(e.currentTarget, text), onFocus: (e: React.SyntheticEvent<HTMLElement>) => show(e.currentTarget, text),
    onMouseLeave: () => setTip(null), onBlur: () => setTip(null),
  });
  const show = (el: HTMLElement, text: string) => { const b = box.current!.getBoundingClientRect(), r = el.getBoundingClientRect(); setTip({ text, x: Math.min(Math.max(r.left - b.left + r.width / 2, 70), b.width - 70), y: r.top - b.top }); };
  const node = tip && <div className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md border border-line bg-bg px-2.5 py-1 text-xs shadow-lg" style={{ left: tip.x, top: tip.y - 6 }}>{tip.text}</div>;
  return { box, bind, node };
}

export default function StatsPage() {
  const toast = useToast(); const [sel, setSel] = useState<string | null>(null);
  const act = useQuery(() => rpc<Activity>("my_activity"), []);
  const daily = useQuery(() => rpc<Day[]>("my_daily_totals", { p_days: DAYS }), []);
  const today = act.data?.today ?? null; const day = sel ?? today;
  const bd = useQuery(() => (day ? rpc<Breakdown>("my_day_breakdown", { p_day: day }) : Promise.resolve(null)), [day]);
  const heat = useTip(); const bars = useTip();

  useEffect(() => { // live updates when sessions are recorded
    const all = () => { act.reload(true); daily.reload(true); bd.reload(true); };
    const i = setInterval(all, 30000); window.addEventListener("study-changed", all); window.addEventListener("focus", all);
    return () => { clearInterval(i); window.removeEventListener("study-changed", all); window.removeEventListener("focus", all); };
  }, [day]);

  if ((act.loading || daily.loading) && !act.data) return <Loading />;
  const a = act.data; const secs = new Map((daily.data ?? []).map((d) => [d.day, d.seconds]));
  const any = !!a && (a.active_days > 0 || a.last30_seconds > 0 || (daily.data ?? []).some((d) => d.seconds > 0));

  // heatmap grid: 26 week-columns, Monday → Sunday rows
  const start = a ? addDays(monday(a.today), -(WEEKS - 1) * 7) : "";
  const weeks = a ? Array.from({ length: WEEKS }, (_, w) => Array.from({ length: 7 }, (_, d) => { const s = addDays(start, w * 7 + d); return s > a.today ? null : s; })) : [];
  // weekly bars
  const thisMon = a ? monday(a.today) : "";
  const weekly = a ? Array.from({ length: BARS }, (_, i) => { const ws = addDays(thisMon, -(BARS - 1 - i) * 7); let t = 0; for (let k = 0; k < 7; k++) t += secs.get(addDays(ws, k)) ?? 0; return { ws, t }; }) : [];
  const maxW = Math.max(1, ...weekly.map((w) => w.t));

  async function toggleDone(subject: string, topic: string, done: boolean) {
    try { await rpc("set_topic_done", { p_subject: subject, p_topic: topic, p_done: done }); bd.reload(true); } catch (e) { toast(errMsg(e), "err"); }
  }

  return (
    <div className="theme-navy -mx-1 rounded-2xl bg-bg p-3 text-ink sm:p-6">
      <div className="mb-4"><h1 className="font-display text-2xl font-semibold">Statistics</h1><p className="mt-1 text-sm text-mute">Calculated from your own study records, in your timezone.</p></div>
      <ErrorNote message={act.error || daily.error} />
      {!a || !any ? <Empty title="No study data yet" action={<LinkButton href="/study" variant="primary">Start studying</LinkButton>}>Finish a timer or log a past session and your activity, streaks and weekly hours will appear here.</Empty> : (<>
        <div className="flex flex-wrap gap-2">
          <Pill label="Last 7 days" value={formatDuration(a.last7_seconds)} />
          <Pill label="Last 30 days" value={formatDuration(a.last30_seconds)} />
          <Pill label="Current streak" value={`${a.current_streak} day${a.current_streak === 1 ? "" : "s"}`} tone="green" />
          <Pill label="Longest streak" value={`${a.longest_streak} day${a.longest_streak === 1 ? "" : "s"}`} />
          <Pill label="Active days" value={String(a.active_days)} />
          <Pill label="Best day" value={a.best_day ? `${fmtDate(a.best_day.day, { month: "short", day: "numeric", year: "numeric" })} · ${hrs(a.best_day.seconds)}` : "—"} />
        </div>

        <Panel title="Last 26 weeks" right={<div className="flex items-center gap-1.5 text-[11px] text-mute">Less{[0, 1, 2, 3, 4].map((l) => <span key={l} className="h-2.5 w-2.5 rounded-[3px]" style={{ background: `rgb(var(--h${l}))` }} />)}More</div>}>
          <div ref={heat.box} className="relative">
            <div className="mb-1 grid gap-[3px] text-[10px] text-mute" style={{ gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))` }}>
              {weeks.map((w, i) => { const f = w[0]!; const prevM = i > 0 ? D(weeks[i - 1][0]!).getUTCMonth() : -1; return <span key={i} className="overflow-visible whitespace-nowrap">{D(f).getUTCMonth() !== prevM ? fmtDate(f, { month: "short" }) : ""}</span>; })}
            </div>
            <div className="grid grid-flow-col grid-rows-7 gap-[3px]" style={{ gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))` }}>
              {weeks.flat().map((s, i) => s === null ? <span key={i} /> : (
                <button key={s} onClick={() => setSel(s)} aria-label={`${fmtDate(s, { month: "long", day: "numeric", year: "numeric" })}: ${formatDuration(secs.get(s) ?? 0)}`} aria-pressed={day === s}
                  {...heat.bind(`${fmtDate(s, { weekday: "short", month: "short", day: "numeric", year: "numeric" })} — ${(secs.get(s) ?? 0) > 0 ? formatDuration(secs.get(s)!) : "no study"}`)}
                  className={cn("aspect-square w-full rounded-[3px] outline-none transition-transform hover:scale-125 focus-visible:scale-125", day === s && "ring-2 ring-accent ring-offset-1 ring-offset-surface")} style={{ background: `rgb(var(--h${level(secs.get(s) ?? 0)}))` }} />))}
            </div>
            {heat.node}
          </div>
        </Panel>

        <Panel title="Weekly hours" right={<span className="text-[11px] text-mute">last {BARS} weeks · weeks start Monday</span>}>
          <div ref={bars.box} className="relative">
            <div className="flex h-52 items-end gap-1.5 sm:gap-3">
              {weekly.map((w) => (
                <div key={w.ws} className="flex h-full min-w-0 flex-1 flex-col justify-end text-center" tabIndex={0} {...bars.bind(`Week of ${fmtDate(w.ws, { month: "short", day: "numeric" })} — ${formatDuration(w.t)}`)}>
                  <span className="num mb-1 text-[11px] text-mute">{w.t > 0 ? +(w.t / 3600).toFixed(1) : 0}</span>
                  <div className="rounded-t-md bg-accent transition-opacity hover:opacity-80" style={{ height: `${Math.max(1.5, (w.t / maxW) * 85)}%`, opacity: w.t ? 1 : 0.35 }} />
                </div>))}
            </div>
            <div className="mt-1.5 flex gap-1.5 sm:gap-3">{weekly.map((w) => <span key={w.ws} className="num min-w-0 flex-1 truncate text-center text-[10px] text-mute">{fmtDate(w.ws, { month: "short", day: "numeric" })}</span>)}</div>
            {bars.node}
          </div>
        </Panel>

        <Panel title="Daily breakdown" right={sel && sel !== a.today ? <button onClick={() => setSel(null)} className="text-xs font-medium text-accent">Back to today</button> : undefined}>
          {bd.loading && !bd.data ? <Loading /> : bd.data && day ? (<>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-3">
              <p className="font-display text-lg font-semibold">{fmtDate(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
              <p className="num text-sm text-mute"><span className="text-lg font-semibold text-ink">{hrs(bd.data.total_seconds)}</span> studied</p>
            </div>
            {bd.data.items.length === 0 ? <p className="py-6 text-center text-sm text-mute">No study recorded on this day. Pick another square above.</p> : (
              <ul className="divide-y divide-line">{bd.data.items.map((it) => { const c = chapter(it.topic); return (
                <li key={it.subject + it.topic} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                  <div className="min-w-0"><p className="text-sm font-semibold">{it.subject}</p>
                    <p className="mt-0.5 text-sm text-mute">{it.topic ? <>{c.no && <span className="num mr-1.5 rounded bg-sunk px-1.5 py-0.5 text-xs text-ink">Ch {c.no}</span>}{c.name || `Chapter ${c.no}`}</> : "No topic recorded"}<span className="text-xs"> · {it.activities}</span></p></div>
                  <div className="flex items-center gap-3"><span className="num text-sm font-medium">{formatDuration(it.seconds)}</span>
                    {it.topic && <button onClick={() => toggleDone(it.subject, it.topic, !it.done)} className={cn("rounded-full border px-2.5 py-1 text-xs font-medium", it.done ? "border-good/50 bg-good/10 text-good" : "border-line text-mute hover:text-ink")} aria-pressed={it.done}>{it.done ? "✓ Marked done" : "Mark done"}</button>}</div>
                </li>); })}</ul>)}
          </>) : null}
        </Panel>
      </>)}
    </div>
  );
}
