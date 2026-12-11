"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RichText } from "@/components/Markdown";
import { useCelebrate } from "@/components/Celebration";
import { Badge, Bar, Button, Card, Empty, ErrorNote, Field, Loading, PageHeader, Tabs } from "@/components/ui";
import { downloadText } from "@/lib/download";
import { errMsg, useToast } from "@/lib/hooks";
import { addCard, createDeck, deckCards, importDeck, removeDeck, reviewCards, saveReview, type DeckSummary, type StoredCard } from "@/lib/library";
import { useDecks, useTopicStats } from "@/lib/libraryHooks";
import { parseDeckText, serializeDeck } from "@/lib/ndjson";
import { PremiumGate, useTimePlan } from "@/lib/plan";
import { buildQueue, isNew, review } from "@/lib/srs";
import { topicWeaknessMap } from "@/lib/targeting";

const imgOk = (s: string | null) => (s && /^(https:\/\/|data:image\/(png|jpeg|gif|webp);base64,)/i.test(s) ? s : null);
type Tab = "review" | "decks" | "create";

export default function FlashcardsPage() {
  const [tab, setTab] = useState<Tab>("review"); const { decks, loading, error } = useDecks();
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Flashcards" subtitle="Review what is due. Cards you miss come back sooner." action={<Tabs value={tab} onChange={setTab} options={[{ value: "review", label: "Review" }, { value: "decks", label: "Decks" }, { value: "create", label: "Make cards" }]} />} />
      {loading ? <Loading /> : error ? <ErrorNote message={error} /> : tab === "review" ? <Review decks={decks} goDecks={() => setTab("decks")} /> : tab === "decks" ? <Decks decks={decks} /> : (
        <PremiumGate feature="Custom flashcard maker" blurb="Write your own cards with formulas, group them into decks and export them as .ndjson that also opens in your StudyCard app."><Maker decks={decks} /></PremiumGate>)}
    </div>
  );
}

// ───────────── decks / import ─────────────
function Decks({ decks }: { decks: DeckSummary[] }) {
  const toast = useToast(); const input = useRef<HTMLInputElement>(null); const [busy, setBusy] = useState<string | null>(null); const [msgs, setMsgs] = useState<string[]>([]);
  async function onFiles(files: FileList | null) {
    if (!files?.length) return; const notes: string[] = [];
    for (const f of Array.from(files)) {
      try {
        const p = parseDeckText(await f.text(), f.name);
        if (p.kind !== "cards") { notes.push(`${f.name}: this is a question bank. Import it under Tests.`); continue; }
        const dup = decks.some((d) => d.name === p.header.name);
        const n = await importDeck(p.header, p.records, (d, t) => setBusy(`${f.name}: ${d} of ${t} cards`));
        notes.push(`${f.name}: ${n} cards ${dup ? "merged into" : "imported as"} “${p.header.name}”${p.warnings.length ? ` (${p.warnings.join("; ")})` : ""}`);
      } catch (e) { notes.push(`${f.name}: ${errMsg(e)}`); }
    }
    setMsgs(notes); setBusy(null); if (input.current) input.current.value = "";
  }
  async function exportDeck(d: DeckSummary) { try { downloadText(`${d.name}.ndjson`, serializeDeck(d.header, await deckCards(d.id))); } catch (e) { toast(errMsg(e), "err"); } }
  async function del(d: DeckSummary) { if (!confirm(`Delete “${d.name}” and its ${d.total} cards? Export it first if you want a copy.`)) return; try { await removeDeck(d.id); toast("Deck deleted"); } catch (e) { toast(errMsg(e), "err"); } }
  return (
    <div className="space-y-4">
      <Card title="Import decks" action={<><input ref={input} type="file" multiple accept=".ndjson,.jsonl,.json" className="hidden" onChange={(e) => onFiles(e.target.files)} /><Button busy={!!busy} onClick={() => input.current?.click()}>Choose files</Button></>}>
        <p className="text-sm text-mute">Add StudyCard <code>.ndjson</code> decks (your progress comes with them), plain <code>.json</code> lists, or files with question/answer or front/back fields. Formulas use LaTeX in <code>$…$</code>.</p>
        {busy && <p className="mt-3 text-sm text-mute">{busy}…</p>}
        {msgs.length > 0 && <ul className="mt-3 space-y-1 text-sm">{msgs.map((m, i) => <li key={i} className="rounded bg-sunk px-3 py-1.5">{m}</li>)}</ul>}
      </Card>
      {decks.length === 0 ? <Empty title="No decks yet">Add a .ndjson or .json file to get started.</Empty> : decks.map((d) => (
        <Card key={d.id}><div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="truncate font-medium">{d.name}</p><p className="mt-0.5 text-xs text-mute">{d.total} cards{d.subject ? ` · ${d.subject}` : ""}</p></div>
          <div className="flex items-center gap-2"><Badge tone={d.due ? "warn" : "neutral"}>{d.due} due</Badge><Badge>{d.fresh} new</Badge><Button variant="secondary" className="px-3 py-1.5" onClick={() => exportDeck(d)}>Export</Button><Button variant="ghost" className="px-3 py-1.5 text-bad" onClick={() => del(d)}>Delete</Button></div></div></Card>))}
    </div>
  );
}

