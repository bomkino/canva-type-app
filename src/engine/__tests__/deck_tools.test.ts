import { FixedMeasurer } from "../measure";
import { layoutTabs, stripTabs, TAB_RE } from "../tabs";
import { fieldEdits, fieldsPlain, folio, unfill } from "../fields";
import { matchCopy, readCopy, writeCopy } from "../copyformat";
import type { CopyBox } from "../copyformat";
import { autoName, normHex, suggestDay, switchMap } from "../swatches";
import { csvToTabs, parsePages } from "../../canva/deck";

const m = new FixedMeasurer(0.5);
const font = { family: "Test", weight: 400, italic: false, sizePx: 20, letterSpacingEm: 0 };

/** Apply edits (they come sorted from the end). */
const applyEdits = (t: string, es: { index: number; length: number; text: string }[]) => es.reduce((s, e) => s.slice(0, e.index) + e.text + s.slice(e.index + e.length), t);

describe("tabs and dot leaders", () => {
  test("index rows end flush at the same place, and strip back to tabs", () => {
    const text = "Premise\t2\nThe characters we follow\t4\nSeason one\t12";
    const r = layoutTabs({ text, width: 600, font, leader: "dots", kind: "index" }, m);
    expect(r.columns).toBe(2);
    expect(stripTabs(r.text)).toBe(text);
    const widths = r.text.split("\n").map((row) => m.width(row.replace(/\u2062/g, ""), font));
    for (const w of widths) expect(Math.abs(w - widths[0])).toBeLessThanOrEqual(m.width("\u200A", font) + 0.01);
    expect(r.text).toMatch(/\./);
  });
  test("re-running on laid text gives the same result", () => {
    const text = "A\t1\nBee\t10";
    const once = layoutTabs({ text, width: 400, font, leader: "dots", kind: "index" }, m).text;
    const twice = layoutTabs({ text: once, width: 400, font, leader: "dots", kind: "index" }, m).text;
    expect(twice).toBe(once);
  });
  test("tables right-align number columns", () => {
    const r = layoutTabs({ text: "Item\tCost\nCrew\t120,000\nFood\t900", width: 600, font, leader: "none", kind: "table" }, m);
    const rows = r.text.split("\n");
    const ends = rows.slice(1).map((row) => m.width(row.replace(/\u2062/g, ""), font));
    expect(Math.abs(ends[0] - ends[1])).toBeLessThanOrEqual(m.width("\u200A", font) + 0.01);
    expect([...r.text.matchAll(TAB_RE)].length).toBe(3);
  });
  test("too-wide rows warn instead of overlapping", () => {
    const r = layoutTabs({ text: "A very very long title that cannot fit\t100", width: 100, font, leader: "dots", kind: "index" }, m);
    expect(r.warnings.length).toBeGreaterThan(0);
  });
});

describe("deck details", () => {
  test("placeholders fill, refresh and unfill, keeping other text", () => {
    const t0 = "{title} · v{version} · {page} / {pages}";
    const t1 = applyEdits(t0, fieldEdits(t0, { title: "Night Shift", version: "3", page: "07", pages: "20" }));
    expect(fieldsPlain(t1)).toBe("Night Shift · v3 · 07 / 20");
    const t2 = applyEdits(t1, fieldEdits(t1, { title: "Day Shift", version: "4", page: "08", pages: "20" }));
    expect(fieldsPlain(t2)).toBe("Day Shift · v4 · 08 / 20");
    expect(fieldEdits(t2, { title: "Day Shift", version: "4", page: "08", pages: "20" })).toHaveLength(0);
    expect(unfill(t2)).toBe(t0);
  });
  test("fields not given are left alone", () => {
    const t = "{title} and {client}";
    expect(fieldsPlain(applyEdits(t, fieldEdits(t, { title: "X" })))).toBe("X and {client}");
  });
  test("folio pads to the total", () => {
    expect(folio(7, 20, true)).toEqual({ page: "07", pages: "20" });
    expect(folio(7, 120, true).page).toBe("007");
    expect(folio(7, 20, false).page).toBe("7");
  });
});

describe("strict copy format", () => {
  const box=(slide:number,label:CopyBox["label"],n:number,text:string):CopyBox=>({slide,label,n,text});
  const deck = [
    box(1, "DISPLAY", 1, "Night Shift"),
    box(2, "TITLE", 1, "Premise"),
    box(2, "BODY", 1, "First paragraph.\n\nSecond paragraph."),
    box(2, "BODY", 2, "Aside"),
  ];
  test("round trip", () => {
    const back = readCopy(writeCopy(deck));
    expect(back.problems).toEqual([]);
    expect(back.boxes).toEqual(deck);
  });
  test("round trip survives an editor trimming blank indented lines", () => {
    const trimmed = writeCopy(deck).replace(/^ +$/gm, "");
    expect(readCopy(trimmed).boxes).toEqual(deck);
  });
  test("a changed word is one change; nothing else", () => {
    const edited = writeCopy(deck).replace("Premise", "The premise");
    const r = matchCopy(readCopy(edited).boxes, deck);
    expect(r.problems).toEqual([]);
    expect(r.changes).toEqual([{ box: deck[1], text: "The premise" }]);
  });
  test("an equal count cannot substitute for matching labels and numbers", () => {
    const shuffled=deck.slice().reverse().map(row=>({...row}));
    shuffled[0].text="Edited";
    expect(matchCopy(shuffled,deck)).toEqual({changes:[{box:deck[3],text:"Edited"}],problems:[]});
    shuffled[0].n=8;
    expect(matchCopy(shuffled,deck).problems).toHaveLength(2);
  });
  test("missing or extra boxes stop it", () => {
    const missing = writeCopy(deck).replace("BODY 2: Aside\n", "");
    expect(matchCopy(readCopy(missing).boxes, deck).problems.length).toBe(1);
    const extra = writeCopy(deck).replace("BODY 2: Aside", "BODY 2: Aside\nBODY 3: New");
    expect(matchCopy(readCopy(extra).boxes, deck).problems.length).toBe(1);
  });
  test("bad lines are reported with line numbers, never guessed", () => {
    const r = readCopy("=== Slide 01 ===\nTitel: oops\nBODY: ok\nBODY: twice");
    expect(r.problems.map((p) => p.line)).toEqual([2, 4]);
  });
  test("slides left out of the file are left alone", () => {
    const r = matchCopy(readCopy("=== Slide 01 ===\nDISPLAY: Day Shift\n").boxes, deck);
    expect(r.problems).toEqual([]);
    expect(r.changes).toHaveLength(1);
  });
});

