import { describe, expect, it } from "vitest";
import { parseDeckText, serializeDeck } from "./ndjson";

describe("flashcards", () => {
  it("reads a StudyCard .ndjson deck (header + cards) and round-trips", () => {
    const text = '{"name":"Kinematics","subject":"physics","latex":true,"card":[]}\n{"id":"fc_1","q":"$v=u+at$ means?","a":"Velocity","topic":"Kinematics","interval":4,"reps":2,"ease":2.3,"last_review":"2026-01-02"}\n{"q":"x","a":"y"}\n';
    const p = parseDeckText(text, "kin.ndjson"); expect(p.kind).toBe("cards"); expect(p.header.name).toBe("Kinematics"); expect(p.records).toHaveLength(2);
    expect(p.records[0]).toMatchObject({ id: "fc_1", interval: 4, ease: 2.3, last_review: "2026-01-02" }); expect(p.records[1].id).toMatch(/^fc_/);
    const again = parseDeckText(serializeDeck(p.header, p.records), "x.ndjson"); expect(again.records).toEqual(p.records); expect(serializeDeck(p.header, p.records).split("\n")[0]).toContain('"card":[]');
  });
  it("reads headerless ndjson, aliases and legacy .json", () => {
    expect(parseDeckText('{"question":"Q","answer":"A"}\n{"front":"F","back":"B","tags":["Opt"]}', "a.ndjson").records.map((c) => (c as { topic: string }).topic)).toEqual(["", "Opt"]);
    expect(parseDeckText(JSON.stringify({ name: "Old", card: [{ q: "a", a: "b" }] }), "old.json").header.name).toBe("Old");
    expect(parseDeckText(JSON.stringify([{ q: "a", a: "b" }]), "arr.json").records).toHaveLength(1);
  });
  it("skips bad rows with warnings, clamps SRS fields, rejects garbage", () => {
    const p = parseDeckText('{"q":"a","a":"b","ease":99,"interval":-5,"last_review":"yesterday"}\nnot json\n{"q":"only q"}\n', "x.ndjson");
    expect(p.records[0]).toMatchObject({ ease: 2.5, interval: 1, last_review: null }); expect(p.warnings.length).toBe(2);
    expect(() => parseDeckText("[1,2", "x.json")).toThrow(); expect(() => parseDeckText("", "x.ndjson")).toThrow(); expect(() => parseDeckText('{"q":"a"}', "x.ndjson")).toThrow(/No valid cards/);
  });
  it("de-duplicates ids", () => { const p = parseDeckText('{"id":"d","q":"a","a":"b"}\n{"id":"d","q":"c","a":"d"}', "x.ndjson"); expect(new Set(p.records.map((r) => r.id)).size).toBe(2); });
});

describe("question banks", () => {
  it("detects questions and normalises answers", () => {
    const text = '{"name":"JEE PYQ","kind":"questions","card":[]}\n{"q":"2+2","options":["3","4","5","6"],"answer":"B","topic":"Arith","year":2019}\n{"q":"multi","options":["a","b","c"],"answer":[0,2]}\n{"q":"int","type":"numeric","answer":"42","marks":4}\n{"q":"bad","options":["a"],"answer":"zzz"}\n';
    const p = parseDeckText(text, "bank.ndjson"); expect(p.kind).toBe("questions"); const r = p.records as { type: string; answer: unknown; neg: number; year: number | null }[];
    expect(r.map((x) => x.type)).toEqual(["mcq", "multi", "numeric"]); expect(r[0].answer).toEqual([1]); expect(r[1].answer).toEqual([0, 2]); expect(r[2]).toMatchObject({ answer: 42, neg: 0 }); expect(r[0].year).toBe(2019); expect(p.warnings.join()).toMatch(/skipped/);
  });
});
