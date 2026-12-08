"use client";
import Link from "next/link";
import { VoiceControls, VoiceStatus } from "@/components/VoiceChat";
import { Icon, cn } from "@/components/ui";
import { usePref } from "@/lib/prefs";
import { useVoice } from "@/lib/voice";

/** Floating voice panel — stays mounted across navigation. Mobile: sits above the bottom nav. */
export function VoicePanel() {
  const v = useVoice(); const [open, setOpen] = usePref("voice-panel-open", true);
  if (!v.roomId) return null;
  const me = { name: `${v.meName} (you)`, muted: v.muted, deafened: v.deafened };
  return (
    <aside aria-label="Voice connection" className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-2 z-40 w-[min(20rem,calc(100vw-1rem))] rounded-xl border border-line bg-surface shadow-xl md:bottom-4 md:right-4">
      <div className="flex items-center gap-2 px-3 py-2">
        <span className={cn("h-2 w-2 shrink-0 rounded-full", v.status === "connected" ? "bg-good" : "animate-pulse bg-warn")} aria-hidden />
        <div className="min-w-0 flex-1"><Link href={`/rooms/${v.roomId}`} className="block truncate text-sm font-medium hover:text-accent">{v.roomName || "Study room"}</Link><p className="text-[11px] text-mute">{v.status === "connected" ? `Voice connected · ${Object.keys(v.peers).length + 1} in call` : "Connecting…"}</p></div>
        <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? "Minimise voice panel" : "Expand voice panel"} className="grid h-8 w-8 place-items-center rounded-md text-mute hover:bg-sunk hover:text-ink"><Icon name={open ? "chevdown" : "chevup"} className="h-4 w-4" /></button>
      </div>
      <div className="border-t border-line px-3 py-2"><VoiceControls compact /></div>
      {open && (
        <ul className="max-h-60 space-y-1.5 overflow-y-auto border-t border-line p-3">
          <li><VoiceStatus peer={me} speaking={!!v.speaking[v.selfId]} /></li>
          {Object.entries(v.peers).map(([id, p]) => <li key={id}><VoiceStatus peer={p} speaking={!!v.speaking[id]} /></li>)}
        </ul>
      )}
    </aside>
  );
}
