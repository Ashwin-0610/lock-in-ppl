"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PlanSetup } from "@/components/planner/PlanSetup";
import { PlanTargeting } from "@/components/planner/PlanTargeting";
import { PlanTodayCard } from "@/components/planner/PlanToday";
import { PlanWeek } from "@/components/planner/PlanWeek";
import { ErrorNote, Loading, PageHeader, Tabs } from "@/components/ui";
import { useTimePlan } from "@/lib/plan";

type Tab = "today" | "week" | "targets" | "setup";
function Inner() {
  const tp = useTimePlan(); const q = useSearchParams(); const [tab, setTab] = useState<Tab>("today");
  useEffect(() => { const t = q.get("tab"); if (t === "setup" || t === "week" || t === "targets") setTab(t); }, [q]);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Planner" subtitle="Your syllabus, scheduled for you. Start a timer from any block and your plan updates itself." action={<Tabs value={tab} onChange={setTab} options={[{ value: "today", label: "Today" }, { value: "week", label: "Week" }, { value: "targets", label: "Targets" }, { value: "setup", label: "Setup" }]} />} />
      {tp.loading ? <Loading /> : tp.error ? <ErrorNote message={tp.error} /> : tab === "today" ? <PlanTodayCard /> : tab === "week" ? <PlanWeek tp={tp} /> : tab === "targets" ? <PlanTargeting tp={tp} /> : <PlanSetup tp={tp} />}
    </div>
  );
}
export default function PlannerPage() { return <Suspense fallback={<Loading />}><Inner /></Suspense>; }
