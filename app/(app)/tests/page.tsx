"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCelebrate } from "@/components/Celebration";
import { RichText } from "@/components/Markdown";
import { Badge, Bar, Button, Card, Empty, ErrorNote, Field, Loading, PageHeader, cn } from "@/components/ui";
import { downloadText } from "@/lib/download";
import { errMsg, useToast } from "@/lib/hooks";
import { bankQuestions, importBank, listBanks, recentAttempts, removeBank, saveAttempt, type Attempt, type BankMeta } from "@/lib/library";
import { parseDeckText, serializeDeck, type Question } from "@/lib/ndjson";
import { PremiumGate, useTimePlan } from "@/lib/plan";
import { isAttempted, pickQuestions, scoreTest, toScoreEntries, type Response, type Result } from "@/lib/testing";
import { newId } from "@/lib/timeplan";

const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
type Run = { name: string; bank: BankMeta; qs: Question[]; minutes: number; startedAt: number };

export default function TestsPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Tests & PYQs" subtitle="Build timed tests from your own question banks. Marked JEE-style, and results feed your planner's targets." />
      <PremiumGate feature="Custom test and PYQ maker" blurb="Import question banks (.ndjson with options and answers), build timed tests by topic or year, get marked with negative marking, and have weak chapters pulled forward in your plan."><Tests /></PremiumGate>
    </div>
  );
}

function Tests() {
  const [run, setRun] = useState<Run | null>(null); const [done, setDone] = useState<{ run: Run; res: Result; responses: Record<string, Response> } | null>(null);
  if (run) return <Runner run={run} onFinish={(res, responses) => { setDone({ run, res, responses }); setRun(null); }} />;
  if (done) return <Results d={done} onClose={() => setDone(null)} />;
  return <Home start={setRun} />;
}

