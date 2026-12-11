"use client";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BadgeMark } from "@/components/BadgeMark";
import { RoomAchievements } from "@/components/RoomAchievements";
import { ChatPanel } from "@/components/ChatPanel";
import { CopyLink } from "@/components/CopyLink";
import { MeetCard } from "@/components/MeetCard";
import { EncryptionGate } from "@/components/EncryptionGate";
import { VoiceChat } from "@/components/VoiceChat";
import { useRoomCrypto } from "@/lib/roomCrypto";
import { useVoice } from "@/lib/voice";
import { TimerCard } from "@/components/TimerCard";
import { Avatar, Badge, Button, Card, ErrorNote, Loading, PageHeader } from "@/components/ui";
import { errMsg, rpc, useProfile, useToast } from "@/lib/hooks";
import { getSupabase } from "@/lib/supabase/client";
import { formatClock, formatDuration, roomElapsed } from "@/lib/time";
import type { RoomState } from "@/lib/types";

export default function RoomPage() {
  const { id } = useParams<{ id: string }>(); const router = useRouter(); const toast = useToast(); const { profile } = useProfile();
  const [state, setState] = useState<RoomState | null>(null); const [error, setError] = useState<string | null>(null); const [confirm, setConfirm] = useState<"leave" | "end" | null>(null); const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ text: string } | null>(null); const [, tick] = useState(0); const fetchedAt = useRef(0);

  const voice = useVoice();
  const rc = useRoomCrypto(id, profile.id, state?.room.status === "active");

  async function load() {
    try { const s = await rpc<RoomState>("room_state", { p_room: id }); fetchedAt.current = performance.now(); setState(s); setError(null); }
    catch (e) { setError(errMsg(e)); }
  }
  useEffect(() => {
    load();
    const sb = getSupabase();
    // Realtime: any participant/room change triggers a refetch of the authoritative state. Polling is the fallback.
    const channel = sb.channel(`room-${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "room_participants", filter: `room_id=eq.${id}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "group_rooms", filter: `id=eq.${id}` }, load)
      .subscribe();
    const poll = setInterval(load, 15000); const t = setInterval(() => tick((n) => n + 1), 1000);
    const vis = () => document.visibilityState === "visible" && load(); document.addEventListener("visibilitychange", vis);
    return () => { sb.removeChannel(channel); clearInterval(poll); clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [id]);

  async function run(fn: "leave_room" | "end_room") {
    setBusy(true);
    try { if (voice.roomId === id) await voice.leave(); await rpc(fn, { p_room: id }); toast(fn === "end_room" ? "Room ended" : "You left the room"); if (fn === "leave_room") router.push("/rooms"); else load(); }
    catch (e) { toast(errMsg(e), "err"); } finally { setBusy(false); setConfirm(null); }
  }

  if (error && !state) return <><ErrorNote message={error} /><Button className="mt-4" variant="secondary" onClick={() => router.push("/rooms")}>Back to rooms</Button></>;
  if (!state) return <Loading />;
  const { room } = state; const live = room.status === "active"; const now = performance.now();
  const roomClock = roomElapsed(room.started_at, room.ended_at, state.server_now, fetchedAt.current, now);
  const present = state.participants.filter((p) => !p.left_at);
  const label = { studying: "Studying", paused: "Paused", idle: "In room" } as const;

  return (
    <>
      <PageHeader title={room.name} subtitle={live ? `${present.length} in the room` : "This room has ended"}
        action={live ? (confirm ? (
          <div className="flex gap-2"><Button variant="danger" busy={busy} onClick={() => run(confirm === "end" ? "end_room" : "leave_room")}>{confirm === "end" ? "Yes, end room for everyone" : "Yes, leave"}</Button><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button></div>
        ) : <div className="flex gap-2"><Button variant="secondary" onClick={() => setConfirm("leave")}>Leave</Button>{state.is_owner && <Button variant="danger" onClick={() => setConfirm("end")}>End room</Button>}</div>) : undefined} />

      <Card>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div><p className="text-xs font-medium text-mute">{live ? "Room has been running" : "Room ran for"}</p><p className="num text-5xl font-semibold tracking-tight sm:text-6xl">{formatClock(roomClock)}</p></div>
          <p className="max-w-xs text-xs text-mute">The room clock is shared. Your personal timer below is separate — pausing it never stops the room, and you only get credit for time you study.</p>
        </div>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          <Card title="Participants">
            <ul className="divide-y divide-line">
              {state.participants.map((p) => {
                const credited = p.credited_seconds + (p.status === "studying" ? (now - fetchedAt.current) / 1000 : 0);
                return (
                  <li key={p.user_id} className="flex items-center gap-3 py-3">
                    <Avatar name={p.display_name} url={p.avatar_url} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{p.display_name}{p.user_id === profile.id && <span className="text-mute"> (you)</span>}{p.user_id === room.owner_id && <span className="text-mute"> · owner</span>}<BadgeMark icon={p.badge_icon} name={p.badge_name} /></p>
                      <p className="truncate text-xs text-mute">{p.left_at ? `Left ${new Date(p.left_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : p.status === "idle" ? "Not studying right now" : [p.subject, p.topic, p.activity].filter(Boolean).join(" · ")}</p>
                    </div>
                    <div className="text-right"><p className="num text-sm font-medium">{formatDuration(credited)}</p>{live && !p.left_at && p.user_id !== profile.id && <button className="text-xs text-accent hover:underline" onClick={() => setDraft({ text: `/w "${p.display_name}" ` })}>Whisper</button>}
                      {p.left_at ? <Badge>Left</Badge> : <Badge tone={p.status === "studying" ? "good" : p.status === "paused" ? "warn" : "neutral"}>{live ? label[p.status] : "Finished"}</Badge>}</div>
                  </li>);
              })}
            </ul>
          </Card>
          <RoomAchievements state={state} />
          <EncryptionGate><ChatPanel roomId={id} meId={profile.id} rc={rc} draft={draft} canSend={live && present.some((p) => p.user_id === profile.id)} members={state.participants.filter((p) => !p.left_at).concat(state.participants.filter((p) => p.left_at)).map((p) => ({ id: p.user_id, name: p.display_name, left: !!p.left_at }))} /></EncryptionGate>
        </div>
        <div className="space-y-4 lg:col-span-2">
          {live && <TimerCard roomId={id} />}
          {live && <VoiceChat roomId={id} roomName={room.name} />}
          {live && <MeetCard roomId={id} meetUrl={room.meet_url} isOwner={state.is_owner} />}
          {live && room.invite_code && <Card title="Invite friends"><CopyLink path={`/join/room/${room.invite_code}`} /></Card>}
        </div>
      </div>
    </>
  );
}
