// Fit a headline to its box: find the largest size where the text, broken in
// balanced lines, fills the box width (and height, if given).

import type { FontSpec, Measurer } from "./measure";
import { breakParagraph } from "./breaker";
import { stripOurs } from "./markers";

export type FitResult = { sizePx: number; lines: string[] };

export function fitHeadline(
  text: string,
  font: FontSpec,
  lineHeight: number,
  box: { width: number; height?: number },
  m: Measurer,
  opts: { maxLines?: number; minSize?: number; maxSize?: number; keepLines?: boolean; exactLines?: boolean } = {},
): FitResult {
  const clean = stripOurs(text).replace(/\s*\n\s*/g, opts.keepLines ? "\n" : " ");
  const minS = opts.minSize ?? 8;
  const maxS = opts.maxSize ?? 800;
  const maxLines = opts.maxLines ?? 4;
  const W = box.width * 0.975; // a hair under the flow safety (0.98) so re-breaking keeps the line count

  const pars = clean.split("\n");
  const cache = new Map<number, { lines: string[]; widest: number; h: number }>();
  const layout = (size: number) => {
    const cached = cache.get(size);
    if (cached) return cached;
    const f = { ...font, sizePx: size };

    const lines: string[] = [];
    let widest = 0;
    for (const p of pars) {
      const set = breakParagraph(p, m, f, {
        mode: "balance",
        slot: () => ({ x: 0, width: W }),
        safety: 0,
      });
      for (const s of set) {
        lines.push(s.text);
        widest = Math.max(widest, m.width(s.text, f));
      }
    }
    const h = lines.length * size * lineHeight;
    const result = { lines, widest, h };
    cache.set(size, result);
    return result;
  };

  // Try each line count from 1..maxLines; for each, size so the widest line = W.
  let best: FitResult | undefined;
  for (let k = opts.exactLines ? maxLines : 1; k <= maxLines; k++) {
    let lo = minS;
    let hi = maxS;
    let ok: FitResult | undefined;
    for (let it = 0; it < 18; it++) {
      const mid = (lo + hi) / 2;
      const r = layout(mid);
      const fitsH = box.height === undefined || r.h <= box.height;
      if (r.widest <= W && r.lines.length <= k && fitsH) {
        ok = { sizePx: Math.max(minS, Math.floor(mid * 10) / 10), lines: r.lines };
        lo = mid;
      } else hi = mid;
    }
    if (!ok && minS <= maxS) {
      // Binary search never probes the lower endpoint.
      const r = layout(minS);
      if (r.widest <= W && r.lines.length <= k && (box.height === undefined || r.h <= box.height)) {
        ok = { sizePx: minS, lines: r.lines };
      }
    }
    if (ok && (opts.exactLines ? k === maxLines : !best || ok.sizePx > best.sizePx * 1.08)) best = ok;
  }
  if (opts.exactLines) {
    if (!best) throw new Error("No fit above the minimum size.");
    const result = layout(best.sizePx);
    if (result.lines.length !== maxLines || result.widest > W)
      throw new Error("Cannot reach the exact line count at this width.");
    return { sizePx: best.sizePx, lines: result.lines };
  }
  return best ?? { sizePx: minS, lines: [clean] };
}
