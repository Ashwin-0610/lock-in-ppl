"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorNote, Field, LinkButton, Loading, PageHeader } from "@/components/ui";
import { errMsg, rpc, useQuery } from "@/lib/hooks";
import { formatDuration } from "@/lib/time";
import type { RoomSummary } from "@/lib/types";

const parseCode = (v: string) => v.trim().split("/").filter(Boolean).pop() ?? "";

export default function Rooms() {
  const router = useRouter();
  const rooms = useQuery(() => rpc<RoomSummary[]>("my_rooms"), []);
  const [name, setName] = useState(""); const [code, setCode] = useState(""); const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault(); setBusy("create"); setError(null);
    try { const r = await rpc<{ id: string }>("create_room", { p_name: name }); router.push(`/rooms/${r.id}`); } catch (err) { setError(errMsg(err)); setBusy(null); }
  }
  async function join(e: React.FormEvent) {
    e.preventDefault(); setBusy("join"); setError(null);
    try { const id = await rpc<string>("join_room", { p_code: parseCode(code) }); router.push(`/rooms/${id}`); } catch (err) { setError(errMsg(err)); setBusy(null); }
  }
  const active = (rooms.data ?? []).filter((r) => r.status === "active"); const ended = (rooms.data ?? []).filter((r) => r.status === "ended");

  return (
    <>
      <PageHeader title="Study rooms" subtitle="Study together. The room clock is shared; every person's study time is tracked separately." />
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Create a room"><form onSubmit={create} className="space-y-3"><Field label="Room name"><input className="field" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Evening revision" /></Field><Button type="submit" busy={busy === "create"}>Create and enter</Button></form></Card>
        <Card title="Join with a link"><form onSubmit={join} className="space-y-3"><Field label="Invite link or code"><input className="field" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste a room invite link" /></Field><Button type="submit" variant="secondary" busy={busy === "join"}>Join room</Button></form></Card>
      </div>
      <div className="mt-3"><ErrorNote message={error} /></div>
      <Card className="mt-4" title="Live rooms">
        {rooms.loading && !rooms.data ? <Loading /> : active.length === 0 ? <Empty title="No live rooms">Create a room and share its invite link with friends.</Empty> : (
          <ul className="divide-y divide-line">{active.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-3"><div><p className="text-sm font-medium">{r.name} {r.is_owner && <Badge tone="accent">Owner</Badge>}</p><p className="text-xs text-mute">{r.participants} in room · running {formatDuration((Date.now() - Date.parse(r.started_at)) / 1000)}</p></div><LinkButton href={`/rooms/${r.id}`} variant="primary">Enter</LinkButton></li>))}</ul>)}
      </Card>
      {ended.length > 0 && <Card className="mt-4" title="Past rooms"><ul className="divide-y divide-line">{ended.map((r) => (
        <li key={r.id} className="flex items-center justify-between py-3"><div><p className="text-sm font-medium">{r.name}</p><p className="text-xs text-mute">{new Date(r.started_at).toLocaleDateString()} · {formatDuration((Date.parse(r.ended_at!) - Date.parse(r.started_at)) / 1000)}</p></div><LinkButton href={`/rooms/${r.id}`}>Summary</LinkButton></li>))}</ul></Card>}
    </>
  );
}
