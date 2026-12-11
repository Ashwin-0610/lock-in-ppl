"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Markdown, type MdEnv } from "@/components/Markdown";
import { Button, Card, Empty, Loading, PageHeader, cn } from "@/components/ui";
import { useToast, errMsg } from "@/lib/hooks";
import { listNotes, noteText, removeNotes, searchNotes, signedUrls, uploadVault, type NoteMeta as VaultFile } from "@/lib/library";
import { stripFrontmatter } from "@/lib/markdown";

type Node = { name: string; path: string; dir: boolean; children: Node[]; file?: VaultFile };
function buildTree(files: VaultFile[]): Node {
  const root: Node = { name: "", path: "", dir: true, children: [] };
  for (const f of files) {
    const parts = f.path.split("/"); let cur = root;
    parts.forEach((part, i) => {
      const last = i === parts.length - 1; let n = cur.children.find((c) => c.name === part && c.dir === !last);
      if (!n) { n = { name: part, path: parts.slice(0, i + 1).join("/"), dir: !last, children: [], file: last ? f : undefined }; cur.children.push(n); } cur = n;
    });
  }
  const sort = (n: Node) => { n.children.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true })); n.children.forEach(sort); }; sort(root); return root;
}
const base = (p: string) => p.split("/").pop()!.replace(/\.(md|markdown|txt)$/i, "").toLowerCase();

function Tree({ node, open, toggle, sel, pick, depth = 0 }: { node: Node; open: Set<string>; toggle: (p: string) => void; sel: string | null; pick: (f: VaultFile) => void; depth?: number }) {
  return (
    <ul>{node.children.filter((c) => c.dir || c.file!.kind !== "img").map((c) => (
      <li key={c.path}>
        {c.dir ? <button className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-sm hover:bg-sunk" style={{ paddingLeft: 6 + depth * 12 }} onClick={() => toggle(c.path)}><span className="w-3 text-mute">{open.has(c.path) ? "▾" : "▸"}</span><span className="truncate font-medium">{c.name}</span></button>
          : <button className={cn("flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-sm hover:bg-sunk", sel === c.path && "bg-accent/10 text-accent")} style={{ paddingLeft: 6 + depth * 12 + 16 }} onClick={() => pick(c.file!)}><span className="truncate">{c.name.replace(/\.(md|markdown)$/i, "")}</span>{c.file!.kind === "pdf" && <span className="rounded bg-sunk px-1 text-[10px] text-mute">PDF</span>}</button>}
        {c.dir && open.has(c.path) && <Tree node={c} open={open} toggle={toggle} sel={sel} pick={pick} depth={depth + 1} />}
      </li>))}</ul>
  );
}

