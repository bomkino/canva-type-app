import { FixedMeasurer } from "../measure";
import { breakParagraph } from "../breaker";
import { flowText } from "../flow";
import { stripOurs, encodeThreadTag, decodeThreadTag, ZWSP } from "../markers";
import { planColumns, joinThread } from "../columns";
import { fitHeadline } from "../fit";
import { applyCleanups, findStyleRanges, STYLE_PRESETS } from "../rules";
import { renderGradient } from "../gradient";
import { planDropCap } from "../dropcap";
import { detectRoles } from "../roles";

const m = new FixedMeasurer(0.5);
const font = { family: "Test", weight: 400, italic: false, sizePx: 20, letterSpacingEm: 0 };
const TEXT =
  "She was the kind of person who smiled at strangers and then spent the whole bus ride home wondering if they had seen right through her. Every thought arrived uninvited, sat down, and refused to leave.";

test("pretty breaks fit the slot and avoid a lonely last word", () => {
  const lines = breakParagraph(TEXT, m, font, { mode: "pretty", slot: () => ({ x: 0, width: 400 }) });
  for (const l of lines) expect(l.width).toBeLessThanOrEqual(400);
  const last = lines[lines.length - 1].text.split(" ");
  expect(last.length).toBeGreaterThan(1);
  expect(lines.map((l) => l.text).join(" ")).toBe(TEXT);
});

test("balance makes lines even", () => {
  const h = "The kind of person who smiled at strangers";
  const lines = breakParagraph(h, m, font, { mode: "balance", slot: () => ({ x: 0, width: 300 }) });
  const ws = lines.map((l) => l.width);
  expect(Math.max(...ws) - Math.min(...ws)).toBeLessThan(80);
});

test("flow around a box on the right shortens lines next to it, and strips back", () => {
  const r = flowText(
    {
      text: TEXT,
      box: { left: 0, top: 0, width: 500, height: 300 },
      font,
      lineHeight: 1.4,
      align: "start",
      obstacles: [{ kind: "box", rect: { left: 300, top: 0, width: 200, height: 100 } }],
      gap: 16,
      side: "auto",
      mode: "pretty",
      breakChar: "\n",
    },
    m,
  );
  expect(r.lines[0].slotWidth).toBeLessThan(300);
  expect(r.lines[r.lines.length - 1].slotWidth).toBe(500);
  expect(stripOurs(r.text)).toBe(TEXT);
  expect(r.text).toContain(ZWSP + "\n");
});

test("flow around a box on the left pads line starts", () => {
  const r = flowText(
    {
      text: TEXT,
      box: { left: 0, top: 0, width: 500, height: 300 },
      font,
      lineHeight: 1.4,
      align: "start",
      obstacles: [{ kind: "ellipse", rect: { left: -50, top: 0, width: 200, height: 120 } }],
      gap: 10,
      side: "auto",
      mode: "pretty",
      breakChar: "\n",
    },
    m,
  );
  expect(r.padded).toBeGreaterThan(0);
  expect(stripOurs(r.text)).toBe(TEXT);
});

test("thread tags round trip", () => {
  const t = encodeThreadTag(1234, 2);
  expect(decodeThreadTag("abc" + t + "def")).toEqual({ threadId: 1234, index: 2 });
  expect(stripOurs(t + "hello")).toBe("hello");
});

test("columns split and join back", () => {
  const long = [TEXT, TEXT, TEXT].join("\n");
  const plan = planColumns(long, { left: 0, top: 0, width: 900 }, 3, 30, font, 1.4, m, {
    mode: "pretty",
    breakChar: "\n",
    threadId: 7,
  });
  expect(plan.boxes).toHaveLength(3);
  expect(Math.abs(plan.boxes[0].lines - plan.boxes[2].lines)).toBeLessThanOrEqual(2);
  const joined = joinThread(plan.boxes.map((b) => b.text));
  expect(joined.replace(/\s+/g, " ")).toBe(long.replace(/\s+/g, " "));
});

test("fit headline fills the width", () => {
  const r = fitHeadline("Midnight Harbour", font, 1, { width: 800 }, m, { maxLines: 2 });
  const w = Math.max(...r.lines.map((l) => m.width(l, { ...font, sizePx: r.sizePx })));
  expect(w).toBeLessThanOrEqual(800);
  expect(w).toBeGreaterThan(700);
});

test("cleanups", () => {
  const t = applyCleanups(`She said "it's 10 min"... Ada Lovelace -- in 1990-95`, new Set(["quotes", "dashes", "ellipsis", "keepNames", "keepNumbers"]), ["Ada Lovelace"]);
  expect(t).toBe("She said “it’s 10\u00A0min”… Ada\u00A0Lovelace — in 1990–95");
});

test("style ranges for stars", () => {
  const rule = STYLE_PRESETS.find((r) => r.id === "titles");
  if (!rule) throw new Error("Missing title rule");
  const r = findStyleRanges("Like *Fleabag* meets *Severance*.", rule);
  expect(r).toHaveLength(2);
  expect(r[0].strip).toBeDefined();
});

test("gradient renders", () => {
  const px = renderGradient({ kind: "linear", angle: 0, easing: "smooth", grain: 0.2, stops: [{ color: "#000000", alpha: 1, at: 0 }, { color: "#ffffff", alpha: 1, at: 1 }] }, 64, 8);
  expect(px[0]).toBeLessThan(20);
  expect(px[(63) * 4]).toBeGreaterThan(230);
});

test("drop cap plan", () => {
  const p = planDropCap("“Once upon a time", font, 1.4, { left: 100, top: 100 }, m, { lines: 3 });
  if (!p) throw new Error("Missing drop cap plan");
  expect(p.letter).toBe("“O");
  expect(p.rest.startsWith("nce")).toBe(true);
  expect(p.capFont.sizePx).toBeGreaterThan(font.sizePx * 2);
});

test("roles", () => {
  const { roles } = detectRoles([
    { key: "a", fontSize: 24, chars: 900 },
    { key: "b", fontSize: 96, chars: 30 },
    { key: "c", fontSize: 40, chars: 80 },
    { key: "d", fontSize: 16, chars: 50 },
  ]);
  expect(roles.map((r) => r.id)).toEqual(["display", "heading", "body", "small"]);
});
