"use client";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, Card, ErrorNote, Field } from "@/components/ui";
import { downloadText } from "@/lib/download";
import { errMsg, useToast } from "@/lib/hooks";
import type { useTimePlan } from "@/lib/plan";
import { DAYS, chLearn, chSpent, exportPlan, hasSt, newId, normalizePlan, parseDs, type Chapter, type Plan, type Subject, type Syllabus } from "@/lib/timeplan";

type TP = ReturnType<typeof useTimePlan>;
const num = (v: string, min: number, max: number, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };

export function PlanSetup({ tp }: { tp: TP }) {
  const toast = useToast(); const [draft, setDraft] = useState<Plan>(tp.plan); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const file = useRef<HTMLInputElement>(null); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setDraft(tp.plan); setDirty(false); }, [tp.plan, tp.version]);
  const mut = (fn: (p: Plan) => void) => { setDraft((d) => { const n = structuredClone(d); fn(n); return n; }); setDirty(true); };
  const save = async () => { setBusy(true); const ok = await tp.save(draft, "Plan saved"); setBusy(false); if (ok) setDirty(false); };

  async function onImport(f: File | undefined) {
    if (!f) return; setErr(null);
    try {
      if (f.size > 1_400_000) throw new Error("That file is larger than 1.4 MB, which is more than a plan needs");
      const raw = JSON.parse(await f.text()); if (!raw || typeof raw !== "object" || !Array.isArray(raw.syllabuses)) throw new Error("This does not look like a timeplan.json (no syllabuses)");
      const p = normalizePlan(raw); const n = p.syllabuses.reduce((a, s) => a + s.subjects.reduce((b, u) => b + u.chapters.length, 0), 0);
      if (!confirm(`Replace your current plan with “${f.name}” (${p.syllabuses.length} syllabus, ${n} chapters)? Time you tracked here stays.`)) return;
      if (await tp.save(p, "Plan imported")) setDirty(false);
    } catch (e) { setErr(errMsg(e)); } finally { if (file.current) file.current.value = ""; }
  }

  const eff = tp.effective; const spentOf = (id: string) => { for (const s of eff.syllabuses) for (const u of s.subjects) for (const c of u.chapters) if (c.id === id) return chSpent(c); return 0; };
  // Entries the Exams page added on top of the saved plan's own exam dates.
  const linkedOf = (id: string) => { const find = (p: Plan) => p.syllabuses.flatMap((s) => s.subjects).find((u) => u.id === id); return (find(eff)?.exams ?? []).slice(find(tp.plan)?.exams?.length ?? 0); };
  return (
    <div className="space-y-4">
      {dirty && <div className="sticky top-2 z-10 flex items-center justify-between gap-3 rounded-lg border border-accent/40 bg-surface px-4 py-2 shadow-md"><span className="text-sm">You have unsaved changes</span><div className="flex gap-2"><Button variant="secondary" onClick={() => { setDraft(tp.plan); setDirty(false); }}>Discard</Button><Button busy={busy} onClick={save}>Save plan</Button></div></div>}

      <Card title="Hours and daily rhythm">
        <p className="mb-3 text-sm text-mute">How many hours you can study each weekday. The planner fits your syllabus into these hours, and Sundays are used for practice and revision.</p>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">{DAYS.map((d) => <Field key={d} label={d.slice(0, 3).toUpperCase()}><input className="field num" type="number" min={0} max={16} step={0.5} value={draft.daily_hours[d] ?? 0} onChange={(e) => mut((p) => { p.daily_hours[d] = num(e.target.value, 0, 16); })} /></Field>)}</div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:max-w-sm"><Field label="Wake up"><input className="field" type="time" value={draft.day_config.sleep_end} onChange={(e) => mut((p) => { p.day_config.sleep_end = e.target.value || "07:00"; })} /></Field><Field label="Bedtime"><input className="field" type="time" value={draft.day_config.sleep_start} onChange={(e) => mut((p) => { p.day_config.sleep_start = e.target.value || "23:00"; })} /></Field></div>
        <h3 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-mute">Fixed commitments (school, coaching, meals…)</h3>
        <ul className="space-y-2">{draft.day_config.fixed_periods.map((fp, i) => (
          <li key={i} className="flex flex-wrap items-end gap-2 rounded-md bg-sunk p-2">
            <div className="min-w-32 flex-1"><Field label="Name"><input className="field" value={fp.name} maxLength={40} onChange={(e) => mut((p) => { p.day_config.fixed_periods[i].name = e.target.value; })} /></Field></div>
            <div className="w-28"><Field label="From"><input className="field" type="time" value={fp.start} onChange={(e) => mut((p) => { p.day_config.fixed_periods[i].start = e.target.value; })} /></Field></div>
            <div className="w-28"><Field label="To"><input className="field" type="time" value={fp.end} onChange={(e) => mut((p) => { p.day_config.fixed_periods[i].end = e.target.value; })} /></Field></div>
            <div className="flex gap-1 pb-1">{DAYS.map((d) => { const on = (fp.weekdays ?? [...DAYS]).includes(d); return <button key={d} type="button" aria-pressed={on} title={d} onClick={() => mut((p) => { const w = new Set(p.day_config.fixed_periods[i].weekdays ?? [...DAYS]); on ? w.delete(d) : w.add(d); p.day_config.fixed_periods[i].weekdays = DAYS.filter((x) => w.has(x)); })} className={`h-7 w-7 rounded-full text-[11px] font-medium ${on ? "bg-accent text-accent-ink" : "bg-surface text-mute"}`}>{d[0].toUpperCase()}</button>; })}</div>
            <Button variant="ghost" className="px-2 text-bad" aria-label="Remove" onClick={() => mut((p) => { p.day_config.fixed_periods.splice(i, 1); })}>✕</Button></li>))}</ul>
        <Button variant="secondary" className="mt-2" onClick={() => mut((p) => { p.day_config.fixed_periods.push({ id: newId("fp"), name: "School", start: "08:00", end: "15:00", weekdays: ["monday", "tuesday", "wednesday", "thursday", "friday"] }); })}>+ Add commitment</Button>
        <DateList label="Rest days (no study)" values={draft.no_study_days} onChange={(v) => mut((p) => { p.no_study_days = v; })} />
        <DateList label="Holidays (full-day practice)" values={draft.holidays} onChange={(v) => mut((p) => { p.holidays = v; })} />
      </Card>

      <Syllabi draft={draft} mut={mut} spentOf={spentOf} linkedOf={linkedOf} />

      <Card title="Import / export">
        <p className="text-sm text-mute">Your plan uses the same <code>timeplan.json</code> as the StudyCard desktop planner. Import it to bring everything over (syllabus, rules, scores, practice log). Export includes the time you tracked here.</p>
        <input ref={file} type="file" accept=".json,application/json" className="hidden" onChange={(e) => onImport(e.target.files?.[0])} />
        <div className="mt-3 flex flex-wrap gap-2"><Button variant="secondary" onClick={() => file.current?.click()}>Import timeplan.json</Button><Button variant="secondary" onClick={() => downloadText("timeplan.json", JSON.stringify(exportPlan(tp.plan, tp.tracked), null, 2), "application/json")}>Export timeplan.json</Button></div>
        <div className="mt-3"><ErrorNote message={err} /></div>
      </Card>
    </div>
  );
}

