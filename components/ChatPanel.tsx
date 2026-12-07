"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Card } from "@/components/ui";
import { errMsg, rpc, useToast } from "@/lib/hooks";
import { getSupabase } from "@/lib/supabase/client";

type Msg = { id: string; user_id: string; to_user: string | null; body: string; created_at: string };
const COLS = "id,user_id,to_user,body,created_at";

/** Room chat. `/w name message` (or `/w "Full Name" message`) whispers; whispers are only readable by sender and recipient (RLS). */
export function ChatPanel({ roomId, names, meId, canSend, draft }: { roomId: string; names: Record<string, string>; meId: string; canSend: boolean; draft: { text: string } | null }) {
  const toast = useToast();
  const [msgs, setMsgs] = useState<Msg[]>([]); const [text, setText] = useState(""); const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null); const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (draft) { setText(draft.text); input.current?.focus(); } }, [draft]);
  useEffect(() => {
    const sb = getSupabase(); let alive = true;
    const loadHistory = async () => {
      const { data } = await sb.from("room_messages").select(COLS).eq("room_id", roomId).order("created_at", { ascending: false }).limit(100);
      if (alive && data) setMsgs((data as Msg[]).reverse());   // replaces the list, so deletions propagate too
    };
    loadHistory();
    const ch = sb.channel(`chat-${roomId}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "room_messages", filter: `room_id=eq.${roomId}` },
      (p) => { const m = p.new as Msg; setMsgs((l) => (l.some((x) => x.id === m.id) ? l : [...l, m])); }).subscribe();
    const poll = setInterval(loadHistory, 15000);
    return () => { alive = false; clearInterval(poll); sb.removeChannel(ch); };
  }, [roomId]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);

  async function send(e: React.FormEvent) {
    e.preventDefault(); const body = text.trim(); if (!body) return;
    setBusy(true);
    try { await rpc("send_room_message", { p_room: roomId, p_body: body }); setText(""); } catch (err) { toast(errMsg(err), "err"); } finally { setBusy(false); }
  }
  async function remove(id: string) {
    try { await rpc("delete_room_message", { p_id: id }); setMsgs((l) => l.filter((m) => m.id !== id)); } catch (err) { toast(errMsg(err), "err"); }
  }

  return (
    <Card title="Room chat">
      <div className="h-64 space-y-2 overflow-y-auto rounded-lg bg-sunk p-3 text-sm" aria-live="polite">
        {msgs.length === 0 && <p className="text-mute">No messages yet. Say hi!</p>}
        {msgs.map((m) => (
          <div key={m.id} className="group break-words">
            <span className={m.user_id === meId ? "font-semibold text-accent" : "font-semibold"}>{names[m.user_id] ?? "Someone"}</span>{" "}
            <span className="num text-xs text-mute">{new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            {m.to_user && <span className="ml-1 text-xs italic text-warn">whisper {m.user_id === meId ? `to ${names[m.to_user] ?? "someone"}` : "to you"}</span>}
            {m.user_id === meId && <button onClick={() => remove(m.id)} aria-label="Delete message" className="ml-2 text-xs text-mute opacity-0 hover:text-bad focus:opacity-100 group-hover:opacity-100">delete</button>}
            <p className={m.to_user ? "italic text-warn" : ""}>{m.body}</p>
          </div>
        ))}
        <div ref={end} />
      </div>
      {canSend ? (
        <>
          <form onSubmit={send} className="mt-3 flex gap-2"><input ref={input} className="field" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="Message the room…  or  /w name message" aria-label="Message" /><Button type="submit" busy={busy}>Send</Button></form>
          <p className="mt-1.5 text-xs text-mute">Whisper: <code>/w name message</code> — use quotes for names with spaces.</p>
        </>
      ) : <p className="mt-3 text-xs text-mute">This room has ended, so the chat is read-only.</p>}
    </Card>
  );
}
