import { stageShades } from "../swatches";
import { flowText } from "../flow";
import { webcrypto } from "node:crypto";
import { TextEncoder } from "node:util";
import { matchCopy } from "../copyformat";
import { storyIn, storyOut, type IdentifiedBox } from "../story";
import { namedValues, numbering } from "../details";
import { fieldEdits, fieldsPlain, unfill } from "../fields";
import { dictionaryBreaks, keepPhrases, widowBreaks } from "../composition";
import { stripOurs } from "../markers";
import { stripRange } from "../../canva/edit";
import { FixedMeasurer } from "../measure";
import { capIndent, capInsertion, planDropCap } from "../dropcap";
import { planColumns, storyChunk } from "../columns";
import { fitHeadline } from "../fit";
import { layoutTabs, stripTabs } from "../tabs";
import { renderFeather, DEFAULT_FEATHER } from "../feather";
import { pagesFor, pastedCells, resize, firstBaseline, weightMap } from "../batch";
import {
  planBatch,
  defaults,
  fromSelection,
  applyPage,
  commitBatch,
  readSheet,
  type Item,
  type Sheet,
  type Settings,
} from "../../canva/batch";
import { pushParent, detachParent, PTAG_RE } from "../../canva/deck";
import { eachPage } from "../../canva/actions";
import { coversFace } from "../../fonts/loader";
import { getDesignToken, openDesign } from "@canva/design";
import type { Font, ImageRef, FontRef } from "@canva/asset";
Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
Object.assign(globalThis, { TextEncoder });
const f = { family: "Unit", sizePx: 20, weight: 400, italic: false, letterSpacingEm: 0 };
const m = new FixedMeasurer();
const apply = (src: string, edits: { index: number; length: number; text: string }[]) =>
  edits.reduce((s, e) => s.slice(0, e.index) + e.text + s.slice(e.index + e.length), src);

const deck: IdentifiedBox[] = Array.from({ length: 100 }, (_, n) =>
  [
    { label: "TITLE" as const, text: "Market " + (n + 1) },
    { label: "BODY" as const, text: n + 1 + " stores" },
  ].map((r) => ({ ...r, slide: n + 1, pageId: "p" + (n + 1), fingerprint: "box " + n, n: 1 })),
).flat();

test("one revision follows its page through 100 rotations of a 100-page deck", async () => {
  const story = (await storyOut("d", deck)).replace("BODY: 42 stores", "BODY: 420 stores");
  for (let offset = 0; offset < 100; offset++) {
    const live = deck.map((b) => ({ ...b, slide: 1 + ((b.slide + offset - 1) % 100) }));
    const file = await storyIn("d", story, live);
    expect(file.problems).toEqual([]);
    const result = matchCopy(file.boxes, live);
    expect(result.problems).toEqual([]);
    expect(result.changes).toMatchObject([{ box: { pageId: "p42" }, text: "420 stores" }]);
  }
}, 20000);

test("foreign, stale, partial and duplicate headers stop before a write", async () => {
  const original = deck.slice(0, 2),
    text = await storyOut("d", original);
  await expect(storyIn("other", text, original)).rejects.toThrow();
  await expect(storyIn("d", text, [{ ...original[0], fingerprint: "moved" }, original[1]])).rejects.toThrow();
  for (const s of [text + text, text.replace(/\[.*\]/, ""), text.split("\n")[0]])
    await expect(storyIn("d", s, original)).rejects.toThrow();
});

