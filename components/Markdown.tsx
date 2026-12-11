"use client";
import { Fragment, type ReactNode } from "react";
import { TeX } from "@/components/TeX";
import { parseInline, parseMarkdown, safeHref, type Block, type Inline } from "@/lib/markdown";
import { cn } from "@/components/ui";

export type MdEnv = {
  /** Turn an embed/image target ("pic.png") into a URL we are allowed to show (a blob: URL from the vault), or null. */
  imageUrl?: (target: string) => string | null;
  /** [[wikilink]] / relative .md link clicked. */
  onOpenNote?: (target: string) => void;
  /** Does a [[wikilink]] point at a note we have? (renders unresolved ones in a muted style) */
  hasNote?: (target: string) => boolean;
};

export function Inlines({ nodes, env }: { nodes: Inline[]; env?: MdEnv }): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text": return <Fragment key={i}>{n.v}</Fragment>;
      case "br": return <br key={i} />;
      case "code": return <code key={i} className="rounded bg-sunk px-1 py-0.5 font-mono text-[0.9em]">{n.v}</code>;
      case "math": return <TeX key={i} tex={n.v} display={n.display} />;
      case "b": return <strong key={i}><Inlines nodes={n.c} env={env} /></strong>;
      case "i": return <em key={i}><Inlines nodes={n.c} env={env} /></em>;
      case "s": return <s key={i}><Inlines nodes={n.c} env={env} /></s>;
      case "mark": return <mark key={i} className="rounded bg-warn/25 px-0.5 text-ink"><Inlines nodes={n.c} env={env} /></mark>;
      case "wiki": { const ok = env?.hasNote?.(n.target) ?? true; return <button key={i} type="button" onClick={() => env?.onOpenNote?.(n.target)} className={cn("underline decoration-dotted underline-offset-2", ok ? "text-accent" : "text-mute")}>{n.label}</button>; }
      case "embed": { const u = env?.imageUrl?.(n.target); return u ? <img key={i} src={u} alt={n.target} className="my-2 max-h-[28rem] max-w-full rounded" /> : <button key={i} type="button" onClick={() => env?.onOpenNote?.(n.target)} className="rounded bg-sunk px-1.5 text-xs text-accent">↪ {n.target}</button>; }
      case "img": { const u = env?.imageUrl?.(n.src) ?? (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(n.src) ? n.src : null); return u ? <img key={i} src={u} alt={n.alt} className="my-2 max-h-[28rem] max-w-full rounded" /> : <span key={i} className="text-xs text-mute">[image: {n.alt || n.src}]</span>; }
      case "a": {
        const href = safeHref(n.href); if (!href) return <Fragment key={i}><Inlines nodes={n.c} env={env} /></Fragment>;
        if (/^https?:|^mailto:/i.test(href)) return <a key={i} href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline">{<Inlines nodes={n.c} env={env} />}</a>;
        if (href.startsWith("#")) return <span key={i} className="text-accent"><Inlines nodes={n.c} env={env} /></span>;
        return <button key={i} type="button" onClick={() => env?.onOpenNote?.(decodeURIComponent(href))} className="text-accent underline"><Inlines nodes={n.c} env={env} /></button>;
      }
    }
  });
}

const CALLOUT: Record<string, string> = { note: "border-accent/40 bg-accent/5", info: "border-accent/40 bg-accent/5", tip: "border-good/40 bg-good/5", success: "border-good/40 bg-good/5", warning: "border-warn/40 bg-warn/5", caution: "border-warn/40 bg-warn/5", danger: "border-bad/40 bg-bad/5", error: "border-bad/40 bg-bad/5", important: "border-bad/40 bg-bad/5" };
const HEAD = ["", "text-2xl font-semibold mt-6 mb-3", "text-xl font-semibold mt-5 mb-2", "text-lg font-semibold mt-4 mb-2", "text-base font-semibold mt-3 mb-1", "text-sm font-semibold mt-3 mb-1", "text-sm font-medium mt-3 mb-1"];

export function Blocks({ blocks, env }: { blocks: Block[]; env?: MdEnv }): ReactNode {
  return blocks.map((b, i) => {
    switch (b.t) {
      case "h": { const Tag = `h${Math.min(6, b.level)}` as "h1"; return <Tag key={i} className={cn("font-display", HEAD[b.level])}><Inlines nodes={b.c} env={env} /></Tag>; }
      case "p": return <p key={i} className="my-2 leading-relaxed"><Inlines nodes={b.c} env={env} /></p>;
      case "hr": return <hr key={i} className="my-4 border-line" />;
      case "math": return <div key={i} className="my-3"><TeX tex={b.v} display /></div>;
      case "code": return <pre key={i} className="my-3 overflow-x-auto rounded-lg border border-line bg-sunk p-3 text-[13px] leading-snug"><code>{b.v}</code></pre>;
      case "quote": return b.callout
        ? <div key={i} className={cn("my-3 rounded-lg border-l-4 p-3", CALLOUT[b.callout.kind] ?? "border-line bg-sunk")}><p className="mb-1 text-sm font-semibold"><Inlines nodes={b.callout.title} env={env} /></p><Blocks blocks={b.c} env={env} /></div>
        : <blockquote key={i} className="my-3 border-l-4 border-line pl-4 text-mute"><Blocks blocks={b.c} env={env} /></blockquote>;
      case "list": { const Tag = b.ordered ? "ol" : "ul"; return <Tag key={i} className={cn("my-2 space-y-1 pl-6", b.ordered ? "list-decimal" : "list-disc")}>{b.items.map((it, j) => <li key={j} className={it.task !== null ? "list-none -ml-5" : undefined}>{it.task !== null && <input type="checkbox" checked={it.task} readOnly aria-label={it.task ? "done" : "not done"} className="mr-2 align-middle" />}<span className="[&>p]:my-0 inline-block align-top"><Blocks blocks={it.c} env={env} /></span></li>)}</Tag>; }
      case "table": return (
        <div key={i} className="my-3 overflow-x-auto"><table className="min-w-full border-collapse text-sm">
          <thead><tr>{b.head.map((c, j) => <th key={j} style={{ textAlign: b.align[j] ?? undefined }} className="border border-line bg-sunk px-3 py-1.5 font-semibold"><Inlines nodes={c} env={env} /></th>)}</tr></thead>
          <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} style={{ textAlign: b.align[k] ?? undefined }} className="border border-line px-3 py-1.5"><Inlines nodes={c} env={env} /></td>)}</tr>)}</tbody></table></div>);
    }
  });
}

export function Markdown({ source, env, className }: { source: string; env?: MdEnv; className?: string }) {
  return <div className={cn("min-w-0 break-words", className)}><Blocks blocks={parseMarkdown(source)} env={env} /></div>;
}
/** Short text with inline formatting and math (flashcard sides, question stems, options). */
export function RichText({ text, className }: { text: string; className?: string }) {
  return <span className={cn("break-words", className)}><Inlines nodes={parseInline(text)} /></span>;
}