export default function NotesPage() {
  const toast = useToast(); const [files, setFiles] = useState<VaultFile[] | null>(null); const [sel, setSel] = useState<VaultFile | null>(null); const [text, setText] = useState<string | null>(null); const [q, setQ] = useState(""); const [found, setFound] = useState<VaultFile[] | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set()); const [side, setSide] = useState(true); const [urls, setUrls] = useState<Record<string, string>>({}); const picker = useRef<HTMLInputElement>(null); const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => { try { const f = await listNotes(); setFiles(f); setOpen((o) => (o.size ? o : new Set(f.map((x) => x.path.split("/")[0]).filter((p, i, a) => a.indexOf(p) === i && f.some((x) => x.path.startsWith(p + "/")))))); } catch (e) { toast(errMsg(e), "err"); setFiles([]); } }, [toast]);
  useEffect(() => { load(); }, [load]);

  const tree = useMemo(() => buildTree(files ?? []), [files]);
  const notes = useMemo(() => { const m = new Map<string, VaultFile>(); for (const f of files ?? []) if (f.kind === "md" || f.kind === "txt") { const k = base(f.path); if (!m.has(k)) m.set(k, f); } return m; }, [files]);
  const images = useMemo(() => { const m = new Map<string, VaultFile>(); for (const f of files ?? []) if (f.kind === "img") { m.set(f.name.toLowerCase(), f); m.set(f.path.toLowerCase(), f); } return m; }, [files]);

  // Open a file: text comes from the server; PDFs and images get a private, short-lived link.
  useEffect(() => {
    let on = true; setText(null); if (!sel) return;
    if (sel.kind === "md" || sel.kind === "txt") {
      noteText(sel.id).then(async (t) => {
        if (!on) return; setText(t); const lower = t.toLowerCase();
        const need = [...new Set([...images.values()].filter((f) => f.storage_path && !urls[f.storage_path] && lower.includes(f.name.toLowerCase())).map((f) => f.storage_path!))];
        if (need.length) { const u = await signedUrls(need.slice(0, 60)); if (on) setUrls((c) => ({ ...c, ...u })); }
      }).catch((e) => on && toast(errMsg(e), "err"));
    } else if (sel.storage_path && !urls[sel.storage_path]) signedUrls([sel.storage_path]).then((u) => on && setUrls((c) => ({ ...c, ...u }))).catch((e) => on && toast(errMsg(e), "err"));
    return () => { on = false; };
  }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = q.trim(); if (!t) { setFound(null); return; } const h = setTimeout(() => searchNotes(t).then(setFound).catch(() => setFound([])), 300); return () => clearTimeout(h); }, [q]);

  const env: MdEnv = useMemo(() => ({
    imageUrl: (t) => { const key = decodeURIComponent(t).toLowerCase().replace(/^\.?\//, ""); const f = images.get(key) ?? images.get(key.split("/").pop()!); return f?.storage_path ? urls[f.storage_path] ?? null : null; },
    hasNote: (t) => notes.has(base(t.split("#")[0])),
    onOpenNote: (t) => { const f = notes.get(base(t.split("#")[0])) ?? (files ?? []).find((x) => x.kind === "pdf" && x.name.toLowerCase() === t.toLowerCase()); if (f) { setSel(f); window.scrollTo({ top: 0 }); } else toast(`No note called “${t}” in your vault`, "err"); },
  }), [images, notes, files, urls, toast]);

  async function onPick(list: FileList | null) {
    if (!list?.length) return; setBusy("Uploading…");
    try { const r = await uploadVault(Array.from(list), files ?? [], (d, t) => setBusy(`Uploading ${d} of ${t}…`)); toast(`${r.added} added${r.unchanged ? `, ${r.unchanged} already up to date` : ""}${r.skipped ? `, ${r.skipped} skipped (hidden, too large or not .md/.pdf/image)` : ""}`); await load(); } catch (e) { toast(errMsg(e), "err"); await load(); } finally { setBusy(null); if (picker.current) picker.current.value = ""; }
  }
  async function wipe() { if (!confirm("Remove all your notes from Lock in ppl? Your original files are not touched.")) return; try { await removeNotes(null); setSel(null); setUrls({}); await load(); } catch (e) { toast(errMsg(e), "err"); } }
  const toggle = (p: string) => setOpen((o) => { const n = new Set(o); n.has(p) ? n.delete(p) : n.add(p); return n; });
  const results = q.trim() ? found : null;

  if (files === null) return <Loading />;
  const input = <input ref={picker} type="file" className="hidden" multiple onChange={(e) => onPick(e.target.files)} {...({ webkitdirectory: "", directory: "" } as object)} />;
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Notes" subtitle="Your Obsidian vault and PDFs, with formulas, always with you." action={
        <div className="flex gap-2">{input}<Button busy={!!busy} onClick={() => picker.current?.click()}>{busy ?? (files.length ? "Add or refresh folder" : "Upload a folder")}</Button>{files.length > 0 && <Button variant="secondary" onClick={wipe}>Remove all</Button>}</div>} />
      {files.length === 0 ? <Empty title="No notes yet" action={<Button busy={!!busy} onClick={() => picker.current?.click()}>{busy ?? "Choose your vault folder"}</Button>}>Pick the folder that holds your notes. Markdown renders with LaTeX ($…$ and $$…$$), [[links]], tables and images, and PDFs open in place. Hidden folders such as .obsidian are skipped.</Empty> : (
        <div className="grid gap-4 md:grid-cols-[17rem_1fr]">
          <div className={cn("md:block", side ? "block" : "hidden")}>
            <Card className="md:sticky md:top-4 md:max-h-[calc(100vh-6rem)] md:overflow-y-auto"><input className="field mb-2" placeholder="Search notes…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search notes" />
              {results ? (results.length ? <ul>{results.map((f) => <li key={f.id}><button className="w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-sunk" onClick={() => { setSel(f); setSide(false); }}>{f.path}</button></li>)}</ul> : <p className="text-sm text-mute">No matches</p>)
                : <Tree node={tree} open={open} toggle={toggle} sel={sel?.path ?? null} pick={(f) => { setSel(f); setSide(false); }} />}</Card>
          </div>
          <div className={cn("min-w-0 md:block", side ? "hidden" : "block")}>
            <button className="mb-2 text-sm text-accent md:hidden" onClick={() => setSide(true)}>← All notes</button>
            {!sel ? <Card><p className="text-sm text-mute">{files.length} files. Choose a note on the left.</p></Card> : (
              <Card><p className="mb-3 truncate text-xs text-mute">{sel.path}</p>
                {sel.kind === "pdf" ? <PdfView f={sel} url={sel.storage_path ? urls[sel.storage_path] ?? null : null} /> : sel.kind === "img" ? (sel.storage_path && urls[sel.storage_path] ? <img src={urls[sel.storage_path]} alt={sel.name} className="max-w-full" /> : <Loading />)
                  : text === null ? <Loading /> : sel.kind === "txt" ? <pre className="whitespace-pre-wrap text-sm">{text}</pre> : <Markdown source={stripFrontmatter(text).body} env={env} />}</Card>)}
          </div>
        </div>)}
    </div>
  );
}
function PdfView({ f, url }: { f: VaultFile; url: string | null }) {
  if (!url) return <Loading />;
  return <div><iframe src={url} title={f.name} className="h-[75vh] w-full rounded border border-line" /><p className="mt-2 text-xs text-mute">PDF not showing on your phone? <a className="text-accent underline" href={url} target="_blank" rel="noopener noreferrer">Open it in a new tab</a>.</p></div>;
}
