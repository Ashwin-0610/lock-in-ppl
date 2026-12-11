/**
 * A small, safe Markdown parser (Obsidian flavoured) that returns a plain AST — no HTML strings, so nothing here can inject markup.
 * Supports: headings, paragraphs, bullet/numbered/task lists (nested), blockquotes + callouts, fenced code, tables, rules, bold/italic/
 * strike/highlight, links, images, [[wikilinks]], ![[embeds]], `code`, and LaTeX math ($…$, $$…$$, \(…\), \[…\]).
 */
export type Inline =
  | { t: "text"; v: string } | { t: "code"; v: string } | { t: "math"; v: string; display: boolean } | { t: "br" }
  | { t: "b" | "i" | "s" | "mark"; c: Inline[] } | { t: "a"; href: string; c: Inline[] }
  | { t: "wiki"; target: string; label: string } | { t: "embed"; target: string } | { t: "img"; src: string; alt: string };
export type Block =
  | { t: "h"; level: number; c: Inline[] } | { t: "p"; c: Inline[] } | { t: "hr" } | { t: "code"; lang: string; v: string } | { t: "math"; v: string }
  | { t: "list"; ordered: boolean; items: { task: boolean | null; c: Block[] }[] }
  | { t: "quote"; c: Block[]; callout?: { kind: string; title: Inline[] } }
  | { t: "table"; head: Inline[][]; rows: Inline[][][]; align: ("left" | "center" | "right" | null)[] };

export function stripFrontmatter(src: string): { body: string; meta: Record<string, string> } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(src); if (!m) return { body: src, meta: {} };
  const meta: Record<string, string> = {}; for (const l of m[1].split(/\r?\n/)) { const k = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(l); if (k) meta[k[1]] = k[2]; }
  return { body: src.slice(m[0].length), meta };
}

export const safeHref = (h: string) => { const t = h.trim(); return /^(https?:|mailto:|#)/i.test(t) || (!/^[a-z][a-z0-9+.-]*:/i.test(t) && !t.startsWith("//")) ? t : ""; };

const isMathOpen = (s: string, i: number) => s[i] === "$" && s[i + 1] !== "$" && s[i + 1] !== undefined && !/\s/.test(s[i + 1]);
function findMathClose(s: string, from: number): number {
  for (let j = from; j < s.length; j++) {
    if (s[j] === "\\") { j++; continue; } if (s[j] === "\n") return -1;
    if (s[j] === "$" && !/\s/.test(s[j - 1] ?? " ") && !/\d/.test(s[j + 1] ?? "")) return j;
  }
  return -1;
}

export function parseInline(s: string): Inline[] {
  const out: Inline[] = []; let buf = ""; let i = 0;
  const flush = () => { if (buf) { out.push({ t: "text", v: buf }); buf = ""; } };
  const delim = (open: string, t: "b" | "i" | "s" | "mark") => {
    const j = s.indexOf(open, i + open.length); if (j <= i + open.length || /\s/.test(s[i + open.length]) || /\s/.test(s[j - 1])) return false;
    flush(); out.push({ t, c: parseInline(s.slice(i + open.length, j)) }); i = j + open.length; return true;
  };
  while (i < s.length) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length) {
      if (s[i + 1] === "(") { const j = s.indexOf("\\)", i + 2); if (j > 0) { flush(); out.push({ t: "math", v: s.slice(i + 2, j).trim(), display: false }); i = j + 2; continue; } }
      if (s[i + 1] === "[") { const j = s.indexOf("\\]", i + 2); if (j > 0) { flush(); out.push({ t: "math", v: s.slice(i + 2, j).trim(), display: true }); i = j + 2; continue; } }
      if ("\\`*_{}[]()#+-.!$|~=<>".includes(s[i + 1])) { buf += s[i + 1]; i += 2; continue; } buf += ch; i++; continue;
    }
    if (ch === "`") { let n = 1; while (s[i + n] === "`") n++; const fence = "`".repeat(n); const j = s.indexOf(fence, i + n); if (j > 0) { flush(); out.push({ t: "code", v: s.slice(i + n, j).replace(/^ | $/g, "") }); i = j + n; continue; } buf += fence; i += n; continue; }
    if (ch === "$" && s[i + 1] === "$") { const j = s.indexOf("$$", i + 2); if (j > 0) { flush(); out.push({ t: "math", v: s.slice(i + 2, j).trim(), display: true }); i = j + 2; continue; } }
    if (isMathOpen(s, i)) { const j = findMathClose(s, i + 1); if (j > 0) { flush(); out.push({ t: "math", v: s.slice(i + 1, j), display: false }); i = j + 1; continue; } }
    if (ch === "!" && s[i + 1] === "[" && s[i + 2] === "[") { const j = s.indexOf("]]", i + 3); if (j > 0) { flush(); out.push({ t: "embed", target: s.slice(i + 3, j).split("|")[0].trim() }); i = j + 2; continue; } }
    if (ch === "[" && s[i + 1] === "[") { const j = s.indexOf("]]", i + 2); if (j > 0) { flush(); const [tg, lb] = s.slice(i + 2, j).split("|"); out.push({ t: "wiki", target: tg.trim(), label: (lb ?? tg).trim() }); i = j + 2; continue; } }
    if (ch === "!" && s[i + 1] === "[") { const m = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(s.slice(i)); if (m) { flush(); out.push({ t: "img", src: m[2], alt: m[1] }); i += m[0].length; continue; } }
    if (ch === "[") { const m = /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(s.slice(i)); if (m) { flush(); out.push({ t: "a", href: m[2], c: parseInline(m[1]) }); i += m[0].length; continue; } }
    if (ch === "*" && s[i + 1] === "*" && delim("**", "b")) continue;
    if (ch === "_" && s[i + 1] === "_" && delim("__", "b")) continue;
    if (ch === "~" && s[i + 1] === "~" && delim("~~", "s")) continue;
    if (ch === "=" && s[i + 1] === "=" && delim("==", "mark")) continue;
    if (ch === "*" && delim("*", "i")) continue;
    if (ch === "_" && !/\w/.test(s[i - 1] ?? " ") && delim("_", "i")) continue;
    if (ch === "\n") { flush(); out.push({ t: "br" }); i++; continue; }
    buf += ch; i++;
  }
  flush(); return out;
}

