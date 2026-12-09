"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { CopyLink } from "@/components/CopyLink";
import { MilestoneFeed } from "@/components/MilestoneFeed";
import { Avatar, Badge, Button, Card, Empty, ErrorNote, Field, Icon, Loading, PageHeader, Tabs } from "@/components/ui";
import { errMsg, rpc, useProfile, useQuery, useToast } from "@/lib/hooks";
import { getSupabase } from "@/lib/supabase/client";
import type { Friend } from "@/lib/types";

type Req = { id: string; user_id: string; display_name: string; avatar_url: string | null; short_id: string; created_at: string; mutual?: number };
type Reqs = { incoming: Req[]; outgoing: Req[] };
type Found = { id: string; display_name: string; avatar_url: string | null; short_id: string; bio: string | null; state: "self" | "friends" | "sent" | "received" | "none"; request_id: string | null; mutual: number };
const bump = () => window.dispatchEvent(new Event("friends-changed"));

function Person({ p, sub, children }: { p: { user_id?: string; id?: string; display_name: string; avatar_url: string | null }; sub?: React.ReactNode; children?: React.ReactNode }) {
  const id = p.user_id ?? p.id;
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <Avatar name={p.display_name} url={p.avatar_url} size={36} />
      <div className="min-w-0 flex-1"><Link href={`/u/${id}`} className="block truncate text-sm font-medium hover:text-accent">{p.display_name}</Link>{sub && <p className="truncate text-xs text-mute">{sub}</p>}</div>
      <div className="flex gap-2">{children}</div>
    </li>
  );
}

