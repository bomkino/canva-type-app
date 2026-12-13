// Regression tests from the deck-tools review. Invisible characters are written as escapes.
import { FixedMeasurer } from "../measure";
import { hasTabRuns, layoutTabs, stripTabs, TAB_RE } from "../tabs";
import { fieldEdits, hasFields, keepPlaceholders, unfill } from "../fields";
import { mergesWith, switchProblems, uniqueNames } from "../swatches";
import { copyFate, detailsFor, mergeParentRecord, withoutParentTag } from "../../canva/deck";

const m = new FixedMeasurer(0.5);
const font = { family: "Test", weight: 400, italic: false, sizePx: 20, letterSpacingEm: 0 };
const apply = (t: string, es: { index: number; length: number; text: string }[]) => es.reduce((s, e) => s.slice(0, e.index) + e.text + s.slice(e.index + e.length), t);

describe("tab runs", () => {
  test("a run with one mark deleted never swallows the cell after it", () => {
    const laid = layoutTabs({ text: "Item\tCost\tNote\nCrew\t120\tday rate", width: 900, font, leader: "none", kind: "table" }, m).text;
    const row = laid.split("\n")[1];
    const broken = row.replace("\u2062", ""); // the first mark of the first run is gone
    const back = stripTabs(broken);
    expect(back).toContain("120");
    expect(back).toContain("day rate");
    expect(back.replace(/[\u00A0\u2007\u2009\u200A\u2062]/g, "")).toBe("Crew120\tday rate");
  });
  test("runs still match what layoutTabs writes, dots included", () => {
    const text = "Premise\t2\nSeason one\t12";
    const laid = layoutTabs({ text, width: 600, font, leader: "dots", kind: "index" }, m).text;
    expect(hasTabRuns(laid)).toBe(true);
    expect([...laid.matchAll(TAB_RE)]).toHaveLength(2);
    expect(stripTabs(laid)).toBe(text);
  });
});

describe("fields", () => {
  test("hasFields gives the same answer every time", () => {
    for (let i = 0; i < 4; i++) expect(hasFields("x {page} / {pages}")).toBe(true);
    expect(hasFields("no fields")).toBe(false);
  });
  test("placeholders survive a one-for-one rewrite", () => {
    const before = "Deck {title} v{version}, p {Page}";
    const after = "Wxyz {abcde} q{zzzzzzz}, k {Qwer}";
    expect(keepPlaceholders(before, after)).toBe("Wxyz {title} q{version}, k {Page}");
    expect(keepPlaceholders("{title}", "longer text")).toBe("longer text");
  });
  test("unfill leaves a mark that isn't a known field alone", () => {
    const bogus = "\u2064\u200D\u200D\u200D\u200D\u2064v\u2064\u2064"; // index 15: not a field
    expect(unfill(bogus)).toBe(bogus);
    const filled = apply("{title}", fieldEdits("{title}", { title: "T" }));
    expect(unfill(filled)).toBe("{title}");
  });
});

describe("swatches", () => {
  test("names are made unique", () => {
    const out = uniqueNames([{ name: "Deep Blue", night: "#000011" }, { name: "Deep Blue", night: "#000022" }, { name: "deep blue", night: "#000033" }]);
    expect(out.map((s) => s.name)).toEqual(["Deep Blue", "Deep Blue 2", "deep blue 3"]);
  });
  test("a switch that would merge two swatches is a problem; a plain swap is not", () => {
    const swap = { mode: "night" as const, swatches: [{ name: "Back", night: "#000000", day: "#FFFFFF" }, { name: "Ink", night: "#FFFFFF", day: "#000000" }, { name: "Red", night: "#FF0000" }] };
    expect(switchProblems(swap)).toEqual([]);
    const merge = { mode: "night" as const, swatches: [{ name: "Back", night: "#000000", day: "#FFFFFF" }, { name: "Paper", night: "#FFFFFF" }] };
    expect(switchProblems(merge)).toHaveLength(1);
    expect(switchProblems(merge)[0]).toContain("Back and Paper");
  });
  test("changes that make two swatches the same colour are listed once", () => {
    expect(mergesWith(["#111111", "#222222", "#333333"], [undefined, "#111111", undefined])).toEqual([[1, 0, "#111111"]]);
    expect(mergesWith(["#111111", "#222222"], ["#222222", "#111111"])).toEqual([]); // a swap
    expect(mergesWith(["#111111", "#222222"], ["#999999", "#999999"])).toEqual([[0, 1, "#999999"]]);
  });
});