const indentOf = (l: string) => { let n = 0; for (const c of l) { if (c === " ") n++; else if (c === "\t") n += 4; else break; } return n; };
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const splitRow = (l: string) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
const isSep = (l: string) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l) && l.includes("-") && l.includes("|");

export function parseMarkdown(src: string): Block[] { return parseBlocks(src.replace(/\r\n?/g, "\n").split("\n")); }

function parseBlocks(lines: string[]): Block[] {
  const out: Block[] = []; let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const fence = /^\s*(`{3,}|~{3,})\s*([\w+-]*)/.exec(l);
    if (fence) { const f = fence[1]; const body: string[] = []; i++; while (i < lines.length && !lines[i].trim().startsWith(f)) body.push(lines[i++]); i++; out.push({ t: "code", lang: fence[2], v: body.join("\n") }); continue; }
    if (/^\s*\$\$/.test(l)) {
      const first = l.trim().slice(2); if (first.includes("$$")) { out.push({ t: "math", v: first.slice(0, first.indexOf("$$")).trim() }); i++; continue; }
      const body = [first]; i++; while (i < lines.length && !lines[i].includes("$$")) body.push(lines[i++]); if (i < lines.length) body.push(lines[i].slice(0, lines[i].indexOf("$$"))); i++; out.push({ t: "math", v: body.join("\n").trim() }); continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l); if (h) { out.push({ t: "h", level: h[1].length, c: parseInline(h[2]) }); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push({ t: "hr" }); i++; continue; }
    if (l.includes("|") && i + 1 < lines.length && isSep(lines[i + 1])) {
      const head = splitRow(l); const align = splitRow(lines[i + 1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : null)) as ("left" | "center" | "right" | null)[];
      i += 2; const rows: Inline[][][] = []; while (i < lines.length && lines[i].trim() && lines[i].includes("|")) rows.push(splitRow(lines[i++]).map(parseInline));
      out.push({ t: "table", head: head.map(parseInline), rows, align }); continue;
    }
    if (/^\s*>/.test(l)) {
      const body: string[] = []; while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*> ?/, ""));
      const co = /^\[!(\w+)\][+-]?\s*(.*)$/.exec(body[0] ?? ""); const inner = parseBlocks(co ? body.slice(1) : body);
      out.push(co ? { t: "quote", c: inner, callout: { kind: co[1].toLowerCase(), title: parseInline(co[2] || co[1][0].toUpperCase() + co[1].slice(1).toLowerCase()) } } : { t: "quote", c: inner }); continue;
    }
    const li = LIST.exec(l);
    if (li) {
      const base = indentOf(l); const ordered = /\d/.test(li[2]); const items: { task: boolean | null; c: Block[] }[] = [];
      while (i < lines.length) {
        const m = LIST.exec(lines[i]); if (!m || indentOf(lines[i]) !== base) break;
        let text = m[3]; let task: boolean | null = null; const tk = /^\[( |x|X)\]\s+(.*)$/.exec(text); if (tk) { task = tk[1] !== " "; text = tk[2]; }
        const sub: string[] = [text]; i++;
        while (i < lines.length && (lines[i].trim() === "" ? (i + 1 < lines.length && indentOf(lines[i + 1]) > base && lines[i + 1].trim() !== "") : indentOf(lines[i]) > base)) { sub.push(lines[i].trim() === "" ? "" : lines[i].slice(Math.min(indentOf(lines[i]), base + 2))); i++; }
        items.push({ task, c: parseBlocks(sub) });
      }
      out.push({ t: "list", ordered, items }); continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(`{3,}|~{3,}|#{1,6}\s|>|\$\$)/.test(lines[i]) && !LIST.test(lines[i]) && !(lines[i].includes("|") && i + 1 < lines.length && isSep(lines[i + 1])) && !/^\s*([-*_])(\s*\1){2,}\s*$/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) { para.push(lines[i++]); }
    out.push({ t: "p", c: parseInline(para.join("\n")) });
  }
  return out;
}
