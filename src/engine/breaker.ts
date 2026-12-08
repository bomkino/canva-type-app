// Line breaking with an optimal-fit search (Knuth–Plass style), tuned for
// ragged text in decks. It handles changing line widths, so the same code
// sets plain paragraphs, text wrapped around pictures, drop caps and columns.

import type { FontSpec, Measurer } from "./measure";

export type Mode =
  | "pretty" // ragged right, no lonely last word, calm rag
  | "balance" // all lines close to the same length (headlines, quotes)
  | "greedy"; // what Canva would do

export type LineSlot = { x: number; width: number };

export type BreakOptions = {
  mode: Mode;
  /** Available slot for line i (x offset from the box's left edge and width). */
  slot: (lineIndex: number) => LineSlot;
  /** Shrink every slot by this fraction so Canva never wraps our lines again. */
  safety?: number;
  /** Max lines to consider. */
  maxLines?: number;
};

/** `start`/`end` are offsets into the paragraph, so callers can read the author's exact characters. */
export type SetLine = { text: string; x: number; width: number; slotWidth: number; start: number; end: number };

type Token = { text: string; w: number; space: number; breakAfter: boolean; start: number; end: number };

/** Split a paragraph into breakable tokens. Breaks after spaces, hyphens and dashes. */
export function tokenize(par: string, m: Measurer, f: FontSpec): Token[] {
  const parts = par.match(/[^\s—–-]*[—–-]+|[^\s]+|\s+/g) ?? [];
  const out: Token[] = [];
  const spaceW = m.width(" ", f);
  let pos = 0;
  for (const p of parts) {
    const at = pos;
    pos += p.length;
    if (/^\s+$/.test(p)) {
      const last = out[out.length - 1];
      if (last) {
        const glue = p.includes("\u00A0");
        last.space = glue ? 0 : Math.max(spaceW, m.width(p, f)); // two spaces are two spaces wide
        last.breakAfter = !glue;
        if (glue) {
          last.text += p; // non-breaking space glues words
          last.end = pos;
          last.w = m.width(last.text, f);
        }
      }
      continue;
    }
    const last = out[out.length - 1];
    if (last && !last.breakAfter && last.space === 0 && last.text.endsWith("\u00A0")) {
      last.text += p;
      last.end = pos;
      last.w = m.width(last.text, f);
      last.breakAfter = /[—–-]$/.test(p);
      continue;
    }
    out.push({ text: p, w: m.width(p, f), space: 0, breakAfter: /[—–-]$/.test(p), start: at, end: pos });
  }
  // a token ending in a dash breaks with no space; a word followed by space breaks.
  // Typographer's rules: a dash never starts a line; number ranges and one-letter stubs never split.
  for (let i = 0; i + 1 < out.length; i++) {
    const t = out[i];
    const next = out[i + 1];
    if (t.space > 0 && /^[—–-]+$/.test(next.text)) t.breakAfter = false; // "word –" stays together, the break comes after the dash
    if (t.space === 0 && /\d[–-]$/.test(t.text) && /^\d/.test(next.text)) t.breakAfter = false; // 2019–2024, 16-24
    if (t.space === 0 && /(^|[^\p{L}\p{N}])[\p{L}\p{N}]-$/u.test(t.text)) t.breakAfter = false; // T-shirt, e-mail, A-list, x-ray
  }
  return out;
}

const SHORT_END = /^(a|an|I|to|of|in|on|at|by|or|&|the|and)$/i;

