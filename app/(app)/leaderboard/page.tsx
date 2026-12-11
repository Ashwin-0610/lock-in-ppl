"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { BadgeMark } from "@/components/BadgeMark";
import { Avatar, Badge, Card, Empty, ErrorNote, Field, Loading, PageHeader, Tabs, cn } from "@/components/ui";
import { rpc, useProfile, useQuery } from "@/lib/hooks";
import { formatDuration } from "@/lib/time";
import type { ConsistencyRow, Group, HoursRow } from "@/lib/types";

type Period = "daily" | "weekly" | "alltime";

export default function Leaderboard() {
  const { profile } = useProfile();
  const [kind, setKind] = useState<"hours" | "consistency">("hours"); const [period, setPeriod] = useState<Period>("weekly"); const [group, setGroup] = useState("");
  const groups = useQuery(() => rpc<Group[]>("my_groups"), []);
  useEffect(() => { const g = new URLSearchParams(window.location.search).get("group"); if (g) setGroup(g); }, []);
  const g = group || null;
  const hours = useQuery(() => (kind === "hours" ? rpc<HoursRow[]>("leaderboard_hours", { p_group: g, p_period: period }) : Promise.resolve(null)), [kind, period, group]);
  const cons = useQuery(() => (kind === "consistency" ? rpc<ConsistencyRow[]>("leaderboard_consistency", { p_group: g }) : Promise.resolve(null)), [kind, group]);
  const rows = kind === "hours" ? hours : cons;

  const medal = (r: number) => <span className={cn("num grid h-7 w-7 place-items-center rounded-full text-sm font-semibold", r === 1 ? "bg-accent text-accent-ink" : "bg-sunk text-mute")}>{r}</span>;
  const periodLabel = { daily: "today", weekly: "this week", alltime: "of all time" }[period];

  return (
    <>
      <PageHeader title="Leaderboard" subtitle={group ? "Group ranking" : "You and your friends"} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Tabs value={kind} onChange={setKind} options={[{ value: "hours", label: "Study hours" }, { value: "consistency", label: "Consistency" }]} />
        {kind === "hours" && <Tabs value={period} onChange={setPeriod} options={[{ value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }, { value: "alltime", label: "All-time" }]} />}
        <div className="ml-auto w-48"><Field label="Compare with"><select className="field" value={group} onChange={(e) => setGroup(e.target.value)}><option value="">All my friends</option>{(groups.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field></div>
      </div>
      <ErrorNote message={rows.error} />
      {rows.loading && !rows.data ? <Loading /> : (rows.data?.length ?? 0) <= 1 && !group ? (
        <Empty title="Add friends to compete">Share your friend link from the Friends page. Your own result is below.</Empty>
      ) : null}
      {rows.data && rows.data.length > 0 && (
        <Card title={kind === "hours" ? `Study hours ${periodLabel}` : "Consistency score (last 30 days)"}>
          <ol className="divide-y divide-line">
            {(rows.data as (HoursRow & ConsistencyRow)[]).map((r) => (
              <li key={r.user_id} className={cn("flex items-center gap-3 py-3", r.user_id === profile.id && "-mx-2 rounded-lg bg-accent/5 px-2")}>
                {medal(r.rank)}<Avatar name={r.display_name} url={r.avatar_url} />
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium"><Link href={`/u/${r.user_id}`} className="hover:text-accent">{r.display_name}</Link><BadgeMark icon={r.badge_icon} name={r.badge_name} /> {r.user_id === profile.id && <Badge tone="accent">You</Badge>}</p>
                  {kind === "consistency" && <p className="num text-xs text-mute">{r.days_studied} study days · {r.goals_met} goals met · {r.streak}-day streak</p>}</div>
                <p className="num text-right text-lg font-semibold">{kind === "hours" ? formatDuration(r.seconds) : <>{r.score}<span className="text-xs font-normal text-mute">/100</span></>}</p>
              </li>
            ))}
          </ol>
        </Card>
      )}
      {kind === "consistency" && (
        <Card className="mt-4" title="How the consistency score works">
          <ul className="list-disc space-y-1 pl-5 text-sm text-mute">
            <li>Each of the last 30 days (fewer if you joined recently) can earn up to 2 points.</li>
            <li>1 point for a study day: at least 15 minutes (or your daily goal, if that is lower).</li>
            <li>1 more point for reaching your own daily goal.</li>
            <li>Today only counts once it earns a point, so an unfinished day never hurts you.</li>
            <li>Score = 100 × points ÷ (2 × days counted). Ties are broken by current streak.</li>
            <li>Total hours do not matter — showing up every day does. Days follow each person&apos;s own timezone.</li>
          </ul>
        </Card>
      )}
      {kind === "hours" && <p className="mt-3 text-xs text-mute">Daily and weekly windows follow your timezone ({profile.timezone}); weeks start on Monday. All-time totals never reset.</p>}
    </>
  );
}
