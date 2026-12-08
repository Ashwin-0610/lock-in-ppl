"use client";
import { useEffect, useRef, useState } from "react";
import { EncryptionGate } from "@/components/EncryptionGate";
import { Avatar, Badge, Button, Card, Empty, ErrorNote, Field, Loading, PageHeader, cn } from "@/components/ui";
import { decryptText, encryptText, safetyNumber } from "@/lib/crypto";
import { useE2EE } from "@/lib/e2ee";
import { errMsg, rpc, useProfile, useQuery, useToast } from "@/lib/hooks";
import { getSupabase } from "@/lib/supabase/client";
import type { Friend } from "@/lib/types";

type Conv = { friend_id: string; display_name: string; avatar_url: string | null; last_body: string | null; last_ciphertext: string | null; last_iv: string | null; last_at: string; last_mine: boolean; unread: number };
type DM = { id: string; sender_id: string; body: string | null; ciphertext: string | null; iv: string | null; created_at: string };
type Item = { id: string; mine: boolean; text: string; at: string };
const changed = () => window.dispatchEvent(new Event("dm-changed"));

function Thread({ friend, meId, onChange }: { friend: { id: string; display_name: string; avatar_url: string | null }; meId: string; onChange: () => void }) {
  const toast = useToast(); const e2 = useE2EE();
  const [items, setItems] = useState<Item[]>([]); const [text, setText] = useState(""); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const [pin, setPin] = useState<"new" | "ok" | "changed">("ok"); const [safety, setSafety] = useState<string | null>(null); const [showSafety, setShowSafety] = useState(false);

  const load = async () => {
    const f = friend.id;
    const { data } = await getSupabase().from("direct_messages").select("id,sender_id,body,ciphertext,iv,created_at")
      .or(`and(sender_id.eq.${meId},recipient_id.eq.${f}),and(sender_id.eq.${f},recipient_id.eq.${meId})`).order("created_at", { ascending: false }).limit(200);
    let key: CryptoKey | null = null;
    try { const p = await e2.peer(f); key = p.key; setPin(p.pin); setSafety(await safetyNumber(e2.publicKey!, p.pub)); setProblem(null); } catch (e) { setProblem(errMsg(e)); }
    const rows = ((data ?? []) as DM[]).reverse();
    setItems(await Promise.all(rows.map(async (m) => {
      let t = m.body ?? "";
      if (m.ciphertext && m.iv) t = key ? await decryptText(key, m.ciphertext, m.iv).catch(() => "🔒 Could not decrypt this message") : "🔒 Encrypted";
      return { id: m.id, mine: m.sender_id === meId, text: t, at: m.created_at };
    })));
    await rpc("mark_dm_read", { p_friend: f }).catch(() => {}); changed(); onChange();
  };
  useEffect(() => {
    load(); const sb = getSupabase();
    const ch = sb.channel(`dm-thread-${friend.id}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "direct_messages", filter: `recipient_id=eq.${meId}` }, (p) => { if ((p.new as DM).sender_id === friend.id) load(); }).subscribe();
    const poll = setInterval(load, 15000); return () => { clearInterval(poll); sb.removeChannel(ch); };
  }, [friend.id]);
  const box = useRef<HTMLDivElement>(null); const stick = useRef(true);
  useEffect(() => { const b = box.current; if (b && stick.current) b.scrollTop = b.scrollHeight; }, [items.length]);

  async function send(ev: React.FormEvent) {
    ev.preventDefault(); const t = text.trim(); if (!t) return; setBusy(true);
    try { const { key } = await e2.peer(friend.id); const c = await encryptText(key, t); await rpc("send_dm", { p_to: friend.id, p_ciphertext: c.ct, p_iv: c.iv }); setText(""); stick.current = true; await load(); }
    catch (err) { toast(errMsg(err), "err"); } finally { setBusy(false); }
  }
  async function remove(id: string) { try { await rpc("delete_dm", { p_id: id }); await load(); } catch (err) { toast(errMsg(err), "err"); } }
  async function acceptNewKey() { const p = await e2.peer(friend.id); e2.trust(friend.id, p.pub); await load(); }

  return (
    <Card className="flex h-[70vh] flex-col" title={<span className="flex items-center gap-2"><Avatar name={friend.display_name} url={friend.avatar_url} size={24} />{friend.display_name}<span className="text-xs font-normal text-good">🔒 end-to-end encrypted</span></span>}
      action={safety ? <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setShowSafety((v) => !v)}>Verify</Button> : undefined}>
      {pin === "changed" && <div className="mb-2 rounded-lg border border-bad/40 bg-bad/10 p-2 text-xs text-bad">{friend.display_name}&apos;s encryption key changed (new device, reset, or — rarely — someone interfering). Verify the safety number with them before trusting it. <button className="underline" onClick={acceptNewKey}>I verified it — trust the new key</button></div>}
      {showSafety && safety && <div className="mb-2 rounded-lg bg-sunk p-2 text-xs"><p className="num font-mono tracking-wide">{safety}</p><p className="mt-1 text-mute">Compare this number with {friend.display_name} in person or by phone. If it matches on both sides, nobody — not even the server — is intercepting your chat.</p></div>}
      <ErrorNote message={problem} />
      <div ref={box} onScroll={() => { const b = box.current!; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60; }} className="flex-1 space-y-2 overflow-y-auto overscroll-contain rounded-md bg-sunk p-3 text-sm">
        {items.length === 0 && <p className="text-mute">No messages yet.</p>}
        {items.map((m) => (
          <div key={m.id} className={cn("group flex", m.mine ? "justify-end" : "justify-start")}>
            <div className={cn("max-w-[80%] break-words rounded-xl px-3 py-1.5", m.mine ? "bg-accent text-accent-ink" : "bg-surface")}>
              {m.text}<span className="num ml-2 text-[10px] opacity-70">{new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              {m.mine && <button onClick={() => remove(m.id)} aria-label="Delete message" className="ml-2 text-[10px] underline opacity-0 focus:opacity-100 group-hover:opacity-80">delete</button>}
            </div>
          </div>))}
      </div>
      <form onSubmit={send} className="mt-3 flex gap-2"><input className="field" value={text} maxLength={500} onChange={(x) => setText(x.target.value)} placeholder={`Message ${friend.display_name}…`} aria-label="Message" disabled={!!problem} /><Button type="submit" busy={busy} disabled={!!problem}>Send</Button></form>
    </Card>
  );
}

function Inner() {
  const { profile } = useProfile(); const e2 = useE2EE();
  const convs = useQuery(() => rpc<Conv[]>("my_conversations"), []);
  const friends = useQuery(() => rpc<Friend[]>("my_friends"), []);
  const [sel, setSel] = useState<string | null>(null); const [previews, setPreviews] = useState<Record<string, string>>({});
  useEffect(() => { const w = new URLSearchParams(window.location.search).get("with"); if (w) setSel(w); }, []);
  useEffect(() => { const i = setInterval(() => convs.reload(true), 20000); const h = () => convs.reload(true); window.addEventListener("dm-changed", h); return () => { clearInterval(i); window.removeEventListener("dm-changed", h); }; }, []);
  useEffect(() => { // decrypt the last-message previews locally
    (convs.data ?? []).forEach(async (c) => {
      let t = c.last_body ?? "";
      if (c.last_ciphertext && c.last_iv) t = await e2.peer(c.friend_id).then((p) => decryptText(p.key, c.last_ciphertext!, c.last_iv!)).catch(() => "🔒 Encrypted message");
      setPreviews((p) => (p[c.friend_id + c.last_at] === t ? p : { ...p, [c.friend_id + c.last_at]: t }));
    });
  }, [convs.data]);

  const friend = sel ? (friends.data ?? []).find((f) => f.id === sel) : undefined;
  return friends.loading && !friends.data ? <Loading /> : (
    <div className="grid gap-4 md:grid-cols-3">
      <div className={cn("space-y-3 md:block", sel && "hidden")}>
        <Field label="New message"><select className="field" value="" onChange={(e) => e.target.value && setSel(e.target.value)}><option value="">Choose a friend…</option>{(friends.data ?? []).map((f) => <option key={f.id} value={f.id}>{f.display_name}</option>)}</select></Field>
        {(convs.data ?? []).length === 0 ? <Empty title="No conversations yet">Pick a friend above to say hello.</Empty> : (
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface">{(convs.data ?? []).map((c) => (
            <li key={c.friend_id}><button onClick={() => setSel(c.friend_id)} className={cn("flex w-full items-center gap-3 p-3 text-left hover:bg-sunk", sel === c.friend_id && "bg-accent/10")}>
              <Avatar name={c.display_name} url={c.avatar_url} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{c.display_name}</span><span className="block truncate text-xs text-mute">{c.last_mine ? "You: " : ""}{previews[c.friend_id + c.last_at] ?? "…"}</span></span>
              {c.unread > 0 && <Badge tone="accent">{c.unread}</Badge>}</button></li>))}</ul>)}
      </div>
      <div className={cn("md:col-span-2", !sel && "hidden md:block")}>
        {sel && <Button variant="ghost" className="mb-2 md:hidden" onClick={() => setSel(null)}>← All conversations</Button>}
        {friend ? <Thread key={friend.id} friend={friend} meId={profile.id} onChange={() => convs.reload(true)} /> : sel ? <Empty title="You can only message friends" /> : <Empty title="Select a conversation" />}
      </div>
    </div>
  );
}

export default function Messages() {
  return (<><PageHeader title="Messages" subtitle="Private, end-to-end encrypted chat with your friends." /><EncryptionGate><Inner /></EncryptionGate></>);
}
