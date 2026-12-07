"use client";
import { useEffect, useState } from "react";
import { Avatar, Badge, Button, Card, Empty, Field, Loading, PageHeader, cn } from "@/components/ui";
import { errMsg, rpc, useProfile, useQuery, useToast } from "@/lib/hooks";
import { getSupabase } from "@/lib/supabase/client";
import type { Friend } from "@/lib/types";

type Conv = { friend_id: string; display_name: string; avatar_url: string | null; last_body: string; last_at: string; last_mine: boolean; unread: number };
type DM = { id: string; sender_id: string; recipient_id: string; body: string; created_at: string };
const changed = () => window.dispatchEvent(new Event("dm-changed"));

function Thread({ friend, meId, onChange }: { friend: { id: string; display_name: string; avatar_url: string | null }; meId: string; onChange: () => void }) {
  const toast = useToast(); const [msgs, setMsgs] = useState<DM[]>([]); const [text, setText] = useState(""); const [busy, setBusy] = useState(false);
  const load = async () => {
    const f = friend.id;
    const { data } = await getSupabase().from("direct_messages").select("id,sender_id,recipient_id,body,created_at")
      .or(`and(sender_id.eq.${meId},recipient_id.eq.${f}),and(sender_id.eq.${f},recipient_id.eq.${meId})`).order("created_at", { ascending: false }).limit(200);
    setMsgs(((data ?? []) as DM[]).reverse());
    await rpc("mark_dm_read", { p_friend: f }).catch(() => {}); changed(); onChange();
  };
  useEffect(() => {
    load(); const sb = getSupabase();
    const ch = sb.channel(`dm-thread-${friend.id}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${meId}` }, (p) => { if ((p.new as DM).sender_id === friend.id) load(); }).subscribe();
    const poll = setInterval(load, 15000); return () => { clearInterval(poll); sb.removeChannel(ch); };
  }, [friend.id]);
  useEffect(() => { document.getElementById("dm-end")?.scrollIntoView({ block: "end" }); }, [msgs.length]);

  async function send(e: React.FormEvent) {
    e.preventDefault(); if (!text.trim()) return; setBusy(true);
    try { await rpc("send_dm", { p_to: friend.id, p_body: text }); setText(""); await load(); } catch (err) { toast(errMsg(err), "err"); } finally { setBusy(false); }
  }
  async function remove(id: string) { try { await rpc("delete_dm", { p_id: id }); await load(); } catch (err) { toast(errMsg(err), "err"); } }

  return (
    <Card className="flex h-[70vh] flex-col" title={<span className="flex items-center gap-2"><Avatar name={friend.display_name} url={friend.avatar_url} size={24} />{friend.display_name}</span>}>
      <div className="flex-1 space-y-2 overflow-y-auto rounded-lg bg-sunk p-3 text-sm">
        {msgs.length === 0 && <p className="text-mute">No messages yet.</p>}
        {msgs.map((m) => (
          <div key={m.id} className={cn("group flex", m.sender_id === meId ? "justify-end" : "justify-start")}>
            <div className={cn("max-w-[80%] break-words rounded-xl px-3 py-1.5", m.sender_id === meId ? "bg-accent text-accent-ink" : "bg-surface")}>
              {m.body}<span className="num ml-2 text-[10px] opacity-70">{new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              {m.sender_id === meId && <button onClick={() => remove(m.id)} aria-label="Delete message" className="ml-2 text-[10px] underline opacity-0 focus:opacity-100 group-hover:opacity-80">delete</button>}
            </div>
          </div>))}
        <div id="dm-end" />
      </div>
      <form onSubmit={send} className="mt-3 flex gap-2"><input className="field" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder={`Message ${friend.display_name}…`} aria-label="Message" /><Button type="submit" busy={busy}>Send</Button></form>
    </Card>
  );
}

export default function Messages() {
  const { profile } = useProfile();
  const convs = useQuery(() => rpc<Conv[]>("my_conversations"), []);
  const friends = useQuery(() => rpc<Friend[]>("my_friends"), []);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => { const w = new URLSearchParams(window.location.search).get("with"); if (w) setSel(w); }, []);
  useEffect(() => { const i = setInterval(() => convs.reload(true), 20000); const h = () => convs.reload(true); window.addEventListener("dm-changed", h); return () => { clearInterval(i); window.removeEventListener("dm-changed", h); }; }, []);

  const friend = sel ? (friends.data ?? []).find((f) => f.id === sel) : undefined;
  return (
    <>
      <PageHeader title="Messages" subtitle="Private chat with your friends." />
      {friends.loading && !friends.data ? <Loading /> : (
        <div className="grid gap-4 md:grid-cols-3">
          <div className={cn("space-y-3 md:block", sel && "hidden")}>
            <Field label="New message"><select className="field" value="" onChange={(e) => e.target.value && setSel(e.target.value)}><option value="">Choose a friend…</option>{(friends.data ?? []).map((f) => <option key={f.id} value={f.id}>{f.display_name}</option>)}</select></Field>
            {(convs.data ?? []).length === 0 ? <Empty title="No conversations yet">Pick a friend above to say hello.</Empty> : (
              <ul className="divide-y divide-line rounded-xl border border-line bg-surface">{(convs.data ?? []).map((c) => (
                <li key={c.friend_id}><button onClick={() => setSel(c.friend_id)} className={cn("flex w-full items-center gap-3 p-3 text-left hover:bg-sunk", sel === c.friend_id && "bg-accent/10")}>
                  <Avatar name={c.display_name} url={c.avatar_url} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{c.display_name}</span><span className="block truncate text-xs text-mute">{c.last_mine ? "You: " : ""}{c.last_body}</span></span>
                  {c.unread > 0 && <Badge tone="accent">{c.unread}</Badge>}</button></li>))}</ul>)}
          </div>
          <div className={cn("md:col-span-2", !sel && "hidden md:block")}>
            {sel && <Button variant="ghost" className="mb-2 md:hidden" onClick={() => setSel(null)}>← All conversations</Button>}
            {friend ? <Thread key={friend.id} friend={friend} meId={profile.id} onChange={() => convs.reload(true)} /> : sel ? <Empty title="You can only message friends" /> : <Empty title="Select a conversation" />}
          </div>
        </div>)}
    </>
  );
}
