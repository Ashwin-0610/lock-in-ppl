"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { BadgeCollection } from "@/components/BadgeCollection";
import { BadgeMark } from "@/components/BadgeMark";
import { Avatar, Badge, Button, Card, Empty, LinkButton, Loading, Stat, cn } from "@/components/ui";
import { errMsg, rpc, useQuery, useToast } from "@/lib/hooks";
import { formatDuration } from "@/lib/time";
import type { Summary } from "@/lib/types";

type ProfileView = {
  id: string; display_name: string; avatar_url: string | null; bio: string | null; short_id: string; relation: "self" | "friend" | "friend_of_friend" | "group_member"; goal_minutes: number; joined: string;
  featured_badge: { id: string; icon: string; name: string } | null; badges: { id: string; name: string; description: string; icon: string }[];
  friend_state: "self" | "friends" | "sent" | "received" | "none"; request_id: string | null; mutual_count: number; common_groups: string[];
  stats: Summary & { days_studied: number; goals_met: number }; daily: { day: string; seconds: number }[];
  friends: { id: string; display_name: string; avatar_url: string | null; viewable: boolean; mutual: boolean }[];
};
const REL = { self: "You", friend: "Friend", friend_of_friend: "Friend of a friend", group_member: "Group mate" } as const;

export default function ProfilePage() {
  const { id } = useParams<{ id: string }>(); const toast = useToast(); const [busy, setBusy] = useState(false);
  const q = useQuery(() => rpc<ProfileView>("user_profile", { p_user: id }), [id]);
  if (q.loading && !q.data) return <Loading />;
  if (!q.data) return <Empty title="Profile not available" action={<LinkButton href="/friends">Back to friends</LinkButton>}>{q.error ?? "You can see profiles of your friends, their friends and your group mates — if they allow it."}</Empty>;
  const p = q.data; const s = p.stats; const max = Math.max(1, ...p.daily.map((d) => d.seconds));
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); try { await fn(); toast(ok); await q.reload(true); window.dispatchEvent(new Event("friends-changed")); } catch (e) { toast(errMsg(e), "err"); } finally { setBusy(false); } };
  const copyId = async () => { try { await navigator.clipboard.writeText(p.short_id); toast("ID copied"); } catch { toast(p.short_id); } };

  return (
    <>
      <Card className="flex flex-wrap items-center gap-4 sm:gap-5">
        <Avatar name={p.display_name} url={p.avatar_url} size={72} />
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl font-semibold">{p.display_name}<BadgeMark icon={p.featured_badge?.icon} name={p.featured_badge?.name} /></h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-mute"><Badge tone={p.relation === "self" ? "accent" : "neutral"}>{REL[p.relation]}</Badge>
            <button onClick={copyId} title="Copy ID" className="num rounded bg-sunk px-1.5 py-0.5 font-mono text-xs text-ink hover:bg-line">{p.short_id}</button>Joined {new Date(p.joined).toLocaleDateString()}</p>
          {p.bio && <p className="mt-2 text-sm">{p.bio}</p>}
          {(p.mutual_count > 0 || p.common_groups.length > 0) && <p className="mt-2 text-xs text-mute">{p.mutual_count > 0 && <>{p.mutual_count} mutual friend{p.mutual_count === 1 ? "" : "s"}</>}{p.mutual_count > 0 && p.common_groups.length > 0 && " · "}{p.common_groups.length > 0 && <>In common: {p.common_groups.join(", ")}</>}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {p.friend_state === "self" && <LinkButton href="/settings">Edit profile</LinkButton>}
          {p.friend_state === "friends" && <LinkButton href={`/messages?with=${p.id}`} variant="primary">Message</LinkButton>}
          {p.friend_state === "none" && <Button busy={busy} onClick={() => run(() => rpc("send_friend_request_to", { p_user: p.id }), "Friend request sent")}>Add friend</Button>}
          {p.friend_state === "sent" && <><Badge tone="warn">Request sent</Badge><Button variant="ghost" busy={busy} onClick={() => run(() => rpc("cancel_friend_request", { p_id: p.request_id }), "Request cancelled")}>Cancel</Button></>}
          {p.friend_state === "received" && <><Button busy={busy} onClick={() => run(() => rpc("respond_friend_request", { p_id: p.request_id, p_accept: true }), "Request accepted")}>Accept</Button><Button variant="secondary" busy={busy} onClick={() => run(() => rpc("respond_friend_request", { p_id: p.request_id, p_accept: false }), "Request declined")}>Decline</Button></>}
        </div>
      </Card>

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Today" value={formatDuration(s.today_seconds)} sub={`goal ${formatDuration(p.goal_minutes * 60)}`} />
        <Stat label="This week" value={formatDuration(s.week_seconds)} />
        <Stat label="All-time" value={formatDuration(s.total_seconds)} sub={`${s.days_studied} study days in the last 30`} />
        <Stat label="Streak" value={`${s.streak} day${s.streak === 1 ? "" : "s"}`} sub={`Consistency ${s.consistency_score}/100`} />
      </div>

      {p.friend_state === "self" ? <BadgeCollection onChange={() => q.reload(true)} /> : (
        <Card className="mt-4" title={`Badges · ${p.badges.length}`}>
          {p.badges.length === 0 ? <p className="text-sm text-mute">No badges unlocked yet.</p> : <div className="flex flex-wrap gap-2">{p.badges.map((b) => <span key={b.id} title={`${b.name} — ${b.description}`} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm ${p.featured_badge?.id === b.id ? "border-accent bg-accent/10" : "border-line"}`}><span aria-hidden>{b.icon}</span>{b.name}</span>)}</div>}
        </Card>)}

      <Card className="mt-4" title="Last 14 days">
        <div className="flex h-32 items-end gap-1.5" role="img" aria-label="Daily study time for the last 14 days">
          {p.daily.map((d) => <div key={d.day} title={`${new Date(d.day + "T00:00:00").toLocaleDateString([], { month: "short", day: "numeric" })}: ${formatDuration(d.seconds)}`} className={cn("flex-1 rounded-t bg-accent", !d.seconds && "opacity-20")} style={{ height: `${Math.max(2, (d.seconds / max) * 100)}%` }} />)}
        </div>
        <p className="mt-2 text-xs text-mute">Only totals are shared — subjects, topics and individual sessions stay private.</p>
      </Card>

      <Card className="mt-4" title={`Friends (${p.friends.length})`}>
        {p.friends.length === 0 ? <p className="text-sm text-mute">No friends yet.</p> : (
          <ul className="grid gap-2 sm:grid-cols-2">{p.friends.map((f) => {
            const inner = <><Avatar name={f.display_name} url={f.avatar_url} size={32} /><span className="min-w-0 flex-1 truncate text-sm font-medium">{f.display_name}</span>{f.mutual && <Badge tone="good">Mutual</Badge>}</>;
            return <li key={f.id}>{f.viewable ? <Link href={`/u/${f.id}`} className="flex items-center gap-3 rounded-md border border-line p-2.5 hover:bg-sunk">{inner}</Link> : <div className="flex items-center gap-3 rounded-md border border-line p-2.5 opacity-70" title="Their profile is private">{inner}</div>}</li>;
          })}</ul>)}
      </Card>
    </>
  );
}
