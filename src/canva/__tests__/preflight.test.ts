import { openDesign } from "@canva/design";
import { applyRepairs, scanDeck, snapshot, changeId } from "../preflight";
import {
  pageRange,
  targetsFor,
  verifyTargets,
  defaults,
  inspect,
  repairPlan,
  type Page,
  ratio,
  reportText,
} from "../../engine/preflight";
import { fieldEdits } from "../../engine/fields";

function text(value: string, left = 10, top = 10) {
  const replaceText = jest.fn(({ index, length }: { index: number; length: number }, to: string) => {
    value = value.slice(0, index) + to + value.slice(index + length);
  });
  return {
    type: "text",
    left,
    top,
    locked: false,
    width: 100,
    height: 45,
    rotation: 0,
    transparency: 0,
    text: { readTextRegions: () => [{ text: value, formatting: { fontSize: 24, color: "#333333" } }], replaceText },
  };
}
function host(count: number) {
  const sync = jest.fn();
  const decks = Array.from({ length: count }, (_, i) => {
    const rows = [text("Slide  " + (i + 1), -4, 30)];
    return {
      id: "p" + (i + 1),
      type: "absolute",
      locked: false,
      dimensions: { width: 800, height: 500 },
      rows,
      background: { colorContainer: { ref: { type: "solid", color: "#fff" } }, mediaContainer: {} },
      elements: { toArray: () => rows },
    };
  });
  const openPage = jest.fn(async (page: (typeof decks)[number], visit: (o: unknown) => Promise<void>) => {
    await visit({ page });
    return { status: "executed" };
  });
  (openDesign as jest.Mock).mockImplementation(async (_, fn) =>
    fn({ pageRefs: { toArray: () => decks }, helpers: { openPage }, sync }),
  );
  return { decks, openPage, sync };
}

test("100 pages, one explicit decision per repair, only one sync each and a clean third pass", async () => {
  const { sync, openPage } = host(100);
  const start = await scanDeck();
  expect(openPage).toHaveBeenCalledTimes(100);
  expect(sync).not.toHaveBeenCalled();
  expect(inspect(start, defaults)).toHaveLength(200);
  const rules = { ...defaults, margin: 20 };
  const moves = repairPlan(start, rules, "margin");
  expect(moves).toHaveLength(100);
  expect(await applyRepairs(start, rules, "margin", new Set(moves.map(changeId)))).toBe(100);
  expect(sync).toHaveBeenCalledTimes(1);
  const second = await scanDeck();
  expect(inspect(second, rules)).toHaveLength(100);
  expect(second.every((p) => p.boxes[0].rect?.left === 20)).toBe(true);
  const spaces = repairPlan(second, rules, "spaces");
  expect(await applyRepairs(second, rules, "spaces", new Set(spaces.map(changeId)))).toBe(100);
  expect(sync).toHaveBeenCalledTimes(2);
  expect(inspect(await scanDeck(), rules)).toEqual([]);
});

test.each(["lock", "edit", "reorder", "resize"])("late %s on page 100 prevents sync", async (cause) => {
  const { sync, decks } = host(100);
  const pages = await scanDeck();
  const ids = new Set(repairPlan(pages, defaults, "spaces").map(changeId));
  if (cause === "lock") decks[99].rows[0].locked = true;
  if (cause === "edit") decks[99].rows[0] = text("Other", -4, 30);
  if (cause === "reorder") decks[99].id = "different";
  if (cause === "resize") decks[99].dimensions.width = 555;
  await expect(applyRepairs(pages, defaults, "spaces", ids)).rejects.toThrow(/Nothing synced/);
  expect(sync).not.toHaveBeenCalled();
});

test("the review subset respects the chosen range and skips an unreadable page", async () => {
  const { decks, openPage } = host(6);
  openPage.mockResolvedValueOnce({ status: "skipped" });
  const pages = await scanDeck("even, !4");
  expect(inspect(pages, defaults).map((f) => f.rule)).toEqual(["skipped", "spaces", "edge"]);
  expect(pages.map((p) => p.number)).toEqual([2, 6]);
  await applyRepairs(pages, defaults, "spaces", new Set(["6|#1"]));
  expect(decks[5].rows[0].text.replaceText).toHaveBeenCalledTimes(1);
  expect(decks[1].rows[0].text.replaceText).not.toHaveBeenCalled();
});

test("groups and covered text are inspected. Protected text never joins automatic fixes", () => {
  const { decks } = host(1);
  const rows = [
    {
      type: "group",
      left: 100,
      top: 20,
      locked: true,
      rotation: 0,
      contents: { toArray: () => [text("TODO  now", 5, 5)] },
    },
    text("Text  here", 350, 30),
    { type: "rect", left: 320, top: 20, width: 300, height: 100, rotation: 0 },
    text("{title}  xx"),
    text("A  phrase\u2063"),
  ];
  const page = snapshot({ ...decks[0], elements: { toArray: () => rows } } as never, 1);
  const flags = inspect([page], defaults);
  expect(page.boxes[0].rect).toMatchObject({ left: 105, top: 25 });
  expect(flags.find((f) => f.rule === "draft")).toMatchObject({ key: "#1.1", locked: true });
  expect(flags.find((f) => f.rule === "covered")?.key).toBe("#2");
  expect(page.boxes[1].background).toBeUndefined();
  expect(repairPlan([page], defaults, "spaces").map((x) => x.key)).toEqual(["#2"]);
});

