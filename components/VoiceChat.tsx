"use client";
import { Badge, Button, Card, Icon, cn } from "@/components/ui";
import { useVoice, type VoicePeer } from "@/lib/voice";

/** One participant row: icon + words make it obvious who can hear and who can speak. */
export function VoiceStatus({ peer, speaking }: { peer: VoicePeer; speaking: boolean }) {
  const state = peer.deafened ? "deafened" : peer.muted ? "muted" : "live";
  const text = { deafened: "Deafened · can't hear or speak", muted: "Muted · can hear", live: speaking ? "Speaking" : "Can hear & speak" }[state];
  return (
    <div className={cn("flex items-center gap-2.5 rounded-md border px-2.5 py-1.5 text-sm transition-colors", state === "live" && speaking ? "border-good bg-good/10" : "border-line")}>
      <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full", state === "deafened" ? "bg-bad/15 text-bad" : state === "muted" ? "bg-warn/15 text-warn" : speaking ? "bg-good/20 text-good" : "bg-sunk text-mute")} title={text}>
        <Icon name={state === "deafened" ? "headphonesoff" : state === "muted" ? "micoff" : "mic"} className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{peer.name}</span><span className="block truncate text-xs text-mute">{text}</span></span>
    </div>
  );
}

export function VoiceControls({ compact = false }: { compact?: boolean }) {
  const v = useVoice();
  const b = compact ? "h-9 w-9 p-0" : "";
  return (
    <div className="flex items-center gap-1.5">
      <Button variant={v.muted && !v.deafened ? "danger" : "secondary"} className={b} onClick={v.toggleMute} aria-label={v.muted ? "Unmute" : "Mute"} title={v.deafened ? "Unmute (also undeafens)" : v.muted ? "Unmute" : "Mute microphone"}><Icon name={v.muted ? "micoff" : "mic"} className="h-4 w-4" />{!compact && (v.muted ? "Unmute" : "Mute")}</Button>
      <Button variant={v.deafened ? "danger" : "secondary"} className={b} onClick={v.toggleDeafen} aria-label={v.deafened ? "Undeafen" : "Deafen"} title={v.deafened ? "Undeafen" : "Deafen (stop hearing everyone and mute your mic)"}><Icon name={v.deafened ? "headphonesoff" : "headphones"} className="h-4 w-4" />{!compact && (v.deafened ? "Undeafen" : "Deafen")}</Button>
      <Button variant="danger" className={b} onClick={v.leave} aria-label="Disconnect from voice" title="Disconnect"><Icon name="phone" className="h-4 w-4" />{!compact && "Leave"}</Button>
    </div>
  );
}

/** Voice card on a room page. The connection itself lives in VoiceProvider, so it survives navigation. */
export function VoiceChat({ roomId, roomName }: { roomId: string; roomName: string }) {
  const v = useVoice(); const here = v.roomId === roomId; const other = v.roomId && !here;
  const everyone: [string, VoicePeer][] = here ? [[v.selfId || "me", { name: `${v.meName} (you)`, muted: v.muted, deafened: v.deafened }], ...Object.entries(v.peers)] : [];
  return (
    <Card title="Voice" action={here && v.status === "connected" ? <Badge tone="good">Connected</Badge> : undefined}>
      {!here ? (<>
        <p className="mb-3 text-sm text-mute">{other ? `You are connected to voice in “${v.roomName}”. Joining here will disconnect you from that room.` : "Talk with the room. Audio only and end-to-end encrypted. Your connection stays active while you browse other pages."}</p>
        <Button onClick={() => v.join(roomId, roomName)} busy={v.status === "connecting"}>{other ? "Switch voice to this room" : "Join voice"}</Button>
      </>) : (<>
        {v.status === "connecting" ? <p className="text-sm text-mute">Connecting…</p> : <VoiceControls />}
        <ul className="mt-3 space-y-1.5">{everyone.map(([id, p]) => <li key={id}><VoiceStatus peer={p} speaking={!!v.speaking[id === "me" ? v.selfId : id]} /></li>)}</ul>
        <p className="mt-2 text-xs text-mute">Muted = mic off, you still hear. Deafened = you hear nobody and your mic is off. Closing the browser tab disconnects you.</p>
      </>)}
      {v.error && <p role="alert" className="mt-3 rounded-md border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad">{v.error}</p>}
    </Card>
  );
}