// ───────────── review ─────────────
function Review({ decks, goDecks }: { decks: DeckSummary[]; goDecks: () => void }) {
  const tp = useTimePlan(); const toast = useToast(); const { celebrate } = useCelebrate(); const { topics: stats, cardTopics } = useTopicStats();
  const [deckId, setDeckId] = useState("all"); const [topic, setTopic] = useState(""); const [newLimit, setNewLimit] = useState(20); const [starting, setStarting] = useState(false);
  const [queue, setQueue] = useState<StoredCard[] | null>(null); const [pos, setPos] = useState(0); const [shown, setShown] = useState(false); const [stats2, setStats] = useState({ ok: 0, miss: 0, missed: new Set<string>() });
  const topicNames = useMemo(() => cardTopics.map((t) => t.topic).sort(), [cardTopics]);
  const scope = decks.filter((d) => deckId === "all" || d.id === deckId); const due = scope.reduce((a, d) => a + d.due, 0), fresh = scope.reduce((a, d) => a + d.fresh, 0);

  async function begin() {
    setStarting(true);
    try {
      const cards = await reviewCards(deckId === "all" ? null : deckId, topic || null); const weak = topicWeaknessMap(tp.effective, stats, new Date());
      const q = buildQueue(cards, new Date(), { newLimit, topicWeakness: weak }) as StoredCard[];
      setQueue(q); setPos(0); setShown(false); setStats({ ok: 0, miss: 0, missed: new Set() });
    } catch (e) { toast(errMsg(e), "err"); } finally { setStarting(false); }
  }
  const card = queue?.[pos];
  const answer = useCallback((correct: boolean) => {
    if (!queue || !card) return; const upd = { ...card, ...review(card, correct, new Date()) } as StoredCard;
    saveReview(upd).catch((e) => toast(`Could not save that answer: ${errMsg(e)}`, "err")); // saved in the background so the next card is instant
    setStats((s) => ({ ok: s.ok + (correct ? 1 : 0), miss: s.miss + (correct ? 0 : 1), missed: correct ? s.missed : new Set(s.missed).add(card.topic || "(general)") })); setPos((p) => p + 1); setShown(false);
  }, [queue, card, toast]);
  useEffect(() => {
    if (!queue || !card) return;
    const h = (e: KeyboardEvent) => { if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (!shown && (e.key === " " || e.key === "Enter")) { e.preventDefault(); setShown(true); } else if (shown && (e.key === "1" || e.key === "ArrowRight")) answer(true); else if (shown && (e.key === "2" || e.key === "ArrowLeft")) answer(false); };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  }, [queue, card, shown, answer]);
  const finished = !!queue && !card && queue.length > 0;
  useEffect(() => { if (finished) { celebrate("session"); window.dispatchEvent(new Event("library-changed")); } }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!decks.length) return <Empty title="No decks yet" action={<Button onClick={goDecks}>Add a deck</Button>}>Add your .ndjson or .json flashcards to begin.</Empty>;
  if (!queue || (queue.length === 0)) return (
    <Card title="Start a review">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Deck"><select className="field" value={deckId} onChange={(e) => { setDeckId(e.target.value); setQueue(null); }}><option value="all">All decks</option>{decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="Topic"><select className="field" value={topic} onChange={(e) => { setTopic(e.target.value); setQueue(null); }}><option value="">Everything</option>{topicNames.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="New cards today"><input className="field num" type="number" min={0} max={200} value={newLimit} onChange={(e) => setNewLimit(Math.max(0, Math.min(200, Number(e.target.value) || 0)))} /></Field>
      </div>
      <p className="mt-3 text-sm text-mute"><b className="text-ink">{due}</b> due · <b className="text-ink">{fresh}</b> new. Overdue and shaky cards come first, and topics your tests show as weak are pulled forward.</p>
      {queue && queue.length === 0 && <p className="mt-2 text-sm text-mute">Nothing to review for that choice right now.</p>}
      <div className="mt-4"><Button busy={starting} onClick={begin} disabled={due + fresh === 0}>{due + fresh === 0 ? "All caught up" : "Start"}</Button></div>
    </Card>);
  if (!card) return (
    <Card title="Session complete"><p className="text-lg font-semibold">{stats2.ok} right · {stats2.miss} missed</p>
      {stats2.missed.size > 0 && <p className="mt-2 text-sm text-mute">Worth another look: {[...stats2.missed].join(", ")}</p>}
      <div className="mt-4 flex gap-2"><Button onClick={() => setQueue(null)}>Done</Button><Button variant="secondary" onClick={begin}>Another round</Button></div></Card>);
  const qi = imgOk(card.image_q), ai = imgOk(card.image_a);
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-xs text-mute"><span className="num">{pos + 1}/{queue.length}</span><div className="flex-1"><Bar value={pos} max={queue.length} /></div><button className="hover:text-ink" onClick={() => setQueue(null)}>End</button></div>
      <Card>
        <div className="min-h-[9rem]"><div className="mb-2 flex gap-2">{card.topic && <Badge>{card.topic}</Badge>}{isNew(card) && <Badge tone="accent">new</Badge>}</div>
          <div className="text-lg leading-relaxed"><RichText text={card.q} />{qi && <img src={qi} alt="" className="mt-3 max-h-64 rounded" />}</div>
          {shown && <div className="mt-4 border-t border-line pt-4 text-lg leading-relaxed"><RichText text={card.a} />{ai && <img src={ai} alt="" className="mt-3 max-h-64 rounded" />}</div>}</div>
      </Card>
      {!shown ? <Button className="w-full py-3" onClick={() => setShown(true)}>Show answer <span className="ml-2 text-xs opacity-70">space</span></Button>
        : <div className="grid grid-cols-2 gap-3"><Button variant="secondary" className="py-3" onClick={() => answer(false)}>Missed <span className="text-xs opacity-60">2 / ←</span></Button><Button className="py-3" onClick={() => answer(true)}>Got it <span className="text-xs opacity-70">1 / →</span></Button></div>}
    </div>
  );
}

