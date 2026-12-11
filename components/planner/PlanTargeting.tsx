"use client";
import { useMemo, useState } from "react";
import { Badge, Bar, Button, Card, ErrorNote, Field } from "@/components/ui";
import { errMsg } from "@/lib/hooks";
import { useTopicStats } from "@/lib/libraryHooks";
import type { useTimePlan } from "@/lib/plan";
import { usePref } from "@/lib/prefs";
import { rankChapters } from "@/lib/targeting";
import { allChapters, newId, type Plan } from "@/lib/timeplan";

const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function PlanTargeting({ tp }: { tp: ReturnType<typeof useTimePlan> }) {
  const { topics: allTopics } = useTopicStats(); const [weakFirst, setWeakFirst] = usePref("plan-weak-first", true); const today = new Date();
  const { ranked, untested } = useMemo(() => rankChapters(tp.effective, today), [tp.effective]); // eslint-disable-line react-hooks/exhaustive-deps
  const topics = useMemo(() => allTopics.filter((t) => t.reviewed > 0).slice(0, 6), [allTopics]);
  return (
    <div className="space-y-4">
      <Card title="Study what matters most">
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={weakFirst} onChange={(e) => setWeakFirst(e.target.checked)} /><span><b>Plan weak chapters first.</b> <span className="text-mute">The auto-schedule picks chapters you score poorly on (tests, practice questions, flashcards) and that carry more exam weight before the rest of a subject.</span></span></label>
      </Card>
      <Card title="Weak spots (tests and past papers)">
        {ranked.length === 0 ? <p className="text-sm text-mute">No scores yet. Log a test or practice result below, or take a test in <b>Tests</b>. Chapters are ranked by <i>exam weight × how weak you are</i>, and older results count less.</p>
          : <ul className="space-y-3">{ranked.slice(0, 10).map((r) => (<li key={r.chapter_id}><div className="flex items-baseline justify-between gap-2 text-sm"><span className="min-w-0 truncate"><b>{r.name}</b> <span className="text-mute">{r.subject}</span></span><span className="num shrink-0 text-xs text-mute">{r.avg_pct}% · {r.tests} test{r.tests === 1 ? "" : "s"}{r.pq ? ` · ${r.pq} PYQ` : ""}</span></div><Bar value={r.impact * 100} max={Math.max(...ranked.map((x) => x.impact * 100), 1)} className="bg-warn" /></li>))}</ul>}
        {untested.length > 0 && ranked.length > 0 && <p className="mt-4 text-xs text-mute">Not tested yet: {untested.slice(0, 8).map((u) => u.name).join(", ")}{untested.length > 8 ? ` and ${untested.length - 8} more` : ""}</p>}
      </Card>
      {topics.length > 0 && <Card title="Flashcard topics you struggle with"><ul className="space-y-1.5">{topics.map((t) => <li key={t.topic} className="flex items-center justify-between gap-2 text-sm"><span className="truncate">{t.topic}</span><span className="flex shrink-0 items-center gap-2 text-xs text-mute">ease {t.avg_ease}<Badge tone={(t.weakness ?? 0) > 0.5 ? "warn" : "neutral"}>{Math.round((t.weakness ?? 0) * 100)}% shaky</Badge></span></li>)}</ul><p className="mt-2 text-xs text-mute">Name a card&rsquo;s <code>chapter</code> or <code>topic</code> the same as a plan chapter and it feeds that chapter&rsquo;s priority.</p></Card>}
      <ScoreForm tp={tp} />
    </div>
  );
}

function ScoreForm({ tp }: { tp: ReturnType<typeof useTimePlan> }) {
  const chapters = useMemo(() => allChapters(tp.plan), [tp.plan]); const [kind, setKind] = useState<"test" | "pyq">("test"); const [ch, setCh] = useState(""); const [name, setName] = useState(""); const [date, setDate] = useState(todayStr());
  const [score, setScore] = useState(""); const [max, setMax] = useState("100"); const [alone, setAlone] = useState("0"); const [notes, setNotes] = useState("0"); const [sol, setSol] = useState("0"); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const sel = chapters.find((c) => c.chapter.id === ch);
  async function save() {
    setErr(null); if (!sel) return setErr("Pick a chapter"); const n = structuredClone(tp.plan) as Plan;
    if (kind === "test") {
      const s = Number(score), m = Number(max); if (!(m > 0) || !Number.isFinite(s) || s < 0 || s > m) return setErr("Score must be between 0 and the maximum");
      n.score_log.push({ id: newId("sc"), date, name: name.trim().slice(0, 80) || "Test", scope: "chapter", syllabus_id: sel.syllabus.id, subject_id: sel.subject.id, subject_name: sel.subject.name, chapter_id: sel.chapter.id, chapter_name: sel.chapter.name, type: "chapter_test", score: s, max_score: m, pct: Math.round((1000 * s) / m) / 10 });
    } else {
      const a = Math.max(0, Math.floor(Number(alone) || 0)), b = Math.max(0, Math.floor(Number(notes) || 0)), c = Math.max(0, Math.floor(Number(sol) || 0)); if (a + b + c === 0 || a + b + c > 500) return setErr("Enter how many questions you did (1–500)");
      n.pq_log.push({ id: newId("pq"), date, chapter_id: sel.chapter.id, subject_id: sel.subject.id, syllabus_id: sel.syllabus.id, alone: a, notes: b, solution: c, source: name.trim().slice(0, 80) || undefined });
    }
    setBusy(true); try { if (await tp.save(n, "Saved. Your plan will weight this chapter accordingly.")) { setScore(""); setName(""); } } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }
  if (!chapters.length) return null;
  return (
    <Card title="Log a result" action={<div className="inline-flex rounded-md bg-sunk p-0.5 text-sm">{(["test", "pyq"] as const).map((k) => <button key={k} onClick={() => setKind(k)} className={`rounded px-3 py-1 ${kind === k ? "bg-surface shadow-sm" : "text-mute"}`}>{k === "test" ? "Test score" : "Practice (PYQ)"}</button>)}</div>}>
      <div className="grid gap-3 sm:grid-cols-3"><div className="sm:col-span-2"><Field label="Chapter"><select className="field" value={ch} onChange={(e) => setCh(e.target.value)}><option value="">Choose…</option>{chapters.map((c) => <option key={c.chapter.id} value={c.chapter.id}>{c.subject.name} › {c.chapter.name}</option>)}</select></Field></div><Field label="Date"><input className="field" type="date" max={todayStr()} value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
      {kind === "test" ? <div className="mt-3 grid gap-3 sm:grid-cols-3"><Field label="Test name"><input className="field" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Marks scored"><input className="field num" type="number" value={score} onChange={(e) => setScore(e.target.value)} /></Field><Field label="Out of"><input className="field num" type="number" min={1} value={max} onChange={(e) => setMax(e.target.value)} /></Field></div>
        : <div className="mt-3 grid gap-3 sm:grid-cols-4"><Field label="Source (optional)"><input className="field" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Solved alone"><input className="field num" type="number" min={0} value={alone} onChange={(e) => setAlone(e.target.value)} /></Field><Field label="With notes"><input className="field num" type="number" min={0} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field><Field label="Read solution"><input className="field num" type="number" min={0} value={sol} onChange={(e) => setSol(e.target.value)} /></Field></div>}
      <div className="mt-3"><ErrorNote message={err} /></div><div className="mt-3"><Button busy={busy} onClick={save}>Save</Button></div>
    </Card>
  );
}
