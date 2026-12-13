// One-press auto layout: stack, space evenly and snap to the page grid.
// Not live like Figma; press it again after changes.

export type Box = { id: string; left: number; top: number; width: number; height: number };

export type Grid = { columns: number; margin: number; gutter: number; baseline: number };

export const defaultGrid = (pageW: number, pageH: number): Grid => {
  const unit = Math.round(Math.min(pageW, pageH) / 45); // ~24 px on 1080 high
  return { columns: 12, margin: unit * 3, gutter: unit, baseline: Math.max(4, Math.round(unit / 2)) };
};

export function columnEdges(pageW: number, g: Grid): number[] {
  const colW = (pageW - 2 * g.margin - (g.columns - 1) * g.gutter) / g.columns;
  const edges: number[] = [];
  for (let c = 0; c <= g.columns; c++) {
    const x = g.margin + c * (colW + g.gutter);
    edges.push(x, x - g.gutter);
  }
  return [...new Set(edges.map((e) => Math.round(e)))].sort((a, b) => a - b);
}

const snap = (v: number, list: number[]) => list.reduce((p, q) => (Math.abs(q - v) < Math.abs(p - v) ? q : p), list[0]);

/** Stack boxes top to bottom in their current order, equal gaps, left edges aligned. */
export function stack(boxes: Box[], gap: number, g: Grid): Box[] {
  const sorted = [...boxes].sort((a, b) => a.top - b.top);
  if (sorted.length === 0) return [];
  // line up left edges only when they nearly agree already (centred layouts stay centred)
  const lefts = sorted.map((b) => b.left);
  const align = Math.max(...lefts) - Math.min(...lefts) <= 12;
  const left = Math.min(...lefts);
  let y = Math.round(sorted[0].top / g.baseline) * g.baseline;
  return sorted.map((b) => {
    const out = { ...b, left: align ? left : b.left, top: y };
    y = Math.round((y + b.height + gap) / g.baseline) * g.baseline;
    return out;
  });
}

/** Same as stack but sideways: a row with equal gaps. */
export function row(boxes: Box[], gap: number): Box[] {
  const sorted = [...boxes].sort((a, b) => a.left - b.left);
  if (sorted.length === 0) return [];
  const top = Math.min(...sorted.map((b) => b.top));
  let x = sorted[0].left;
  return sorted.map((b) => {
    const out = { ...b, top, left: x };
    x += b.width + gap;
    return out;
  });
}

/** Spread boxes evenly between the first and last (vertical when taller than wide). */
export function distribute(boxes: Box[]): Box[] {
  if (boxes.length < 3) return boxes;
  const spanX = Math.max(...boxes.map((b) => b.left + b.width)) - Math.min(...boxes.map((b) => b.left));
  const spanY = Math.max(...boxes.map((b) => b.top + b.height)) - Math.min(...boxes.map((b) => b.top));
  if (spanY >= spanX) {
    const s = [...boxes].sort((a, b) => a.top - b.top);
    const total = s.reduce((n, b) => n + b.height, 0);
    const gap = (spanY - total) / (s.length - 1);
    let y = s[0].top;
    return s.map((b) => {
      const o = { ...b, top: y };
      y += b.height + gap;
      return o;
    });
  }
  const s = [...boxes].sort((a, b) => a.left - b.left);
  const total = s.reduce((n, b) => n + b.width, 0);
  const gap = (spanX - total) / (s.length - 1);
  let x = s[0].left;
  return s.map((b) => {
    const o = { ...b, left: x };
    x += b.width + gap;
    return o;
  });
}

/** Column starts (for left edges) and column ends (for right edges). */
export function gridLines(pageW: number, g: Grid): { starts: number[]; ends: number[] } {
  const colW = (pageW - 2 * g.margin - (g.columns - 1) * g.gutter) / g.columns;
  const starts: number[] = [];
  const ends: number[] = [];
  for (let c = 0; c < g.columns; c++) {
    starts.push(Math.round(g.margin + c * (colW + g.gutter)));
    ends.push(Math.round(g.margin + c * (colW + g.gutter) + colW));
  }
  return { starts, ends };
}

/** Snap left edges to column starts and tops to the baseline. Width snaps to a column end when close (text widths are fixed in Canva). */
export function snapToGrid(boxes: Box[], pageW: number, g: Grid): Box[] {
  const { starts, ends } = gridLines(pageW, g);
  return boxes.map((b) => {
    const l = snap(b.left, starts);
    const r = snap(l + b.width, ends);
    const width = r - l > 20 && Math.abs(r - l - b.width) < b.width * 0.15 ? r - l : b.width;
    return { ...b, left: l, width, top: Math.round(b.top / g.baseline) * g.baseline };
  });
}

/**
 * Group boxes that share a column: boxes whose horizontal spans overlap by at
 * least 40% of the narrower one end up in one cluster (and get stacked together).
 */
export function clusters(boxes: Box[]): Box[][] {
  const parent = boxes.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const ov = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
      if (ov >= 0.4 * Math.min(a.width, b.width)) parent[find(i)] = find(j);
    }
  const out = new Map<number, Box[]>();
  boxes.forEach((b, i) => out.set(find(i), [...(out.get(find(i)) ?? []), b]));
  return [...out.values()];
}

export type Inside = { direction: "column" | "row"; padding: number; gap: number; align: "start" | "center" | "end" };

/**
 * Figma-style auto layout inside a card: children placed in order with equal
 * gaps and padding. Sizes stay (Canva text heights follow their content).
 * Returns the moved children and the height/width the card needs.
 */
export function layoutInside(card: Box, children: Box[], o: Inside): { boxes: Box[]; need: { width: number; height: number } } {
  const vertical = o.direction === "column";
  const sorted = [...children].sort((a, b) => (vertical ? a.top - b.top : a.left - b.left));
  const innerW = card.width - 2 * o.padding;
  const innerH = card.height - 2 * o.padding;
  let cursor = vertical ? card.top + o.padding : card.left + o.padding;
  const boxes = sorted.map((b) => {
    let left: number;
    let top: number;
    if (vertical) {
      top = cursor;
      cursor += b.height + o.gap;
      left = o.align === "start" ? card.left + o.padding : o.align === "center" ? card.left + o.padding + (innerW - b.width) / 2 : card.left + card.width - o.padding - b.width;
    } else {
      left = cursor;
      cursor += b.width + o.gap;
      top = o.align === "start" ? card.top + o.padding : o.align === "center" ? card.top + o.padding + (innerH - b.height) / 2 : card.top + card.height - o.padding - b.height;
    }
    return { ...b, left: Math.round(left), top: Math.round(top) };
  });
  const used = sorted.length ? cursor - o.gap + o.padding - (vertical ? card.top : card.left) : 2 * o.padding;
  const cross = Math.max(0, ...sorted.map((b) => (vertical ? b.width : b.height))) + 2 * o.padding;
  return { boxes, need: vertical ? { width: cross, height: used } : { width: used, height: cross } };
}

/** The smallest box that fully holds `b` (a card it sits in), if any. */
export function holder(b: Box, all: Box[]): Box | undefined {
  const inside = (o: Box) => o !== b && o.left <= b.left + 1 && o.top <= b.top + 1 && o.left + o.width >= b.left + b.width - 1 && o.top + o.height >= b.top + b.height - 1 && o.width * o.height > b.width * b.height;
  return all.filter(inside).sort((p, q) => p.width * p.height - q.width * q.height)[0];
}
