"use client";
import { useEffect, useRef } from "react";
import { useCelebrate } from "@/components/Celebration";
import { rpc, useProfile } from "@/lib/hooks";
import { useActiveSession } from "@/lib/timer";
import type { Summary } from "@/lib/types";

/** Celebrates once per day when today's study time first reaches the daily goal (checked while studying, from server totals). */
export function GoalWatcher() {
  const { profile } = useProfile(); const t = useActiveSession(); const { celebrate } = useCelebrate(); const checking = useRef(false);
  const check = async () => {
    if (checking.current) return; checking.current = true;
    try {
      const s = await rpc<Summary>("my_summary"); const key = `lockin:goal-${s.timezone}-${new Date().toLocaleDateString("en-CA", { timeZone: s.timezone })}`;
      if (s.today_seconds >= profile.daily_goal_minutes * 60 && !localStorage.getItem(key)) { localStorage.setItem(key, "1"); celebrate("goal"); }
    } catch { /* ignore */ } finally { checking.current = false; }
  };
  useEffect(() => { if (t.session?.status !== "active") return; const i = setInterval(check, 60000); return () => clearInterval(i); }, [t.session?.status, profile.daily_goal_minutes]);
  useEffect(() => { const h = () => { check(); }; window.addEventListener("study-changed", h); return () => window.removeEventListener("study-changed", h); }, [profile.daily_goal_minutes]);
  return null;
}