// ───────────── banks + builder ─────────────
function Home({ start }: { start: (r: Run) => void }) {
  const toast = useToast(); const input = useRef<HTMLInputElement>(null); const [banks, setBanks] = useState<BankMeta[] | null>(null); const [attempts, setAttempts] = useState<Attempt[]>([]); const [msgs, setMsgs] = useState<string[]>([]);
  const [bankId, setBankId] = useState(""); const [pool, setPool] = useState<Question[]>([]); const [topics, setTopics] = useState<string[]>([]); const [count, setCount] = useState(30); const [minutes, setMinutes] = useState(60); const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => { try { const b = await listBanks(); setBanks(b); setAttempts(await recentAttempts(8)); setBankId((cur) => cur || b[0]?.id || ""); } catch (e) { setErr(errMsg(e)); setBanks([]); } }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { let on = true; setTopics([]); if (bankId) bankQuestions(bankId).then((q) => on && setPool(q)).catch(() => on && setPool([])); else setPool([]); return () => { on = false; }; }, [bankId]);
  const allTopics = useMemo(() => [...new Set(pool.map((q) => q.topic || "(general)"))].sort(), [pool]); const matching = pickQuestions(pool, { topics, count: 100000 }).length;

  async function onFiles(files: FileList | null) {
    if (!files?.length) return; const notes: string[] = [];
    for (const f of Array.from(files)) {
      try { const p = parseDeckText(await f.text(), f.name); if (p.kind !== "questions") { notes.push(`${f.name}: these are flashcards. Import them under Flashcards.`); continue; }
        const r = await importBank(p.header, p.records, null, (d, t) => setMsgs([`${f.name}: ${d} of ${t} questions…`])); notes.push(`${f.name}: ${r.n} questions imported${p.warnings.length ? ` (${p.warnings.join("; ")})` : ""}`); }
      catch (e) { notes.push(`${f.name}: ${errMsg(e)}`); }
    }
    setMsgs(notes); if (input.current) input.current.value = ""; load();
  }
  async function go() {
    setErr(null); const bank = banks?.find((b) => b.id === bankId); const qs = pickQuestions(pool, { topics, count }); if (!bank || !qs.length) return setErr("No questions match. Pick a bank or topics with questions in them.");
    start({ name: `${bank.name}${topics.length === 1 ? ` · ${topics[0]}` : ""}`, bank, qs, minutes, startedAt: Date.now() });
  }
  if (banks === null) return <Loading />;
  return (
    <div className="space-y-4">
      <Card title="Question banks" action={<><input ref={input} type="file" multiple accept=".ndjson,.jsonl,.json" className="hidden" onChange={(e) => onFiles(e.target.files)} /><Button onClick={() => input.current?.click()}>Import…</Button></>}>
        <p className="text-sm text-mute">A bank is an <code>.ndjson</code> file: a header line, then one question per line, e.g. <code>{`{"q":"…","options":["…","…","…","…"],"answer":"B","topic":"Kinematics","year":2019,"marks":4}`}</code>. Types: <code>mcq</code>, <code>multi</code> (several answers) and <code>numeric</code>. Add <code>solution</code> to show worked answers.</p>
        {msgs.length > 0 && <ul className="mt-3 space-y-1 text-sm">{msgs.map((m, i) => <li key={i} className="rounded bg-sunk px-3 py-1.5">{m}</li>)}</ul>}
        {banks.length > 0 && <ul className="mt-3 divide-y divide-line">{banks.map((b) => <li key={b.id} className="flex items-center justify-between gap-2 py-2 text-sm"><span className="truncate"><b>{b.name}</b> <span className="text-mute">{b.count} questions</span></span><span className="flex gap-1"><Button variant="ghost" className="px-2 py-1 text-xs" onClick={async () => downloadText(`${b.name}.ndjson`, serializeDeck(b.header, await bankQuestions(b.id)))}>Export</Button><Button variant="ghost" className="px-2 py-1 text-xs text-bad" onClick={async () => { if (confirm(`Delete “${b.name}” and its ${b.count} questions?`)) { await removeBank(b.id); if (bankId === b.id) setBankId(""); toast("Bank deleted"); load(); } }}>Delete</Button></span></li>)}</ul>}
      </Card>
      {banks.length === 0 ? <Empty title="No question banks yet">Import a bank to build your first test.</Empty> : <>
        <Card title="Build a test">
          <div className="grid gap-3 sm:grid-cols-3"><Field label="Bank"><select className="field" value={bankId} onChange={(e) => setBankId(e.target.value)}>{banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
            <Field label="Questions"><input className="field num" type="number" min={1} max={300} value={count} onChange={(e) => setCount(Math.max(1, Math.min(300, Number(e.target.value) || 1)))} /></Field>
            <Field label="Minutes (0 = untimed)"><input className="field num" type="number" min={0} max={600} value={minutes} onChange={(e) => setMinutes(Math.max(0, Math.min(600, Number(e.target.value) || 0)))} /></Field></div>
          <p className="mb-1 mt-3 text-xs font-medium text-mute">Topics {topics.length ? `(${topics.length} selected)` : "(all)"}</p>
          <div className="flex flex-wrap gap-1.5">{allTopics.map((t) => { const on = topics.includes(t); return <button key={t} onClick={() => setTopics(on ? topics.filter((x) => x !== t) : [...topics, t])} className={cn("rounded-full border px-2.5 py-1 text-xs", on ? "border-accent bg-accent/10 text-accent" : "border-line text-mute hover:text-ink")}>{t}</button>; })}</div>
          <p className="mt-3 text-xs text-mute">{matching} matching questions → {Math.min(count, matching)} in this test.</p><div className="mt-2"><ErrorNote message={err} /></div><div className="mt-3"><Button onClick={go}>Start test</Button></div>
        </Card>
        <AddQuestion bankId={bankId} bank={banks.find((b) => b.id === bankId)} onAdded={() => { load(); bankQuestions(bankId).then(setPool).catch(() => {}); }} /></>}
      {attempts.length > 0 && <Card title="Recent attempts"><ul className="divide-y divide-line">{attempts.map((a) => <li key={a.id} className="flex items-center justify-between gap-2 py-2 text-sm"><span className="min-w-0 truncate">{a.name} <span className="text-mute">{a.taken_on}</span></span><Badge tone={a.score / (a.max_score || 1) >= 0.6 ? "good" : "warn"}>{a.score}/{a.max_score}</Badge></li>)}</ul></Card>}
    </div>
  );
}