export default function Friends() {
  const { profile } = useProfile(); const toast = useToast();
  const friends = useQuery(() => rpc<Friend[]>("my_friends"), []); const reqs = useQuery(() => rpc<Reqs>("my_friend_requests"), []);
  const [tab, setTab] = useState<"friends" | "requests" | "activity" | "add">("friends"); const [removing, setRemoving] = useState<string | null>(null);
  const [id, setId] = useState(""); const [found, setFound] = useState<Found | null | undefined>(undefined); const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);
  const incoming = reqs.data?.incoming ?? []; const outgoing = reqs.data?.outgoing ?? [];

  const reloadAll = () => { friends.reload(true); reqs.reload(true); bump(); };
  useEffect(() => { // live: new requests / accepted requests appear without refreshing
    const sb = getSupabase(); const ch = sb.channel("friends-live").on("postgres_changes", { event: "*", schema: "public", table: "friend_requests" }, () => { reqs.reload(true); bump(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "friendships" }, () => friends.reload(true)).subscribe();
    const i = setInterval(() => { reqs.reload(true); friends.reload(true); }, 30000); return () => { clearInterval(i); sb.removeChannel(ch); };
  }, []);

  async function find(e: React.FormEvent) {
    e.preventDefault(); setError(null); setBusy("find"); setFound(undefined);
    try { setFound(await rpc<Found | null>("search_user", { p_id: id })); } catch (err) { setError(errMsg(err)); } finally { setBusy(null); }
  }
  async function run(key: string, fn: () => Promise<unknown>, ok: string) { setBusy(key); try { await fn(); toast(ok); reloadAll(); if (found) setFound(await rpc<Found | null>("search_user", { p_id: id })); } catch (err) { toast(errMsg(err), "err"); } finally { setBusy(null); } }
  const copyId = async () => { try { await navigator.clipboard.writeText(profile.short_id); toast("ID copied"); } catch { toast(profile.short_id); } };

  return (
    <>
      <PageHeader title="Friends" subtitle="Add people by their ID. They must accept before you are connected." action={<Tabs value={tab} onChange={setTab} options={[{ value: "friends", label: `Friends${friends.data ? ` ${friends.data.length}` : ""}` }, { value: "requests", label: `Requests${incoming.length ? ` · ${incoming.length}` : ""}` }, { value: "activity", label: "Activity" }, { value: "add", label: "Add friend" }]} />} />

      {tab === "friends" && (
        <Card>
          {friends.loading && !friends.data ? <Loading /> : friends.data?.length === 0 ? <Empty title="No friends yet" action={<Button onClick={() => setTab("add")}>Add a friend</Button>}>Share your ID, or add a friend with theirs.</Empty> : (
            <ul className="divide-y divide-line">{friends.data?.map((f) => (
              <Person key={f.id} p={f} sub={`Friends since ${new Date(f.since).toLocaleDateString()}`}>
                <Link href={`/messages?with=${f.id}`} className="btn border border-line bg-surface px-3 py-1.5 text-xs hover:bg-sunk">Message</Link>
                {removing === f.id ? <><Button variant="danger" className="px-3 py-1.5 text-xs" onClick={() => run("rm" + f.id, () => rpc("remove_friend", { p_friend: f.id }), "Friend removed")}>Remove</Button><Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={() => setRemoving(null)}>Keep</Button></> : <Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={() => setRemoving(f.id)}>Remove</Button>}
              </Person>))}</ul>)}
        </Card>
      )}

      {tab === "requests" && (
        <div className="space-y-4">
          <Card title={`Incoming (${incoming.length})`}>
            {incoming.length === 0 ? <p className="text-sm text-mute">No pending requests.</p> : <ul className="divide-y divide-line">{incoming.map((r) => (
              <Person key={r.id} p={r} sub={`${r.short_id}${r.mutual ? ` · ${r.mutual} mutual friend${r.mutual === 1 ? "" : "s"}` : ""}`}>
                <Button className="px-3 py-1.5 text-xs" busy={busy === "a" + r.id} onClick={() => run("a" + r.id, () => rpc("respond_friend_request", { p_id: r.id, p_accept: true }), `You and ${r.display_name} are now friends`)}>Accept</Button>
                <Button variant="secondary" className="px-3 py-1.5 text-xs" busy={busy === "d" + r.id} onClick={() => run("d" + r.id, () => rpc("respond_friend_request", { p_id: r.id, p_accept: false }), "Request declined")}>Decline</Button>
              </Person>))}</ul>}
          </Card>
          <Card title={`Sent (${outgoing.length})`}>
            {outgoing.length === 0 ? <p className="text-sm text-mute">You have no pending requests.</p> : <ul className="divide-y divide-line">{outgoing.map((r) => (
              <Person key={r.id} p={r} sub={`${r.short_id} · waiting for a reply`}><Button variant="ghost" className="px-3 py-1.5 text-xs" busy={busy === "c" + r.id} onClick={() => run("c" + r.id, () => rpc("cancel_friend_request", { p_id: r.id }), "Request cancelled")}>Cancel</Button></Person>))}</ul>}
          </Card>
        </div>
      )}

      {tab === "activity" && <Card title="Friends' milestones"><MilestoneFeed fn="friends_feed" empty="When a friend shares a milestone with their friends, it shows up here." /></Card>}

      {tab === "add" && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Add by ID">
            <form onSubmit={find} className="space-y-3">
              <Field label="Friend's ID" hint="Looks like LP-7K3M9QXA. Ask them to open Friends → Add friend."><input className="field num uppercase" value={id} onChange={(e) => { setId(e.target.value); setFound(undefined); }} placeholder="LP-XXXXXXXX" required maxLength={20} autoComplete="off" /></Field>
              <ErrorNote message={error} /><Button type="submit" busy={busy === "find"}>Find</Button>
            </form>
            {found === null && <p className="mt-4 rounded-md bg-sunk px-3 py-2 text-sm text-mute">No one found with that ID. Check it and try again.</p>}
            {found && (
              <div className="mt-4 flex items-center gap-3 rounded-md border border-line p-3">
                <Avatar name={found.display_name} url={found.avatar_url} size={44} />
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{found.display_name}</p><p className="truncate text-xs text-mute">{found.short_id}{found.mutual ? ` · ${found.mutual} mutual` : ""}</p>{found.bio && <p className="mt-0.5 truncate text-xs text-mute">{found.bio}</p>}</div>
                {found.state === "none" && <Button busy={busy === "send"} onClick={() => run("send", () => rpc("send_friend_request", { p_target: found.short_id }), "Friend request sent")}>Send request</Button>}
                {found.state === "sent" && <Badge tone="warn">Request sent</Badge>}
                {found.state === "friends" && <Badge tone="good">Friends</Badge>}
                {found.state === "self" && <Badge>This is you</Badge>}
                {found.state === "received" && <Button busy={busy === "acc"} onClick={() => run("acc", () => rpc("respond_friend_request", { p_id: found.request_id, p_accept: true }), "Request accepted")}>Accept request</Button>}
              </div>)}
          </Card>
          <Card title="Your ID">
            <p className="text-sm text-mute">Share this ID. Anyone who has it can send you a request — you choose whether to accept.</p>
            <div className="mt-3 flex items-center gap-2"><code className="num flex-1 rounded-md bg-sunk px-3 py-2 font-mono text-lg font-semibold tracking-wider">{profile.short_id}</code><Button variant="secondary" onClick={copyId}><Icon name="copy" className="h-4 w-4" />Copy</Button></div>
            <p className="mb-1.5 mt-4 text-xs font-medium text-mute">Or share a link (opens a request to you)</p><CopyLink path={`/join/friend/${profile.short_id}`} />
          </Card>
        </div>
      )}
    </>
  );
}