test("numbering, exclusions, restarts, reference identity, stale targets", () => {
  const labels = numbering(
    { values: {}, firstNumbered: 2, pad: false, prefix: "A", omit: "3", chapters: "5=B", roman: true },
    6,
  );
  expect(labels.map((l) => l.page)).toEqual(["", "AI", "", "AII", "BI", "BII"]);
  const raw = "intro=Hello\n@closing=4";
  const { links, values } = namedValues(
    raw,
    ["a", "b", "c", "d"],
    labels.map((x) => x.page),
    {},
  );
  expect(values).toEqual({ intro: "Hello", closing: "AII" });
  expect(
    namedValues(
      raw,
      ["a", "d", "c", "b"],
      labels.map((x) => x.page),
      links,
    ).values.closing,
  ).toBe("AI");
  expect(() => namedValues(raw, ["a", "b"], ["A", "B"], links)).toThrow();
});
test("repeated named field updates preserve neighbours and unfill", () => {
  const src = "🙂 {speaker_name} {page} {unknown} {a}";
  let s = src;
  for (let i = 0; i < 100; i++) {
    s = apply(s, fieldEdits(s, { speaker_name: "Role " + i, page: String(i), a: "last" }));
    expect(fieldsPlain(s)).toBe("🙂 Role " + i + " " + i + " {unknown} last");
    expect(unfill(s)).toBe(src);
  }
});
test("explicit breaks and widow protection restore exact text", () => {
  const original = "A paragraph of typography\nNew words today";
  for (const edits of [
    dictionaryBreaks(original, "ty-pog-ra-phy"),
    widowBreaks(original, (t) => t.length, 40, 2, 36),
  ]) {
    let text = apply(original, edits);
    expect(text).not.toBe(original);
    expect(stripOurs(text)).toBe(original);
    stripRange({
      readPlaintext: () => text,
      replaceText: (b: { index: number; length: number }, t: string) => {
        text = apply(text, [{ ...b, text: t }]);
      },
    } as never);
    expect(text).toBe(original);
  }
  expect(() => widowBreaks("One two", (s) => s.length, 3, 2, 0)).toThrow();
  expect(keepPhrases("A B A", "X Y X", "A B")).toBe("A B X");
});
test("multi-letter caps preserve combining marks, positions and exact copy", () => {
  const text = "“A\u0301BC test";
  for (const placement of ["raised", "hanging", "dropped"] as const) {
    const plan = planDropCap(text, f, 1.4, { top: 100, left: 200 }, m, { lines: 3, letters: 2, placement });
    if (!plan) throw new Error("Expected cap");
    expect(plan.letter).toBe("“A\u0301B");
    expect(plan.letter + plan.rest).toBe(text);
    expect(plan.lines).toBe(placement === "raised" ? 1 : 3);
    expect(plan.indent === 0).toBe(placement === "hanging");
  }
});
test("refuse impossible widths, height caps and exact line requests", () => {
  for (const [gap, maxHeight] of [
    [100, 0],
    [5, 20],
  ])
    expect(() =>
      planColumns("One two three four five six seven eight nine", { left: 0, top: 0, width: 90 }, 2, gap, f, 1.4, m, {
        mode: "pretty",
        threadId: 1,
        breakChar: "\n",
        maxHeight,
      }),
    ).toThrow();
  expect(() => fitHeadline("One", f, 1.2, { width: 90 }, m, { maxLines: 3, exactLines: true })).toThrow();
  expect(
    fitHeadline("Two short lines", f, 1.2, { width: 170 }, m, { maxLines: 2, exactLines: true }).lines,
  ).toHaveLength(2);
});
test("decimal points align without changing digits", () => {
  const text = "Item\tUnits\nOne\t1.25\nTwo\t129.4";
  const r = layoutTabs({ text, width: 600, font: f, leader: "none", kind: "table", decimal: "." }, m);
  expect(stripTabs(r.text)).toBe(text);
  const x = r.text
    .split("\n")
    .slice(1)
    .map((row) => m.width(row.split(".")[0], f));
  expect(Math.abs(x[0] - x[1])).toBeLessThan(1);
});
test("manual fade position and fixed grain", () => {
  const settings = { ...DEFAULT_FEATHER, from: "left" as const, color: "#123456", seed: 11 };
  const first = renderFeather(settings, 64, 40);
  expect(first).toEqual(renderFeather(settings, 64, 40));
  expect(first).not.toEqual(renderFeather({ ...settings, offset: 0.3 }, 64, 40));
});
test("page and cell syntax preserve intent", () => {
  expect(pagesFor("all,!2-4,!6", 7)).toEqual([1, 5, 7]);
  expect(pagesFor("even,!2,1", 5)).toEqual([1, 4]);
  for (const s of ["", "odd,", "1-400", "0", "12-2", "1,!1", "-1", "all,!all"]) expect(() => pagesFor(s, 10)).toThrow();
  expect(pastedCells('one\t"two\ntwo"\t"three""s"\n')).toEqual(["one", "two\ntwo", 'three"s']);
  expect(() => pastedCells('"unclosed')).toThrow();
  expect(() => weightMap("normal=fake", ["normal"])).toThrow();
  expect(firstBaseline(20, 1.5, 0.9, 0.2)).toBeCloseTo(22);
  expect(resize({ left: 40, top: 50, width: 100, height: 40 }, 20, 10, "bottom right")).toMatchObject({
    left: 120,
    top: 80,
  });
});

