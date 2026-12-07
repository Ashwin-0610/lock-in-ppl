"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Card } from "@/components/ui";
import { errMsg, rpc, useToast } from "@/lib/hooks";
import { getSupabase } from "@/lib/supabase/client";

type Msg = { id: string; user_id: string; body: string; created_at: string };

/** Live text chat for a room. History + inserts are RLS-protected (room members only) and pushed over Supabase Realtime. */
export function ChatPanel({ roomId, names, meId, canSend }: { roomId: string; names: Record<string, string>; meId: string; canSend: boolean }) {
  const toast = useToast();
  const [msgs, setMsgs] = useState<Msg[]>([]); const [text, setText] = useState(""); const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sb = getSupabase(); let alive = true;
    const add = (m: Msg) => setMsgs((l) => (l.some((x) => x.id === m.id) ? l : [...l, m].sort((a, b) => a.created_at.localeCompare(b.created_at))));
    const loadHistory = async () => {
      const { data } = await sb.from("room_messages").select("id,user_id,body,created_at").eq("room_id", roomId).order("created_at", { ascending: false }).limit(100);
      if (alive && data) (data as Msg[]).reverse().forEach(add);
    };
    loadHistory();
    const ch = sb.channel(`chat-${roomId}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "room_messages", filter: `room_id=eq.${roomId}` }, (p) => add(p.new as Msg)).subscribe();
    const poll = setInterval(loadHistory, 20000); // fallback if the websocket drops
    return () => { alive = false; clearInterval(poll); sb.removeChannel(ch); };
  }, [roomId]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);

  async function send(e: React.FormEvent) {
    e.preventDefault(); const body = text.trim(); if (!body) return;
    setBusy(true);
    try { await rpc("send_room_message", { p_room: roomId, p_body: body }); setText(""); } catch (err) { toast(errMsg(err), "err"); } finally { setBusy(false); }
  }

  return (
    <Card title="Room chat">
      <div className="h-64 space-y-2 overflow-y-auto rounded-lg bg-sunk p-3 text-sm" aria-live="polite">
        {msgs.length === 0 && <p className="text-mute">No messages yet. Say hi!</p>}
        {msgs.map((m) => (
          <p key={m.id} className="break-words"><span className={m.user_id === meId ? "font-semibold text-accent" : "font-semibold"}>{names[m.user_id] ?? "Someone"}</span>{" "}
            <span className="num text-xs text-mute">{new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span><br />{m.body}</p>
        ))}
        <div ref={end} />
      </div>
      {canSend ? (
        <form onSubmit={send} className="mt-3 flex gap-2"><input className="field" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="Message the room…" aria-label="Message" /><Button type="submit" busy={busy}>Send</Button></form>
      ) : <p className="mt-3 text-xs text-mute">This room has ended, so the chat is read-only.</p>}
    </Card>
  );
}
