"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { getSupabase } from "@/lib/supabase/client";
import { displayElapsed } from "@/lib/time";
import type { ActiveSession, Profile } from "@/lib/types";

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : "Something went wrong");

/** Calls a Postgres function. Server-side validation errors surface as readable messages. */
export async function rpc<T = unknown>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabase().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export function useQuery<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const reload = useCallback(async (silent = false) => {
    const id = ++seq.current;
    if (!silent) setState((s) => ({ ...s, loading: true }));
    try { const data = await fn(); if (id === seq.current) setState({ data, error: null, loading: false }); }
    catch (e) { if (id === seq.current) setState((s) => ({ data: s.data, error: errMsg(e), loading: false })); }
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
}

// ── Toasts ──
type Toast = { id: number; msg: string; kind: "ok" | "err" };
const ToastCtx = createContext<(msg: string, kind?: "ok" | "err") => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((msg: string, kind: "ok" | "err" = "ok") => {
    const id = Date.now() + Math.random();
    setItems((l) => [...l, { id, msg, kind }]);
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`pointer-events-auto max-w-sm rounded-lg border px-4 py-2 text-sm shadow-lg ${t.kind === "err" ? "border-bad/40 bg-surface text-bad" : "border-line bg-surface text-ink"}`}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

// ── Profile ──
const ProfileCtx = createContext<{ profile: Profile; reload: () => void } | null>(null);
export const ProfileProvider = ProfileCtx.Provider;
export function useProfile() { const c = useContext(ProfileCtx); if (!c) throw new Error("ProfileProvider missing"); return c; }

// ── Active timer (server is the source of truth) ──
export function useActiveSession() {
  const toast = useToast();
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const fetchedAt = useRef(0);

  const apply = (s: ActiveSession | null) => { fetchedAt.current = performance.now(); setSession(s); };
  const refresh = useCallback(async () => {
    try { apply(await rpc<ActiveSession | null>("get_active_session")); } catch (e) { toast(errMsg(e), "err"); } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    refresh();
    const onVisible = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refresh);
    const resync = setInterval(refresh, 60000);
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => { document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", refresh); clearInterval(resync); clearInterval(t); };
  }, [refresh]);

  const act = async (name: string, args?: Record<string, unknown>, okMsg?: string) => {
    setBusy(true);
    try {
      const res = await rpc<ActiveSession | null | undefined>(name, args);
      if (name === "finish_session" || name === "discard_session") apply(null); else apply(res ?? null);
      if (okMsg) toast(okMsg);
      return true;
    } catch (e) { toast(errMsg(e), "err"); await refresh(); return false; } finally { setBusy(false); }
  };

  const running = session?.status === "active";
  const elapsed = session ? displayElapsed(session.elapsed_seconds, running, fetchedAt.current, performance.now()) : 0;
  const segmentElapsed = session ? displayElapsed(session.segment_seconds, running, fetchedAt.current, performance.now()) : 0;
  return { session, loading, busy, elapsed, segmentElapsed, refresh, act };
}
