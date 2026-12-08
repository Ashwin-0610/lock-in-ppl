"use client";
import { useEffect, useRef, useState } from "react";
import { useCelebrate } from "@/components/Celebration";
import { usePresence } from "@/components/PresenceCheck";
import { Icon } from "@/components/ui";
import { usePref } from "@/lib/prefs";
import { useActiveSession } from "@/lib/timer";

export type PandaState = "idle" | "working" | "break" | "sleeping" | "celebrate";
const BLACK = "#22262b", WHITE = "#fbfbf8";

/** Hand-drawn SVG panda. Pure CSS animation (no libraries); the pose follows `state`. */
export function PandaArt({ state, rolling = false, size = 96 }: { state: PandaState; rolling?: boolean; size?: number }) {
  const eating = state === "break", asleep = state === "sleeping", happy = state === "celebrate", walking = state === "working";
  const armUp = eating || happy;
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden>
      <ellipse cx="60" cy="112" rx="30" ry="4.5" fill="#000" opacity=".12" />
      <g className={walking ? "panda-bob" : asleep || state === "idle" ? "panda-breathe" : happy ? "panda-jump" : ""}>
        <g className={rolling && walking ? "panda-roll" : ""}>
          <ellipse className={walking ? "panda-leg-l" : ""} cx="40" cy="100" rx="11" ry="12" fill={BLACK} />
          <ellipse className={walking ? "panda-leg-r" : ""} cx="80" cy="100" rx="11" ry="12" fill={BLACK} />
          <ellipse cx="60" cy="80" rx="32" ry="28" fill={WHITE} stroke="#d9d9d2" strokeWidth="1" />
          {armUp ? <>
            <ellipse cx={happy ? 27 : 44} cy={happy ? 52 : 66} rx="9" ry="14" fill={BLACK} transform={happy ? "rotate(-25 27 52)" : "rotate(25 44 66)"} />
            <ellipse cx={happy ? 93 : 76} cy={happy ? 52 : 66} rx="9" ry="14" fill={BLACK} transform={happy ? "rotate(25 93 52)" : "rotate(-25 76 66)"} />
          </> : <>
            <ellipse cx="28" cy="82" rx="9" ry="16" fill={BLACK} transform="rotate(12 28 82)" />
            <ellipse cx="92" cy="82" rx="9" ry="16" fill={BLACK} transform="rotate(-12 92 82)" />
          </>}
          <circle cx="35" cy="22" r="10" fill={BLACK} /><circle cx="85" cy="22" r="10" fill={BLACK} />
          <circle cx="60" cy="44" r="29" fill={WHITE} stroke="#d9d9d2" strokeWidth="1" />
          <ellipse cx="47" cy="44" rx="8" ry="10" fill={BLACK} transform="rotate(22 47 44)" /><ellipse cx="73" cy="44" rx="8" ry="10" fill={BLACK} transform="rotate(-22 73 44)" />
          {asleep ? <>
            <path d="M43 44q4 4 8 0M69 44q4 4 8 0" stroke={WHITE} strokeWidth="2" fill="none" strokeLinecap="round" />
          </> : happy ? <>
            <path d="M43 46q4-6 8 0M69 46q4-6 8 0" stroke={WHITE} strokeWidth="2.2" fill="none" strokeLinecap="round" />
          </> : <g className="panda-blink"><circle cx="48" cy="43" r="3.4" fill={WHITE} /><circle cx="72" cy="43" r="3.4" fill={WHITE} /><circle cx="48.6" cy="43.4" r="1.7" fill={BLACK} /><circle cx="72.6" cy="43.4" r="1.7" fill={BLACK} /></g>}
          <ellipse cx="60" cy="54" rx="5" ry="3.6" fill={BLACK} />
          {eating ? <ellipse className="panda-chomp" cx="60" cy="62" rx="4" ry="3" fill="#e58b8b" /> : happy ? <path d="M53 59q7 9 14 0z" fill="#e58b8b" stroke={BLACK} strokeWidth="1.2" /> : <path d="M54 59q6 5 12 0" stroke={BLACK} strokeWidth="1.6" fill="none" strokeLinecap="round" />}
          <circle cx="37" cy="56" r="4" fill="#f4a6a6" opacity=".55" /><circle cx="83" cy="56" r="4" fill="#f4a6a6" opacity=".55" />
          {eating && <g className="panda-nibble"><rect x="66" y="44" width="7" height="34" rx="2" fill="#6fb36b" /><path d="M66 56h7M66 68h7" stroke="#4d8a4a" strokeWidth="1.6" /><path d="M73 48q10-4 14 2q-8 4-14-2z" fill="#8cd07f" /></g>}
        </g>
      </g>
      {asleep && <g fill="currentColor" className="text-mute" fontFamily="Georgia,serif" fontWeight="700"><text className="panda-z" x="82" y="26" fontSize="12">z</text><text className="panda-z" style={{ animationDelay: ".9s" }} x="90" y="16" fontSize="9">z</text></g>}
    </svg>
  );
}

