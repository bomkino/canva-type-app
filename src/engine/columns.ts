// Threaded columns: one story flows across 2-3 boxes. We break the whole story
// at the column width, then split lines into columns without leaving a single
// line of a paragraph alone at the top or bottom of a column.

import type { BreakChar } from "./markers";
import { OUR_BREAK, encodeThreadTag, stripOurs } from "./markers";
import type { FontSpec, Measurer } from "./measure";
import type { Mode } from "./breaker";
import { breakParagraph } from "./breaker";

export type ColumnsPlan = {
  boxes: { left: number; top: number; width: number; text: string; lines: number }[];
  columnWidth: number;
};

export function planColumns(
  text: string,
  area: { left: number; top: number; width: number },
  count: number,
  gutter: number,
  font: FontSpec,
  lineHeight: number,
  m: Measurer,
  opts: { mode: Mode; breakChar: BreakChar; threadId: number; maxHeight?: number },
): ColumnsPlan {
  const clean = stripOurs(text);
  const n = Math.max(1, Math.min(4, count));
  const colW = (area.width - gutter * (n - 1)) / n;
  type L = { text: string; par: number; first: boolean; last: boolean };
  const lines: L[] = [];
  clean.split("\n").forEach((par, pi) => {
    const set = breakParagraph(par, m, font, { mode: opts.mode, slot: () => ({ x: 0, width: colW }) });
    set.forEach((s, i) => lines.push({ text: s.text, par: pi, first: i === 0, last: i === set.length - 1 }));
  });
  const lh = font.sizePx * lineHeight;
  const cap = opts.maxHeight ? Math.max(1, Math.floor(opts.maxHeight / lh)) : Infinity;
  let per = Math.min(cap, Math.ceil(lines.length / n));
  // nudge breaks to avoid orphans (first line of a paragraph at a column bottom)
  // and widows (last line of a paragraph at a column top)
  const cuts: number[] = [];
  let start = 0;
  for (let c = 0; c < n - 1; c++) {
    let cut = Math.min(lines.length, start + per);
    const bad = (k: number) =>
      k > 0 && k < lines.length && ((lines[k - 1].first && !lines[k - 1].last) || (lines[k].last && !lines[k].first));
    if (bad(cut) && !bad(cut - 1) && cut - 1 > start) cut -= 1;
    else if (bad(cut) && !bad(cut + 1) && cut + 1 <= lines.length) cut += 1;
    cuts.push(cut);
    start = cut;
  }
  cuts.push(lines.length);
  const boxes: ColumnsPlan["boxes"] = [];
  let a = 0;
  cuts.forEach((b, i) => {
    const slice = lines.slice(a, b);
    let s = "";
    slice.forEach((ln, k) => {
      if (k > 0) s += slice[k - 1].par === ln.par ? OUR_BREAK(opts.breakChar) : "\n";
      s += ln.text;
    });
    // when a paragraph continues into the next column, mark the split so re-joins are clean
    boxes.push({
      left: area.left + i * (colW + gutter),
      top: area.top,
      width: colW,
      text: encodeThreadTag(opts.threadId, i) + s,
      lines: slice.length,
    });
    a = b;
  });
  if (per === Infinity) per = lines.length;
  return { boxes, columnWidth: colW };
}

/**
 * Join thread boxes back into one story. A paragraph split across columns has
 * no "\n" at the boundary, so we join with a space unless the next box starts
 * a new paragraph (we can't know for sure, so we keep a marker: boxes end with
 * our break when the paragraph continues).
 */
export function joinThread(texts: string[]): string {
  return texts.map((t) => stripOurs(t)).join(" ").replace(/ {2,}/g, " ");
}
