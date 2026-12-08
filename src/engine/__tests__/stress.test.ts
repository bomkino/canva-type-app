// Randomised stress tests: thousands of odd texts, boxes and obstacles.
// What must always hold: what we add strips back to exactly what the author
// typed, lines fit their slots, nothing is lost between columns, and a Canva
// range edited in place ends up identical after Original.

import type { FontSpec, Measurer } from "../measure";
import { breakParagraph } from "../breaker";
import { flowText, type Side } from "../flow";
import { stripOurs, ZWSP, WJ } from "../markers";
import { planColumns } from "../columns";
import { renderGradient, type GradientKind } from "../gradient";
import type { Obstacle } from "../shapes";
import { applyLaid, removeSpacers, stripRange, SPACER } from "../../canva/edit";

// a measurer with uneven glyph widths, like a real font
class VarMeasurer implements Measurer {
  width(text: string, f: FontSpec) {
    let w = 0;
    for (const ch of text) {
      if (/[\u200B-\u200D\u2060\u2063]/.test(ch)) continue;
      const k =
        ch === " " ? 0.26 : ch === "\u00A0" ? 0.26 : ch === "\u2007" ? 0.55 : ch === "\u2009" ? 0.2 : ch === "\u200A" ? 0.08 :
        /[ilj.,'’:;!|]/.test(ch) ? 0.25 : /[mwMW@—]/.test(ch) ? 0.85 : /[A-Z]/.test(ch) ? 0.65 : ch.codePointAt(0)! > 0xffff ? 1 : 0.52;
      w += (k + f.letterSpacingEm) * f.sizePx;
    }
    return w;
  }
  metrics() {
    return { capHeight: 0.7, ascent: 0.9, descent: 0.25 };
  }
  isExact() {
    return true;
  }
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

const WORDS = [
  "she", "was", "the", "kind", "of", "person", "who", "smiled", "at", "strangers", "Midnight", "Harbour", "—", "–",
  "self-aware", "well‑known", "co-host", "“quoted”", "‘single’", "it’s", "£2.4m", "50%", "Ep\u00A04", "Ada\u00A0Lovelace",
  "extraordinarily", "antidisestablishmentarianism", "a", "I", "ok…", "😀", "naïve", "café", "(aside)", "x", "2024–2025", "Ada’s",
  "re-\u200Bentry", "and/or", "S01", "-", "…", "“", "”",
];

function randomText(r: () => number): string {
  const pars: string[] = [];
  const n = 1 + Math.floor(r() * 4);
  for (let p = 0; p < n; p++) {
    if (r() < 0.12) {
      pars.push("");
      continue;
    }
    const k = 1 + Math.floor(r() * 40);
    const ws: string[] = [];
    for (let i = 0; i < k; i++) ws.push(WORDS[Math.floor(r() * WORDS.length)]);
    // authors type double spaces and tabs sometimes
    pars.push(ws.map((w, i) => (i && r() < 0.06 ? (r() < 0.5 ? "  " : "\t") : i ? " " : "") + w).join(""));
  }
  return pars.join("\n");
}

function randomObstacles(r: () => number, W: number): Obstacle[] {
  const out: Obstacle[] = [];
  const n = Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const w = 40 + r() * W * 0.6;
    const h = 40 + r() * 300;
    const rect = { left: -50 + r() * (W + 50), top: -40 + r() * 400, width: w, height: h };
    const kind = r();
    if (kind < 0.4) out.push({ kind: "box", rect });
    else if (kind < 0.8) out.push({ kind: "ellipse", rect });
    else {
      const rows: [number, number][] = [];
      for (let y = 0; y < 40; y++) {
        const c = 0.5 + Math.sin(y / 6) * 0.2;
        const hw = 0.1 + r() * 0.3;
        rows.push(r() < 0.1 ? [-1, -1] : [Math.max(0, c - hw), Math.min(1, c + hw)]);
      }
      out.push({ kind: "mask", rect, rows } as Obstacle);
    }
  }
  return out;
}

// a stand-in for Canva's RichtextRange: plain text plus a run-format per character
class MockRange {
  text: string;
  fmt: number[];
  constructor(t: string) {
    this.text = t;
    this.fmt = Array.from({ length: t.length }, (_, i) => i % 7); // pretend inline styles (UTF-16 units, like Canva)
  }
  readPlaintext() {
    return this.text;
  }
  replaceText(r: { index: number; length: number }, s: string) {
    if (r.index < 0 || r.index + r.length > this.text.length) throw new Error("out of range");
    const keep = this.fmt[r.index] ?? 0;
    this.text = this.text.slice(0, r.index) + s + this.text.slice(r.index + r.length);
    this.fmt.splice(r.index, r.length, ...new Array(s.length).fill(keep));
  }
}

const m = new VarMeasurer();
const SIDES: Side[] = ["auto", "left", "right", "both", "jump", "inside"];
const ALIGNS = ["start", "center", "end", "justify"] as const;
const MODES = ["pretty", "balance", "greedy"] as const;

test("flow: 1500 random texts strip back exactly, lines fit, marks are well formed", () => {
  const r = rng(2026);
  for (let it = 0; it < 1500; it++) {
    const text = randomText(r);
    const W = 120 + r() * 900;
    const size = 10 + r() * 60;
    const font = { family: "T", weight: 400, italic: false, sizePx: size, letterSpacingEm: r() < 0.2 ? 0.05 : 0 };
    const res = flowText(
      {
        text,
        box: { left: 0, top: 0, width: W, height: 300 },
        font,
        lineHeight: 1 + r(),
        align: ALIGNS[Math.floor(r() * ALIGNS.length)],
        obstacles: randomObstacles(r, W),
        gap: Math.floor(r() * 40),
        side: SIDES[Math.floor(r() * SIDES.length)],
        mode: MODES[Math.floor(r() * MODES.length)],
        breakChar: r() < 0.5 ? "\n" : "\u2028",
        hang: r() < 0.3 ? size * 0.42 : undefined,
        dropCap: r() < 0.2 ? { lines: 2 + Math.floor(r() * 3), indent: size * 2 } : undefined,
      },
      m,
    );
    const back = stripOurs(res.text);
    if (back !== text) throw new Error(`round trip failed at ${it}:\n${JSON.stringify(text)}\n${JSON.stringify(back)}\nLAID ${JSON.stringify(res.text.slice(0, 400))}`);
    // every ZWSP starts a break, a glued break, or a pad that ends in WJ
    const bad = res.text.replace(new RegExp("\\u200B\\u200B?(\\n|\\u2028)", "g"), "").replace(/\u200B[\u00A0\u2007\u2009\u200A]*\u2060/g, "");
    if (bad.split(ZWSP).length > text.split(ZWSP).length) throw new Error(`stray mark at ${it}: ${JSON.stringify(res.text)}`);
    for (const l of res.lines) {
      // a single word longer than the slot may overflow (nothing to break); everything else fits
      if (l.text.includes(" ") && l.width > l.slotWidth + 0.5) throw new Error(`line too wide at ${it}: ${l.text} ${l.width} > ${l.slotWidth}`);
    }
  }
});

test("breaker: words are never lost or reordered", () => {
  const r = rng(7);
  for (let it = 0; it < 1500; it++) {
    const par = randomText(r).split("\n")[0];
    const font = { family: "T", weight: 400, italic: false, sizePx: 12 + r() * 50, letterSpacingEm: 0 };
    const w = 60 + r() * 800;
    const lines = breakParagraph(par, m, font, { mode: MODES[it % 3], slot: () => ({ x: 0, width: w }) });
    // lines are slices of the paragraph, in order; what sits between them is only whitespace
    let out = "";
    lines.forEach((l, i) => {
      out += l.text;
      if (i + 1 < lines.length) {
        const between = par.slice(l.end, lines[i + 1].start);
        expect(between.trim()).toBe("");
        out += between;
      }
    });
    expect(out).toBe(par.slice(lines[0]?.start ?? 0, lines[lines.length - 1]?.end ?? 0));
    expect(out.replace(/\s+/g, " ").trim()).toBe(par.replace(/\s+/g, " ").trim());
  }
});

test("canva edits: apply then Original gives back the author's exact text, styles kept", () => {
  const r = rng(99);
  for (let it = 0; it < 800; it++) {
    const text = randomText(r);
    const W = 150 + r() * 700;
    const font = { family: "T", weight: 400, italic: false, sizePx: 14 + r() * 40, letterSpacingEm: 0 };
    const res = flowText(
      { text, box: { left: 0, top: 0, width: W, height: 300 }, font, lineHeight: 1.3, align: "start", obstacles: randomObstacles(r, W), gap: 16, side: SIDES[it % SIDES.length], mode: "pretty", breakChar: "\n", hang: it % 4 === 0 ? 8 : undefined },
      m,
    );
    const range = new MockRange(text);
    const fmtBefore = [...range.fmt];
    const ok = applyLaid(range as never, res.text);
    if (!ok) throw new Error(`applyLaid refused at ${it}: ${JSON.stringify(text)}`);
    expect(range.text).toBe(res.text);
    // a second flow over already-flowed text lines up too (Re-flow)
    stripRange(range as never);
    expect(range.text).toBe(text);
    expect(applyLaid(range as never, res.text)).toBe(true);
    stripRange(range as never);
    expect(range.text).toBe(text);
    // inline styles of the author's characters survive
    expect(range.fmt).toEqual(fmtBefore);
  }
});

test("spacers: added and removed cleanly", () => {
  const range = new MockRange("One para.\nTwo para.\nThree.");
  range.replaceText({ index: 21, length: 0 }, SPACER + "\n");
  range.replaceText({ index: 10, length: 0 }, SPACER + "\n");
  expect(stripOurs(range.text)).toContain(SPACER);
  removeSpacers(range as never);
  expect(range.text).toBe("One para.\nTwo para.\nThree.");
});

test("columns: no character is lost or duplicated", () => {
  const r = rng(5);
  const vis = (t: string) => stripOurs(t).replace(/[\s\u200B-\u200D\u2060\u2063]/g, "");
  for (let it = 0; it < 500; it++) {
    const text = randomText(r) + "\n" + randomText(r);
    const font = { family: "T", weight: 400, italic: false, sizePx: 12 + r() * 20, letterSpacingEm: 0 };
    const plan = planColumns(text, { left: 0, top: 0, width: 400 + r() * 1200 }, 1 + Math.floor(r() * 3), 32, font, 1.4, m, { mode: "pretty", breakChar: "\n", threadId: 5 });
    expect(plan.boxes.map((b) => vis(b.text)).join("")).toBe(vis(text));
  }
});

test("gradients: every kind renders finite pixels in range", () => {
  const kinds: GradientKind[] = ["linear", "radial", "corner", "conic", "mesh", "aurora"];
  for (const kind of kinds)
    for (const space of ["oklab", "oklch"] as const) {
      const px = renderGradient(
        { kind, angle: 33, easing: "smooth", grain: 0.5, grainSize: 2, warp: 0.6, vignette: 0.5, space, stops: [{ color: "#000000", alpha: 1, at: 0 }, { color: "#FF00AA", alpha: 0.5, at: 0.5 }, { color: "#FFFFFF", alpha: 1, at: 1 }] },
        64,
        36,
      );
      for (let i = 0; i < px.length; i++) if (!Number.isFinite(px[i]) || px[i] < 0 || px[i] > 255) throw new Error(`${kind} bad pixel`);
    }
});
void WJ;

test("stand out: fade is solid at the text edge, clear over the subject, finite everywhere", () => {
  const { findSubject, renderFeather, DEFAULT_FEATHER } = require("../feather");
  // a fake photo: dark room with a skin-toned face on the right
  const w = 96, h = 64;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const face = (x - 70) ** 2 + (y - 28) ** 2 < 140;
      d.set(face ? [224, 172, 140, 255] : [30, 28, 34, 255], i);
    }
  const sub = findSubject(d, w, h);
  expect(sub.cx).toBeGreaterThan(0.6);
  const px = renderFeather({ ...DEFAULT_FEATHER, from: "left", color: "#201B18", melt: { right: false, top: false, bottom: false } }, 200, 133, sub);
  const a = (x: number, y: number) => px[(y * 200 + x) * 4 + 3];
  expect(a(2, 66)).toBeGreaterThan(245); // text side: solid
  expect(a(146, 58)).toBeLessThan(40); // face: clear
  for (let i = 0; i < px.length; i++) if (!Number.isFinite(px[i])) throw new Error("bad pixel");
});
