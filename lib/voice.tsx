"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { errMsg, rpc, useToast } from "@/lib/hooks";
import { useRoomCrypto } from "@/lib/roomCrypto";
import { getSupabase } from "@/lib/supabase/client";

export type VoicePeer = { name: string; muted: boolean; deafened: boolean };
type Sig = { from: string; to: string; signal: { type: "offer" | "answer"; sdp?: string } | { type: "candidate"; candidate: RTCIceCandidateInit } };
type Voice = {
  roomId: string | null; roomName: string; status: "idle" | "connecting" | "connected"; error: string | null;
  muted: boolean; deafened: boolean; selfId: string; peers: Record<string, VoicePeer>; speaking: Record<string, boolean>; meName: string;
  join: (roomId: string, roomName: string) => Promise<void>; leave: () => Promise<void>; toggleMute: () => void; toggleDeafen: () => void;
};
const Ctx = createContext<Voice | null>(null);
export function useVoice(): Voice { const c = useContext(Ctx); if (!c) throw new Error("VoiceProvider missing"); return c; }
export type VoiceView = Pick<Voice, "roomId" | "roomName" | "status" | "muted" | "deafened" | "peers" | "speaking" | "selfId" | "meName" | "toggleMute" | "toggleDeafen" | "leave">;
type Snap = Pick<VoiceView, "roomId" | "roomName" | "status" | "muted" | "deafened" | "peers" | "speaking" | "selfId" | "meName">;
const EMPTY: Snap = { roomId: null, roomName: "", status: "idle", muted: false, deafened: false, peers: {}, speaking: {}, selfId: "", meName: "" };
const BC = "lockin-voice";

/** Voice state for any window. In the main app it is the live engine; in a separate mini popup it mirrors (and controls) the main window over BroadcastChannel. */
export function useVoiceView(): VoiceView {
  const live = useContext(Ctx); const [snap, setSnap] = useState<Snap>(EMPTY); const ch = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (live || typeof BroadcastChannel === "undefined") return;
    const c = new BroadcastChannel(BC); ch.current = c; c.onmessage = (e) => { if (e.data && "roomId" in e.data) setSnap(e.data as Snap); }; c.postMessage({ cmd: "sync" });
    return () => { c.close(); ch.current = null; };
  }, [!!live]);
  if (live) return live;
  const send = (cmd: string) => ch.current?.postMessage({ cmd });
  return { ...snap, toggleMute: () => send("mute"), toggleDeafen: () => send("deafen"), leave: async () => send("leave") };
}

const SPEAKING = 12;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * App-level voice engine. It lives in the layout, so client-side navigation never unmounts it and the call stays connected.
 * Closing the tab / browser (pagehide) does end the call — a web page cannot keep a connection after it is gone.
 * Signalling (SDP/ICE) is encrypted with the room key; audio is peer-to-peer WebRTC (DTLS-SRTP).
 */