const text = (i: number, t = "Copy " + i): Item => ({
  index: i,
  left: 10,
  top: i * 50,
  width: 100 + 10 * i,
  height: 30,
  transparency: 0,
  rotation: 0,
  locked: false,
  kind: "text",
  font: "source",
  size: 18,
  data: { type: "text", regions: [{ text: t, formatting: { fontSize: 18 } }] },
});
const sheet = (items: Item[], n = 0): Sheet => ({ items, number: n, id: "pg" + n, ignored: 0, locked: false });
const a = sheet([text(0), text(1), text(2)]);
const picked = (patch: Partial<Settings>, ids = [0, 1], base = a) =>
  planBatch(base, ids, { ...defaults, scope: "picked", ...patch }, [base]);
test("10,000 exact matches, one protected item per page, no source mutation", async () => {
  const pages = Array.from({ length: 100 }, (_, i) =>
    sheet([...Array.from({ length: 100 }, (_, j) => text(j)), { ...text(100), locked: true }], i + 1),
  );
  const before = JSON.stringify(pages);
  const start = performance.now();
  const plan = await planBatch(a, [0], { ...defaults, scope: "deck", tool: "move", x: 15 }, pages);
  const elapsed = performance.now() - start;
  expect(plan.total).toBe(10000);
  expect(plan.ignored).toBe(100);
  expect(plan.pages[99].changes[99].item.left).toBe(25);
  expect(JSON.stringify(pages)).toBe(before);
  if (process.env.TIMING) process.stdout.write("10,000 planned moves, ms " + Math.round(elapsed) + "\n");
  expect(elapsed).toBeLessThan(1000);
});
test("all target modes and refusal paths", async () => {
  expect(() => fromSelection(sheet([text(0, "same"), text(1, "same")]), ["same"], [])).toThrow();
  expect(fromSelection(a, ["Copy 2"], [])).toEqual([2]);
  expect((await picked({ tool: "swap" })).pages[0].changes[0].item.top).toBe(50);
  expect((await picked({ tool: "width", mode: "widest" })).pages[0].changes[0].item.width).toBe(110);
  expect((await picked({ tool: "properties", properties: ["top"] })).pages[0].changes[0].item.top).toBe(0);
  expect((await picked({ tool: "gap", mode: "vertical exact", x: 8 })).pages[0].changes[0].item.top).toBe(38);
  expect((await picked({ tool: "repeat", x: 10, count: 100 })).total).toBe(200);
  expect((await picked({ tool: "join" })).total).toBe(2);
  expect((await picked({ tool: "justify" })).total).toBe(2);
  expect((await picked({ tool: "cells", input: "A\tB" })).total).toBe(2);
  expect((await picked({ tool: "duplicates" }, [0, 1], sheet([text(0), { ...text(0), index: 1 }]))).total).toBe(1);
  for (const bad of [
    { tool: "cells", input: "A" },
    { tool: "cells", input: "A\t" },
    { tool: "resize", x: -2 },
    { tool: "repeat", count: 3 },
  ] as const)
    await expect(picked(bad)).rejects.toThrow();
  const b = await planBatch(a, [0], { ...defaults, scope: "deck", tool: "paste" }, [a, sheet([], 2)]);
  expect(b.total).toBe(1);
});
test("font mapping requires a real face and replacement images require explicit filenames", async () => {
  const font = { ref: "new" as FontRef, name: "New", weights: [{ weight: "medium", styles: ["normal"] }] } as Font;
  await expect(planBatch(a, [0], { ...defaults, tool: "font" }, [a], { font })).rejects.toThrow();
  expect((await planBatch(a, [0], { ...defaults, tool: "font", input: "normal=medium" }, [a], { font })).total).toBe(3);
  const img = sheet([{ ...text(0), kind: "rect", image: "old" as ImageRef, data: { type: "rect" } }]);
  expect(
    (
      await planBatch(img, [0], { ...defaults, tool: "image", input: "a.png" }, [img], {
        images: new Map([["a.png", "new" as ImageRef]]),
      })
    ).total,
  ).toBe(1);
});
test("one sync across 100 host pages, stale final page cancels every write", async () => {
  const mock = () =>
    Array.from({ length: 100 }, (_, i) => {
      const el = { ...text(0), type: "text", text: { readTextRegions: () => [{ text: "word" }] } };
      return { id: "p" + i, type: "absolute", locked: false, elements: { toArray: () => [el] } };
    });
  let live = mock();
  const pages = live.map((p, i) => readSheet(p as never, i + 1));
  const sync = jest.fn();
  (openDesign as jest.Mock).mockImplementation(async (opts, fn) =>
    fn(
      opts.type === "current_page"
        ? { page: live[0] }
        : {
            sync,
            pageRefs: { toArray: () => live },
            helpers: {
              openPage: async (page: unknown, call: (v: unknown) => Promise<void>) => {
                await call({ page });
                return { status: "executed" };
              },
            },
          },
    ),
  );
  const plan = await planBatch(pages[0], [0], { ...defaults, scope: "deck", tool: "move", x: 10 }, pages);
  live[99].elements.toArray()[0].left = 42;
  await expect(commitBatch(plan, pages[0])).rejects.toThrow();
  expect(sync).not.toHaveBeenCalled();
  live = mock();
  await commitBatch(plan, pages[0]);
  expect(sync).toHaveBeenCalledTimes(1);
  expect(live.every((p) => p.elements.toArray()[0].left === 20)).toBe(true);
  expect(() => applyPage(plan.pages[0], live[0] as never, {} as never)).toThrow();
});

