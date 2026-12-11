import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, safeHref, stripFrontmatter } from "./markdown";

describe("inline", () => {
  it("parses math without eating currency", () => {
    expect(parseInline("energy $E=mc^2$ ok")).toEqual([{ t: "text", v: "energy " }, { t: "math", v: "E=mc^2", display: false }, { t: "text", v: " ok" }]);
    expect(parseInline("costs $5 and $6 total")).toEqual([{ t: "text", v: "costs $5 and $6 total" }]);
    expect(parseInline("\\(x^2\\) and \\$5")).toEqual([{ t: "math", v: "x^2", display: false }, { t: "text", v: " and $5" }]);
  });
  it("parses emphasis, code, wikilinks, embeds", () => {
    const r = parseInline("**bold** *it* `a*b` [[Note|alias]] ![[pic.png]] ==hl==");
    expect(r.map((x) => x.t)).toEqual(["b", "text", "i", "text", "code", "text", "wiki", "text", "embed", "text", "mark"]);
    expect(r.find((x) => x.t === "wiki")).toEqual({ t: "wiki", target: "Note", label: "alias" });
  });
  it("blocks unsafe link schemes", () => { expect(safeHref("javascript:alert(1)")).toBe(""); expect(safeHref("https://a.b")).toBe("https://a.b"); expect(safeHref("notes/a.md")).toBe("notes/a.md"); expect(safeHref("//evil.com")).toBe(""); });
});

describe("blocks", () => {
  it("parses headings, display math, code, tables, tasks", () => {
    const b = parseMarkdown("# T\n\n$$\n\\int_0^1 x\\,dx\n$$\n\n```py\nprint(1)\n```\n\n| a | b |\n|---|:-:|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo\n  - nested\n");
    expect(b.map((x) => x.t)).toEqual(["h", "math", "code", "table", "list"]);
    const list = b[4] as Extract<(typeof b)[number], { t: "list" }>;
    expect(list.items.map((i) => i.task)).toEqual([true, false]);
    expect(list.items[1].c.some((x) => x.t === "list")).toBe(true);
  });
  it("parses callouts and frontmatter", () => {
    const b = parseMarkdown("> [!warning] Careful\n> text");
    expect(b[0]).toMatchObject({ t: "quote", callout: { kind: "warning" } });
    expect(stripFrontmatter("---\ntitle: X\n---\nbody")).toEqual({ body: "body", meta: { title: "X" } });
  });
  it("keeps one-line $$ math", () => { expect(parseMarkdown("$$a+b$$")[0]).toEqual({ t: "math", v: "a+b" }); });
});
