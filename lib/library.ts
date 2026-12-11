"use client";
/**
 * The student's study library, all stored on the server (Supabase behind the Vercel app): flashcard decks, question banks, test attempts and the notes vault.
 * Reads are plain RLS-protected selects; every write is a validated RPC (see supabase/migrations/0013_library.sql).
 * PDFs and images live in the private "notes" Storage bucket under the student's own user-id folder.
 */
import { rpc } from "./hooks";
import { getSupabase } from "./supabase/client";
import type { DeckHeader, Question } from "./ndjson";
import type { Card } from "./srs";
import type { TopicRow } from "./targeting";

export type DeckSummary = { id: string; name: string; subject: string; header: DeckHeader; total: number; fresh: number; due: number };
export type StoredCard = Card & { uid: string; deck: string };
export type BankMeta = { id: string; name: string; subject: string; header: DeckHeader; count: number };
export type Attempt = { id: string; bank_id: string | null; bank_name: string; name: string; taken_on: string; duration_sec: number; score: number; max_score: number };
export type NoteMeta = { id: string; path: string; name: string; kind: "md" | "txt" | "pdf" | "img"; size: number; mtime: string | null; storage_path: string | null };

export const libraryChanged = () => window.dispatchEvent(new Event("library-changed"));
const PAGE = 1000;
type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
/** Reads every row of a query, 1000 at a time (the API's page size). */
async function readAll<T>(build: (from: number, to: number) => Page<T>, max = 120000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1); if (error) throw new Error(error.message);
    out.push(...(data ?? [])); if (!data || data.length < PAGE) break;
  }
  return out;
}
const chunks = <T,>(a: T[], n: number) => { const r: T[][] = []; for (let i = 0; i < a.length; i += n) r.push(a.slice(i, i + n)); return r; };

// ───────────── flashcards ─────────────
export const deckSummaries = () => rpc<DeckSummary[]>("deck_summary");
export const topicStats = () => rpc<TopicRow[]>("flash_topic_stats");

type CardRow = { id: string; deck_id: string; card_id: string; q: string; a: string; topic: string; chapter: string; image_q: string | null; image_a: string | null; interval: number; reps: number; ease: number | string; last_review: string | null };
const toCard = (r: CardRow): StoredCard => ({ uid: r.id, deck: r.deck_id, id: r.card_id, q: r.q, a: r.a, topic: r.topic, chapter: r.chapter, image_q: r.image_q, image_a: r.image_a, interval: r.interval, reps: r.reps, ease: Number(r.ease), last_review: r.last_review });
/** Cards to review now (everything due + some new), optionally limited to one deck and/or topic. */
export async function reviewCards(deck: string | null, topic: string | null): Promise<StoredCard[]> { return (await rpc<CardRow[]>("review_cards", { p_deck: deck, p_topic: topic })).map(toCard); }
export async function deckCards(deck: string): Promise<Card[]> {
  const rows = await readAll<CardRow>((a, b) => getSupabase().from("cards").select("id,deck_id,card_id,q,a,topic,chapter,image_q,image_a,interval,reps,ease,last_review").eq("deck_id", deck).order("card_id").range(a, b));
  return rows.map(toCard).map(({ uid: _u, deck: _d, ...c }) => c);
}
export const saveReview = (c: StoredCard) => rpc("save_card_review", { p_card: c.uid, p_interval: c.interval, p_reps: c.reps, p_ease: c.ease, p_last: c.last_review });

/** Imports (or merges into the deck with the same name) in batches; `onProgress(done,total)` after each batch. */
export async function importDeck(header: DeckHeader, cards: Card[], onProgress?: (d: number, t: number) => void): Promise<number> {
  let deck: string | null = null, n = 0;
  const slim = cards.map((c) => ({ id: c.id, q: c.q, a: c.a, topic: c.topic, chapter: c.chapter, image_q: c.image_q, image_a: c.image_a, interval: c.interval, reps: c.reps, ease: c.ease, last_review: c.last_review }));
  const parts = chunks(slim, 2500); if (!parts.length) parts.push([]);
  for (const part of parts) {
    const r: { deck_id: string; imported: number } = await rpc<{ deck_id: string; imported: number }>("import_deck", { p_name: header.name, p_subject: header.subject ?? "", p_header: headerForStore(header), p_cards: part, p_deck: deck }); deck = r.deck_id; n += r.imported; onProgress?.(n, cards.length);
  }
  libraryChanged(); return n;
}
const headerForStore = (h: DeckHeader) => { const { card: _c, ...rest } = h as DeckHeader & { card?: unknown }; return rest; };
export const removeDeck = async (id: string) => { await rpc("delete_deck", { p_deck: id }); libraryChanged(); };
export const createDeck = async (name: string, subject: string) => { const id = await rpc<string>("create_deck", { p_name: name, p_subject: subject }); libraryChanged(); return id; };
export const addCard = async (deck: string, q: string, a: string, topic: string, chapter: string) => { await rpc("add_card", { p_deck: deck, p_q: q, p_a: a, p_topic: topic, p_chapter: chapter }); libraryChanged(); };

