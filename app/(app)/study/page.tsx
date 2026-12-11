"use client";
import { useEffect, useState } from "react";
import { SegmentForm } from "@/components/SegmentForm";
import { PlanTodayCard } from "@/components/planner/PlanToday";
import { TimerCard } from "@/components/TimerCard";
import { Card, PageHeader, Tabs } from "@/components/ui";

export default function StudyPage() {
  const [tab, setTab] = useState<"timer" | "log">("timer"); const [key, setKey] = useState(0);
  useEffect(() => { if (window.location.hash === "#log") setTab("log"); }, []);
  return (
    <>
      <PageHeader title="Study" subtitle="Run a live timer, or add a session you already did." action={<Tabs value={tab} onChange={(v) => { setTab(v); history.replaceState(null, "", v === "log" ? "#log" : "#"); }} options={[{ value: "timer", label: "Live timer" }, { value: "log", label: "Log past session" }]} />} />
      {tab === "timer" ? <div className="space-y-4"><PlanTodayCard compact /><TimerCard /></div> : <Card title="Log a past session"><SegmentForm key={key} onDone={() => setKey((k) => k + 1)} /></Card>}
    </>
  );
}
