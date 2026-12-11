"use client";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ExamCard, ExamForm } from "@/components/Exams";
import { MilestoneFeed } from "@/components/MilestoneFeed";
import { Avatar, Badge, Button, Empty, ErrorNote, LinkButton, Loading, PageHeader, Tabs } from "@/components/ui";
import { rpc, useProfile, useQuery } from "@/lib/hooks";
import type { ExamView, Group } from "@/lib/types";

export default function GroupPage() {
  const { id } = useParams<{ id: string }>(); const { profile } = useProfile();
  const [tab, setTab] = useState<"activity" | "exams" | "members">("activity"); const [form, setForm] = useState<{ exam?: ExamView } | null>(null);
  const groups = useQuery(() => rpc<Group[]>("my_groups"), []); const exams = useQuery(() => rpc<ExamView[]>("list_exams", { p_scope: "group", p_group: id, p_archived: false }), [id]);
  if (groups.loading && !groups.data) return <Loading />;
  const g = groups.data?.find((x) => x.id === id);
  if (!g) return <Empty title="Group not found" action={<LinkButton href="/groups">Back to groups</LinkButton>}>You can only open groups you belong to.</Empty>;
  return (
    <>
      <PageHeader title={g.name} subtitle={`${g.members.length} member${g.members.length === 1 ? "" : "s"}`} action={<div className="flex gap-2"><LinkButton href={`/leaderboard?group=${g.id}`}>Leaderboard</LinkButton><LinkButton href="/groups">All groups</LinkButton></div>} />
      <div className="mb-4"><Tabs value={tab} onChange={setTab} options={[{ value: "activity", label: "Activity" }, { value: "exams", label: `Exams${exams.data?.length ? ` · ${exams.data.length}` : ""}` }, { value: "members", label: "Members" }]} /></div>
      {tab === "activity" && <div className="rounded-lg border border-line bg-surface p-4"><p className="mb-2 text-xs text-mute">Milestones members chose to share with this group. Share yours from your profile.</p><MilestoneFeed fn="group_feed" args={{ p_group: id }} empty="When a member shares a milestone with this group, it appears here." /></div>}
      {tab === "exams" && (<>
        <div className="mb-3 flex justify-end"><Button onClick={() => setForm({})}>Share an exam with this group</Button></div>
        <ErrorNote message={exams.error} />
        {exams.loading && !exams.data ? <Loading /> : exams.data?.length === 0 ? <Empty title="No shared exams">Add an exam and choose this group to prepare together.</Empty> : <div className="grid gap-4 lg:grid-cols-2">{exams.data?.map((e) => <ExamCard key={e.id} exam={e} onChange={() => exams.reload(true)} onEdit={(x) => setForm({ exam: x })} />)}</div>}
        {form && <ExamForm exam={form.exam} defaults={{ visibility: "groups", groups: [id] }} onClose={() => setForm(null)} onSaved={() => exams.reload(true)} />}
      </>)}
      {tab === "members" && <ul className="divide-y divide-line rounded-lg border border-line bg-surface">{g.members.map((m) => <li key={m.user_id} className="flex items-center gap-3 p-3"><Avatar name={m.display_name} url={m.avatar_url} /><span className="flex-1 text-sm font-medium">{m.display_name}{m.user_id === profile.id ? " (you)" : ""}</span>{m.role === "owner" && <Badge tone="accent">Owner</Badge>}</li>)}</ul>}
    </>
  );
}