// ───────────── question banks, attempts ─────────────
type BankRow = { id: string; name: string; subject: string; header: DeckHeader };
export async function listBanks(): Promise<BankMeta[]> {
  const sb = getSupabase(); const { data, error } = await sb.from("banks").select("id,name,subject,header").order("name"); if (error) throw new Error(error.message);
  const banks = (data ?? []) as BankRow[]; const counts = await Promise.all(banks.map(async (b) => { const r = await sb.from("questions").select("id", { count: "exact", head: true }).eq("bank_id", b.id); return r.count ?? 0; }));
  return banks.map((b, i) => ({ ...b, count: counts[i] }));
}
type QRow = { qid: string; q: string; type: Question["type"]; options: string[]; answer: unknown; topic: string; chapter: string; year: number | null; source: string; marks: number | string; neg: number | string; solution: string; difficulty: string };
export async function bankQuestions(bank: string): Promise<Question[]> {
  const rows = await readAll<QRow>((a, b) => getSupabase().from("questions").select("qid,q,type,options,answer,topic,chapter,year,source,marks,neg,solution,difficulty").eq("bank_id", bank).order("qid").range(a, b));
  return rows.map((r) => ({ id: r.qid, q: r.q, type: r.type, options: r.options, answer: r.answer as Question["answer"], topic: r.topic, chapter: r.chapter, year: r.year, source: r.source, marks: Number(r.marks), neg: Number(r.neg), solution: r.solution, difficulty: r.difficulty }));
}
export async function importBank(header: DeckHeader, qs: Question[], bank: string | null = null, onProgress?: (d: number, t: number) => void): Promise<{ bank: string; n: number }> {
  let id = bank, n = 0; const parts = chunks(qs, 1000); if (!parts.length) parts.push([]);
  for (const part of parts) {
    const r = await rpc<{ bank_id: string; imported: number }>("import_bank", { p_name: header.name, p_subject: header.subject ?? "", p_header: headerForStore(header), p_questions: part.map((q) => ({ ...q, id: q.id })), p_bank: id }); id = r.bank_id; n += r.imported; onProgress?.(n, qs.length);
  }
  libraryChanged(); return { bank: id!, n };
}
export const removeBank = async (id: string) => { await rpc("delete_bank", { p_bank: id }); libraryChanged(); };
export const saveAttempt = (bank: string, name: string, durationSec: number, items: { qid: string; topic: string; chapter: string; chosen: unknown; correct: boolean; marks: number; max: number }[]) => rpc<string>("save_attempt", { p_bank: bank, p_name: name, p_duration: durationSec, p_items: items });
export async function recentAttempts(limit = 8): Promise<Attempt[]> {
  const { data, error } = await getSupabase().from("test_attempts").select("id,bank_id,bank_name,name,taken_on,duration_sec,score,max_score").order("created_at", { ascending: false }).limit(limit); if (error) throw new Error(error.message);
  return (data ?? []).map((a) => ({ ...(a as Attempt), score: Number((a as Attempt).score), max_score: Number((a as Attempt).max_score) }));
}