describe("page numbers", () => {
  const d = { values: {}, firstNumbered: 3, pad: true };
  test("pages before the first numbered page get no number; that page is 01", () => {
    expect(detailsFor(d, 1, 12).page).toBe("");
    expect(detailsFor(d, 2, 12)).toMatchObject({ page: "01", pages: "10" });
    expect(detailsFor(d, 11, 12)).toMatchObject({ page: "10", pages: "10" });
  });
  test("a broken setting counts as page 1, never NaN", () => {
    const r = detailsFor({ values: {}, firstNumbered: Number.NaN, pad: false }, 0, 9);
    expect(r).toMatchObject({ page: "1", pages: "9" });
    expect(detailsFor({ values: {}, firstNumbered: undefined as unknown as number, pad: false }, 4, 9).page).toBe("5");
  });
});

describe("parent copies", () => {
  test("fate of a text copy", () => {
    expect(copyFate([100, 50], [100, 50], undefined, false)).toBe("replace");
    expect(copyFate([140, 50], [100, 50], [140, 50], false)).toBe("detached"); // the record wins over the parent
    expect(copyFate([100, 50], undefined, [100, 50], false)).toBe("replace");
    expect(copyFate([100, 90], undefined, [100, 50], false)).toBe("detached");
    expect(copyFate([100, 50], undefined, undefined, false)).toBe("unknown");
    expect(copyFate([100, 50], [100, 50], [100, 50], true)).toBe("locked");
  });
  test("a detached copy stays detached on later pushes; other pages keep their record", () => {
    const last = { sigs: ["old"], textPos: { "2|0": [100, 50], "3|0": [100, 50], "9|0": [100, 50] } as Record<string, [number, number]> };
    // push to 2 and 3: on 2 the copy was moved to (300, 50) and kept, so its old record is carried
    const now = { sigs: ["new"], textPos: { "2|0": [100, 50], "3|0": [120, 50] } as Record<string, [number, number]> };
    const rec = mergeParentRecord(last, [2, 3], now);
    expect(rec.textPos).toEqual({ "2|0": [100, 50], "3|0": [120, 50], "9|0": [100, 50] });
    expect(copyFate([300, 50], rec.textPos["2|0"], [120, 50], false)).toBe("detached");
    expect(rec.sigs).toEqual(["new", "old"]);
  });
  test("a page pushed now loses records of copies that are gone", () => {
    const rec = mergeParentRecord({ sigs: [], textPos: { "2|0": [1, 1], "2|1": [2, 2], "12|0": [3, 3] } }, [2], { sigs: [], textPos: { "2|0": [5, 5] } });
    expect(rec.textPos).toEqual({ "2|0": [5, 5], "12|0": [3, 3] });
  });
  test("a tag already on the parent's text is taken out, across regions", () => {
    const tag = "\u2061" + "\u200C".repeat(7) + "\u200D" + "\u2061";
    const out = withoutParentTag([{ text: tag.slice(0, 4), f: 1 }, { text: tag.slice(4) + "Footer", f: 2 }, { text: " text", f: 3 }]);
    expect(out).toEqual([{ text: "Footer", f: 2 }, { text: " text", f: 3 }]);
    const same = [{ text: "plain" }];
    expect(withoutParentTag(same)).toBe(same);
  });
});
