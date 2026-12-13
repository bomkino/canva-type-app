// Flow text around obstacles inside one text box. The output is one string for
// the box: our breaks end each line, a line that starts further right begins
// with an invisible pad run, and when text runs on both sides of a picture the
// two halves of a line are joined by a pad that jumps the picture.
// Everything we add can be stripped back to the author's text.

import type { BreakChar } from "./markers";
import { ZWSP, makePad, stripOurs } from "./markers";
import type { FontSpec, Measurer } from "./measure";
import type { Mode, SetLine } from "./breaker";
import { breakParagraph } from "./breaker";
import type { Obstacle, Rect } from "./shapes";
import { spanInBand } from "./shapes";

/**
 * Where text goes around a picture:
 * auto = widest side, left / right = that side only, both = both sides (text jumps the picture),
 * jump = no text beside it (text continues below), inside = text fills the shape.
 */
export type Side = "auto" | "left" | "right" | "both" | "jump" | "inside";

export type FlowInput = {
  text: string; // may contain our old marks; they are removed first
  box: Rect; // the text box on the page (width matters; height grows)
  font: FontSpec;
  /** Per-paragraph fonts when a box mixes sizes (falls back to `font`). */
  paragraphFonts?: (FontSpec | undefined)[];
  lineHeight: number; // multiple of font size (Canva line height)
  paragraphLineHeights?: (number | undefined)[];
  align: "start" | "center" | "end" | "justify";
  obstacles: Obstacle[];
  gap: number; // px kept clear around obstacles
  side: Side;
  mode: Mode;
  breakChar: BreakChar;
  /** Lines at the top that must start after a drop cap. */
  dropCap?: { lines: number; indent: number };
  /** Hang opening quotes into the margin: the box moves left by this much; other lines get padded. */
  hang?: number;
  minSlot?: number; // a slot narrower than this is skipped (text jumps below)
};

export type FlowResult = {
  text: string;
  lines: SetLine[];
  padded: number;
  skipped: number;
  /** Lines with text on both sides of a picture. */
  split: number;
  warnings: string[];
};

type Seg = { x: number; width: number };

/** Free horizontal segments for a band, inside [0,W] in box coordinates, left to right. */
export function freeSegments(box: Rect, y0: number, y1: number, obstacles: Obstacle[], gap: number, side: Side): Seg[] {
  const W = box.width;
  if (side === "inside") {
    // text lives inside the shapes: the free space is the shapes' own spans, inset by the gap
    const segs: Seg[] = [];
    for (const o of obstacles) {
      const top = spanInBand(o, y0, y0 + 0.01);
      const bot = spanInBand(o, y1 - 0.01, y1);
      if (!top || !bot) continue;
      const a = Math.max(top[0], bot[0]) - box.left + gap;
      const b = Math.min(top[1], bot[1]) - box.left - gap;
      if (b - a > 0) segs.push({ x: Math.max(0, a), width: Math.min(W, b) - Math.max(0, a) });
    }
    return segs.sort((p, q) => p.x - q.x);
  }
  const spans: [number, number][] = [];
  for (const o of obstacles) {
    const s = spanInBand(o, y0 - gap, y1 + gap);
    if (!s) continue;
    const a = s[0] - box.left - gap;
    const b = s[1] - box.left + gap;
    if (b <= 0 || a >= W) continue;
    spans.push([Math.max(0, a), Math.min(W, b)]);
  }
  if (spans.length === 0) return [{ x: 0, width: W }];
  if (side === "jump") return [];
  spans.sort((p, q) => p[0] - q[0]);
  const merged: [number, number][] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  const free: Seg[] = [];
  let cur = 0;
  for (const [a, b] of merged) {
    if (a > cur) free.push({ x: cur, width: a - cur });
    cur = Math.max(cur, b);
  }
  if (cur < W) free.push({ x: cur, width: W - cur });
  if (free.length === 0) return [];
  if (side === "both") return free;
  const widest = free.reduce((p, q) => (q.width > p.width ? q : p));
  if (side === "left") return [free.find((f) => f.x === 0) ?? widest];
  if (side === "right") return [[...free].reverse().find((f) => Math.abs(f.x + f.width - W) < 0.5) ?? widest];
  return [widest];
}

/** Kept for callers that want one segment. */
export function freeSlot(box: Rect, y0: number, y1: number, obstacles: Obstacle[], gap: number, side: Side): Seg {
  const s = freeSegments(box, y0, y1, obstacles, gap, side === "both" ? "auto" : side);
  return s[0] ?? { x: 0, width: 0 };
}

