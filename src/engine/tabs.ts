// Tabs and dot leaders, the InDesign way, inside one Canva text box.
// The author types cells separated by tabs ("Katie<TAB>04"). We replace each
// tab with an invisible-bracketed run of spacing (and dots, for leaders) that
// lines the next cell up at its column. Stripping puts the tab back, so the
// box can be edited and set again. Dots sit on one shared grid, so they line
// up from row to row.

import type { FontSpec, Measurer } from "./measure";

export const TAB_OPEN = "\u2062"; // invisible times: opens and closes a tab run
// A run only ever holds our spacing and dots. Matching anything else would let one
// lost mark pair the end of a run with the start of the next and swallow the cell between.
export const TAB_RE = /\u2062[\u00A0\u2007\u2009\u200A.]*\u2062/g;

export type Leader = "dots" | "none";
export type ColAlign = "left" | "right";

export type TabInput = {
  text: string; // rows by "\n", cells by "\t" (old tab runs are stripped first)
  width: number; // box width
  font: FontSpec;
  rowFonts?: (FontSpec | undefined)[];
  leader: Leader;
  /** "index": first column left, last column right with leaders. "table": numbers right, words left. */
  kind: "index" | "table";
  /** Space between columns in a table, in em. */
  gutterEm?: number;
  decimal?: "." | ",";
};

export type TabResult = { text: string; warnings: string[]; columns: number };

export const stripTabs = (t: string) => t.replace(TAB_RE, "\t");
export const hasTabRuns = (t: string) => /\u2062[\u00A0\u2007\u2009\u200A.]*\u2062/.test(t);

const NUMERIC = /^[\s(£$€₹+−-]*[\d.,:/–-]+[%)kmbn×x]*\s*$/i;

/** Spacing units we build runs from, widest first; NBSP exists in every font. */
function units(m: Measurer, f: FontSpec): [string, number][] {
  const has = (ch: string) => (m.hasGlyph ? m.hasGlyph(ch, f) : true);
  const list: [string, number][] = [["\u00A0", m.width("\u00A0", f)]];
  if (has("\u2007")) list.push(["\u2007", m.width("\u2007", f)]);
  if (has("\u2009")) list.push(["\u2009", m.width("\u2009", f)]);
  if (has("\u200A")) list.push(["\u200A", m.width("\u200A", f)]);
  return list.filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]);
}

function space(px: number, us: [string, number][]): string {
  let rest = px;
  let out = "";
  for (const [ch, w] of us) {
    const n = Math.floor(rest / w + 1e-6);
    if (n > 0) {
      out += ch.repeat(n);
      rest -= n * w;
    }
  }
  return out;
}

export function layoutTabs(inp: TabInput, m: Measurer): TabResult {
  const warnings: string[] = [];
  const rows = stripTabs(inp.text).split("\n").map((r) => r.split("\t"));
  const cols = Math.max(...rows.map((r) => r.length));
  const W = inp.width * 0.985; // a hair inside the box, so Canva never wraps a row
  const fontOf = (i: number) => inp.rowFonts?.[i] ?? inp.font;
  const cellW = (s: string, i: number) => m.width(s, fontOf(i));

  // alignment per column
  const align: ColAlign[] = [];
  for (let c = 0; c < cols; c++) {
    if (inp.kind === "index") align.push(c === 0 || c < cols - 1 ? "left" : "right");
    else {
      const cells = rows.slice(1).map((r) => r[c]).filter((x) => x !== undefined && x.trim() !== "");
      align.push(cells.length > 0 && cells.every((x) => NUMERIC.test(x)) ? "right" : "left");
    }
  }

  // column boxes: tables share the width by content; an index pushes the last column to the right edge
  const widest = Array.from({ length: cols }, (_, c) => Math.max(0, ...rows.map((r, i) => (r[c] !== undefined ? cellW(r[c], i) : 0))));
  // The first column has no leading tab to adjust. In subsequent numeric
  // columns reserve room for the largest integral AND fractional parts.
  const before=(cell:string,i:number)=>{
    const dot=cell.lastIndexOf(inp.decimal??".");
    return cellW(dot<0?cell:cell.slice(0,dot),i);
  };
  const decimalX=new Map<number,number>();
  if(inp.decimal&&inp.kind==="table")for(let c=1;c<cols;c++){
    if(align[c]!=="right")continue;
    let left=0,right=0;
    rows.forEach((r,i)=>{
      if(!i||!r[c])return;
      const w=before(r[c],i);
      left=Math.max(left,w);right=Math.max(right,cellW(r[c],i)-w);
    });
    widest[c]=Math.max(widest[c],left+right);
    decimalX.set(c,widest[c]-right);
  }
  const gut = (inp.gutterEm ?? 1.2) * inp.font.sizePx;
  const starts: number[] = [];
  if (inp.kind === "index") {
    let x = 0;
    for (let c = 0; c < cols - 1; c++) {
      starts.push(x);
      x += widest[c] + gut;
    }
    starts.push(W - widest[cols - 1]);
  } else {
    const total = widest.reduce((a, b) => a + b, 0) + gut * (cols - 1);
    const extra = Math.max(0, (W - total) / Math.max(1, cols - 1)); // spread spare room between columns
    let x = 0;
    for (let c = 0; c < cols; c++) {
      starts.push(x);
      x += widest[c] + gut + (cols > 1 ? extra : 0);
    }
    if (total > W) warnings.push("The table is wider than its box. Make the box wider or the text smaller.");
  }

  const out = rows.map((r, i) => {
    const f = fontOf(i);
    const us = units(m, f);
    const dot = ".";
    const dotStep = m.width(dot, f) + m.width("\u2009", f) * 2; // open leader: dot and air
    let line = r[0] ?? "";
    let x = cellW(line, i);
    for (let c = 1; c < r.length; c++) {
      const cell = r[c];
      const w = cellW(cell, i);
      const target = decimalX.has(c)&&i>0?starts[c]+(decimalX.get(c)??0)-before(cell,i):align[c] === "right" ? starts[c] + widest[c] - w : starts[c];
      let gap = target - x;
      if (gap < m.width(" ", f)) {
        warnings.push(`Row ${i + 1} is too long to line up. Shorten it or widen the box.`);
        gap = m.width(" ", f);
      }
      let run = "";
      const last = c === r.length - 1;
      if (inp.leader === "dots" && (inp.kind === "index" ? last : false) && gap > dotStep * 3) {
        // dots on a shared grid (measured from the box's left edge), with air either side
        const air = m.width("\u2009", f) * 2.5;
        const first = Math.ceil((x + air) / dotStep) * dotStep;
        const n = Math.floor((target - air - first) / dotStep);
        if (n >= 2) {
          run += space(first - x, us);
          for (let k = 0; k < n; k++) run += dot + (k < n - 1 ? space(dotStep - m.width(dot, f), us) : "");
          const used = first + (n - 1) * dotStep + m.width(dot, f);
          run += space(target - used, us);
        } else run = space(gap, us);
      } else run = space(gap, us);
      line += TAB_OPEN + run + TAB_OPEN + cell;
      x = target + w;
    }
    return line;
  });
  return { text: out.join("\n"), warnings: [...new Set(warnings)], columns: cols };
}