describe("swatches", () => {
  test("hex is normalised", () => {
    expect(normHex("#abc")).toBe("#AABBCC");
    expect(normHex("1a2b3c")).toBe("#1A2B3C");
    expect(normHex("red")).toBeUndefined();
  });
  test("day colours mirror lightness; switch maps both ways", () => {
    const day = suggestDay("#111111");
    expect(parseInt(day.slice(1, 3), 16)).toBeGreaterThan(200);
    const p = { mode: "night" as const, swatches: [{ name: "Ink", night: "#111111", day: "#F4F0E7" }, { name: "No day", night: "#FF0000" }] };
    expect([...switchMap(p, "day")]).toEqual([["#111111", "#F4F0E7"]]);
    expect([...switchMap(p, "night")]).toEqual([["#F4F0E7", "#111111"]]);
  });
  test("auto names are stable", () => {
    expect(autoName("#000000", 0)).toBe("Night 1");
    expect(autoName("#FFFFFF", 3)).toBe("Paper 4");
  });
});

describe("pages and tables", () => {
  test("page lists are strict", () => {
    expect(parsePages("2-4, 7", 10)).toEqual([2, 3, 4, 7]);
    expect(typeof parsePages("2-40", 10)).toBe("string");
    expect(typeof parsePages("two", 10)).toBe("string");
    expect(typeof parsePages("", 10)).toBe("string");
  });
  test("CSV with quotes, commas and semicolons", () => {
    expect(csvToTabs('Item,Cost\n"Crew, day",120\n"Say ""hi""",5\n')).toBe('Item\tCost\nCrew, day\t120\nSay "hi"\t5');
    expect(csvToTabs("a;b\n1,5;2")).toBe("a\tb\n1,5\t2");
    expect(csvToTabs("a\tb\n1\t2")).toBe("a\tb\n1\t2");
  });
});

describe("stress", () => {
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const WORDS = ["the", "Night", "Shift", "BODY:", "=== Slide 3 ===", "  ", "", "a:b", "café", "😀", "—", "{title}", "x\ty", "  lead", "end  ", "TITLE 2:", "#1"];
  const para = () => Array.from({ length: Math.floor(rnd() * 6) }, () => pick(WORDS)).join(pick([" ", "", "  "]));

  test("copy format round-trips 2000 random decks exactly", () => {
    for (let k = 0; k < 2000; k++) {
      const deck: CopyBox[] = [];
      const slides = 1 + Math.floor(rnd() * 4);
      for (let s = 1; s <= slides; s++) {
        const labels = ["DISPLAY", "TITLE", "HEADING", "BODY", "SMALL"] as const;
        const counts = new Map<string, number>();
        for (let b = 0; b < Math.floor(rnd() * 4); b++) {
          const label = pick([...labels]);
          const n = (counts.get(label) ?? 0) + 1;
          counts.set(label, n);
          // box text: paragraphs; no trailing blank paragraph (the deck reader trims those)
          let text = Array.from({ length: 1 + Math.floor(rnd() * 3) }, para).join("\n").replace(/\n+$/, "");
          if (!text.trim()) text = "x";
          deck.push({ slide: s * 2, label, n, text });
        }
      }
      const r = readCopy(writeCopy(deck));
      expect(r.problems).toEqual([]);
      expect(r.boxes).toEqual(deck);
      expect(matchCopy(r.boxes, deck).changes).toEqual([]);
    }
  });

  test("fields refresh 1000 times without drift", () => {
    let t = "Page {page} of {pages} · {title} {footer}";
    for (let k = 0; k < 1000; k++) {
      const v = { page: String(k % 37), pages: "37", title: para(), footer: pick(["", "© 2026", "{title}"]) };
      t = applyEdits(t, fieldEdits(t, v));
      expect(fieldsPlain(t)).toBe(`Page ${v.page} of 37 · ${v.title} ${v.footer}`);
    }
  });

  test("tab line-up is idempotent on random tables", () => {
    for (let k = 0; k < 300; k++) {
      const rows = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => Array.from({ length: 2 + Math.floor(rnd() * 2) }, () => pick(["Crew", "12", "1,200", "Locations and travel", "£4.5m", "x"])).join("\t")).join("\n");
      const kind = pick(["index", "table"] as const);
      const a = layoutTabs({ text: rows, width: 900, font, leader: kind === "index" ? "dots" : "none", kind }, m);
      expect(stripTabs(a.text)).toBe(rows);
      expect(layoutTabs({ text: a.text, width: 900, font, leader: kind === "index" ? "dots" : "none", kind }, m).text).toBe(a.text);
    }
  });
});
