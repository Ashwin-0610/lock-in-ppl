"use client";
import katex from "katex";
import "katex/dist/katex.min.css";
import { memo, useMemo } from "react";

const MACROS: Record<string, string> = { "\\R": "\\mathbb{R}", "\\N": "\\mathbb{N}", "\\Z": "\\mathbb{Z}", "\\Q": "\\mathbb{Q}", "\\C": "\\mathbb{C}", "\\dd": "\\mathrm{d}", "\\ce": "\\mathrm" };
/** KaTeX with trust off (no \href/\url/\includegraphics), bounded size/expansion, and plain-code fallback if the formula is unusable. */
export const TeX = memo(function TeX({ tex, display = false }: { tex: string; display?: boolean }) {
  const html = useMemo(() => {
    try { return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: "ignore", trust: false, maxSize: 30, maxExpand: 1000, macros: { ...MACROS }, output: "htmlAndMathml" }); } catch { return null; }
  }, [tex, display]);
  if (html === null) return <code className="rounded bg-sunk px-1 text-bad">{tex}</code>;
  return <span className={display ? "block overflow-x-auto py-1 text-center" : undefined} dangerouslySetInnerHTML={{ __html: html }} />;
});
