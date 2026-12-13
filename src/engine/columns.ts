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
  if(!Number.isFinite(colW)||colW<=0||gutter<0)throw new Error("Gutters leave no room for text.");
  type L = { text: string; par: number; first: boolean; last: boolean };
  const lines: L[] = [];
  clean.split("\n").forEach((par, pi) => {
    const set = breakParagraph(par, m, font, { mode: opts.mode, slot: () => ({ x: 0, width: colW }) });
    set.forEach((s, i) => lines.push({ text: s.text, par: pi, first: i === 0, last: i === set.length - 1 }));
  });
  const lh = font.sizePx * lineHeight;
  const cap = opts.maxHeight ? Math.floor(opts.maxHeight / lh) : Infinity;
  if(opts.maxHeight&&lines.length>cap*n)throw new Error("Story exceeds the requested column height. Add columns or raise the limit.");
  // nudge breaks to avoid orphans (first line of a paragraph at a column bottom)
  // and widows (last line of a paragraph at a column top)
  const cuts: number[] = [];
  let start = 0;
  for (let c = 0; c < n - 1; c++) {
    const per=Math.min(cap,Math.ceil((lines.length-start)/(n-c)));
    let cut = Math.min(lines.length, start + per);
    const bad = (k: number) =>
      k > 0 && k < lines.length && ((lines[k - 1].first && !lines[k - 1].last) || (lines[k].last && !lines[k].first));
    if (bad(cut) && !bad(cut - 1) && cut - 1 > start && lines.length-(cut-1)<=cap*(n-c-1)) cut -= 1;
    else if (bad(cut) && !bad(cut + 1) && cut + 1 <= lines.length&&cut+1-start<=cap) cut += 1;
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

/** Take a prefix for one existing text box. The next box may have a different face or width.
 * At an explicit paragraph boundary keep the return as part of the prefix.
 * Reading all chunks in sequence always reproduces the original string.
 */
export function storyChunk(source:string, width:number, lines:number, font:FontSpec, m:Measurer) {
  if (!Number.isInteger(lines)||lines<1||!Number.isFinite(width)||width<=0)throw new Error("Choose a positive box width and line count.");
  let start=0;
  while(start<source.length&&lines>0){
    const end=source.indexOf("\n",start);
    const paragraph=source.slice(start,end<0?source.length:end);
    const rows=breakParagraph(paragraph,m,font,{mode:"greedy",maxLines:lines+1,slot:()=>({x:0,width})});
    if(rows.slice(0,lines).some(r=>r.width>width))throw new Error("A word is too wide for its destination.");
    if(rows.length>lines)return source.slice(0,start+rows[lines].start);
    lines-=rows.length;
    start=end<0?source.length:end+1;
  }
  return source.slice(0,start);
}