function AddQuestion({ bankId, bank, onAdded }: { bankId: string; bank?: BankMeta; onAdded: () => void }) {
  const toast = useToast(); const [f, setF] = useState({ q: "", o: ["", "", "", ""], ans: "A", topic: "", chapter: "", year: "", marks: "4", solution: "" }); const [err, setErr] = useState<string | null>(null);
  async function add() {
    setErr(null); const options = f.o.map((x) => x.trim()).filter(Boolean); if (!f.q.trim()) return setErr("Write the question"); if (options.length < 2) return setErr("Add at least two options");
    const idx = f.ans.charCodeAt(0) - 65; if (idx < 0 || idx >= options.length) return setErr("The correct option must be one of your options");
    const year = Number(f.year); const q: Question = { id: `q_${crypto.randomUUID().slice(0, 8)}`, q: f.q.trim().slice(0, 6000), type: "mcq", options, answer: [idx], topic: f.topic.trim().slice(0, 80), chapter: f.chapter.trim().slice(0, 80), year: Number.isFinite(year) && f.year ? year : null, source: "", marks: Number(f.marks) || 4, neg: -1, solution: f.solution.trim().slice(0, 6000), difficulty: "" };
    try { if (!bank) return; await importBank(bank.header, [q], bankId); toast("Question added"); setF({ ...f, q: "", o: ["", "", "", ""], solution: "" }); onAdded(); } catch (e) { setErr(errMsg(e)); }
  }
  return (
    <details className="rounded-lg border border-line bg-surface p-4"><summary className="cursor-pointer text-sm font-semibold">Add a question to this bank</summary>
      <div className="mt-3 space-y-3"><Field label="Question (LaTeX in $…$)"><textarea className="field min-h-20" value={f.q} maxLength={6000} onChange={(e) => setF({ ...f, q: e.target.value })} /></Field>
        <div className="grid gap-2 sm:grid-cols-2">{f.o.map((x, i) => <Field key={i} label={`Option ${String.fromCharCode(65 + i)}`}><input className="field" value={x} maxLength={1000} onChange={(e) => setF({ ...f, o: f.o.map((y, j) => (j === i ? e.target.value : y)) })} /></Field>)}</div>
        <div className="grid gap-2 sm:grid-cols-5"><Field label="Correct"><select className="field" value={f.ans} onChange={(e) => setF({ ...f, ans: e.target.value })}>{["A", "B", "C", "D"].map((x) => <option key={x}>{x}</option>)}</select></Field><Field label="Topic"><input className="field" value={f.topic} maxLength={80} onChange={(e) => setF({ ...f, topic: e.target.value })} /></Field><Field label="Chapter"><input className="field" value={f.chapter} maxLength={80} onChange={(e) => setF({ ...f, chapter: e.target.value })} /></Field><Field label="Year"><input className="field num" value={f.year} onChange={(e) => setF({ ...f, year: e.target.value })} /></Field><Field label="Marks"><input className="field num" value={f.marks} onChange={(e) => setF({ ...f, marks: e.target.value })} /></Field></div>
        <Field label="Solution (optional)"><textarea className="field min-h-16" value={f.solution} maxLength={6000} onChange={(e) => setF({ ...f, solution: e.target.value })} /></Field>
        <ErrorNote message={err} /><Button onClick={add}>Add question</Button></div></details>
  );
}

// ───────────── runner ─────────────
function Runner({ run, onFinish }: { run: Run; onFinish: (r: Result, responses: Record<string, Response>) => void }) {
  const [i, setI] = useState(0); const [resp, setResp] = useState<Record<string, Response>>({}); const [left, setLeft] = useState(run.minutes > 0 ? run.minutes * 60 : null); const fin = useRef(false);
  const toast = useToast(); const { celebrate } = useCelebrate();
  const submit = useCallback(async () => {
    if (fin.current) return; fin.current = true; const res = scoreTest(run.qs, resp);
    try { await saveAttempt(run.bank.id, run.name, Math.round((Date.now() - run.startedAt) / 1000), res.items.map(({ qid, topic, chapter, chosen, correct, marks, max }) => ({ qid, topic, chapter, chosen, correct, marks, max }))); celebrate("session"); }
    catch (e) { toast(`Your result is shown below but could not be saved: ${errMsg(e)}`, "err"); }
    onFinish(res, resp);
  }, [run, resp, onFinish, toast, celebrate]);
  useEffect(() => { if (run.minutes <= 0) return; const t = setInterval(() => { const l = Math.max(0, run.minutes * 60 - Math.floor((Date.now() - run.startedAt) / 1000)); setLeft(l); if (l === 0) submit(); }, 1000); return () => clearInterval(t); }, [run, submit]);
  const q = run.qs[i]; const set = (r: Response) => setResp((s) => ({ ...s, [q.id]: r })); const cur = resp[q.id] ?? null;
  const toggle = (k: number) => { if (q.type === "multi") { const a = Array.isArray(cur) ? cur : []; set(a.includes(k) ? a.filter((x) => x !== k) : [...a, k]); } else set([k]); };
  const answered = Object.values(resp as Record<string, Response>).filter(isAttempted).length;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-sm"><span className="text-mute">{run.name}</span>{left !== null && <span className={cn("num font-semibold", left < 300 && "text-bad")}>{String(Math.floor(left / 60)).padStart(2, "0")}:{String(left % 60).padStart(2, "0")}</span>}</div>
      <div className="flex flex-wrap gap-1.5">{run.qs.map((x, k) => <button key={x.id} onClick={() => setI(k)} aria-label={`Question ${k + 1}`} className={cn("h-8 w-8 rounded text-xs font-medium", k === i ? "bg-accent text-accent-ink" : isAttempted(resp[x.id] ?? null) ? "bg-good/20 text-good" : "bg-sunk text-mute")}>{k + 1}</button>)}</div>
      <Card>
        <div className="mb-2 flex gap-2"><Badge>{q.type === "numeric" ? "Numeric" : q.type === "multi" ? "One or more correct" : "Single correct"}</Badge><Badge>+{q.marks}{q.neg ? ` / ${q.neg}` : ""}</Badge>{q.year && <Badge>{q.source ? `${q.source} ` : ""}{q.year}</Badge>}</div>
        <div className="text-base leading-relaxed"><RichText text={q.q} /></div>
        {q.type === "numeric" ? <input className="field num mt-4 max-w-48" inputMode="decimal" placeholder="Your answer" value={typeof cur === "number" ? String(cur) : ""} onChange={(e) => set(e.target.value.trim() === "" || !Number.isFinite(Number(e.target.value)) ? null : Number(e.target.value))} aria-label="Numeric answer" />
          : <ul className="mt-4 space-y-2">{q.options.map((o, k) => { const on = Array.isArray(cur) && cur.includes(k); return <li key={k}><button onClick={() => toggle(k)} className={cn("flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left text-sm", on ? "border-accent bg-accent/10" : "border-line hover:bg-sunk")}><span className="font-semibold">{String.fromCharCode(65 + k)}</span><RichText text={o} /></button></li>; })}</ul>}
      </Card>
      <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex gap-2"><Button variant="secondary" disabled={i === 0} onClick={() => setI(i - 1)}>Previous</Button><Button variant="secondary" disabled={i === run.qs.length - 1} onClick={() => setI(i + 1)}>Next</Button><Button variant="ghost" onClick={() => set(null)}>Clear</Button></div>
        <Button onClick={() => { if (answered === run.qs.length || confirm(`${run.qs.length - answered} question(s) unanswered. Submit now?`)) submit(); }}>Submit test</Button></div>
    </div>
  );
}