export function VoiceProvider({ meId, meName, children }: { meId: string; meName: string; children: ReactNode }) {
  const toast = useToast();
  const [roomId, setRoomId] = useState<string | null>(null); const [roomName, setRoomName] = useState(""); const [status, setStatus] = useState<Voice["status"]>("idle"); const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false); const [deafened, setDeafened] = useState(false); const [peers, setPeers] = useState<Record<string, VoicePeer>>({}); const [speaking, setSpeaking] = useState<Record<string, boolean>>({});
  const rc = useRoomCrypto(roomId ?? "", meId, !!roomId); const rcRef = useRef(rc); rcRef.current = rc;
  const roomRef = useRef<string | null>(null); const selfId = useRef(""); const ch = useRef<RealtimeChannel | null>(null); const stream = useRef<MediaStream | null>(null);
  const pcs = useRef(new Map<string, RTCPeerConnection>()); const pending = useRef(new Map<string, RTCIceCandidateInit[]>()); const audios = useRef(new Map<string, HTMLAudioElement>());
  const ctx = useRef<AudioContext | null>(null); const analysers = useRef(new Map<string, { a: AnalyserNode; d: Uint8Array<ArrayBuffer> }>()); const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const ice = useRef<RTCConfiguration>({ iceServers: [{ urls: ["stun:stun.cloudflare.com:3478"] }] });
  const flags = useRef({ muted: false, deafened: false, prevMuted: false });

  const publish = () => ch.current?.track({ name: meName, muted: flags.current.muted, deafened: flags.current.deafened });
  const watch = (id: string, s: MediaStream) => { if (!ctx.current) return; const a = ctx.current.createAnalyser(); a.fftSize = 512; ctx.current.createMediaStreamSource(s).connect(a); analysers.current.set(id, { a, d: new Uint8Array(new ArrayBuffer(a.frequencyBinCount)) }); };
  const send = async (to: string, signal: Sig["signal"]) => {
    const c = await rcRef.current.encrypt(JSON.stringify({ from: selfId.current, to, signal } satisfies Sig));
    ch.current?.send({ type: "broadcast", event: "signal", payload: { to, ct: c.ct, iv: c.iv } });
  };
  function drop(id: string) { pcs.current.get(id)?.close(); pcs.current.delete(id); pending.current.delete(id); analysers.current.delete(id); const el = audios.current.get(id); if (el) { el.srcObject = null; audios.current.delete(id); } }
  function makePc(id: string): RTCPeerConnection {
    const hit = pcs.current.get(id); if (hit) return hit;
    const pc = new RTCPeerConnection(ice.current);
    stream.current?.getTracks().forEach((t) => pc.addTrack(t, stream.current!));
    pc.onicecandidate = (e) => { if (e.candidate) send(id, { type: "candidate", candidate: e.candidate.toJSON() }); };
    pc.ontrack = (e) => { const s = e.streams[0]; let el = audios.current.get(id); if (!el) { el = new Audio(); el.autoplay = true; audios.current.set(id, el); watch(id, s); } el.srcObject = s; el.muted = flags.current.deafened; el.play().catch(() => {}); };
    pc.onconnectionstatechange = () => { if (["failed", "closed"].includes(pc.connectionState)) drop(id); };
    pcs.current.set(id, pc); return pc;
  }
  async function onSignal(p: { to: string; ct: string; iv: string }) {
    if (p.to !== selfId.current) return;
    let msg: Sig; try { msg = JSON.parse(await rcRef.current.decrypt(p.ct, p.iv)) as Sig; } catch { return; }   // forged / corrupted → ignored
    const { from, to, signal } = msg; if (to !== selfId.current) return;
    const pc = makePc(from);
    try {
      if (signal.type === "candidate") { if (pc.remoteDescription) await pc.addIceCandidate(signal.candidate); else pending.current.set(from, [...(pending.current.get(from) ?? []), signal.candidate]); return; }
      await pc.setRemoteDescription({ type: signal.type, sdp: signal.sdp });
      for (const c of pending.current.get(from) ?? []) await pc.addIceCandidate(c);
      pending.current.delete(from);
      if (signal.type === "offer") { const ans = await pc.createAnswer(); await pc.setLocalDescription(ans); send(from, { type: "answer", sdp: ans.sdp }); }
    } catch (e) { console.warn("voice signal error", e); }
  }
  async function connectTo(id: string) { if (pcs.current.has(id) || selfId.current <= id) return; const pc = makePc(id); const o = await pc.createOffer(); await pc.setLocalDescription(o); send(id, { type: "offer", sdp: o.sdp }); }

  const leave = useCallback(async () => {
    if (timer.current) clearInterval(timer.current); timer.current = null;
    Array.from(pcs.current.keys()).forEach(drop);
    stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null;
    if (ch.current) { const c = ch.current; ch.current = null; await getSupabase().removeChannel(c); }
    ctx.current?.close().catch(() => {}); ctx.current = null; analysers.current.clear();
    roomRef.current = null; setRoomId(null); setRoomName(""); setStatus("idle"); setPeers({}); setSpeaking({}); setMuted(false); setDeafened(false);
  }, []);

  const join = useCallback(async (rid: string, name: string) => {
    if (roomRef.current === rid) return;
    if (roomRef.current) await leave();
    setError(null); setStatus("connecting"); roomRef.current = rid; setRoomId(rid); setRoomName(name);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Your browser does not support microphone access (HTTPS is required).");
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      try { const r = await fetch("/api/ice-servers"); if (r.ok) ice.current = await r.json(); } catch { /* STUN fallback */ }
      for (let i = 0; i < 48 && !rcRef.current.ready; i++) await sleep(250);
      if (!rcRef.current.ready) throw new Error("Waiting for the room's encryption key — ask another member to open the room, then try again.");
      ctx.current = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      selfId.current = crypto.randomUUID(); watch(selfId.current, stream.current);
      flags.current = { muted: false, deafened: false, prevMuted: false }; setMuted(false); setDeafened(false);
      const sb = getSupabase(); await sb.realtime.setAuth();
      const channel = sb.channel(`voice:${rid}`, { config: { private: true, presence: { key: selfId.current }, broadcast: { self: false } } });
      channel.on("broadcast", { event: "signal" }, ({ payload }) => onSignal(payload as { to: string; ct: string; iv: string }))
        .on("presence", { event: "sync" }, () => {
          const st = channel.presenceState<VoicePeer>(); const next: Record<string, VoicePeer> = {};
          Object.entries(st).forEach(([id, v]) => { if (id !== selfId.current && v[0]) next[id] = { name: v[0].name, muted: !!v[0].muted, deafened: !!v[0].deafened }; });
          setPeers(next); Array.from(pcs.current.keys()).filter((id) => !next[id]).forEach(drop); Object.keys(next).forEach((id) => connectTo(id));
        });
      ch.current = channel;
      await new Promise<void>((resolve, reject) => channel.subscribe(async (s, err) => {
        if (s === "SUBSCRIBED") { await channel.track({ name: meName, muted: false, deafened: false }); resolve(); }
        else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT") reject(err ?? new Error("Could not open the voice channel. Check that Realtime is enabled and migration 0004 was run."));
      }));
      timer.current = setInterval(() => {
        const next: Record<string, boolean> = {};
        analysers.current.forEach(({ a, d }, id) => { a.getByteFrequencyData(d); next[id] = d.reduce((x, y) => x + y, 0) / d.length > SPEAKING; });
        setSpeaking((p) => (JSON.stringify(p) === JSON.stringify(next) ? p : next));
      }, 250);
      setStatus("connected");
    } catch (e) { setError(errMsg(e)); toast(errMsg(e), "err"); await leave(); setError(errMsg(e)); }
  }, [meName, leave]);

  // Mute: microphone off, you still hear everyone.  Deafen: you hear nobody AND your microphone is off.  Undeafen restores your previous mute state.
  const applyMic = (m: boolean) => { flags.current.muted = m; setMuted(m); stream.current?.getAudioTracks().forEach((t) => { t.enabled = !m; }); };
  const toggleMute = useCallback(() => {
    if (flags.current.deafened) { flags.current.deafened = false; setDeafened(false); audios.current.forEach((el) => { el.muted = false; }); applyMic(false); }
    else applyMic(!flags.current.muted);
    publish();
  }, [meName]);
  const toggleDeafen = useCallback(() => {
    if (!flags.current.deafened) { flags.current.prevMuted = flags.current.muted; flags.current.deafened = true; setDeafened(true); audios.current.forEach((el) => { el.muted = true; }); applyMic(true); }
    else { flags.current.deafened = false; setDeafened(false); audios.current.forEach((el) => { el.muted = false; }); applyMic(flags.current.prevMuted); }
    publish();
  }, [meName]);

  // Mirror state to (and take commands from) a separate mini popup window.
  const snap: Snap = { roomId, roomName, status, muted, deafened, peers, speaking, selfId: selfId.current, meName }; const snapRef = useRef(snap); snapRef.current = snap;
  const bc = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const c = new BroadcastChannel(BC); bc.current = c;
    c.onmessage = (e) => { const m = e.data?.cmd; if (m === "sync") c.postMessage(snapRef.current); else if (m === "mute") toggleMute(); else if (m === "deafen") toggleDeafen(); else if (m === "leave") void leave(); };
    return () => { c.close(); bc.current = null; };
  }, [toggleMute, toggleDeafen, leave]);
  useEffect(() => { bc.current?.postMessage(snapRef.current); }, [roomId, roomName, status, muted, deafened, peers, speaking, meName]);

  // Browser lifecycle: closing the tab ends the call; in-site navigation does not touch it.
  useEffect(() => { const h = () => { void leave(); }; window.addEventListener("pagehide", h); return () => { window.removeEventListener("pagehide", h); void leave(); }; }, [leave]);
  // Disconnect when the room ends or you are no longer in it.
  useEffect(() => {
    if (!roomId) return;
    const i = setInterval(async () => {
      try { const s = await rpc<{ room: { status: string } }>("room_state", { p_room: roomId }); if (s.room.status !== "active") { toast("Voice disconnected — the room has ended"); void leave(); } }
      catch { void leave(); }
    }, 20000);
    return () => clearInterval(i);
  }, [roomId, leave]);

  return <Ctx.Provider value={{ roomId, roomName, status, error, muted, deafened, selfId: selfId.current, peers, speaking, meName, join, leave, toggleMute, toggleDeafen }}>{children}</Ctx.Provider>;
}
