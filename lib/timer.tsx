"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useCelebrate } from "@/components/Celebration";
import { errMsg, rpc, useToast } from "@/lib/hooks";
import { displayElapsed } from "@/lib/time";
import type { ActiveSession } from "@/lib/types";

export type Display = { seconds: number; label: string; kind: "up" | "down" | "break" };
type Timer = {
  session: ActiveSession | null; loading: boolean; busy: boolean; elapsed: number; segmentElapsed: number; remaining: number | null; display: Display;
  refresh: () => Promise<void>; act: (name: string, args?: Record<string, unknown>, okMsg?: string) => Promise<boolean>;
};
const Ctx = createContext<Timer | null>(null);
export function useActiveSession(): Timer { const c = useContext(Ctx); if (!c) throw new Error("TimerProvider missing"); return c; }
const changed = () => window.dispatchEvent(new Event("study-changed"));

/**
 * One shared timer for the whole app (dashboard, study page, mini window, panda…). The server is the source of truth:
 * the browser shows `server value at last fetch + monotonic time since`, and re-syncs on focus, visibility and every minute.
 * Phase changes (countdown end, pomodoro work↔break) are applied by the server; the client only asks for a refresh when a phase hits zero.
 */
export function TimerProvider({ children }: { children: ReactNode }) {
  const toast = useToast(); const { celebrate } = useCelebrate();
  const [session, setSession] = useState<ActiveSession | null>(null); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [, tick] = useState(0);
  const fetchedAt = useRef(0); const prev = useRef<ActiveSession | null>(null); const lastZero = useRef(0); const cur = useRef<ActiveSession | null>(null);

  const remainingOf = (s: ActiveSession | null, at = performance.now()) => (s && s.phase_remaining_seconds !== null ? Math.max(0, s.phase_remaining_seconds - (s.status === "active" ? (at - fetchedAt.current) / 1000 : 0)) : null);

  const apply = (s: ActiveSession | null, explicitFinish = false) => {
    const p = prev.current;
    if (p && s && p.id === s.id && s.pomo_completed > p.pomo_completed) { celebrate(s.pomo_every && s.pomo_completed % s.pomo_every === 0 ? "cycle" : "pomodoro"); changed(); }
    else if (p && !s && !explicitFinish && p.mode === "countdown" && (remainingOf(p) ?? 99) <= 6) { celebrate("countdown"); changed(); }
    else if (p && !s && !explicitFinish) changed();
    fetchedAt.current = performance.now(); prev.current = s; cur.current = s; setSession(s);
  };
  const refresh = useCallback(async () => { try { apply(await rpc<ActiveSession | null>("get_active_session")); } catch (e) { toast(errMsg(e), "err"); } finally { setLoading(false); } }, []);

  useEffect(() => {
    refresh();
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible); window.addEventListener("focus", refresh);
    const resync = setInterval(refresh, 60000);
    const t = setInterval(() => {
      tick((n) => n + 1);
      const s = cur.current; const rem = remainingOf(s);
      if (s && s.status === "active" && rem !== null && rem <= 0 && performance.now() - lastZero.current > 1500) { lastZero.current = performance.now(); refresh(); }
    }, 1000);
    return () => { document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", refresh); clearInterval(resync); clearInterval(t); };
  }, [refresh]);

  const act: Timer["act"] = async (name, args, okMsg) => {
    setBusy(true);
    try {
      const res = await rpc<ActiveSession | null | undefined>(name, args);
      if (name === "finish_session" || name === "discard_session") { apply(null, true); if (name === "finish_session") celebrate("session"); } else apply(res ?? null);
      changed(); if (okMsg) toast(okMsg); return true;
    } catch (e) { toast(errMsg(e), "err"); await refresh(); return false; } finally { setBusy(false); }
  };

  const running = session?.status === "active";
  const now = performance.now();
  const elapsed = session ? displayElapsed(session.elapsed_seconds, running && session.phase === "work", fetchedAt.current, now) : 0;
  const segmentElapsed = session ? displayElapsed(session.segment_seconds, running && session.phase === "work", fetchedAt.current, now) : 0;
  const remaining = remainingOf(session, now);
  const display: Display = !session ? { seconds: 0, label: "", kind: "up" }
    : session.mode === "stopwatch" ? { seconds: elapsed, label: "Studied", kind: "up" }
    : session.mode === "countdown" ? { seconds: remaining ?? 0, label: "Remaining", kind: "down" }
    : session.phase === "work" ? { seconds: remaining ?? 0, label: "Focus", kind: "down" } : { seconds: remaining ?? 0, label: session.phase === "long" ? "Long break" : "Short break", kind: "break" };
  return <Ctx.Provider value={{ session, loading, busy, elapsed, segmentElapsed, remaining, display, refresh, act }}>{children}</Ctx.Provider>;
}