// ───────────── notes vault ─────────────
const BUCKET = "notes";
export async function listNotes(): Promise<NoteMeta[]> {
  const rows = await readAll<NoteMeta>((a, b) => getSupabase().from("note_files").select("id,path,name,kind,size,mtime,storage_path").order("path").range(a, b), 7000);
  return rows.sort((x, y) => x.path.localeCompare(y.path, undefined, { numeric: true }));
}
export async function noteText(id: string): Promise<string> {
  const { data, error } = await getSupabase().from("note_files").select("text_content").eq("id", id).single(); if (error) throw new Error(error.message);
  return (data as { text_content: string | null }).text_content ?? "";
}
/** Searches names and contents on the server. */
export async function searchNotes(q: string): Promise<NoteMeta[]> {
  const term = q.replace(/[%_,()*\\"']/g, " ").trim(); if (!term) return [];
  const { data, error } = await getSupabase().from("note_files").select("id,path,name,kind,size,mtime,storage_path").or(`path.ilike.%${term}%,text_content.ilike.%${term}%`).limit(50); if (error) throw new Error(error.message);
  return (data ?? []) as NoteMeta[];
}
/** Short-lived private links to PDFs/images (valid for an hour). */
export async function signedUrls(paths: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const part of chunks(paths.filter(Boolean), 100)) {
    const { data, error } = await getSupabase().storage.from(BUCKET).createSignedUrls(part, 3600); if (error) throw new Error(error.message);
    for (const r of data ?? []) if (r.path && r.signedUrl) out[r.path] = r.signedUrl;
  }
  return out;
}

const SKIP_DIR = /(^|\/)(\.[^/]+|node_modules)(\/|$)/; const MAX_TEXT = 1_000_000, MAX_BIN = 25 * 1024 * 1024, MAX_FILES = 6000;
const kindOf = (n: string): NoteMeta["kind"] | null => (/\.(md|markdown)$/i.test(n) ? "md" : /\.txt$/i.test(n) ? "txt" : /\.pdf$/i.test(n) ? "pdf" : /\.(png|jpe?g|gif|webp)$/i.test(n) ? "img" : null);
const mime = (n: string) => (/\.pdf$/i.test(n) ? "application/pdf" : /\.png$/i.test(n) ? "image/png" : /\.gif$/i.test(n) ? "image/gif" : /\.webp$/i.test(n) ? "image/webp" : "image/jpeg");

/** Uploads a picked folder (or files) to the vault. Unchanged files (same size and date) are skipped, so re-picking the folder is a quick refresh. */
export async function uploadVault(files: File[], existing: NoteMeta[], onProgress?: (done: number, total: number) => void): Promise<{ added: number; unchanged: number; skipped: number }> {
  const have = new Map(existing.map((n) => [n.path, n])); let skipped = Math.max(0, files.length - MAX_FILES); let unchanged = 0;
  const todo: { f: File; path: string; kind: NoteMeta["kind"] }[] = [];
  for (const f of files.slice(0, MAX_FILES)) {
    const path = ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name).replace(/\\/g, "/").replace(/^\/+/, ""); const kind = kindOf(f.name);
    if (!kind || SKIP_DIR.test(path) || path.length > 400 || f.size > (kind === "md" || kind === "txt" ? MAX_TEXT : MAX_BIN)) { skipped++; continue; }
    const h = have.get(path); if (h && h.size === f.size && h.mtime && Math.abs(new Date(h.mtime).getTime() - f.lastModified) < 2000) { unchanged++; continue; }
    todo.push({ f, path, kind });
  }
  let done = 0; const total = todo.length; onProgress?.(0, total);
  const texts = todo.filter((t) => t.kind === "md" || t.kind === "txt"), bins = todo.filter((t) => t.kind === "pdf" || t.kind === "img");
  for (const part of chunks(texts, 100)) {
    const payload = await Promise.all(part.map(async (t) => ({ path: t.path, name: t.f.name, kind: t.kind, size: t.f.size, mtime: new Date(t.f.lastModified).toISOString(), text: await t.f.text() })));
    await rpc("upsert_notes", { p_files: payload }); done += part.length; onProgress?.(done, total);
  }
  for (const part of chunks(bins, 3)) {
    await Promise.all(part.map(async (t) => {
      const sp = await rpc<string>("register_note_file", { p_path: t.path, p_name: t.f.name, p_kind: t.kind, p_size: t.f.size, p_mtime: new Date(t.f.lastModified).toISOString() });
      const { error } = await getSupabase().storage.from(BUCKET).upload(sp, t.f, { contentType: mime(t.f.name), upsert: true }); if (error) { await rpc("delete_notes", { p_paths: [t.path] }); throw new Error(`${t.f.name}: ${error.message}`); }
    })); done += part.length; onProgress?.(done, total);
  }
  libraryChanged(); return { added: todo.length, unchanged, skipped };
}
export async function removeNotes(paths: string[] | null = null) {
  const objs = await rpc<string[]>("delete_notes", { p_paths: paths });
  for (const part of chunks(objs, 100)) await getSupabase().storage.from(BUCKET).remove(part);
  libraryChanged();
}