// ───────────── premium: card maker (bare bones) ─────────────
function Maker({ decks }: { decks: DeckSummary[] }) {
  const toast = useToast(); const [deckId, setDeckId] = useState(decks[0]?.id ?? "new"); const [name, setName] = useState(""); const [subject, setSubject] = useState("");
  const [q, setQ] = useState(""); const [a, setA] = useState(""); const [topic, setTopic] = useState(""); const [chapter, setChapter] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const deck = decks.find((d) => d.id === deckId);
  async function add() {
    setErr(null); if (!q.trim() || !a.trim()) return setErr("Both sides need some text");
    if (!deck && !name.trim()) return setErr("Name the new deck"); setBusy(true);
    try {
      const id = deck ? deck.id : await createDeck(name.trim(), subject.trim());
      await addCard(id, q.trim(), a.trim(), topic.trim(), chapter.trim()); setDeckId(id); setQ(""); setA(""); toast("Card added");
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }
  return (
    <Card title="Make a card">
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Deck"><select className="field" value={deck ? deckId : "new"} onChange={(e) => setDeckId(e.target.value)}>{decks.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}<option value="new">+ New deck</option></select></Field>
        {!deck ? <div className="grid grid-cols-2 gap-3"><Field label="New deck name"><input className="field" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field><Field label="Subject"><input className="field" value={subject} maxLength={40} onChange={(e) => setSubject(e.target.value)} /></Field></div> : null}
        <div className="grid grid-cols-2 gap-3 sm:col-span-2"><Field label="Topic"><input className="field" value={topic} maxLength={80} onChange={(e) => setTopic(e.target.value)} /></Field><Field label="Chapter (matches your planner)"><input className="field" value={chapter} maxLength={80} onChange={(e) => setChapter(e.target.value)} /></Field></div></div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label="Front (LaTeX in $…$)"><textarea className="field min-h-24" value={q} maxLength={6000} onChange={(e) => setQ(e.target.value)} /></Field><Field label="Back"><textarea className="field min-h-24" value={a} maxLength={6000} onChange={(e) => setA(e.target.value)} /></Field></div>
      {(q || a) && <div className="mt-3 grid gap-3 rounded-lg bg-sunk p-3 text-sm sm:grid-cols-2"><div><p className="mb-1 text-xs text-mute">Front</p><RichText text={q} /></div><div><p className="mb-1 text-xs text-mute">Back</p><RichText text={a} /></div></div>}
      <div className="mt-3"><ErrorNote message={err} /></div><div className="mt-3"><Button busy={busy} onClick={add}>Add card</Button></div>
    </Card>
  );
}