test("local font registration distinguishes a weight range from a missing italic", () => {
  const face = { weight: "300 800", style: "normal" };
  expect(coversFace(face, 700, "normal")).toBe(true);
  expect(coversFace(face, 900, "normal")).toBe(false);
  expect(coversFace(face, 700, "italic")).toBe(false);
  expect(coversFace({ ...face, weight: "400" }, 600, "normal")).toBe(false);
});

test("a range preserves deck numbering and never syncs a partial read", async () => {
  const pages = Array.from({ length: 6 }, (_, n) => ({ type: "absolute", locked: n === 2 }));
  const sync = jest.fn();
  const seen: number[] = [];
  let skip = false;
  (openDesign as jest.Mock).mockImplementation(async (_, fn) =>
    fn({
      sync,
      pageRefs: { toArray: () => pages },
      helpers: {
        openPage: async (page: unknown, visit: (o: unknown) => Promise<void>) => {
          if (skip && page === pages[4]) return { status: "skipped" };
          await visit({ page });
          return { status: "executed" };
        },
      },
    }),
  );
  const run = () =>
    eachPage(
      { pages: "odd,6,!6" },
      async (_, h, i, n) => {
        seen.push(i + 1, n);
      },
      true,
    );
  expect((await run()).locked).toBe(1);
  expect(seen).toEqual([1, 6, 5, 6]);
  skip = true;
  await expect(run()).rejects.toThrow("Nothing synced");
  expect(sync).toHaveBeenCalledTimes(1);
});