const LINES: Record<PandaState, string[]> = {
  working: ["You've got this!", "Nice focus!", "Steady wins.", "Keep going 🐼"],
  break: ["Bamboo break 🎋", "Rest your eyes.", "Stretch a little?", "Mm, crunchy."],
  sleeping: ["Zzz… paused.", "Resume when ready.", "Sleeping on the job 😴"],
  celebrate: ["Hooray!", "Let's go!", "Amazing!"],
  idle: ["Ready when you are.", "Start a timer?", "Hi there 🐼"],
};

/** The companion that lives in the corner. Reflects the real timer / break / celebration state. */
export function usePandaState(): PandaState {
  const { session } = useActiveSession(); const { onBreak } = usePresence(); const { celebrating } = useCelebrate();
  return celebrating ? "celebrate" : onBreak || (session?.status === "active" && session.phase !== "work") ? "break" : session?.status === "paused" ? "sleeping" : session?.status === "active" ? "working" : "idle";
}

export function PandaCompanion() {
  const state = usePandaState();
  const [mode, setMode] = usePref<"on" | "min" | "off">("panda", "on");
  const [rolling, setRolling] = useState(false); const [bubble, setBubble] = useState<string | null>(null); const bt = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { if (state !== "working") return; const i = setInterval(() => { setRolling(true); setTimeout(() => setRolling(false), 1700); }, 28000 + Math.random() * 20000); return () => clearInterval(i); }, [state]);
  const say = (t: string) => { setBubble(t); if (bt.current) clearTimeout(bt.current); bt.current = setTimeout(() => setBubble(null), 2600); };
  useEffect(() => { if (state === "celebrate") say(LINES.celebrate[Math.floor(Math.random() * 3)]); }, [state]);

  if (mode === "off") return null;
  if (mode === "min") return <button onClick={() => setMode("on")} aria-label="Show panda" className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-3 z-30 grid h-11 w-11 place-items-center overflow-hidden rounded-full border border-line bg-surface md:bottom-4 md:left-[16.5rem]"><PandaArt state={state} size={40} /></button>;
  return (
    <div className="pointer-events-none fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-2 z-30 md:bottom-3 md:left-[15.5rem]">
      <div className="group pointer-events-auto relative w-[190px]">
        {bubble && <div className="celebrate-pop absolute -top-8 left-2 whitespace-nowrap rounded-full border border-line bg-surface px-3 py-1 text-xs shadow">{bubble}</div>}
        <div className="absolute -top-1 right-0 flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          <button aria-label="Minimise panda" onClick={() => setMode("min")} className="grid h-6 w-6 place-items-center rounded-full border border-line bg-surface text-mute hover:text-ink"><Icon name="chevdown" className="h-3.5 w-3.5" /></button>
          <button aria-label="Hide panda" onClick={() => setMode("off")} className="grid h-6 w-6 place-items-center rounded-full border border-line bg-surface text-xs text-mute hover:text-ink">✕</button>
        </div>
        <div className={state === "working" ? "panda-wander" : ""}>
          <button onClick={() => { const l = LINES[state]; say(l[Math.floor(Math.random() * l.length)]); }} aria-label="Pet the panda" className="block cursor-pointer"><PandaArt state={state} rolling={rolling} size={84} /></button>
        </div>
      </div>
    </div>
  );
}
