// Drop caps: a separate text box holds the first letter, sized so its cap
// height spans N lines of body text; the body's first N lines start after it.

import type { FontSpec, Measurer } from "./measure";

export type DropCapPlan = {
  letter: string; // what goes in the cap box (first letter, plus opening quote if any)
  rest: string; // body text without the letter
  capFont: FontSpec;
  capBox: { left: number; top: number; width: number };
  indent: number; // px the first lines start after
  lines: number;
};

export function planDropCap(
  text: string,
  body: FontSpec,
  bodyLineHeight: number,
  box: { left: number; top: number },
  m: Measurer,
  opts: { lines: number; capFamily?: string; capWeight?: number; gap?: number },
): DropCapPlan | undefined {
  const match = text.match(/^(\s*)([“"'‘(]?)(\p{L}|\p{N})/u);
  if (!match) return undefined;
  const lead = match[2] ?? "";
  const ch = match[3];
  const letter = lead + ch;
  const rest = text.slice(match[0].length);
  const lh = body.sizePx * bodyLineHeight;
  const N = Math.max(2, Math.min(6, opts.lines));
  const capBase: FontSpec = {
    ...body,
    family: opts.capFamily ?? body.family,
    weight: opts.capWeight ?? body.weight,
    letterSpacingEm: 0,
  };
  const bodyM = m.metrics(body);
  const capM = m.metrics(capBase);
  // From the cap line of line 1 to the baseline of line N.
  // CSS-style half-leading: the content box is (ascent+descent)*size, centred in the line
  const half = (lh - (bodyM.ascent + bodyM.descent) * body.sizePx) / 2;
  const firstCapTop = half + (bodyM.ascent - bodyM.capHeight) * body.sizePx;
  const lastBaseline = (N - 1) * lh + half + bodyM.ascent * body.sizePx;
  const span = lastBaseline - firstCapTop;
  const capSize = Math.min(800, Math.round(span / capM.capHeight));
  const capFont = { ...capBase, sizePx: capSize };
  // Canva puts the cap box's text with line height 1: top of the box to the
  // cap top is (ascent - capHeight) * size, roughly. Use line height 1 for the cap.
  const capTopInBox = (capM.ascent - capM.capHeight) * capSize - ((capM.ascent + capM.descent - 1) * capSize) / 2;
  const capW = m.width(letter, capFont);
  const gap = opts.gap ?? body.sizePx * 0.5;
  return {
    letter,
    rest,
    capFont,
    capBox: { left: box.left - (lead ? m.width(lead, capFont) : 0), top: box.top + firstCapTop - capTopInBox, width: capW * 1.15 + 4 },
    indent: capW + gap - (lead ? m.width(lead, capFont) : 0),
    lines: N,
  };
}
