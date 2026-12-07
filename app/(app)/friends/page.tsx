"use client";
import Link from "next/link";
import { useState } from "react";
import { CopyLink } from "@/components/CopyLink";
import { Avatar, Button, Card, Empty, ErrorNote, Field, Loading, PageHeader } from "@/components/ui";
import { errMsg, rpc, useProfile, useQuery, useToast } from "@/lib/hooks";
import type { Friend } from "@/lib/types";

const parseCode = (v: string) => v.trim().split("/").filter(Boolean).pop() ?? "";

export default function Friends() {
  const { profile } = useProfile(); const toast = useToast();
  const friends = useQuery(() => rpc<Friend[]>("my_friends"), []);
  const [code, setCode] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [removing, setRemoving] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { const f = await rpc<{ display_name: string }>("add_friend", { p_code: parseCode(code) }); toast(`You and ${f.display_name} are now friends`); setCode(""); friends.reload(true); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  async function remove(id: string) { try { await rpc("remove_friend", { p_friend: id }); setRemoving(null); friends.reload(true); toast("Friend removed"); } catch (e) { toast(errMsg(e), "err"); } }

  return (
    <>
      <PageHeader title="Friends" subtitle="Friends can see your totals on shared leaderboards — never your detailed records." />
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Your friend link"><p className="mb-3 text-sm text-mute">Send this to someone you study with. When they open it, you are connected.</p><CopyLink path={`/join/friend/${profile.friend_code}`} /></Card>
        <Card title="Add a friend"><form onSubmit={add} className="space-y-3"><Field label="Friend link or code"><input className="field" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste a friend link" required /></Field><ErrorNote message={error} /><Button type="submit" busy={busy}>Add friend</Button></form></Card>
      </div>
      <Card className="mt-4" title={`Your friends${friends.data ? ` (${friends.data.length})` : ""}`}>
        {friends.loading && !friends.data ? <Loading /> : friends.data?.length === 0 ? <Empty title="No friends yet">Share your link above to start a friendly competition.</Empty> : (
          <ul className="divide-y divide-line">{friends.data?.map((f) => (
            <li key={f.id} className="flex items-center gap-3 py-3"><Avatar name={f.display_name} url={f.avatar_url} /><div className="flex-1"><Link href={`/u/${f.id}`} className="text-sm font-medium hover:text-accent">{f.display_name}</Link><p className="text-xs text-mute">Friends since {new Date(f.since).toLocaleDateString()}</p></div>
              {removing === f.id ? <><Button variant="danger" onClick={() => remove(f.id)}>Remove</Button><Button variant="ghost" onClick={() => setRemoving(null)}>Keep</Button></> : <Button variant="ghost" onClick={() => setRemoving(f.id)}>Remove</Button>}</li>))}</ul>)}
      </Card>
    </>
  );
}