test("two parent pages can refresh the same page independently and preserve detached text", async () => {
  const box = (copy: string) => ({
    type: "text",
    locked: false,
    left: 0,
    top: 0,
    width: 100,
    height: 40,
    text: {
      readPlaintext: () => copy,
      readTextRegions: () => [{ text: copy, formatting: { fontSize: 16 } }],
      replaceText: ({ index, length }: { index: number; length: number }, v: string) => {
        copy = copy.slice(0, index) + v + copy.slice(index + length);
      },
    },
  });
  type Element = ReturnType<typeof box>;
  const makePage = (id: string, items: Element[]) => ({
    id,
    locked: false,
    type: "absolute",
    items,
    elements: {
      toArray: () => items.slice(),
      forEach: (f: (el: Element) => void) => items.forEach(f),
      delete: (el: Element) => items.splice(items.indexOf(el), 1),
      insertBefore: (_: unknown, v: Element) => items.push(v),
    },
  });
  const pages = [makePage("first", [box("Header")]), makePage("second", [box("Footer")]), makePage("target", [])];
  const helpers = {
    elementStateBuilder: {
      createTextElement: (opts: { text: { regions: { text: string }[] } }) =>
        box(opts.text.regions.map((r) => r.text).join("")),
    },
  };
  const sync = jest.fn();
  localStorage.clear();
  (getDesignToken as jest.Mock).mockResolvedValue({ token: "x." + btoa(JSON.stringify({ designId: "test" })) + ".y" });
  (openDesign as jest.Mock).mockImplementation(async (opts, fn) =>
    fn(
      opts.type === "current_page"
        ? { page: pages[2], sync }
        : {
            sync,
            pageRefs: { toArray: () => pages },
            helpers: {
              openPage: async (page: unknown, visit: (o: unknown) => Promise<void>) => {
                await visit({ page, helpers });
                return { status: "executed" };
              },
            },
          },
    ),
  );
  const run = (parent: number) => pushParent({ parent, targets: "3", onTop: true }, undefined);
  const copies = () => pages[2].items.map((item) => item.text.readPlaintext().replace(PTAG_RE, "")).sort();
  await run(1);
  await run(2);
  expect(copies()).toEqual(["Footer", "Header"]);
  expect((await detachParent("Header")).ok).toBe(true);
  pages[0].items[0] = box("Updated header");
  pages[1].items[0] = box("Updated footer");
  await run(2);
  await run(1);
  expect(copies()).toEqual(["Header", "Updated footer"]);
  expect(sync).toHaveBeenCalledTimes(5);
});

test("match lists are read only and locked pages cannot determine the widest target", async () => {
  const plan = await planBatch(a, [0], defaults, [a]);
  await expect(commitBatch(plan, a)).rejects.toThrow("Choose a tool");
  const locked = { ...sheet([text(31)], 4), locked: true };
  const result = await planBatch(a, [0], { ...defaults, tool: "width", scope: "deck", mode: "widest" }, [a, locked]);
  expect(result.pages[0].changes.map((c) => c.item.width)).toEqual([120, 120]);
  await expect(planBatch(a, [0], { ...defaults, tool: "move", scope: "picked" }, [locked])).rejects.toThrow();
});

