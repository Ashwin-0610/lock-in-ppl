"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { PandaArt } from "@/components/Panda";
import { Button } from "@/components/ui";
import { useActiveSession } from "@/lib/timer";

const EVERY = 30 * 60 * 1000;
const K = { due: "lockin:presence-due", brk: "lockin:presence-break", paused: "lockin:presence-paused", claim: "lockin:presence-claim" };
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } }, del: (k: string) => { try { localStorage.removeItem(k); } catch { /* ignore */ } } };

type Ctx = { onBreak: boolean };
const C = createContext<Ctx>({ onBreak: false });
export const usePresence = () => useContext(C);

/**
 * "Are you still here?" every 30 minutes. State lives in localStorage so it survives navigation, refreshes and multiple tabs
 * (only one tab shows the prompt). Nothing is credited or disconnected automatically: "I'm taking a break" pauses the timer and
 * excludes the unconfirmed time since the prompt came due; voice is never touched.
 */
export function PresenceProvider({ children }: { children: ReactNode }) {
  const t = useActiveSession(); const tab = useRef(Math.random().toString(36).slice(2));
  const [open, setOpen] = useState(false); const [onBreak, setOnBreak] = useState(false);
  const tRef = useRef(t); tRef.current = t;

  const sync = useCallback(() => {
    setOnBreak(ls.get(K.brk) === "1");
    if (!ls.get(K.due)) ls.set(K.due, String(Date.now() + EVERY));
    if (ls.get(K.brk) === "1" || Date.now() < Number(ls.get(K.due))) return setOpen(false);
    if (document.visibilityState !== "visible") return;
    const [who, at] = (ls.get(K.claim) ?? "").split("|");
    if (!who || who === tab.current || Date.now() - Number(at) > 120000) { ls.set(K.claim, `${tab.current}|${Date.now()}`); setOpen(true); } else setOpen(false);
  }, []);
  useEffect(() => { sync(); const i = setInterval(sync, 5000); window.addEventListener("storage", sync); document.addEventListener("visibilitychange", sync); return () => { clearInterval(i); window.removeEventListener("storage", sync); document.removeEventListener("visibilitychange", sync); }; }, [sync]);
  // Resuming the timer yourself ends a break.
  useEffect(() => { if (onBreak && t.session?.status === "active") { ls.del(K.brk); ls.del(K.paused); ls.set(K.due, String(Date.now() + EVERY)); sync(); } }, [t.session?.status, onBreak]);

  const reset = () => { ls.set(K.due, String(Date.now() + EVERY)); ls.del(K.claim); setOpen(false); };
  const here = () => reset();
  async function takeBreak() {
    const ago = Math.max(0, Math.round((Date.now() - Number(ls.get(K.due))) / 1000));
    const s = tRef.current.session;
    if (s?.status === "active") { if (await tRef.current.act("pause_session", { p_ago_seconds: ago }, "Timer paused — enjoy your break")) ls.set(K.paused, s.id); }
    ls.set(K.brk, "1"); ls.del(K.claim); setOpen(false); setOnBreak(true);
  }
  async function back() {
    const s = tRef.current.session;
    if (s?.status === "paused" && ls.get(K.paused) === s.id) await tRef.current.act("resume_session");
    ls.del(K.brk); ls.del(K.paused); reset(); setOnBreak(false);
  }

  return (
    <C.Provider value={{ onBreak }}>
      {children}
      {open && (
        <div role="dialog" aria-label="Presence check" className="fixed inset-x-3 top-3 z-[65] sm:left-auto sm:right-4 sm:top-4 sm:w-80">
          <div className="celebrate-pop-in flex gap-3 rounded-xl border border-line bg-surface p-4 shadow-xl">
            <div className="shrink-0"><PandaArt state="idle" size={52} /></div>
            <div className="min-w-0 flex-1">
              <p className="font-display text-base font-semibold">Are you still here?</p>
              <p className="mt-0.5 text-xs text-mute">A quick check so idle time isn&apos;t counted as study.</p>
              <div className="mt-3 flex flex-wrap gap-2"><Button className="px-3 py-1.5" onClick={here}>Yes, I&apos;m here</Button><Button variant="secondary" className="px-3 py-1.5" onClick={takeBreak}>I&apos;m taking a break</Button></div>
            </div>
          </div>
        </div>
      )}
      {onBreak && !open && (
        <div className="fixed left-3 top-3 z-[60] flex items-center gap-2 rounded-full border border-line bg-surface py-1 pl-3 pr-1 text-xs shadow md:left-[16rem]">
          <span>🎋 On a break</span><Button className="rounded-full px-3 py-1 text-xs" onClick={back}>Back to studying</Button>
        </div>
      )}
    </C.Provider>
  );
}
