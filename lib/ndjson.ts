/**
 * Deck files. Flashcard decks use the StudyCard .ndjson layout: line 1 is a header {name, subject, latex, card: []},
 * every following line is one card {id, q, a, topic, chapter, image_q, image_a, interval, reps, ease, last_review}.
 * Question banks (tests / PYQs) use the same idea with question records. Plain .json (array, or {card:[…]}) is accepted too.
 * Everything here is defensive: files are untrusted input.
 */
import type { Card } from "./srs";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_RECORDS = 50000;
const TEXT_CAP = 6000;

export type DeckHeader = { name: string; subject: string; latex: boolean; kind: "cards" | "questions"; [k: string]: unknown };
export type QType = "mcq" | "multi" | "numeric";
export type Question = {
  id: string; q: string; type: QType; options: string[]; answer: number[] | number | string; topic: string; chapter: string; year: number | null; source: string;
  marks: number; neg: number; solution: string; difficulty: string;
};
export type Parsed =
  | { kind: "cards"; header: DeckHeader; records: Card[]; warnings: string[] }
  | { kind: "questions"; header: DeckHeader; records: Question[]; warnings: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, cap = TEXT_CAP) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").replace(/\r\n?/g, "\n").trim().slice(0, cap);
const tag = (v: unknown) => str(v, 80).replace(/\s+/g, " ");
const num = (v: unknown, d: number) => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN; return Number.isFinite(n) ? n : d; };
const first = (o: Record<string, unknown>, keys: string[]) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null && str(o[k]) !== "") return o[k]; return undefined; };
const rid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 10)}`;
const okDate = (s: unknown) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const safeImg = (v: unknown) => { const s = str(v, 500); return /^(https:\/\/|data:image\/(png|jpeg|gif|webp);base64,)/i.test(s) ? s : s ? s : null; };

function looksLikeHeader(o: Record<string, unknown>) {
  if ("card" in o || "cards" in o || "questions" in o) return true; // StudyCard header (card: [])
  return !("q" in o || "a" in o || "question" in o || "answer" in o || "front" in o || "back" in o || "options" in o || "stem" in o) && ("name" in o || "subject" in o);
}
function isQuestion(o: Record<string, unknown>) {
  return Array.isArray(o.options) || ["mcq", "multi", "numeric", "integer"].includes(str(o.type).toLowerCase());
}

export function normCard(o: Record<string, unknown>, seen: Set<string>): Card | null {
  const q = str(first(o, ["q", "question", "front", "prompt", "term"])), a = str(first(o, ["a", "answer", "back", "definition"]));
  if (!q || !a) return null;
  let id = str(o.id, 64); if (!id || seen.has(id)) id = rid("fc"); seen.add(id);
  return {
    id, q, a, topic: tag(o.topic ?? (Array.isArray(o.tags) ? o.tags[0] : o.tags)), chapter: tag(o.chapter),
    image_q: o.image_q ? safeImg(o.image_q) : null, image_a: o.image_a ? safeImg(o.image_a) : null,
    interval: Math.max(1, Math.floor(num(o.interval, 1))), reps: Math.max(0, Math.floor(num(o.reps, 0))), ease: Math.min(2.5, Math.max(1.3, num(o.ease, 2.5))), last_review: okDate(o.last_review),
  };
}

function letterToIdx(s: string) { const m = /^[A-Za-z]$/.exec(s.trim()); return m ? m[0].toUpperCase().charCodeAt(0) - 65 : -1; }
export function normQuestion(o: Record<string, unknown>, seen: Set<string>): Question | null {
  const q = str(first(o, ["q", "question", "stem", "prompt"])); if (!q) return null;
  let type = str(o.type).toLowerCase(); const options = (Array.isArray(o.options) ? o.options : []).map((x) => str(x, 1000)).filter(Boolean).slice(0, 10);
  if (type === "integer") type = "numeric"; if (!["mcq", "multi", "numeric"].includes(type)) type = options.length ? (Array.isArray(o.answer) && o.answer.length > 1 ? "multi" : "mcq") : "numeric";
  let answer: Question["answer"];
  if (type === "numeric") { const n = num(o.answer, NaN); if (!Number.isFinite(n)) return null; answer = n; }
  else {
    const raw = Array.isArray(o.answer) ? o.answer : [o.answer];
    const idx = raw.map((x) => typeof x === "number" ? x : (letterToIdx(str(x)) >= 0 && str(x).length === 1 ? letterToIdx(str(x)) : options.findIndex((op) => op.toLowerCase() === str(x).toLowerCase()))).filter((i) => Number.isInteger(i) && i >= 0 && i < options.length);
    if (!idx.length) return null; answer = [...new Set(idx)].sort((a, b) => a - b);
  }
  let id = str(o.id, 64); if (!id || seen.has(id)) id = rid("q"); seen.add(id);
  return { id, q, type: type as QType, options, answer, topic: tag(o.topic), chapter: tag(o.chapter), year: Number.isFinite(num(o.year, NaN)) ? Math.floor(num(o.year, 0)) : null, source: tag(o.source ?? o.exam),
    marks: num(o.marks, 4), neg: num(o.neg ?? o.negative, type === "numeric" ? 0 : -1), solution: str(o.solution), difficulty: tag(o.difficulty) };
}

/** Parse a .ndjson / .json file's text. Never throws on content problems: bad rows are skipped and reported in `warnings`. */
export function parseDeckText(text: string, filename: string): Parsed {
  const stem = filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Imported deck"; const warnings: string[] = [];
  if (text.length > MAX_FILE_BYTES) throw new Error("File is too large (max 25 MB)");
  text = text.replace(/^﻿/, "");
  let header: Record<string, unknown> = {}; let rows: unknown[] = [];
  const isNd = /\.ndjson$|\.jsonl$/i.test(filename) || (!/\.json$/i.test(filename) && text.trimStart().startsWith("{") && text.includes("\n{"));
  if (!isNd) {
    let j: unknown; try { j = JSON.parse(text); } catch { throw new Error("This is not valid JSON"); }
    if (Array.isArray(j)) rows = j; else if (isObj(j)) { header = j; const list = j.card ?? j.cards ?? j.questions ?? j.records; if (!Array.isArray(list)) throw new Error("No cards found: expected an array or a {card: [...]} object"); rows = list; } else throw new Error("Unsupported JSON layout");
  } else {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean); if (!lines.length) throw new Error("The file is empty");
    let bad = 0; const parsed: unknown[] = [];
    for (const [i, l] of lines.entries()) { try { parsed.push(JSON.parse(l)); } catch { bad++; if (bad <= 3) warnings.push(`Line ${i + 1} is not valid JSON and was skipped`); } }
    if (bad > 3) warnings.push(`${bad - 3} more invalid lines skipped`);
    if (parsed.length && isObj(parsed[0]) && looksLikeHeader(parsed[0] as Record<string, unknown>)) { header = parsed[0] as Record<string, unknown>; rows = parsed.slice(1); } else rows = parsed;
  }
  if (rows.length > MAX_RECORDS) { warnings.push(`Only the first ${MAX_RECORDS} records were read`); rows = rows.slice(0, MAX_RECORDS); }
  const objs = rows.filter(isObj); const asQuestions = header.kind === "questions" || (objs.length > 0 && objs.filter(isQuestion).length > objs.length / 2);
  const base: DeckHeader = { ...header, name: str(header.name, 80) || stem, subject: tag(header.subject), latex: header.latex !== false, kind: asQuestions ? "questions" : "cards" };
  delete (base as Record<string, unknown>).card; delete (base as Record<string, unknown>).cards; delete (base as Record<string, unknown>).questions; delete (base as Record<string, unknown>).records;
  const seen = new Set<string>(); let skipped = 0;
  if (asQuestions) {
    const records = objs.map((o) => normQuestion(o, seen)).filter((x): x is Question => { if (!x) skipped++; return !!x; });
    if (skipped) warnings.push(`${skipped} question(s) skipped (missing text, or no valid answer)`); if (!records.length) throw new Error("No valid questions found");
    return { kind: "questions", header: base, records, warnings };
  }
  const records = objs.map((o) => normCard(o, seen)).filter((x): x is Card => { if (!x) skipped++; return !!x; });
  if (rows.length !== objs.length) skipped += rows.length - objs.length;
  if (skipped) warnings.push(`${skipped} row(s) skipped (need both a question and an answer)`); if (!records.length) throw new Error("No valid cards found");
  return { kind: "cards", header: base, records, warnings };
}

/** StudyCard-compatible .ndjson: header line (with `card: []`), then one record per line. */
export function serializeDeck(header: DeckHeader, records: (Card | Question)[]): string {
  const h: Record<string, unknown> = { ...header }; delete h.kind; h.latex = true; h[header.kind === "questions" ? "questions" : "card"] = [];
  if (header.kind === "questions") h.kind = "questions";
  return [JSON.stringify(h), ...records.map((r) => JSON.stringify(r))].join("\n") + "\n";
}
