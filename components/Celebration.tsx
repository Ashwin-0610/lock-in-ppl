"use client";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { usePref } from "@/lib/prefs";

export type CelebrationKind = "session" | "pomodoro" | "cycle" | "goal" | "countdown" | "achievement" | "badge";
const MSG: Record<CelebrationKind, string> = { session: "Great work!", pomodoro: "Focus session done — let's go!", cycle: "Full cycle complete! Hooray!", goal: "Daily goal reached!", countdown: "Time's up — nicely done!", achievement: "Room milestone unlocked!", badge: "New badge unlocked!" };
type Ctx = { celebrate: (k: CelebrationKind) => void; celebrating: boolean };
const C = createContext<Ctx>({ celebrate: () => {}, celebrating: false });
export const useCelebrate = () => useContext(C);

function chime() {
  try {
    const ac = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    [523.25, 659.25, 783.99].forEach((f, i) => {
      const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i * 0.12;
      o.type = "sine"; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.32);
    });
    setTimeout(() => ac.close().catch(() => {}), 900);
  } catch { /* audio unavailable */ }
}
const COLORS = ["#4c8dff", "#39d353", "#f2c14e", "#ef6f6c", "#b48ead", "#ffffff"];

/** Short, tasteful celebration: a little confetti, a friendly message, a soft chime (optional). Purely visual — no rewards. */
export function CelebrationProvider({ children }: { children: ReactNode }) {
  const [sound] = usePref("sound", true); const [ev, setEv] = useState<{ id: number; kind: CelebrationKind } | null>(null); const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const celebrate = useCallback((kind: CelebrationKind) => {
    setEv({ id: Date.now(), kind }); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setEv(null), 3200);
    if (sound) chime();
  }, [sound]);
  const pieces = useMemo(() => Array.from({ length: 34 }, (_, i) => ({ i, x: (Math.random() - 0.5) * 520, y: -120 + Math.random() * 420, r: Math.random() * 720, c: COLORS[i % COLORS.length], d: Math.random() * 0.25 })), [ev?.id]);
  return (
    <C.Provider value={{ celebrate, celebrating: !!ev }}>
      {children}
      {ev && (
        <div key={ev.id} className="pointer-events-none fixed inset-0 z-[70] overflow-hidden" aria-live="polite">
          {pieces.map((p) => <span key={p.i} className="confetti-piece" style={{ background: p.c, animationDelay: `${p.d}s`, ["--x" as string]: `${p.x}px`, ["--y" as string]: `${p.y}px`, ["--r" as string]: `${p.r}deg` }} />)}
          <div className="celebrate-pop absolute left-1/2 top-16 -translate-x-1/2 rounded-full border border-line bg-surface px-5 py-2 text-sm font-medium shadow-lg">🎉 {MSG[ev.kind]}</div>
        </div>
      )}
    </C.Provider>
  );
}