// ───────────── results ─────────────
function Results({ d, onClose }: { d: { run: Run; res: Result; responses: Record<string, Response> }; onClose: () => void }) {
  const tp = useTimePlan(); const toast = useToast(); const { res, run } = d; const [saved, setSaved] = useState(false); const [show, setShow] = useState(false);
  async function toPlan() {
    const { entries, unmatched } = toScoreEntries(tp.plan, run.qs, res, run.name, todayStr(), () => newId("sc"));
    if (!entries.length) return toast("No questions matched a chapter in your plan. Give questions a chapter (or topic) with the same name as your plan chapters.", "err");
    const n = structuredClone(tp.plan); n.score_log.push(...entries); if (await tp.save(n, `Added ${entries.length} chapter score${entries.length === 1 ? "" : "s"} to your plan${unmatched ? ` (${unmatched} question(s) had no matching chapter)` : ""}`)) setSaved(true);
  }
  return (
    <div className="space-y-4">
      <Card title="Result"><p className="num font-display text-4xl font-semibold">{res.score}<span className="text-lg text-mute"> / {res.max}</span></p><p className="mt-1 text-sm text-mute">{res.correct} correct · {res.wrong} wrong · {res.skipped} skipped</p>
        <div className="mt-4 flex flex-wrap gap-2"><Button disabled={saved || tp.loading} onClick={toPlan}>{saved ? "Added to your plan" : "Use for my targets"}</Button><Button variant="secondary" onClick={() => setShow(!show)}>{show ? "Hide" : "Review"} answers</Button><Button variant="secondary" onClick={onClose}>Back</Button></div></Card>
      <Card title="By topic"><ul className="space-y-3">{res.byTopic.map((t) => <li key={t.topic}><div className="flex justify-between text-sm"><span>{t.topic}</span><span className="num text-mute">{t.correct}/{t.n} · {t.score}/{t.max}</span></div><Bar value={Math.max(0, t.score)} max={t.max || 1} className={t.score / (t.max || 1) < 0.5 ? "bg-warn" : undefined} /></li>)}</ul></Card>
      {show && run.qs.map((q, k) => { const it = res.items[k]; return (
        <Card key={q.id}><div className="mb-2 flex items-center gap-2"><Badge tone={it.correct ? "good" : it.attempted ? "warn" : "neutral"}>{it.correct ? "Correct" : it.attempted ? "Wrong" : "Skipped"}</Badge><span className="text-xs text-mute">Q{k + 1} · {q.topic || "(general)"} · {it.marks > 0 ? "+" : ""}{it.marks}</span></div>
          <div className="text-sm"><RichText text={q.q} /></div>
          <p className="mt-2 text-sm"><span className="text-mute">Answer: </span>{q.type === "numeric" ? String(q.answer) : (q.answer as number[]).map((x) => String.fromCharCode(65 + x)).join(", ")}{it.attempted && !it.correct && <span className="text-mute"> · you chose {q.type === "numeric" ? String(it.chosen) : (it.chosen as number[]).map((x) => String.fromCharCode(65 + x)).join(", ")}</span>}</p>
          {q.solution && <div className="mt-2 rounded-lg bg-sunk p-3 text-sm"><RichText text={q.solution} /></div>}</Card>); })}
    </div>
  );
}
