"use client";
import { useState } from "react";
import { CopyLink } from "@/components/CopyLink";
import { Avatar, Badge, Button, Card, Empty, ErrorNote, Field, LinkButton, Loading, PageHeader } from "@/components/ui";
import { errMsg, rpc, useProfile, useQuery, useToast } from "@/lib/hooks";
import type { Group } from "@/lib/types";

export default function Groups() {
  const { profile } = useProfile(); const toast = useToast();
  const groups = useQuery(() => rpc<Group[]>("my_groups"), []);
  const [name, setName] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [confirm, setConfirm] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try { await rpc("create_group", { p_name: name }); setName(""); toast("Group created"); groups.reload(true); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  async function run(fn: string, args: Record<string, unknown>, msg: string) {
    try { await rpc(fn, args); setConfirm(null); toast(msg); groups.reload(true); } catch (e) { toast(errMsg(e), "err"); }
  }

  return (
    <>
      <PageHeader title="Groups" subtitle="Private groups with their own leaderboards. Only people with the invite link can join." />
      <Card title="Create a group"><form onSubmit={create} className="flex flex-wrap items-end gap-3"><div className="min-w-[14rem] flex-1"><Field label="Group name"><input className="field" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Finals squad" /></Field></div><Button type="submit" busy={busy}>Create group</Button></form><div className="mt-3"><ErrorNote message={error} /></div></Card>
      <div className="mt-4 space-y-4">
        {groups.loading && !groups.data ? <Loading /> : groups.data?.length === 0 ? <Empty title="No groups yet">Create one above, or open an invite link someone sent you.</Empty> : groups.data?.map((g) => {
          const owner = g.owner_id === profile.id;
          return (
            <Card key={g.id} title={<span className="flex items-center gap-2">{g.name}{owner && <Badge tone="accent">Owner</Badge>}</span>} action={<div className="flex gap-2"><LinkButton href={`/groups/${g.id}`} variant="primary">Open</LinkButton><LinkButton href={`/leaderboard?group=${g.id}`}>Leaderboard</LinkButton></div>}>
              <ul className="mb-4 flex flex-wrap gap-x-5 gap-y-2">{g.members.map((m) => <li key={m.user_id} className="flex items-center gap-2 text-sm"><Avatar name={m.display_name} url={m.avatar_url} size={24} />{m.display_name}</li>)}</ul>
              <p className="mb-1.5 text-xs font-medium text-mute">Invite link</p><CopyLink path={`/join/group/${g.invite_code}`} />
              <div className="mt-4 flex flex-wrap gap-2">
                {owner && <Button variant="secondary" onClick={() => run("rotate_group_invite", { p_group: g.id }, "Invite link reset — the old link no longer works")}>Reset invite link</Button>}
                {confirm === g.id ? (owner
                  ? <><Button variant="danger" onClick={() => run("delete_group", { p_group: g.id }, "Group deleted")}>Yes, delete group</Button><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button></>
                  : <><Button variant="danger" onClick={() => run("leave_group", { p_group: g.id }, "You left the group")}>Yes, leave</Button><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button></>)
                  : <Button variant="danger" onClick={() => setConfirm(g.id)}>{owner ? "Delete group" : "Leave group"}</Button>}
              </div>
            </Card>);
        })}
      </div>
    </>
  );
}
