// Text measuring. The browser measurer draws with the same font file Canva
// uses, so our line breaks match Canva's rendering closely. A safety margin
// covers small differences in kerning and rounding.

export type FontSpec = {
  family: string;
  weight: number; // 100..900
  italic: boolean;
  sizePx: number;
  letterSpacingEm: number; // Canva "Spacing" / 1000
};

export interface Measurer {
  /** Advance width of `text` in px, letter spacing included. */
  width(text: string, font: FontSpec): number;
  /** Cap height and x-height as a fraction of size, for drop caps. */
  metrics(font: FontSpec): { capHeight: number; ascent: number; descent: number };
  /** True when we hold the real font file for this family. */
  isExact(family: string): boolean;
  /** True when the font has its own glyph for `ch` (not a fallback). */
  hasGlyph?(ch: string, font: FontSpec): boolean;
}

const cssFont = (f: FontSpec) => `${f.italic ? "italic " : ""}${f.weight} ${f.sizePx}px "${f.family}", sans-serif`;

/** Measurer on top of a 2D canvas context. Works in the app iframe. */
export class CanvasMeasurer implements Measurer {
  private ctx: CanvasRenderingContext2D;
  private exact = new Set<string>();
  private cache = new Map<string, number>();

  constructor(ctx?: CanvasRenderingContext2D) {
    const c = ctx ?? document.createElement("canvas").getContext("2d");
    if (!c) throw new Error("Canvas 2D not available");
    this.ctx = c;
  }

  markExact(family: string) {
    this.exact.add(family.toLowerCase());
    this.cache.clear();
  }

  isExact(family: string) {
    return this.exact.has(family.toLowerCase());
  }

  width(text: string, f: FontSpec): number {
    const font = cssFont(f);
    const key = font + "|" + f.letterSpacingEm + "|" + text;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    this.ctx.font = font;
    const w =
      this.ctx.measureText(text).width + (f.letterSpacingEm ? visibleCount(text) * f.letterSpacingEm * f.sizePx : 0);
    if (this.cache.size > 20000) this.cache.clear();
    this.cache.set(key, w);
    return w;
  }

  hasGlyph(ch: string, f: FontSpec): boolean {
    const a = `${f.italic ? "italic " : ""}${f.weight} 100px "${f.family}", monospace`;
    const b = `${f.italic ? "italic " : ""}${f.weight} 100px "${f.family}", serif`;
    this.ctx.font = a;
    const wa = this.ctx.measureText(ch).width;
    this.ctx.font = b;
    const wb = this.ctx.measureText(ch).width;
    return Math.abs(wa - wb) < 0.01;
  }

  metrics(f: FontSpec) {
    this.ctx.font = cssFont({ ...f, sizePx: 100 });
    const m = this.ctx.measureText("H");
    const g = this.ctx.measureText("Hg");
    return {
      capHeight: (m.actualBoundingBoxAscent || 70) / 100,
      ascent: (g.fontBoundingBoxAscent || 90) / 100,
      descent: (g.fontBoundingBoxDescent || 25) / 100,
    };
  }
}

/** Invisible format characters (our marks): no width, no letter spacing. */
export const IGNORABLE = /[\u200B-\u200F\u2060-\u2064\uFEFF]/;
export function visibleCount(text: string) {
  if (!/[\u200B-\u200F\u2060-\u2064\uD800-\uDBFF\uFEFF]/.test(text)) return text.length;
  let count = 0;
  for (const char of text) if (!IGNORABLE.test(char)) count++;
  return count;
}

/** Simple measurer for tests: every character is `em` wide. */
export class FixedMeasurer implements Measurer {
  constructor(private em = 0.5) {}
  width(text: string, f: FontSpec) {
    let w = 0;
    for (const ch of text) {
      if (IGNORABLE.test(ch)) continue;
      w += (ch === " " ? 0.25 : this.em) * f.sizePx;
      w += f.letterSpacingEm * f.sizePx;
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