function DateList({ label, values, onChange }: { label: string; values: string[]; onChange: (v: string[]) => void }) {
  const [v, setV] = useState("");
  return (
    <div className="mt-5"><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-mute">{label}</h3>
      <div className="flex flex-wrap items-center gap-2">{[...values].sort().map((d) => <span key={d} className="inline-flex items-center gap-1 rounded-full bg-sunk px-2.5 py-1 text-xs">{d}<button className="text-mute hover:text-bad" aria-label={`Remove ${d}`} onClick={() => onChange(values.filter((x) => x !== d))}>✕</button></span>)}
        <input type="date" className="field w-40" value={v} onChange={(e) => setV(e.target.value)} aria-label={label} /><Button variant="secondary" className="px-3 py-1.5" disabled={!parseDs(v) || values.includes(v)} onClick={() => { onChange([...values, v]); setV(""); }}>Add</Button></div></div>
  );
}

function Syllabi({ draft, mut, spentOf, linkedOf }: { linkedOf: (id: string) => { name: string; date: string }[]; draft: Plan; mut: (fn: (p: Plan) => void) => void; spentOf: (id: string) => number }) {
  const [first, setFirst] = useState({ name: "My syllabus", subjects: "Physics, Chemistry, Mathematics" });
  if (!draft.syllabuses.length) return (
    <Card title="Your syllabus">
      <p className="mb-3 text-sm text-mute">Start with the subjects you study. You will add chapters and hours next, or import your timeplan.json below.</p>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Syllabus name"><input className="field" value={first.name} maxLength={60} onChange={(e) => setFirst({ ...first, name: e.target.value })} /></Field><Field label="Subjects (comma separated)"><input className="field" value={first.subjects} onChange={(e) => setFirst({ ...first, subjects: e.target.value })} /></Field></div>
      <Button className="mt-3" onClick={() => mut((p) => { const subs = first.subjects.split(",").map((s) => s.trim().slice(0, 40)).filter(Boolean).slice(0, 12); p.syllabuses.push({ id: newId("syl"), name: first.name.trim().slice(0, 60) || "My syllabus", subjects: subs.map((name) => ({ id: newId("sub"), name, chapters: [] })) }); })}>Create</Button>
    </Card>);
  return <>{draft.syllabuses.map((syl, si) => <SyllabusCard key={syl.id} syl={syl} si={si} mut={mut} spentOf={spentOf} linkedOf={linkedOf} />)}
    <Button variant="secondary" onClick={() => mut((p) => { p.syllabuses.push({ id: newId("syl"), name: "New syllabus", subjects: [] }); })}>+ Add another syllabus</Button></>;
}

