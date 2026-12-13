import {
  applyPage,
  changeKey,
  defaults,
  excludeChanges,
  fromSelection,
  planBatch,
  readSheet,
  type Settings,
} from "../batch";
import { literalEdits, serialText } from "../../engine/batch";
import { fitHeadline } from "../../engine/fit";
import { FixedMeasurer } from "../../engine/measure";
import { fieldEdits } from "../../engine/fields";

function box(value: string, top = 0, left = 0, locked = false) {
  const calls: number[] = [];
  return {
    type: "text",
    left,
    top,
    width: 100,
    height: 30,
    rotation: 0,
    locked,
    calls,
    text: {
      readPlaintext: () => value,
      readTextRegions: () => value.split("|").map((text, i) => ({ text, formatting: { fontSize: 18 + i } })),
      replaceText: ({ index, length }: { index: number; length: number }, text: string) => {
        calls.push(index);
        value = value.slice(0, index) + text + value.slice(index + length);
      },
    },
  };
}

function scene(rows: ReturnType<typeof box>[], number = 1) {
  const page = { id: "page-" + number, locked: false, elements: { toArray: () => rows } } as never;
  return { page, sheet: readSheet(page, number) };
}
const find: Settings = { ...defaults, tool: "find", input: "cat", replacement: "$&", mode: "whole" };

test("page search needs no selection and only replaces approved ranges from right to left", async () => {
  const a = box("🐾 cat cat category"),
    b = box("another cat"),
    c = box("cat", 0, 0, true);
  const { page, sheet } = scene([a, b, c]);
  const plan = await planBatch(sheet, [], find, [sheet]);
  expect(plan.summary).toContain("3 occurrences · 2 edits");
  expect(plan.ignored).toBe(1);
  expect(a.calls).toEqual([]);
  const reviewed = excludeChanges(plan, new Set([changeKey(sheet, 1)]));
  expect(reviewed.summary).toContain("2 occurrences · 1 edit");
  applyPage(reviewed.pages[0], page, {} as never, "find");
  expect(a.calls).toEqual([7, 3]);
  expect(a.text.readPlaintext()).toBe("🐾 $& $& category");
  expect(b.calls).toEqual([]);
  expect(c.calls).toEqual([]);
  expect(() => applyPage(reviewed.pages[0], page, {} as never, "find")).toThrow(/changed/);
});

test("literal search respects Unicode word boundaries, case and exact punctuation", () => {
  const text = "catβ 𐐀cat cat\u0301 Cat a_cat cat2 (cat)";
  expect(literalEdits(text, "cat", "CAT", true)).toEqual([{ index: text.lastIndexOf("cat"), length: 3, text: "CAT" }]);
  expect(literalEdits("[a] [a]", "[a]", "[a]", false)).toEqual([]);
  expect(literalEdits("aaaa", "aa", "a", false).map((e) => e.index)).toEqual([2, 0]);
  expect(() => literalEdits("aaaa", "a", "b", false, 3)).toThrow(/10,000/);
  expect(() => literalEdits("a", "a", "b\nc", false)).toThrow();
});

test("review keys distinguish identical box numbers across pages and allow excluding everything", async () => {
  const { sheet } = scene([box("cat")]);
  const other = scene([box("cat")], 3).sheet;
  const plan = await planBatch(sheet, [], { ...find, scope: "deck" }, [sheet, other]);
  const omit = new Set([changeKey(sheet, 0)]);
  expect(excludeChanges(plan, omit).pages.map((p) => p.page.number)).toEqual([3]);
  omit.add(changeKey(other, 0));
  expect(excludeChanges(plan, omit)).toMatchObject({ pages: [], total: 0 });
  expect(plan.total).toBe(2);
});

