"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { getSupabase } from "@/lib/supabase/client";
import type { Profile } from "@/lib/types";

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
export const ProfileCtx = createContext<{ profile: Profile; reload: () => void } | null>(null);
export const ProfileProvider = ProfileCtx.Provider;
export function useProfile() { const c = useContext(ProfileCtx); if (!c) throw new Error("ProfileProvider missing"); return c; }
