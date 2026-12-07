"use client";
import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Button, Card, cn } from "@/components/ui";
import { errMsg } from "@/lib/hooks";
import { getSupabase } from "@/lib/supabase/client";

type Peer = { name: string; muted: boolean };
type Signal = { from: string; to: string; signal: { type: "offer" | "answer"; sdp?: string } | { type: "candidate"; candidate: RTCIceCandidateInit } };
const SPEAKING = 12;

/**
 * Audio-only mesh voice (fine for a handful of people). Signalling runs over a *private* Supabase Realtime channel
 * ("voice:<room id>") that only room members can join (RLS on realtime.messages). Audio flows peer-to-peer via WebRTC.
 */
export function VoiceChat({ roomId, meId, meName }: { roomId: string; meId: string; meName: string }) {
  const [joined, setJoined] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false); const [deafened, setDeafened] = useState(false);
  const [peers, setPeers] = useState<Record<string, Peer>>({}); const [speaking, setSpeaking] = useState<Record<string, boolean>>({});
  const selfId = useRef(""); const ch = useRef<RealtimeChannel | null>(null); const stream = useRef<MediaStream | null>(null);
  const pcs = useRef(new Map<string, RTCPeerConnection>()); const pending = useRef(new Map<string, RTCIceCandidateInit[]>());
  const audios = useRef(new Map<string, HTMLAudioElement>()); const ctx = useRef<AudioContext | null>(null);
  const analysers = useRef(new Map<string, { a: AnalyserNode; d: Uint8Array<ArrayBuffer> }>()); const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const ice = useRef<RTCConfiguration>({ iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }] });
  const flags = useRef({ muted: false, deafened: false });

  const watch = (id: string, s: MediaStream) => {
    if (!ctx.current) return;
    const a = ctx.current.createAnalyser(); a.fftSize = 512; ctx.current.createMediaStreamSource(s).connect(a);
    analysers.current.set(id, { a, d: new Uint8Array(new ArrayBuffer(a.frequencyBinCount)) });
  };
  const send = (to: string, signal: Signal["signal"]) => ch.current?.send({ type: "broadcast", event: "signal", payload: { from: selfId.current, to, signal } satisfies Signal });

  function makePc(id: string): RTCPeerConnection {
    const existing = pcs.current.get(id); if (existing) return existing;
    const pc = new RTCPeerConnection(ice.current);
    stream.current?.getTracks().forEach((t) => pc.addTrack(t, stream.current!));
    pc.onicecandidate = (e) => { if (e.candidate) send(id, { type: "candidate", candidate: e.candidate.toJSON() }); };
    pc.ontrack = (e) => {
      const s = e.streams[0]; let el = audios.current.get(id);
      if (!el) { el = new Audio(); el.autoplay = true; audios.current.set(id, el); watch(id, s); }
      el.srcObject = s; el.muted = flags.current.deafened; el.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => { if (["failed", "closed"].includes(pc.connectionState)) drop(id); };
    pcs.current.set(id, pc); return pc;
  }
  function drop(id: string) {
    pcs.current.get(id)?.close(); pcs.current.delete(id); pending.current.delete(id); analysers.current.delete(id);
    const el = audios.current.get(id); if (el) { el.srcObject = null; audios.current.delete(id); }
  }
  async function onSignal({ from, to, signal }: Signal) {
    if (to !== selfId.current) return;
    const pc = makePc(from);
    try {
      if (signal.type === "candidate") { if (pc.remoteDescription) await pc.addIceCandidate(signal.candidate); else pending.current.set(from, [...(pending.current.get(from) ?? []), signal.candidate]); return; }
      await pc.setRemoteDescription({ type: signal.type, sdp: signal.sdp });
      for (const c of pending.current.get(from) ?? []) await pc.addIceCandidate(c);
      pending.current.delete(from);
      if (signal.type === "offer") { const ans = await pc.createAnswer(); await pc.setLocalDescription(ans); send(from, { type: "answer", sdp: ans.sdp }); }
    } catch (e) { console.warn("voice signal error", e); }
  }
  // The peer with the larger id always makes the offer, so two people never offer at once.
  async function connectTo(id: string) {
    if (pcs.current.has(id) || selfId.current <= id) return;
    const pc = makePc(id); const offer = await pc.createOffer(); await pc.setLocalDescription(offer); send(id, { type: "offer", sdp: offer.sdp });
  }

  async function join() {
    setBusy(true); setError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Your browser does not support microphone access (HTTPS is required).");
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      try { const r = await fetch("/api/ice-servers"); if (r.ok) ice.current = await r.json(); } catch { /* keep STUN fallback */ }
      ctx.current = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      selfId.current = crypto.randomUUID(); watch(selfId.current, stream.current);
      flags.current = { muted: false, deafened: false }; setMuted(false); setDeafened(false);
      const sb = getSupabase(); await sb.realtime.setAuth();
      const channel = sb.channel(`voice:${roomId}`, { config: { private: true, presence: { key: selfId.current }, broadcast: { self: false } } });
      channel.on("broadcast", { event: "signal" }, ({ payload }) => onSignal(payload as Signal))
        .on("presence", { event: "sync" }, () => {
          const state = channel.presenceState<Peer>(); const next: Record<string, Peer> = {};
          Object.entries(state).forEach(([id, v]) => { if (id !== selfId.current && v[0]) next[id] = { name: v[0].name, muted: v[0].muted }; });
          setPeers(next);
          Array.from(pcs.current.keys()).filter((id) => !next[id]).forEach(drop);
          Object.keys(next).forEach((id) => connectTo(id));
        });
      ch.current = channel;
      await new Promise<void>((resolve, reject) => channel.subscribe(async (status, err) => {
        if (status === "SUBSCRIBED") { await channel.track({ name: meName, muted: false }); resolve(); }
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(err ?? new Error("Could not open the voice channel. Check that Realtime is enabled and the latest migration was run."));
      }));
      timer.current = setInterval(() => {
        const next: Record<string, boolean> = {};
        analysers.current.forEach(({ a, d }, id) => { a.getByteFrequencyData(d); next[id] = d.reduce((x, y) => x + y, 0) / d.length > SPEAKING; });
        setSpeaking((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      }, 250);
      setJoined(true);
    } catch (e) { setError(errMsg(e)); await leave(); } finally { setBusy(false); }
  }

  async function leave() {
    if (timer.current) clearInterval(timer.current); timer.current = null;
    Array.from(pcs.current.keys()).forEach(drop);
    stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null;
    if (ch.current) { await getSupabase().removeChannel(ch.current); ch.current = null; }
    ctx.current?.close().catch(() => {}); ctx.current = null; analysers.current.clear();
    setJoined(false); setPeers({}); setSpeaking({});
  }
  useEffect(() => () => { void leave(); }, []);

  function applyMute(m: boolean) {
    flags.current.muted = m; setMuted(m); stream.current?.getAudioTracks().forEach((t) => { t.enabled = !m; });
    ch.current?.track({ name: meName, muted: m });
  }
  function toggleDeafen() {
    const d = !deafened; flags.current.deafened = d; setDeafened(d);
    audios.current.forEach((el) => { el.muted = d; });
    if (d) applyMute(true);
  }

  const everyone: [string, Peer][] = [[selfId.current || "me", { name: `${meName} (you)`, muted }], ...Object.entries(peers)];
  return (
    <Card title="Voice chat">
      {!joined ? (
        <>
          <p className="mb-3 text-sm text-mute">Talk with the room. Audio only — your microphone is used only while you are connected.</p>
          <Button onClick={join} busy={busy}>Join voice</Button>
        </>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button variant={muted ? "danger" : "secondary"} onClick={() => applyMute(!muted)} disabled={deafened}>{muted ? "Unmute" : "Mute"}</Button>
            <Button variant={deafened ? "danger" : "secondary"} onClick={toggleDeafen}>{deafened ? "Undeafen" : "Deafen"}</Button>
            <Button variant="ghost" onClick={leave}>Leave voice</Button>
          </div>
          <ul className="mt-3 space-y-1.5">
            {everyone.map(([id, p]) => (
              <li key={id} className={cn("flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm", speaking[id === "me" ? selfId.current : id] && !p.muted ? "border-good bg-good/10" : "border-line")}>
                <span aria-hidden>{p.muted ? "🔇" : "🎤"}</span><span className="truncate">{p.name}</span>
              </li>))}
          </ul>
          <p className="mt-2 text-xs text-mute">Not hearing someone? Everyone must press “Join voice”. Strict networks may need the optional TURN setup in the README.</p>
        </>
      )}
      {error && <p role="alert" className="mt-3 rounded-lg border border-bad/30 bg-bad/10 px-3 py-2 text-sm text-bad">{error}</p>}
    </Card>
  );
}