test("a narrow but unobstructed headline starts on the first row", () => {
  const r = flowText(
    {
      text: "Hi",
      box: { top: 0, left: 0, width: 125, height: 130 },
      font: { ...f, sizePx: 90 },
      lineHeight: 1,
      align: "center",
      gap: 0,
      mode: "balance",
      breakChar: "\n",
      side: "auto",
      obstacles: [],
    },
    m,
  );
  expect(r.skipped).toBe(0);
  expect(r.text).toBe("Hi");
});
test("style replacement uses the second sample, preserves words and skips the donor", async () => {
  const base = sheet([
    text(0),
    { ...text(1), size: 36, data: { type: "text", regions: [{ text: "New", formatting: { fontSize: 36 } }] } },
    text(2),
  ]);
  const plan = await planBatch(base, [0, 1], { ...defaults, tool: "style", match: ["size"] }, [base]);
  expect(plan.total).toBe(2);
  expect(plan.pages[0].changes.map((c) => c.item.data)).toEqual(
    [0, 2].map((i) => ({ type: "text", regions: [{ text: "Copy " + i, formatting: { fontSize: 36 } }] })),
  );
});
test("a custom dictionary works without font access", async () => {
  const base = sheet([text(0, "typography")]);
  const plan = await picked({ tool: "hyphenate", input: "ty-pog-ra-phy" }, [0], base);
  expect(plan.pages[0].changes[0].inserts?.map((e) => e.index)).toEqual([7, 5, 2]);
});

test("story continuation preserves all characters across unequal boxes", () => {
  const input = "One  two three\nFour five\nSix seven eight";
  let rest = input;
  const parts = [];
  for (let i = 0; i < 10 && rest; i++) {
    const chunk = storyChunk(rest, 70 + i * 4, 1, f, m);
    rest = rest.slice(chunk.length);
    parts.push(chunk);
  }
  expect(parts.length).toBeGreaterThan(2);
  expect(parts.join("")).toBe(input);
  expect(() => storyChunk("too-wide", 10, 1, f, m)).toThrow();
  expect(() =>
    planColumns("X", { left: 0, top: 0, width: 500 }, 2, 12, f, 1.4, m, {
      maxHeight: 10,
      threadId: 1,
      breakChar: "\n",
      mode: "pretty",
    }),
  ).toThrow();
});

test("shade expansion stages exact swatches and leaves a one-channel near miss alone", () => {
  expect(stageShades(["#F00", "#800000", "#FF8080", "#810000"], { 0: "#00F" })).toEqual({
    0: "#00F",
    1: "#000080",
    2: "#8080FF",
  });
  expect(() => stageShades(["#F00", "#FFF"], { 0: "#00F", 1: "#033" })).toThrow();
});

test("property edits patch the target box in place", async () => {
  const formatParagraph = jest.fn();
  const items = [20, 32].map((fontSize, index) => ({
    type: "text",
    left: 0,
    top: index * 60,
    width: 300,
    height: 42,
    rotation: 0,
    transparency: 0,
    locked: false,
    text: {
      readPlaintext: () => "Body",
      readTextRegions: () => [{ text: "Body", formatting: { fontSize } }],
      formatParagraph,
    },
  }));
  const page = { type: "absolute", id: "single", locked: false, elements: { toArray: () => items } };
  const base = readSheet(page as never, 0);
  const result = await picked({ tool: "properties", properties: ["size"] }, [0, 1], base);
  applyPage(result.pages[0], page as never, {} as never);
  expect(formatParagraph).toHaveBeenCalledTimes(1);
  expect(formatParagraph).toHaveBeenCalledWith({ index: 0, length: 4 }, { fontSize: 20 });
});

test("a whole-word cap keeps the separator after the word when restored", () => {
  for (const indent of ["", "  ", "\t"]) {
    const plan = planDropCap(indent + "The story", f, 1.4, { top: 80, left: 80 }, m, { lines: 2, letters: 3 });
    if (!plan) throw new Error("Expected a cap");
    const cap = plan.letter + capIndent(indent.length);
    const at = capInsertion(cap, plan.rest);
    expect(plan.rest.slice(0, at) + stripOurs(cap) + plan.rest.slice(at)).toBe(indent + "The story");
  }
  expect(() => capInsertion(capIndent(2), "story")).toThrow();
});
