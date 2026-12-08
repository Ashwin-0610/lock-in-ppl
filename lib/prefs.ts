"use client";
import { useCallback, useEffect, useState } from "react";

/** Small persisted preference (localStorage), kept in sync across components and tabs. */
export function usePref<T>(key: string, def: T): [T, (v: T) => void] {
  const k = `lockin:${key}`; const [val, setVal] = useState<T>(def);
  const read = useCallback(() => { try { const r = localStorage.getItem(k); setVal(r === null ? def : (JSON.parse(r) as T)); } catch { setVal(def); } }, [k]);
  useEffect(() => { read(); const h = (e: Event) => { if (!(e instanceof StorageEvent) || e.key === k) read(); }; window.addEventListener("storage", h); window.addEventListener("lockin-pref", h); return () => { window.removeEventListener("storage", h); window.removeEventListener("lockin-pref", h); }; }, [read]);
  const set = useCallback((v: T) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } setVal(v); window.dispatchEvent(new Event("lockin-pref")); }, [k]);
  return [val, set];
}