test("matches inside a style can change, crossing styles or erasing a box is refused", async () => {
  for (const [value, message] of [
    ["c|at", /crosses styles/],
    ["cat {title}", /fields/],
    [" cat cat ", /empty/],
  ] as const) {
    const { sheet } = scene([box(value)]);
    await expect(planBatch(sheet, [], { ...find, replacement: "" }, [sheet])).rejects.toThrow(message);
  }
  const { sheet } = scene([box("Bold |cat"), box("cat")]);
  const plan = await planBatch(sheet, [0], { ...find, scope: "picked" }, [sheet]);
  expect(plan.pages[0].changes[0].inserts).toEqual([{ index: 5, length: 3, text: "$&" }]);
  expect(plan.total).toBe(1);
});

test("numbering follows page, top and left, counts unchanged boxes once and skips locked ones", async () => {
  const a = box("a", 40),
    b = box("b", 20, 12),
    c = box("No 003", 20, 10);
  const { sheet, page } = scene([a, b, c, box("locked", 0, 0, true)]);
  const other = scene([box("c")], 2);
  const plan = await planBatch(
    sheet,
    [0],
    { ...defaults, tool: "serial", scope: "deck", x: 3, y: -2, count: 3, input: "No {n}" },
    [sheet, other.sheet],
  );
  expect(plan.total).toBe(3);
  expect(() => excludeChanges(plan, new Set([changeKey(sheet, 0)]))).toThrow();
  applyPage(plan.pages[0], page, {} as never, "serial");
  expect([a, b, c].map((t) => t.text.readPlaintext())).toEqual(["No -001", "No 001", "No 003"]);
  expect(plan.pages[1].changes[0].inserts?.[0].text).toBe("No -003");
  expect(() => serialText("number", 0, 1, 2, 0)).toThrow();
  expect(() => serialText("{n}", 0, 0, 2, 0)).toThrow();
  expect(() => serialText("{n}", Number.MAX_SAFE_INTEGER, 1, 2, 1)).toThrow();
});

test("a thousand selection keys stay in pick order and duplicate or locked matches fail", () => {
  const rows = Array.from({ length: 2000 }, (_, i) => box("Box " + i));
  const keys = rows
    .filter((_, i) => i % 2 === 0)
    .map((b) => b.text.readPlaintext())
    .reverse();
  const { sheet } = scene(rows);
  expect(fromSelection(sheet, keys, [])).toEqual(keys.map((_, i) => 1998 - i * 2));
  expect(() => fromSelection(sheet, [keys[0], keys[0]], [])).toThrow();
  const duplicate = scene([...rows, box(keys[0], 0, 0, true)]);
  expect(() => fromSelection(duplicate.sheet, keys, [])).toThrow();
});

test("a field value containing a placeholder is never interpreted as a second field", () => {
  const first = fieldEdits("{title}", { title: "{page}" })[0].text;
  expect(fieldEdits(first + " {page}", { page: "7" }).map((e) => e.index)).toEqual([first.length + 1]);
});

test("an exact fit may land exactly at the lower size limit", () => {
  const font = { family: "Unit", sizePx: 10, weight: 400, italic: false, letterSpacingEm: 0 };
  expect(
    fitHeadline("One", font, 1, { width: 100, height: 10 }, new FixedMeasurer(), {
      maxLines: 1,
      minSize: 10,
      exactLines: true,
    }),
  ).toEqual({ sizePx: 10, lines: ["One"] });
});

test("one dictionary handles all targets with independent, backwards offsets", async () => {
  const { sheet } = scene([box("episode"), box("A series or episode")]);
  const plan = await planBatch(sheet, [0], { ...defaults, tool: "hyphenate", input: "se-ries ep-i-sode" }, [sheet]);
  expect(plan.pages[0].changes.map((c) => c.inserts?.map((e) => e.index))).toEqual([
    [3, 2],
    [15, 14, 4],
  ]);
});

test("a lock after review cancels Apply before the first edit", async () => {
  const a = box("cat"),
    b = box("another cat");
  const { sheet, page } = scene([a, b]);
  const plan = await planBatch(sheet, [], find, [sheet]);
  b.locked = true;
  expect(() => applyPage(plan.pages[0], page, {} as never, "find")).toThrow(/changed/);
  expect(a.calls).toEqual([]);
  expect(b.calls).toEqual([]);
});
