"use client";
import { useState } from "react";
import { Avatar, Badge, Bar, Button, Card, ErrorNote, Field, Modal, cn } from "@/components/ui";
import { BadgeMark } from "@/components/BadgeMark";
import { errMsg, rpc, useQuery, useToast } from "@/lib/hooks";
import { formatDuration } from "@/lib/time";
import { normalizePlan } from "@/lib/timeplan";
import type { ExamView, Group } from "@/lib/types";

const p2 = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export const countdown = (d: number) => (d > 1 ? `${d} days` : d === 1 ? "Tomorrow" : d === 0 ? "Today" : "Passed");
const VIS = { private: "Only me", friends: "Friends", groups: "Selected groups" } as const;

/** Create / edit an exam. Visibility: only me, my friends, or specific groups I belong to. */
export function ExamForm({ exam, defaults, onClose, onSaved }: { exam?: ExamView; defaults?: { visibility?: "groups"; groups?: string[] }; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const groups = useQuery(() => rpc<Group[]>("my_groups"), []);
  // Suggest planner subject names, so the exam links up with the Planner. Free text still works.
  const planDoc = useQuery(() => rpc<{ doc: unknown } | null>("my_time_plan"), []);
  const subjects = [...new Set(normalizePlan(planDoc.data?.doc).syllabuses.flatMap((s) => s.subjects.map((u) => u.name)))];
  const [name, setName] = useState(exam?.name ?? ""); const [subject, setSubject] = useState(exam?.subject ?? ""); const [at, setAt] = useState(exam ? toLocalInput(exam.exam_at) : "");
  const [desc, setDesc] = useState(exam?.description ?? ""); const [vis, setVis] = useState<"private" | "friends" | "groups">(exam?.visibility ?? defaults?.visibility ?? "private");
  const [sel, setSel] = useState<string[]>(exam?.groups?.map((g) => g.id) ?? defaults?.groups ?? []); const [th, setTh] = useState(exam?.target_hours ? String(exam.target_hours) : ""); const [dm, setDm] = useState(exam?.daily_target_minutes ? String(exam.daily_target_minutes) : "");
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    if (vis === "groups" && sel.length === 0) return setError("Choose at least one group to share with");
    const args = { p_name: name, p_subject: subject, p_exam_at: new Date(at).toISOString(), p_description: desc, p_visibility: vis, p_groups: vis === "groups" ? sel : [], p_target_hours: th ? Number(th) : null, p_daily_minutes: dm ? Number(dm) : null };
    setBusy(true);
    try { if (exam) await rpc("update_exam", { p_id: exam.id, ...args }); else await rpc("create_exam", args); toast(exam ? "Exam updated" : "Exam added"); onSaved(); onClose(); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }
  return (
    <Modal title={exam ? "Edit exam" : "New exam"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Exam name"><input className="field" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Physics mock paper" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Subject"><input className="field" list="planner-subjects" required maxLength={40} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Physics" /><datalist id="planner-subjects">{subjects.map((n) => <option key={n} value={n} />)}</datalist></Field>
          <Field label="Date and time"><input className="field" type="datetime-local" required value={at} onChange={(e) => setAt(e.target.value)} /></Field>
        </div>
        <Field label="Description (optional)"><textarea className="field min-h-[64px]" maxLength={500} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Syllabus, venue, notes…" /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Study target (hours, private)"><input className="field num" type="number" min={1} max={2000} value={th} onChange={(e) => setTh(e.target.value)} /></Field>
          <Field label="Daily target (minutes, private)"><input className="field num" type="number" min={5} max={1440} value={dm} onChange={(e) => setDm(e.target.value)} /></Field>
        </div>
        <Field label="Who can see this exam?" hint="Sharing shows only the name, subject, date and description — never your sessions, targets or progress."><select className="field" value={vis} onChange={(e) => setVis(e.target.value as typeof vis)}><option value="private">Only me</option><option value="friends">My friends</option><option value="groups">Selected groups</option></select></Field>
        {vis === "groups" && (
          <fieldset><legend className="mb-1 text-xs font-medium text-mute">Groups (all members can see it)</legend>
            {(groups.data ?? []).length === 0 ? <p className="text-sm text-mute">You are not in any group yet.</p> : (groups.data ?? []).map((g) => <label key={g.id} className="flex items-center gap-2 py-1 text-sm"><input type="checkbox" checked={sel.includes(g.id)} onChange={(e) => setSel(e.target.checked ? [...sel, g.id] : sel.filter((x) => x !== g.id))} />{g.name}</label>)}
          </fieldset>)}
        <ErrorNote message={error} />
        <div className="flex gap-2"><Button type="submit" busy={busy}>{exam ? "Save changes" : "Add exam"}</Button><Button variant="ghost" onClick={onClose}>Cancel</Button></div>
      </form>
    </Modal>
  );
}

/** One exam: countdown, details, checklist and (depending on who you are) owner controls or your own preparation settings. */
export function ExamCard({ exam: e, onChange, onEdit }: { exam: ExamView; onChange: () => void; onEdit?: (e: ExamView) => void }) {
  const toast = useToast(); const [confirm, setConfirm] = useState(false); const [item, setItem] = useState(""); const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState<number | null>(null); const [goal, setGoal] = useState(e.my?.goal_text ?? ""); const [gh, setGh] = useState(e.my?.goal_hours ? String(e.my.goal_hours) : ""); const [mp, setMp] = useState(e.my?.progress ?? 0);
  const run = async (fn: () => Promise<unknown>, ok?: string) => { setBusy(true); try { await fn(); if (ok) toast(ok); onChange(); } catch (err) { toast(errMsg(err), "err"); } finally { setBusy(false); } };
  const when = new Date(e.exam_at).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const urgent = e.days_left <= 3 && e.days_left >= 0; const past = e.days_left < 0;
  const studied = (e.studied_seconds ?? 0) / 3600;

  return (
    <Card className={cn(past && "opacity-70")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="font-display text-lg font-semibold">{e.name}</h3>
          <p className="text-sm text-mute">{e.subject} · {when}</p>
          {!e.is_owner && <p className="mt-1 flex items-center text-xs text-mute"><Avatar name={e.owner.display_name} url={e.owner.avatar_url} size={18} /><span className="ml-1.5">{e.owner.display_name}</span><BadgeMark icon={e.owner.badge_icon} /></p>}</div>
        <div className={cn("rounded-md px-3 py-1.5 text-center", urgent ? "bg-warn/15 text-warn" : past ? "bg-sunk text-mute" : "bg-accent/10 text-accent")}>
          <p className="num text-xl font-semibold leading-tight">{e.days_left > 1 ? e.days_left : countdown(e.days_left)}</p>{e.days_left > 1 && <p className="text-[11px]">days left</p>}</div>
      </div>
      {e.description && <p className="mt-2 text-sm">{e.description}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-1.5"><Badge>{VIS[e.visibility]}</Badge>{e.is_owner && e.groups?.map((g) => <Badge key={g.id} tone="accent">{g.name}</Badge>)}{e.archived && <Badge tone="warn">Archived</Badge>}</div>

      {e.is_owner && (
        <div className="mt-4 space-y-3 rounded-md bg-sunk p-3">
          <div><div className="mb-1 flex justify-between text-xs text-mute"><span>Preparation progress</span><span className="num">{prog ?? e.prep_progress ?? 0}%</span></div>
            <input type="range" min={0} max={100} step={5} value={prog ?? e.prep_progress ?? 0} onChange={(x) => setProg(Number(x.target.value))} aria-label="Preparation progress" className="w-full accent-[rgb(var(--accent))]"
              onPointerUp={() => prog !== null && run(async () => { await rpc("set_exam_progress", { p_id: e.id, p_progress: prog }); setProg(null); })} onKeyUp={() => prog !== null && run(async () => { await rpc("set_exam_progress", { p_id: e.id, p_progress: prog }); setProg(null); })} /></div>
          {(e.target_hours || e.daily_target_minutes) && <div className="text-xs text-mute">
            {e.target_hours ? <><div className="mb-1 flex justify-between"><span>Study target ({e.subject} since you added this exam)</span><span className="num">{studied.toFixed(1)} / {e.target_hours} h</span></div><Bar value={Math.min(studied, e.target_hours)} max={e.target_hours} /></> : null}
            {e.daily_target_minutes ? <p className="mt-1.5">Daily target: {formatDuration(e.daily_target_minutes * 60)}</p> : null}</div>}
        </div>)}

      {e.checklist.length > 0 || e.is_owner ? (
        <div className="mt-4"><h4 className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-mute">Preparation checklist</h4>
          <ul className="space-y-1">{e.checklist.map((c) => (
            <li key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.done} onChange={(x) => run(() => rpc("toggle_exam_checklist", { p_item: c.id, p_done: x.target.checked }))} aria-label={c.text} />
              <span className={cn("flex-1", c.done && "text-mute line-through")}>{c.text}</span>{e.visibility !== "private" && <span className="num text-xs text-mute">{c.done_count} done</span>}
              {e.is_owner && <button aria-label={`Delete ${c.text}`} onClick={() => run(() => rpc("delete_exam_checklist_item", { p_item: c.id }))} className="text-xs text-mute hover:text-bad">✕</button>}</li>))}</ul>
          {e.is_owner && <form onSubmit={(x) => { x.preventDefault(); if (item.trim()) run(async () => { await rpc("add_exam_checklist_item", { p_exam: e.id, p_text: item }); setItem(""); }); }} className="mt-2 flex gap-2"><input className="field" maxLength={120} value={item} onChange={(x) => setItem(x.target.value)} placeholder="Add a checklist item" aria-label="New checklist item" /><Button type="submit" variant="secondary" busy={busy}>Add</Button></form>}
        </div>) : null}

      {e.visibility !== "private" && <p className="mt-3 text-xs text-mute">{e.preparing_count > 0 ? <>Preparing: {e.preparing.join(", ")}{e.preparing_count > e.preparing.length ? ` +${e.preparing_count - e.preparing.length}` : ""}</> : "Nobody has joined the preparation yet."}</p>}

      {!e.is_owner && e.my && (
        <div className="mt-4 rounded-md bg-sunk p-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-medium">{e.my.preparing ? "You are preparing for this exam" : "Are you preparing for this exam?"}</p>
            <Button variant={e.my.preparing ? "secondary" : "primary"} busy={busy} className="px-3 py-1.5 text-xs" onClick={() => run(() => rpc("set_exam_participation", { p_exam: e.id, p_preparing: !e.my!.preparing, p_goal_text: goal, p_goal_hours: gh ? Number(gh) : null, p_progress: mp }), e.my!.preparing ? "Marked as not preparing" : "You are preparing")}>{e.my.preparing ? "Not preparing" : "I'm preparing"}</Button></div>
          {e.my.preparing && (
            <form className="mt-3 space-y-2" onSubmit={(x) => { x.preventDefault(); run(() => rpc("set_exam_participation", { p_exam: e.id, p_preparing: true, p_goal_text: goal, p_goal_hours: gh ? Number(gh) : null, p_progress: mp }), "Goals saved"); }}>
              <p className="text-xs text-mute">Your goals are private — only you can see them.</p>
              <div className="grid gap-2 sm:grid-cols-3"><div className="sm:col-span-2"><input className="field" maxLength={200} value={goal} onChange={(x) => setGoal(x.target.value)} placeholder="My goal (e.g. finish 3 past papers)" aria-label="My goal" /></div><input className="field num" type="number" min={1} max={2000} value={gh} onChange={(x) => setGh(x.target.value)} placeholder="Hours" aria-label="Goal hours" /></div>
              <div><div className="mb-1 flex justify-between text-xs text-mute"><span>My progress</span><span className="num">{mp}%</span></div><input type="range" min={0} max={100} step={5} value={mp} onChange={(x) => setMp(Number(x.target.value))} aria-label="My progress" className="w-full accent-[rgb(var(--accent))]" /></div>
              <Button type="submit" variant="secondary" busy={busy} className="px-3 py-1.5 text-xs">Save my goals</Button>
            </form>)}
        </div>)}

      {e.is_owner && onEdit && (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
          <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => onEdit(e)}>Edit / share</Button>
          <Button variant="secondary" className="px-3 py-1.5 text-xs" busy={busy} onClick={() => run(() => rpc("archive_exam", { p_id: e.id, p_archived: !e.archived }), e.archived ? "Exam restored" : "Exam archived")}>{e.archived ? "Restore" : "Archive"}</Button>
          {confirm ? <><Button variant="danger" className="px-3 py-1.5 text-xs" busy={busy} onClick={() => run(() => rpc("delete_exam", { p_id: e.id }), "Exam deleted")}>Yes, delete</Button><Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={() => setConfirm(false)}>Keep</Button></> : <Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={() => setConfirm(true)}>Delete</Button>}
        </div>)}
    </Card>
  );
}
