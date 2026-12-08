"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Card } from "@/components/ui";
import { decryptText, encryptText } from "@/lib/crypto";
import { useE2EE } from "@/lib/e2ee";
import { errMsg, rpc, useToast } from "@/lib/hooks";
import type { RoomCrypto } from "@/lib/roomCrypto";
import { getSupabase } from "@/lib/supabase/client";

type Msg = { id: string; user_id: string; to_user: string | null; body: string | null; ciphertext: string | null; iv: string | null; created_at: string };
const COLS = "id,user_id,to_user,body,ciphertext,iv,created_at";
const WHISPER = /^\/w\s+(?:"([^"]+)"|(\S+))\s+(\S[\s\S]*)$/i;

/** End-to-end encrypted room chat. Room messages use the room key; `/w name message` whispers use a key only the two people share. */
export function ChatPanel({ roomId, members, meId, canSend, draft, rc }: { roomId: string; members: { id: string; name: string; left?: boolean }[]; meId: string; canSend: boolean; draft: { text: string } | null; rc: RoomCrypto }) {
  const toast = useToast(); const e2 = useE2EE();
  const [msgs, setMsgs] = useState<Msg[]>([]); const [plain, setPlain] = useState<Record<string, string>>({}); const [text, setText] = useState(""); const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null); const stick = useRef(true); const [hi, setHi] = useState(0); const [dismissed, setDismissed] = useState(false); const input = useRef<HTMLInputElement>(null); const names = Object.fromEntries(members.map((m) => [m.id, m.name]));

  useEffect(() => { if (draft) { setText(draft.text); input.current?.focus({ preventScroll: true }); } }, [draft]);
  useEffect(() => {
    const sb = getSupabase(); let alive = true;
    const load = async () => {
      const { data } = await sb.from("room_messages").select(COLS).eq("room_id", roomId).order("created_at", { ascending: false }).limit(100);
      if (alive && data) setMsgs((data as Msg[]).reverse());
    };
    load();
    const ch = sb.channel(`chat-${roomId}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "room_messages", filter: `room_id=eq.${roomId}` }, (p) => { const m = p.new as Msg; setMsgs((l) => (l.some((x) => x.id === m.id) ? l : [...l, m])); }).subscribe();
    const poll = setInterval(load, 15000);
    return () => { alive = false; clearInterval(poll); sb.removeChannel(ch); };
  }, [roomId]);

  useEffect(() => { // decrypt anything not yet decrypted (re-runs when the room key arrives)
    msgs.forEach(async (m) => {
      if (plain[m.id] !== undefined && !(plain[m.id] === "…" && rc.ready)) return;
      let out: string;
      if (!m.ciphertext || !m.iv) out = m.body ?? "";
      else try {
        if (m.to_user) { const { key } = await e2.peer(m.user_id === meId ? m.to_user : m.user_id); out = await decryptText(key, m.ciphertext, m.iv); }
        else if (!rc.ready) out = "…"; else out = await rc.decrypt(m.ciphertext, m.iv);
      } catch { out = "🔒 Could not decrypt this message"; }
      setPlain((p) => (p[m.id] === out ? p : { ...p, [m.id]: out }));
    });
  }, [msgs, rc.ready]);
  // Scroll only the message box (never the page), and only if the reader is already near the bottom.
  useEffect(() => { const b = box.current; if (b && stick.current) b.scrollTop = b.scrollHeight; }, [msgs.length, plain]);

  // "/w name message" autocomplete
  const wm = /^\/w(?:\s+("?)([^"]*))?$/i.exec(text); const wq = wm && !(!wm[1] && /\s/.test(wm[2] ?? "")) ? (wm[2] ?? "") : null;
  const suggestions = wq === null || dismissed ? [] : members.filter((m) => m.id !== meId && !m.left && m.name.toLowerCase().includes(wq.toLowerCase())).slice(0, 6);
  useEffect(() => { setHi(0); setDismissed(false); }, [text]);
  const pick = (m: { name: string }) => { setText(`/w ${/\s/.test(m.name) ? `"${m.name}"` : m.name} `); input.current?.focus({ preventScroll: true }); };
  const onKey = (e: React.KeyboardEvent) => {
    if (suggestions.length === 0) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setHi((i) => (i + 1) % suggestions.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((i) => (i - 1 + suggestions.length) % suggestions.length); }
    else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(suggestions[hi]); }
    else if (e.key === "Escape") { e.preventDefault(); setDismissed(true); }
  };

  async function send(ev: React.FormEvent) {
    ev.preventDefault(); const body = text.trim(); if (!body) return; setBusy(true);
    try {
      if (/^\/w(\s|$)/i.test(body)) {
        const m = body.match(WHISPER); if (!m) throw new Error('Usage: /w name message  (use quotes for names with spaces)');
        const target = members.filter((x) => x.id !== meId && x.name.toLowerCase() === (m[1] ?? m[2]).toLowerCase());
        if (target.length === 0) throw new Error(`No one named "${m[1] ?? m[2]}" is in this room`); if (target.length > 1) throw new Error("More than one person has that name");
        const { key } = await e2.peer(target[0].id); const c = await encryptText(key, m[3].trim());
        await rpc("send_room_message", { p_room: roomId, p_ciphertext: c.ct, p_iv: c.iv, p_to: target[0].id });
      } else { const c = await rc.encrypt(body); await rpc("send_room_message", { p_room: roomId, p_ciphertext: c.ct, p_iv: c.iv, p_to: null }); }
      setText(""); stick.current = true;
    } catch (err) { toast(errMsg(err), "err"); } finally { setBusy(false); }
  }
  async function remove(id: string) { try { await rpc("delete_room_message", { p_id: id }); setMsgs((l) => l.filter((m) => m.id !== id)); } catch (err) { toast(errMsg(err), "err"); } }

  return (
    <Card title={<span>Room chat <span className="ml-1 text-xs font-normal text-good">🔒 end-to-end encrypted</span></span>}>
      {!rc.ready && <p className="mb-2 rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn">{rc.error ?? "Waiting for another member to share the room's encryption key with you (they must be online)…"}</p>}
      <div ref={box} onScroll={() => { const b = box.current!; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60; }} className="h-64 space-y-2 overflow-y-auto overscroll-contain rounded-md bg-sunk p-3 text-sm" aria-live="polite">
        {msgs.length === 0 && <p className="text-mute">No messages yet. Say hi!</p>}
        {msgs.map((m) => (
          <div key={m.id} className="group break-words">
            <span className={m.user_id === meId ? "font-semibold text-accent" : "font-semibold"}>{names[m.user_id] ?? "Someone"}</span>{" "}
            <span className="num text-xs text-mute">{new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            {m.to_user && <span className="ml-1 text-xs italic text-warn">whisper {m.user_id === meId ? `to ${names[m.to_user] ?? "someone"}` : "to you"}</span>}
            {!m.ciphertext && <span className="ml-1 text-xs text-mute">(sent before encryption)</span>}
            {m.user_id === meId && <button onClick={() => remove(m.id)} aria-label="Delete message" className="ml-2 text-xs text-mute opacity-0 hover:text-bad focus:opacity-100 group-hover:opacity-100">delete</button>}
            <p className={m.to_user ? "italic text-warn" : ""}>{plain[m.id] ?? "…"}</p>
          </div>
        ))}
      </div>
      {canSend ? (
        <>
          <form onSubmit={send} className="relative mt-3 flex gap-2">
            {suggestions.length > 0 && <ul role="listbox" aria-label="Whisper to" className="absolute bottom-full left-0 z-10 mb-1 w-full max-w-xs overflow-hidden rounded-md border border-line bg-surface shadow-lg">
              <li className="border-b border-line px-3 py-1 text-[11px] uppercase tracking-wider text-mute">Whisper to…</li>
              {suggestions.map((m, i) => <li key={m.id} role="option" aria-selected={i === hi}><button type="button" onMouseDown={(e) => { e.preventDefault(); pick(m); }} onMouseEnter={() => setHi(i)} className={`flex w-full items-center px-3 py-1.5 text-left text-sm ${i === hi ? "bg-accent/10 text-accent" : ""}`}>{m.name}</button></li>)}
            </ul>}
            <input ref={input} className="field" value={text} maxLength={500} onChange={(x) => setText(x.target.value)} onKeyDown={onKey} placeholder="Message the room…  or  /w name message" aria-label="Message" autoComplete="off" /><Button type="submit" busy={busy} disabled={!rc.ready && !/^\/w\s/i.test(text)}>Send</Button></form>
          <p className="mt-1.5 text-xs text-mute">Type <code>/w</code> to whisper privately to someone in the room.</p>
        </>
      ) : <p className="mt-3 text-xs text-mute">This room has ended, so the chat is read-only.</p>}
    </Card>
  );
}
