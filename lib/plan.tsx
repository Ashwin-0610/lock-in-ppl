"use client";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Card } from "@/components/ui";
import { linkExams, relevantExams } from "@/lib/examLink";
import { errMsg, rpc, useToast } from "@/lib/hooks";
import type { ExamView } from "@/lib/types";
import { addDays, applyTracked, blankPlan, ds, normalizePlan, type Plan, type TrackedRow } from "@/lib/timeplan";

/** Free vs premium. The tier lives on the server (`user_entitlements`); clients can only read it. */
export function usePlanTier() {
  const [tier, setTier] = useState<"free" | "premium" | null>(null);
  useEffect(() => { let on = true; rpc<string>("my_plan").then((t) => on && setTier(t === "premium" ? "premium" : "free")).catch(() => on && setTier("free")); return () => { on = false; }; }, []);
  return { tier, premium: tier === "premium", loading: tier === null };
}

/** Wraps a premium-only feature. Free users see an explanation instead; the feature itself never mounts for them. */
export function PremiumGate({ feature, blurb, children }: { feature: string; blurb: string; children: ReactNode }) {
  const { premium, loading } = usePlanTier();
  if (loading) return null;
  if (premium) return <>{children}</>;
  return (
    <Card title={<span>{feature} <span className="ml-1 rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent">Premium</span></span>}>
      <p className="text-sm text-mute">{blurb}</p>
      <p className="mt-3 text-sm">Premium plans are not open yet. Everything else on this page stays free.</p>
    </Card>
  );
}

const changed = () => window.dispatchEvent(new Event("plan-changed"));
/**
 * The student's time plan (the same JSON the local StudyCard planner uses) + study time tracked by the timer against plan items.
 * `effective` = plan with tracked learning time already counted, which is what the scheduler should plan from.
 */
export function useTimePlan() {
  const toast = useToast();
  const [state, setState] = useState<{ plan: Plan; version: number; tracked: TrackedRow[]; loading: boolean; error: string | null }>({ plan: blankPlan(), version: 0, tracked: [], loading: true, error: null });
  const load = useCallback(async () => {
    try {
      const today = new Date();
      const [p, rows] = await Promise.all([
        rpc<{ doc: unknown; version: number } | null>("my_time_plan"),
        rpc<{ day: string; subject_id: string; chapter_id: string | null; subtopic_id: string | null; kind: string; seconds: number }[]>("plan_tracked", { p_from: ds(addDays(today, -799)), p_to: ds(addDays(today, 1)) }),
      ]);
      setState({ plan: normalizePlan(p?.doc), version: p?.version ?? 0, tracked: rows, loading: false, error: null });
    } catch (e) { setState((s) => ({ ...s, loading: false, error: errMsg(e) })); }
  }, []);
  useEffect(() => { load(); const h = () => load(); window.addEventListener("study-changed", h); window.addEventListener("plan-changed", h); return () => { window.removeEventListener("study-changed", h); window.removeEventListener("plan-changed", h); }; }, [load]);
  const save = useCallback(async (next: Plan, okMsg?: string): Promise<boolean> => {
    try { const v = await rpc<number>("save_time_plan", { p_doc: next, p_expected: state.version }); setState((s) => ({ ...s, plan: next, version: v })); if (okMsg) toast(okMsg); changed(); return true; }
    catch (e) { toast(errMsg(e), "err"); load(); return false; }
  }, [state.version, load, toast]);
  // Exams are optional extra context: if they fail to load, the planner still works without them.
  const [exams, setExams] = useState<ExamView[]>([]);
  useEffect(() => {
    let on = true; const list = (p_scope: string) => rpc<ExamView[]>("list_exams", { p_scope, p_group: null, p_archived: false });
    Promise.all([list("mine"), list("shared")]).then(([m, s]) => on && setExams(relevantExams(m, s))).catch(() => {});
    return () => { on = false; };
  }, []);
  /** For scheduling and display only. Save and export from `plan`, never from this. */
  const { plan: effective, unmatched: unmatchedExams } = useMemo(() => linkExams(applyTracked(state.plan, state.tracked), exams), [state.plan, state.tracked, exams]);
  return { ...state, effective, unmatchedExams, save, reload: load };
}