/** Break one paragraph into lines. Returns lines with their slot. */
export function breakParagraph(
  par: string,
  m: Measurer,
  f: FontSpec,
  opt: BreakOptions,
): SetLine[] {
  const toks = tokenize(par, m, f);
  if (toks.length === 0) {
    const s = opt.slot(0);
    return [{ text: "", x: s.x, width: 0, slotWidth: s.width, start: 0, end: 0 }];
  }
  const safety = opt.safety ?? 0.02;
  const maxLines = opt.maxLines ?? 2000;
  const n = toks.length;

  // width of tokens a..b-1 on one line (no trailing space)
  const pre: number[] = [0];
  for (let i = 0; i < n; i++) {
    const t = toks[i];
    pre.push(pre[i] + t.w + (i < n - 1 ? t.space : 0));
  }
  const lineW = (a: number, b: number) => pre[b] - pre[a] - (b - 1 < n - 1 ? toks[b - 1].space : 0);

  const slotW = (i: number) => {
    const s = opt.slot(i);
    return Math.max(0, s.width * (1 - safety));
  };

  if (opt.mode === "greedy") return greedy(par, toks, opt, lineW, slotW, maxLines);

  // DP over (token index, line index). cost[line][pos]
  type Cell = { cost: number; prev: number };
  const rows: Map<number, Cell>[] = [new Map([[0, { cost: 0, prev: -1 }]])];
  let best: { cost: number; line: number } | undefined;
  const target = opt.mode === "balance" ? averageTarget(pre[n], slotW) : 0;

  for (let li = 0; li < maxLines && rows[li] && rows[li].size > 0; li++) {
    const W = slotW(li);
    const next = new Map<number, Cell>();
    for (const [a, cell] of rows[li]) {
      for (let b = a + 1; b <= n; b++) {
        if (b < n && !toks[b - 1].breakAfter) continue;
        const w = lineW(a, b);
        const overfull = w > W;
        if (overfull && b > a + 1) break; // longer lines only get wider
        const isLast = b === n;
        let c = cell.cost + lineCost(w, W, isLast, b - a, opt.mode, target);
        if (overfull) c += 1e6; // single token too wide: allow, flagged
        if (!isLast && SHORT_END.test(toks[b - 1].text)) c += 300;
        if (isLast && b - a === 1 && a > 0) c += 5000; // lonely last word
        if (isLast && li === 1 && a > 0 && n > 3 && b - a <= 1) c += 2000;
        if (isLast) {
          const total = c;
          if (!best || total < best.cost) best = { cost: total, line: li };
          // record final state for backtracking
          const fin = rows[li + 1] ?? new Map<number, Cell>();
          const prev = fin.get(n);
          if (!prev || total < prev.cost) fin.set(n, { cost: total, prev: a });
          rows[li + 1] = fin;
          continue;
        }
        const prev = next.get(b);
        if (!prev || c < prev.cost) next.set(b, { cost: c, prev: a });
      }
    }
    if (next.size === 0) break;
    const merged = rows[li + 1] ?? new Map<number, Cell>();
    for (const [k, v] of next) {
      if (k === n) continue;
      merged.set(k, v);
    }
    rows[li + 1] = merged;
  }
  if (!best) return greedy(par, toks, opt, lineW, slotW, maxLines);

  // backtrack
  const cuts: number[] = [];
  let pos = n;
  for (let li = best.line + 1; li > 0; li--) {
    const cell = rows[li].get(pos);
    if (!cell) break;
    cuts.unshift(pos);
    pos = cell.prev;
  }
  const lines: SetLine[] = [];
  let a = 0;
  cuts.forEach((b, i) => {
    const s = opt.slot(i);
    lines.push({ text: par.slice(toks[a].start, toks[b - 1].end), x: s.x, width: lineW(a, b), slotWidth: s.width, start: toks[a].start, end: toks[b - 1].end });
    a = b;
  });
  return lines;
}

function averageTarget(total: number, slotW: (i: number) => number): number {
  const W = slotW(0) || 1;
  const k = Math.max(1, Math.ceil(total / W));
  return total / k;
}

function lineCost(w: number, W: number, isLast: boolean, words: number, mode: Mode, target: number) {
  if (W <= 0) return 1e7;
  if (mode === "balance") {
    const d = (w - target) / W;
    return 100 * d * d * 50 + 10;
  }
  // pretty: ragged right. Prefer lines that use most of the slot; the last
  // line can be short but not tiny.
  const slack = (W - w) / W;
  if (isLast) {
    if (slack > 0.85 && words < 3) return 400;
    return 0;
  }
  return 100 * slack * slack * slack * 8 + 100 * slack * slack + 1;
}

function greedy(
  par: string,
  toks: Token[],
  opt: BreakOptions,
  lineW: (a: number, b: number) => number,
  slotW: (i: number) => number,
  maxLines: number,
): SetLine[] {
  const lines: SetLine[] = [];
  let a = 0;
  while (a < toks.length && lines.length < maxLines) {
    const W = slotW(lines.length);
    let b = a + 1;
    let lastOk = a + 1;
    while (b <= toks.length) {
      if (b < toks.length && !toks[b - 1].breakAfter) {
        b++;
        continue;
      }
      if (lineW(a, b) <= W) lastOk = b;
      else break;
      b++;
    }
    const s = opt.slot(lines.length);
    lines.push({ text: par.slice(toks[a].start, toks[lastOk - 1].end), x: s.x, width: lineW(a, lastOk), slotWidth: s.width, start: toks[a].start, end: toks[lastOk - 1].end });
    a = lastOk;
  }
  return lines;
}
