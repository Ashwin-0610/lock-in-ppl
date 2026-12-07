"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Avatar, Badge, Card, Empty, LinkButton, Loading, PageHeader, Stat } from "@/components/ui";
import { rpc, useQuery } from "@/lib/hooks";
import { formatDuration } from "@/lib/time";
import type { Summary } from "@/lib/types";

type ProfileView = {
  id: string; display_name: string; avatar_url: string | null; relation: "self" | "friend" | "friend_of_friend" | "group_member"; goal_minutes: number; joined: string;
  stats: Summary & { days_studied: number; goals_met: number }; daily: { day: string; seconds: number }[];
  friends: { id: string; display_name: string; avatar_url: string | null; viewable: boolean; mutual: boolean }[];
};
const REL = { self: "You", friend: "Friend", friend_of_friend: "Friend of a friend", group_member: "Group mate" } as const;

export default function ProfilePage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery(() => rpc<ProfileView>("user_profile", { p_user: id }), [id]);
  if (q.loading && !q.data) return <Loading />;
  if (!q.data) return <Empty title="Profile not available" action={<LinkButton href="/friends">Back to friends</LinkButton>}>{q.error ?? "You can see profiles of your friends, their friends and your group mates — if they allow it."}</Empty>;
  const p = q.data; const s = p.stats; const max = Math.max(1, ...p.daily.map((d) => d.seconds));

  return (
    <>
      <div className="mb-6 flex items-center gap-4">
        <Avatar name={p.display_name} url={p.avatar_url} size={64} />
        <div><h1 className="text-2xl font-semibold tracking-tight">{p.display_name}</h1><p className="mt-1 flex items-center gap-2 text-sm text-mute"><Badge tone={p.relation === "self" ? "accent" : "neutral"}>{REL[p.relation]}</Badge>Joined {new Date(p.joined).toLocaleDateString()}</p></div>
        {p.relation === "self" && <div className="ml-auto"><LinkButton href="/settings">Edit profile</LinkButton></div>}
        {p.relation === "friend" && <div className="ml-auto"><LinkButton href={`/messages?with=${p.id}`}>Message</LinkButton></div>}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Today" value={formatDuration(s.today_seconds)} sub={`goal ${formatDuration(p.goal_minutes * 60)}`} />
        <Stat label="This week" value={formatDuration(s.week_seconds)} />
        <Stat label="All-time" value={formatDuration(s.total_seconds)} sub={`${s.days_studied} study days in the last 30`} />
        <Stat label="Streak" value={`${s.streak} day${s.streak === 1 ? "" : "s"}`} sub={`Consistency ${s.consistency_score}/100`} />
      </div>

      <Card className="mt-4" title="Last 14 days">
        <div className="flex h-32 items-end gap-1.5" role="img" aria-label="Daily study time for the last 14 days">
          {p.daily.map((d) => <div key={d.day} title={`${new Date(d.day + "T00:00:00").toLocaleDateString([], { month: "short", day: "numeric" })}: ${formatDuration(d.seconds)}`} className="flex-1 rounded-t bg-accent/85" style={{ height: `${Math.max(2, (d.seconds / max) * 100)}%`, opacity: d.seconds ? 1 : 0.15 }} />)}
        </div>
        <p className="mt-2 text-xs text-mute">Only totals are shared — subjects, topics and individual sessions stay private.</p>
      </Card>

      <Card className="mt-4" title={`Friends (${p.friends.length})`}>
        {p.friends.length === 0 ? <p className="text-sm text-mute">No friends yet.</p> : (
          <ul className="grid gap-2 sm:grid-cols-2">{p.friends.map((f) => {
            const inner = <><Avatar name={f.display_name} url={f.avatar_url} size={32} /><span className="min-w-0 flex-1 truncate text-sm font-medium">{f.display_name}</span>{f.mutual && <Badge tone="good">Mutual</Badge>}</>;
            return <li key={f.id}>{f.viewable ? <Link href={`/u/${f.id}`} className="flex items-center gap-3 rounded-lg border border-line p-2.5 hover:bg-sunk">{inner}</Link> : <div className="flex items-center gap-3 rounded-lg border border-line p-2.5 opacity-70" title="Their profile is private">{inner}</div>}</li>;
          })}</ul>)}
      </Card>
    </>
  );
}