function SyllabusCard({ syl, si, mut, spentOf, linkedOf }: { linkedOf: (id: string) => { name: string; date: string }[]; syl: Syllabus; si: number; mut: (fn: (p: Plan) => void) => void; spentOf: (id: string) => number }) {
  const [newSub, setNewSub] = useState(""); const total = syl.subjects.reduce((a, s) => a + (s.hours_daily_frac ?? 1 / Math.max(1, syl.subjects.length)), 0) || 1;
  return (
    <Card title={<input className="field -my-1 w-64 font-semibold" value={syl.name} maxLength={60} aria-label="Syllabus name" onChange={(e) => mut((p) => { p.syllabuses[si].name = e.target.value; })} />}
      action={<Button variant="ghost" className="px-2 text-bad" onClick={() => confirm(`Delete “${syl.name}” and all its chapters?`) && mut((p) => { p.syllabuses.splice(si, 1); })}>Delete</Button>}>
      <div className="space-y-5">{syl.subjects.map((sub, ui) => <SubjectBlock key={sub.id} sub={sub} si={si} ui={ui} share={((sub.hours_daily_frac ?? 1 / Math.max(1, syl.subjects.length)) / total) * 100} mut={mut} spentOf={spentOf} linked={linkedOf(sub.id)} />)}</div>
      <div className="mt-4 flex gap-2"><input className="field max-w-52" placeholder="New subject" value={newSub} maxLength={40} onChange={(e) => setNewSub(e.target.value)} /><Button variant="secondary" disabled={!newSub.trim() || syl.subjects.length >= 20} onClick={() => { mut((p) => { p.syllabuses[si].subjects.push({ id: newId("sub"), name: newSub.trim(), chapters: [] }); }); setNewSub(""); }}>Add subject</Button></div>
    </Card>
  );
}

