"use client";
import { useEffect, useState } from "react";
import { ExamCard, ExamForm } from "@/components/Exams";
import { Button, Empty, ErrorNote, Loading, PageHeader, Tabs } from "@/components/ui";
import { rpc, useQuery } from "@/lib/hooks";
import type { ExamView } from "@/lib/types";

export default function ExamsPage() {
  const [tab, setTab] = useState<"mine" | "shared" | "archived">("mine"); const [form, setForm] = useState<{ exam?: ExamView } | null>(null);
  const q = useQuery(() => rpc<ExamView[]>("list_exams", { p_scope: tab === "shared" ? "shared" : "mine", p_group: null, p_archived: tab === "archived" }), [tab]);
  useEffect(() => { const i = setInterval(() => q.reload(true), 30000); return () => clearInterval(i); }, [tab]);
  return (
    <>
      <PageHeader title="Exams" subtitle="Count down to your exams, track preparation and prepare together." action={<Button onClick={() => setForm({})}>New exam</Button>} />
      <div className="mb-4"><Tabs value={tab} onChange={setTab} options={[{ value: "mine", label: "My exams" }, { value: "shared", label: "Shared with me" }, { value: "archived", label: "Archived" }]} /></div>
      <ErrorNote message={q.error} />
      {q.loading && !q.data ? <Loading /> : q.data?.length === 0 ? (
        <Empty title={tab === "shared" ? "Nothing shared with you yet" : tab === "archived" ? "No archived exams" : "No upcoming exams"} action={tab === "mine" ? <Button onClick={() => setForm({})}>Add your first exam</Button> : undefined}>
          {tab === "shared" ? "Exams your friends or group mates share will appear here." : tab === "mine" ? "Add an exam to see a live countdown and share it with a group." : "Archived exams are kept here."}</Empty>
      ) : <div className="grid gap-4 lg:grid-cols-2">{q.data?.map((e) => <ExamCard key={e.id} exam={e} onChange={() => q.reload(true)} onEdit={(x) => setForm({ exam: x })} />)}</div>}
      {form && <ExamForm exam={form.exam} onClose={() => setForm(null)} onSaved={() => q.reload(true)} />}
    </>
  );
}