const OPEN_QUOTES = /^[“‘"'(«]+/;

export function flowText(inp: FlowInput, m: Measurer): FlowResult {
  const clean = stripOurs(inp.text);
  const paragraphs = clean.split("\n");
  const warnings: string[] = [];
  const W = inp.box.width;

  let y = 0; // top of the next line, box coordinates
  const outPars: string[] = [];
  const all: SetLine[] = [];
  let padded = 0;
  let skipped = 0;
  let split = 0;
  let blocked = false;
  let globalLine = 0;

  // "auto": choose one side for the whole wrap, so text never hops across a picture from row to row
  let side = inp.side;
  if (side === "auto" && inp.obstacles.length) {
    const step = inp.font.sizePx * inp.lineHeight;
    const bottom = Math.max(...inp.obstacles.map((o) => o.rect.top + o.rect.height)) - inp.box.top + inp.gap;
    let L = 0;
    let R = 0;
    for (let yy = 0; yy < bottom; yy += step) {
      const segs = freeSegments(inp.box, inp.box.top + yy, inp.box.top + yy + step, inp.obstacles, inp.gap, "both");
      if (segs.length === 1 && segs[0].width >= W - 0.5) continue; // nothing in the way on this row
      for (const sg of segs) {
        if (sg.x < 0.5) L += sg.width;
        else if (sg.x + sg.width > W - 0.5) R += sg.width;
      }
    }
    side = R > L * 1.02 ? "right" : "left";
  }

  for (let p = 0; p < paragraphs.length; p++) {
    const par = paragraphs[p];
    const font = inp.paragraphFonts?.[p] ?? inp.font;
    const lh = font.sizePx * (inp.paragraphLineHeights?.[p] ?? inp.lineHeight);
    // A full-width line is always usable, even if a headline is only a few glyphs wide.
    const minSlot = Math.min(W, inp.minSlot ?? Math.max(font.sizePx * 7, Math.min(W * 0.3, font.sizePx * 12)));
    const banned = new Set<number>(); // row tops where a word can't fit beside the picture
    const glyph = (ch: string) => (m.hasGlyph ? m.hasGlyph(ch, font) : true);
    const unit = {
      figure: glyph("\u2007") ? m.width("\u2007", font) : 0,
      thin: glyph("\u2009") ? m.width("\u2009", font) : 0,
      hair: glyph("\u200A") ? m.width("\u200A", font) : 0,
      nbsp: m.width("\u00A0", font),
    };
    const hangW = inp.hang ?? 0;
    const startsWithQuote = OPEN_QUOTES.test(par);

    // Visual rows from here down: each row has 1+ segments. We build a list of
    // "slots" (row, segment) in reading order lazily as the breaker asks for them.
    type Row = { y: number; segs: Seg[]; line: number };
    const rows: Row[] = [];
    const slots: { row: number; seg: number }[] = [];
    let rowY = y;
    let rowLine = globalLine;
    const segsAt = (yy: number, line: number): Seg[] => {
      if (banned.has(Math.round(yy))) return [];
      let segs = freeSegments(inp.box, inp.box.top + yy, inp.box.top + yy + lh, inp.obstacles, inp.gap, side);
      if (inp.dropCap && line < inp.dropCap.lines) {
        const ind = inp.dropCap.indent;
        segs = segs
          .map((s) => (s.x < ind ? { x: ind, width: Math.max(0, s.width - (ind - s.x)) } : s))
          .filter((s) => s.width > 0);
      }
      if (inp.align === "center") {
        segs = segs.map((s) => {
          const h = Math.max(0, Math.min(W / 2 - s.x, s.x + s.width - W / 2));
          return { x: W / 2 - h, width: 2 * h };
        });
        segs = segs.length ? [segs.reduce((a, b) => (b.width > a.width ? b : a))] : [];
      } else if (inp.align === "end") {
        segs = segs.filter((s) => s.x + s.width >= W - 0.5).slice(-1);
      }
      return segs.filter((s) => s.width >= minSlot);
    };
    const ensureSlot = (k: number) => {
      let guard = 0;
      while (slots.length <= k) {
        let segs = segsAt(rowY - y + y, rowLine);
        while (segs.length === 0 && guard < 80) {
          rows.push({ y: rowY, segs: [], line: rowLine }); // an empty row we skip
          rowY += lh;
          rowLine++;
          guard++;
          segs = segsAt(rowY, rowLine);
        }
        if (segs.length === 0) {
          blocked = true;
          segs = [{ x: 0, width: W }];
        }
        rows.push({ y: rowY, segs, line: rowLine });
        segs.forEach((_, i) => slots.push({ row: rows.length - 1, seg: i }));
        rowY += lh;
        rowLine++;
      }
      return slots[k];
    };
    const slotFn = (k: number) => {
      const s = ensureSlot(k);
      const seg = rows[s.row].segs[s.seg];
      // hanging quote: the first slot of a paragraph that starts with a quote gets the hang
      if (hangW <= 0) return seg;
      // the box moved left by hangW but is no wider: only the hung quote line may use the full width
      if (k === 0 && startsWithQuote) return seg;
      return { x: seg.x, width: Math.max(0, seg.width - hangW) };
    };
    let lines = breakParagraph(par, m, font, { mode: inp.mode, slot: slotFn });
    for (let pass = 0; pass < 12; pass++) {
      for (let i = 0; i < lines.length; i++) ensureSlot(i);
      // a word wider than the gap beside a picture would run into the picture: leave that row empty instead
      const bad = lines.findIndex((ln, k) => rows[slots[k].row].segs[slots[k].seg].width < W - 0.5 && ln.width > slotFn(k).width + 0.5);
      if (bad < 0) break;
      banned.add(Math.round(rows[slots[bad].row].y));
      rows.length = 0;
      slots.length = 0;
      rowY = y;
      rowLine = globalLine;
      lines = breakParagraph(par, m, font, { mode: inp.mode, slot: slotFn });
    }
    for (let i = 0; i < lines.length; i++) ensureSlot(i);

    // what the author had between each line and the next: usually one space,
    // nothing after a dash or hyphen, sometimes more spaces
    const gapAfter = lines.map((ln, i) => (i + 1 < lines.length ? par.slice(ln.end, lines[i + 1].start) : ""));

    // compose rows: each row's text, and the gap owed before the next row's text
    const parts: { text: string; owed?: string }[] = []; // one entry per visual row
    let lastRow = -1;
    let cur: { text: string; owed?: string } | undefined;
    let rowEndX = 0;
    lines.forEach((ln, i) => {
      const sl = slots[i];
      const seg = rows[sl.row].segs[sl.seg];
      if (sl.row !== lastRow) {
        if (cur) parts.push(cur);
        // empty rows we skipped (a picture covered them)
        for (let r = lastRow + 1; r < sl.row; r++) {
          parts.push({ text: "" });
          skipped++;
        }
        lastRow = sl.row;
        cur = undefined;
      }
      let x = seg.x + (hangW > 0 && !(i === 0 && startsWithQuote) ? hangW : 0);
      if (hangW > 0 && i === 0 && startsWithQuote) x = seg.x;
      const canPad = inp.align === "start" || inp.align === "justify";
      if (!cur) {
        cur = { text: "" };
        if (canPad && x > 0.5) {
          cur.text += makePad(x, unit);
          padded++;
        }
        cur.text += ln.text;
      } else {
        // second segment on the same row: the author's gap, then a pad that jumps the picture
        const gap = gapAfter[i - 1];
        const jump = Math.max(0, x - rowEndX - m.width(gap, font));
        cur.text += gap + makePad(jump, unit) + ln.text;
        split++;
      }
      cur.owed = gapAfter[i];
      rowEndX = x + m.width(ln.text, font);
      all.push({ ...ln, x });
    });
    if (cur) parts.push(cur);

    // join rows with our breaks. The first break after a text row stands for the
    // author's gap (a plain break replaces one space; extra spaces stay on the
    // line); a break that replaced nothing is glued (ZWSP ZWSP), so stripping
    // gives back exactly what was typed.
    let s = "";
    let owed: string | undefined;
    parts.forEach((row, i) => {
      if (i > 0) {
        if (owed !== undefined && owed.startsWith(" ")) {
          s += owed.slice(1) + ZWSP + inp.breakChar; // the break stands for one plain space
        } else s += (owed ?? "") + ZWSP + ZWSP + inp.breakChar; // tabs and the like stay on the line
        owed = owed !== undefined ? "" : undefined;
      }
      s += row.text;
      if (row.text) owed = row.owed;
    });
    outPars.push(s);
    y = rowY;
    globalLine = rowLine;
  }
  if (blocked) warnings.push("Something covers the whole width of the text box. Move the text or the picture.");
  if (inp.align === "justify") warnings.push("Justified text: lines beside the picture stay ragged.");
  if (inp.align === "center" && inp.obstacles.length) warnings.push("Centred text keeps its centre, so it uses the space on both sides equally.");
  if (inp.align === "end" && inp.obstacles.length) warnings.push("Right-aligned text skips rows where a picture touches the right edge.");
  return { text: outPars.join("\n"), lines: all, padded, skipped, split, warnings };
}