function SubjectBlock({ sub, si, ui, share, mut, spentOf, linked }: { sub: Subject; linked: { name: string; date: string }[]; si: number; ui: number; share: number; mut: (fn: (p: Plan) => void) => void; spentOf: (id: string) => number }) {
  const [bulk, setBulk] = useState(""); const [open, setOpen] = useState(sub.chapters.length <= 15); const exam = sub.exams?.[0]?.date ?? "";
  const learn = sub.chapters.reduce((a, c) => a + chLearn(c), 0), spent = sub.chapters.reduce((a, c) => a + Math.min(spentOf(c.id), chLearn(c) || spentOf(c.id)), 0);
  const addBulk = () => {
    const rows = bulk.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 200).map((l) => { const [name, h, w] = l.split(/[,\t]/).map((x) => x.trim()); const hours = Number(h); const wt = Number(w); return { name: (name ?? "").slice(0, 80), hours: Number.isFinite(hours) && hours > 0 ? Math.min(hours, 500) : 5, w: Number.isFinite(wt) && wt >= 0 && w !== undefined && w !== "" ? wt : undefined }; }).filter((r) => r.name);
    if (!rows.length) return; mut((p) => { for (const r of rows) p.syllabuses[si].subjects[ui].chapters.push({ id: newId("ch"), name: r.name, hours_learn: r.hours, hours_spent: 0, status: "pending", ...(r.w !== undefined ? { weightage: r.w } : {}) }); }); setBulk("");
  };
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-40 flex-1"><Field label="Subject"><input className="field font-medium" value={sub.name} maxLength={40} onChange={(e) => mut((p) => { p.syllabuses[si].subjects[ui].name = e.target.value; })} /></Field></div>
        <div className="w-28"><Field label={`Daily share (${Math.round(share)}%)`}><input className="field num" type="number" min={0} max={100} step={5} value={Math.round(share)} onChange={(e) => mut((p) => { p.syllabuses[si].subjects[ui].hours_daily_frac = num(e.target.value, 0, 100) / 100; })} /></Field></div>
        <div className="w-40"><Field label="Exam date"><input className="field" type="date" value={exam} onChange={(e) => mut((p) => { const s = p.syllabuses[si].subjects[ui]; s.exams = e.target.value && parseDs(e.target.value) ? [{ name: "Exam", date: e.target.value }] : []; })} /></Field></div>
        <Button variant="ghost" className="px-2 text-bad" aria-label={`Delete ${sub.name}`} onClick={() => confirm(`Delete subject “${sub.name}”?`) && mut((p) => { p.syllabuses[si].subjects.splice(ui, 1); })}>✕</Button>
      </div>
      {linked.length > 0 && <p className="mt-2 text-xs text-mute">Also counted from <a href="/exams" className="text-accent underline">Exams</a>: {linked.map((e) => `${e.name} (${e.date})`).join(", ")}</p>}
      <button className="mt-2 text-xs text-accent" onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"} {sub.chapters.length} chapters · {Math.round(spent * 10) / 10}/{Math.round(learn * 10) / 10} h</button>
      {open && <div className="mt-2 overflow-x-auto"><table className="w-full min-w-[28rem] text-sm"><thead><tr className="text-left text-xs text-mute"><th className="py-1 font-medium">Chapter</th><th className="w-20 font-medium">Hours</th><th className="w-20 font-medium">Done</th><th className="w-24 font-medium">Status</th><th className="w-8" /></tr></thead>
        <tbody>{sub.chapters.map((c, ci) => <ChapterRow key={c.id} c={c} done={spentOf(c.id)} mut={(fn) => mut((p) => fn(p.syllabuses[si].subjects[ui].chapters, ci))} />)}</tbody></table></div>}
      <details className="mt-3"><summary className="cursor-pointer text-xs font-medium text-accent">Add chapters in bulk</summary>
        <textarea className="field mt-2 min-h-24 font-mono text-xs" placeholder={"Kinematics, 12\nLaws of Motion, 10, 8\n(name, hours to learn, optional exam weightage)"} value={bulk} onChange={(e) => setBulk(e.target.value)} /><Button variant="secondary" className="mt-2" disabled={!bulk.trim()} onClick={addBulk}>Add</Button></details>
    </div>
  );
}

function ChapterRow({ c, done, mut }: { c: Chapter; done: number; mut: (fn: (chs: Chapter[], i: number) => void) => void }) {
  const st = hasSt(c); const status = c.status ?? "pending";
  return (
    <tr className="border-t border-line">
      <td className="py-1 pr-2"><input className="field py-1" value={c.name} maxLength={80} aria-label="Chapter name" onChange={(e) => mut((chs, i) => { chs[i].name = e.target.value; })} /></td>
      <td className="pr-2">{st ? <span className="num text-mute" title="Sum of its subtopics">{chLearn(c)}</span> : <input className="field num py-1" type="number" min={0} max={500} step={0.5} value={c.hours_learn ?? 0} aria-label="Hours to learn" onChange={(e) => mut((chs, i) => { chs[i].hours_learn = num(e.target.value, 0, 500); })} />}</td>
      <td className="num pr-2 text-mute">{Math.round(done * 10) / 10}h</td>
      <td className="pr-2"><button className="w-full" onClick={() => mut((chs, i) => { chs[i].status = status === "done" ? "pending" : "done"; })}><Badge tone={status === "done" ? "good" : status === "learning" ? "accent" : "neutral"}>{status === "done" ? "done ✓" : status}</Badge></button></td>
      <td><button className="text-mute hover:text-bad" aria-label={`Delete ${c.name}`} onClick={() => mut((chs, i) => { chs.splice(i, 1); })}>✕</button></td>
    </tr>
  );
}