test("intersections at the destination and two converging moves block repairs", () => {
  const { decks } = host(1);
  decks[0].rows[0].left = -250;
  for (const left of [20, -110]) {
    decks[0].rows.push(text("Another", left, 30));
    const page = snapshot(decks[0] as never, 1);
    expect(repairPlan([page], defaults, "margin")).toEqual([]);
    decks[0].rows.pop();
  }
});

test("text, colour, layout, links and type checks have exact thresholds", () => {
  const rect = { left: 10, top: 10, width: 130, height: 90 };
  const p: Page = {
    number: 1,
    id: "one",
    width: 160,
    height: 110,
    source: "canva",
    boxes: [
      {
        key: "#1",
        text: "Hold the the date {page} TODO",
        size: 12,
        rect,
        links: ["file:///draft"],
        colours: ["#999999"],
        background: "#FFFFFF",
      },
      { key: "#2", text: "Hold the the date {page} TODO", rect },
      { key: "#3", text: "A \uFFFD", rect: { ...rect, top: 99 } },
    ],
  };
  const result = inspect([p, { ...p, number: 2 }], { ...defaults, palette: "#333", watch: "DATE", margin: 10 });
  const hits = new Set(result.map((x) => x.rule));
  expect([...hits].sort()).toEqual(
    [
      "placeholder",
      "draft",
      "repeated",
      "watched",
      "link",
      "small",
      "colour",
      "contrast",
      "stacked",
      "glyph",
      "edge",
      "overlap",
      "duplicate",
    ].sort(),
  );
  expect(ratio("#000000", "#FFFFFF")).toBe(21);
  expect(reportText(result)).toContain("p2 · Repeated page text");
  expect(() => inspect([p], { ...defaults, palette: "rrr" })).toThrow();
});

test("markers do not manufacture warnings and rules do not alter source copy", () => {
  const marked = fieldEdits("{title}", { title: "Chapter" })[0].text;
  const p: Page = {
    id: "x",
    number: 3,
    source: "canva",
    boxes: [{ key: "#1", text: marked + " A\u200B\u200A\u2060B" }],
  };
  expect(inspect([p], defaults)).toEqual([]);
  expect(p.boxes[0].text).toContain(marked);
});

test("offline pages stay read only, including notes and hidden slides", () => {
  const p: Page = {
    id: "x",
    number: 3,
    source: "pptx",
    boxes: [{ key: "note", text: "Draft  tomorrow", note: true }],
    extra: [{ rule: "hidden", detail: "Hidden" }],
  };
  expect(inspect([p], defaults).map((f) => f.rule)).toEqual(["spaces", "hidden", "noText"]);
  expect(repairPlan([p], defaults, "spaces")).toEqual([]);
});

test("10,000 text boxes and 100 exact watch hits", () => {
  const pages: Page[] = Array.from({ length: 100 }, (_, i) => ({
    id: String(i),
    number: i + 1,
    source: "canva",
    width: 1000,
    height: 1000,
    boxes: Array.from({ length: 100 }, (_, j) => ({
      key: "#" + (j + 1),
      text: (j === 42 ? "RETIRED " : "") + "Page " + i + " item " + j,
      rect: { left: (j % 10) * 100, top: Math.floor(j / 10) * 100, width: 90, height: 80 },
    })),
  }));
  const before = performance.now();
  const flags = inspect(pages, { ...defaults, watch: "retired" });
  if (process.env.TIMING)
    process.stdout.write("10,000 boxes checked in ms " + Math.round(performance.now() - before) + "\n");
  expect(flags).toHaveLength(100);
  expect(flags.every((f) => f.key === "#43" && f.rule === "watched")).toBe(true);
});

test("ranges use the filtered pages and cannot follow a changed page order silently", async () => {
  expect(pageRange([8, 4, 3, 9, 2, 4, 11])).toBe("2-4, 8-9, 11");
  host(100);
  const pages = await scanDeck();
  const selected = targetsFor(
    pages,
    inspect(pages, defaults).filter((f) => f.page % 5 === 0),
  );
  expect(selected.ids.size).toBe(20);
  const preview = await scanDeck(selected.range);
  expect(() => verifyTargets(selected, preview)).not.toThrow();
  preview[0].id = "different";
  expect(() => verifyTargets(selected, preview)).toThrow();
});
test("a last-second foreground graphic blocks a proposed move", async () => {
  const { decks, sync } = host(1);
  const before = await scanDeck();
  const ids = new Set(repairPlan(before, defaults, "margin").map(changeId));
  const graphic = { type: "rect", left: 96, top: 35, width: 20, height: 10, rotation: 0 };
  decks[0].elements.toArray = () => [...decks[0].rows, graphic as never];
  expect(repairPlan(await scanDeck(), defaults, "margin")).toEqual([]);
  await expect(applyRepairs(before, defaults, "margin", ids)).rejects.toThrow();
  expect(sync).not.toHaveBeenCalled();
});
