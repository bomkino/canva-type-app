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
  opts: { lines: number; capFamily?: string; capWeight?: number; gap?: number; letters?:number; placement?:"raised"|"hanging"|"dropped" },
): DropCapPlan | undefined {
  const match = text.match(/^(\s*)([“"'‘(]?)((?:[\p{L}\p{N}]\p{M}*)+)/u);
  if (!match) return undefined;
  const lead = match[2] ?? "";
  const letters=match[3].match(/[\p{L}\p{N}]\p{M}*/gu)??[];
  const n=opts.letters??1;
  if(n>letters.length||n<1||!Number.isInteger(n))return undefined;
  const ch=letters.slice(0,n).join("");
  const letter = lead + ch;
  const rest = match[1]+text.slice(match[1].length+letter.length);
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
  const raised=opts.placement==="raised";
  const outside=opts.placement==="hanging";
  return {
    letter,
    rest,
    capFont,
    capBox: { left: box.left - (outside?capW+gap:lead ? m.width(lead, capFont) : 0), top: box.top + firstCapTop - capTopInBox - (raised?(N-1)*lh:0), width: capW * 1.15 + 4 },
    indent: outside?0:capW + gap - (lead ? m.width(lead, capFont) : 0),
    lines: raised?1:N,
  };
}

// When a cap spans a whole word the following space belongs after the cap.
// Store only the length of the original indentation on the separate cap box.
// A different bit count keeps it distinct from a 24-bit thread tag.
export function capIndent(lead:number){
  if(!Number.isInteger(lead)||lead<0||lead>65535)throw new Error("Unsupported opening indentation.");
  return lead?"\u2063"+lead.toString(2).padStart(16,"0").replace(/0/g,"\u200C").replace(/1/g,"\u200D")+"\u2063":"";
}

export function capInsertion(cap:string,body:string){
  const m=cap.match(/\u2063([\u200C\u200D]{16})\u2063/);
  if(!m)return 0;
  const at=parseInt(m[1].replace(/\u200C/g,"0").replace(/\u200D/g,"1"),2);
  if(at>body.length-body.trimStart().length)throw new Error("Opening indentation changed. Restore it first.");
  return at;
}
