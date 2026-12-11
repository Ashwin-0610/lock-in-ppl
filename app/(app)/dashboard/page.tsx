"use client";
import { PlanTodayCard } from "@/components/planner/PlanToday";
import Link from "next/link";
import { countdown } from "@/components/Exams";
import { SegmentItem } from "@/components/SegmentItem";
import { Badge, Button, Card, Empty, LinkButton, PageHeader, Stat } from "@/components/ui";
import { rpc, useProfile, useQuery } from "@/lib/hooks";
import { useActiveSession } from "@/lib/timer";
import { getSupabase } from "@/lib/supabase/client";
import { formatClock, formatDuration } from "@/lib/time";
import type { ExamView, HoursRow, RoomSummary, SegmentRow, Summary } from "@/lib/types";

export default function Dashboard() {
  const { profile } = useProfile();
  const summary = useQuery(() => rpc<Summary>("my_summary"), []);
  const board = useQuery(() => rpc<HoursRow[]>("leaderboard_hours", { p_group: null, p_period: "weekly" }), []);
  const recent = useQuery(async () => {
    const { data, error } = await getSupabase().from("session_segments").select("*, study_sessions(room_id, status)").order("started_at", { ascending: false }).limit(6);
    if (error) throw error; return data as SegmentRow[];
  }, []);
  const exams = useQuery(() => rpc<ExamView[]>("list_exams", { p_scope: "mine", p_group: null, p_archived: false }), []);
  const rooms = useQuery(() => rpc<RoomSummary[]>("my_rooms"), []);
  const t = useActiveSession();
  const me = board.data?.find((r) => r.user_id === profile.id);
  const s = summary.data; const goal = profile.daily_goal_minutes * 60;
  const activeRooms = (rooms.data ?? []).filter((r) => r.status === "active");

  return (
    <>
      <PageHeader title={`Hi, ${profile.display_name.split(" ")[0]}`} subtitle="Here is where you stand today."
        action={<div className="flex flex-wrap gap-2"><LinkButton href="/study" variant="primary">Start studying</LinkButton><LinkButton href="/study#log">Log study time</LinkButton><LinkButton href="/rooms">Join a room</LinkButton></div>} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Today" value={s ? formatDuration(s.today_seconds) : "…"} sub={s ? `${Math.min(100, Math.round((s.today_seconds / goal) * 100))}% of ${formatDuration(goal)} goal` : undefined} />
        <Stat label="This week" value={s ? formatDuration(s.week_seconds) : "…"} sub={s ? `${formatDuration(s.avg_daily_seconds)} daily average` : undefined} />
        <Stat label="Weekly rank" value={me ? `#${me.rank}` : "…"} sub={board.data ? `of ${board.data.length} on your friends board` : undefined} />
        <Stat label="Current streak" value={s ? `${s.streak} day${s.streak === 1 ? "" : "s"}` : "…"} sub={s ? `Consistency ${s.consistency_score}/100` : undefined} />
      </div>

      <div className="mt-6"><PlanTodayCard compact /></div>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2" title="Timer">
          {t.session ? (<>
            <Badge tone={t.session.status === "active" ? "good" : "warn"}>{t.session.status === "active" ? "Running" : "Paused"}</Badge>
            <p className={`num mt-2 font-display text-4xl font-semibold tracking-tight ${t.display.kind === "break" ? "text-warn" : ""}`}>{formatClock(t.display.seconds)}</p><p className="text-xs text-mute">{t.display.label}</p>
            <p className="mt-1 text-sm text-mute">{t.session.subject}{t.session.topic ? ` · ${t.session.topic}` : ""} · {t.session.activity}</p>
            <div className="mt-3 flex gap-2">
              {t.session.status === "active" ? <Button busy={t.busy} onClick={() => t.act("pause_session")}>Pause</Button> : <Button busy={t.busy} onClick={() => t.act("resume_session")}>Resume</Button>}
              <LinkButton href={t.session.room_id ? `/rooms/${t.session.room_id}` : "/study"}>Open</LinkButton>
            </div>
          </>) : <Empty title="No timer running" action={<LinkButton href="/study" variant="primary">Start studying</LinkButton>}>Pick a subject and start the clock. It keeps running even if you close the tab.</Empty>}
        </Card>

        <Card className="lg:col-span-3" title="Recent activity" action={<Link href="/timeline" className="text-xs font-medium text-accent">View timeline</Link>}>
          {recent.data && recent.data.length === 0 ? <Empty title="Nothing logged yet">Your finished sessions will show up here.</Empty>
            : <div className="divide-y divide-line">{(recent.data ?? []).map((r) => <SegmentItem key={r.id} s={r} showDate />)}</div>}
        </Card>
      </div>

      {(exams.data ?? []).length > 0 && (
        <Card className="mt-4" title="Upcoming exams" action={<Link href="/exams" className="text-xs font-medium text-accent">Manage</Link>}>
          <ul className="divide-y divide-line">{(exams.data ?? []).slice(0, 3).map((x) => <li key={x.id} className="flex items-center justify-between gap-3 py-2.5"><div className="min-w-0"><p className="truncate text-sm font-medium">{x.name}</p><p className="text-xs text-mute">{x.subject} · {new Date(x.exam_at).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}</p></div><Badge tone={x.days_left <= 3 ? "warn" : "accent"}>{x.days_left > 1 ? `${x.days_left} days` : countdown(x.days_left)}</Badge></li>)}</ul>
        </Card>)}

      <Card className="mt-4" title="Active study rooms" action={<Link href="/rooms" className="text-xs font-medium text-accent">All rooms</Link>}>
        {activeRooms.length === 0 ? <p className="text-sm text-mute">You are not in any live room. Create one or open an invite link from a friend.</p>
          : <ul className="divide-y divide-line">{activeRooms.map((r) => (
            <li key={r.id} className="flex items-center justify-between py-2.5"><div><p className="text-sm font-medium">{r.name}</p><p className="text-xs text-mute">{r.participants} studying together</p></div><LinkButton href={`/rooms/${r.id}`}>Open</LinkButton></li>))}</ul>}
      </Card>
    </>
  );
}
