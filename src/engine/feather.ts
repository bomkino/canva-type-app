// "Make text stand out": the picture melts into a solid colour (or a soft
// gradient of colours) where the text sits, while the subject and faces stay
// clear. We render one overlay PNG the size of the picture, placed right above
// it and below the text. Colours mix in OKLab; the fade is eased, gently
// warped so it never looks like a ruler line, dithered and grained.

import { hexToRgb, rgbToOklab, oklabToRgb } from "./gradient";

export type Dir = "left" | "right" | "top" | "bottom";

/** Where the subject is, in 0..1 picture coordinates, plus an optional outline mask. */
export type Subject = {
  cx: number;
  cy: number;
  box: { x0: number; y0: number; x1: number; y1: number };
  /** Per-pixel weight 0..1 (subject = 1), at mw × mh. */
  mask?: Float32Array;
  mw?: number;
  mh?: number;
  confidence: number; // 0..1
};

export type FeatherSpec = {
  /** The side the colour comes in from (where the text goes). */
  from: Dir;
  /** Main colour the picture melts into. */
  color: string;
  /** Optional second colour at the far edge, for a gradient finish. */
  color2?: string;
  /** How far across the picture the fade reaches, 0..1 (0.55 default). */
  reach: number;
  offset?: number;
  /** 0 = crisp transition, 1 = very long soft one. */
  softness: number;
  /** Also melt the other picture edges into the colour, 0..1. */
  edges: number;
  /** Which picture edges melt (edges that touch the page edge shouldn't). Default all. */
  melt?: Partial<Record<Dir, boolean>>;
  /** Keep the subject clear, 0..1. */
  protect: number;
  /** Organic wobble of the fade edge, 0..1. */
  warp: number;
  grain: number; // 0..1
  seed?: number;
};

export const DEFAULT_FEATHER: Omit<FeatherSpec, "from" | "color"> = {
  reach: 0.6,
  softness: 0.65,
  edges: 0.6,
  protect: 0.85,
  warp: 0.35,
  grain: 0.18,
};

const smoother = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function noise1(seed: number) {
  // smooth 1-D noise from a few sines with random phases
  const r = rng(seed * 101 + 3);
  const ph = [r(), r(), r()].map((x) => x * Math.PI * 2);
  return (u: number) =>
    Math.sin(u * 5.1 + ph[0]) * 0.55 + Math.sin(u * 11.3 + ph[1]) * 0.3 + Math.sin(u * 23.7 + ph[2]) * 0.15;
}

/**
 * Find the subject of a photo (RGBA pixels, small, e.g. 96 px wide).
 * A cut-out's own alpha is the subject. Otherwise we look for skin tones
 * (faces, hands) and detail (sharp, contrasty areas), weighted to the middle.
 */
export function findSubject(data: Uint8ClampedArray, w: number, h: number): Subject {
  const n = w * h;
  const sal = new Float32Array(n);
  let cut = 0;
  for (let i = 0; i < n; i++) if (data[i * 4 + 3] < 200) cut++;
  const isCutout = cut > n * 0.05;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (isCutout) {
        sal[i] = data[i * 4 + 3] / 255;
        continue;
      }
      const r = data[i * 4],
        g = data[i * 4 + 1],
        b = data[i * 4 + 2];
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      const skin = cb > 77 && cb < 127 && cr > 135 && cr < 173 && lum[i] > 40 ? 1 : 0;
      const gx = x > 0 && x < w - 1 ? Math.abs(lum[i + 1] - lum[i - 1]) : 0;
      const gy = y > 0 && y < h - 1 ? Math.abs(lum[i + w] - lum[i - w]) : 0;
      const detail = Math.min(1, (gx + gy) / 60);
      const dx = x / w - 0.5,
        dy = y / h - 0.45;
      const centre = Math.exp(-(dx * dx + dy * dy) / 0.18);
      sal[i] = (skin * 1.6 + detail * 0.6) * (0.45 + 0.55 * centre);
    }
  // Two box blurs. Slide one sum per column, then one across the row.
  // Divide only once, using the clipped footprint along the edges.
  const blur = (src: Float32Array) => {
    const out = new Float32Array(n);
    const rad = Math.max(1, Math.round(w / 32));
    const sums = new Float64Array(w);
    for (let y = 0; y < Math.min(rad, h); y++) {
      for (let x = 0; x < w; x++) sums[x] += src[y * w + x];
    }
    for (let y = 0; y < h; y++) {
      const above = y - rad - 1,
        below = y + rad;
      const rows = Math.min(h, below + 1) - Math.max(0, above + 1);
      for (let x = 0; x < w; x++) {
        if (above >= 0) sums[x] -= src[above * w + x];
        if (below < h) sums[x] += src[below * w + x];
      }
      let sum = 0;
      for (let x = 0; x < Math.min(rad, w); x++) sum += sums[x];
      for (let x = 0; x < w; x++) {
        if (x > rad) sum -= sums[x - rad - 1];
        if (x + rad < w) sum += sums[x + rad];
        const cols = Math.min(w, x + rad + 1) - Math.max(0, x - rad);
        out[y * w + x] = sum / (cols * rows);
      }
    }
    return out;
  };
  const soft = isCutout ? sal : blur(blur(sal));
  let max = 0;
  for (let i = 0; i < n; i++) max = Math.max(max, soft[i]);
  if (max <= 0) return { cx: 0.5, cy: 0.45, box: { x0: 0.3, y0: 0.2, x1: 0.7, y1: 0.8 }, confidence: 0 };
  const mask = new Float32Array(n);
  let sx = 0,
    sy = 0,
    sw = 0;
  let x0 = 1,
    y0 = 1,
    x1 = 0,
    y1 = 0;
  const thr = isCutout ? 0.5 : 0.35;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const v = soft[i] / max;
      mask[i] = smoother(Math.min(1, v / thr));
      if (v > thr) {
        sx += x * v;
        sy += y * v;
        sw += v;
        x0 = Math.min(x0, x / w);
        y0 = Math.min(y0, y / h);
        x1 = Math.max(x1, (x + 1) / w);
        y1 = Math.max(y1, (y + 1) / h);
      }
    }
  const area = (x1 - x0) * (y1 - y0);
  return {
    cx: sw ? sx / sw / w : 0.5,
    cy: sw ? sy / sw / h : 0.45,
    box: sw ? { x0, y0, x1, y1 } : { x0: 0.3, y0: 0.2, x1: 0.7, y1: 0.8 },
    mask,
    mw: w,
    mh: h,
    confidence: isCutout ? 1 : Math.max(0, Math.min(1, 1.4 - area * 1.6)),
  };
}

/** The side with the most room away from the subject (or toward the text, if given). */
export function bestSide(sub: Subject, textAt?: { x: number; y: number }): Dir {
  if (textAt) {
    const dx = textAt.x - sub.cx,
      dy = textAt.y - sub.cy;
    if (Math.abs(dx) * 1.2 >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
    return dy >= 0 ? "bottom" : "top";
  }
  const room: [Dir, number][] = [
    ["left", sub.box.x0],
    ["right", 1 - sub.box.x1],
    ["top", sub.box.y0 * 0.8],
    ["bottom", (1 - sub.box.y1) * 0.9],
  ];
  return room.sort((a, b) => b[1] - a[1])[0][0];
}

/** Average colour of the picture's band on one side, darkened a touch: a colour the picture already "wants" to melt into. */
export function edgeColour(data: Uint8ClampedArray, w: number, h: number, side: Dir): string {
  let L = 0,
    A = 0,
    B = 0,
    c = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = side === "left" ? x / w : side === "right" ? 1 - x / w : side === "top" ? y / h : 1 - y / h;
      if (u > 0.18) continue;
      const i = (y * w + x) * 4;
      if (data[i + 3] < 128) continue;
      const lab = rgbToOklab([data[i], data[i + 1], data[i + 2]]);
      L += lab[0];
      A += lab[1];
      B += lab[2];
      c++;
    }
  if (!c) return "#111111";
  // a little deeper and calmer than the edge itself, so text reads on it
  const lab: [number, number, number] = [(L / c) * 0.82, (A / c) * 0.85, (B / c) * 0.85];
  const [r, g, b] = oklabToRgb(lab);
  return (
    "#" +
    [r, g, b]
      .map((v) => Math.round(v).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

/** Render the overlay (RGBA, w × h = the picture's aspect). */
export function renderFeather(spec: FeatherSpec, w: number, h: number, sub?: Subject): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const c1 = rgbToOklab(hexToRgb(spec.color));
  const c2 = rgbToOklab(hexToRgb(spec.color2 ?? spec.color));
  const rand = rng(spec.seed ?? 11);
  const wob = noise1(spec.seed ?? 11);
  let reach = Math.max(0.05, Math.min(1, spec.reach));
  if (sub && sub.confidence > 0.2 && spec.protect > 0) {
    // stop the fade just short of the subject's near edge (faces stay whole)
    const near =
      spec.from === "left"
        ? sub.box.x0
        : spec.from === "right"
          ? 1 - sub.box.x1
          : spec.from === "top"
            ? sub.box.y0
            : 1 - sub.box.y1;
    const limit = Math.max(0.22, near + 0.12);
    reach = Math.min(reach, reach + (limit - reach) * Math.min(1, sub.confidence * 1.5 * spec.protect));
  }
  const soft = Math.max(0.05, Math.min(1, spec.softness));
  const edges = Math.max(0, Math.min(1, spec.edges));
  // trust the subject finder only as far as it's sure
  const protect = Math.max(0, Math.min(1, spec.protect)) * (sub ? Math.sqrt(sub.confidence) : 0);
  const warp = Math.max(0, Math.min(1, spec.warp));
  const grain = Math.max(0, Math.min(1, spec.grain));
  const solidUntil = reach * (1 - soft); // fully solid from the edge up to here
  const horizontal = spec.from === "left" || spec.from === "right";
  const alongLength = horizontal ? h : w;
  const bend = Float64Array.from({ length: alongLength }, (_, i) => (warp ? wob(i / alongLength) * 0.06 * warp : 0));
  const band = 0.04 + edges * 0.22;
  const md = Math.min(w, h);
  const { left = true, right = true, top = true, bottom = true } = spec.melt ?? {};
  const rgb = oklabToRgb(c1);
  const same = !spec.color2 || spec.color === spec.color2;
  const far = same ? rgb : oklabToRgb(c2);
  const spread = Math.max(0.02, reach - solidUntil);
  for (let y = 0; y < h; y++) {
    const ny = y / h;
    const verticalEdge = Math.min(top ? y : 1e9, bottom ? h - 1 - y : 1e9);
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      let d = spec.from === "left" ? nx : spec.from === "right" ? 1 - nx : spec.from === "top" ? ny : 1 - ny;
      d -= spec.offset ?? 0;
      // The second wave can displace at most 0.025 * warp. Beyond both
      // transitions every downstream curve is constant, so skip its sines.
      if (warp > 0) {
        const shift = bend[horizontal ? y : x];
        const lower = same ? solidUntil * 0.6 : 0;
        const upper = Math.max(reach, solidUntil + spread, solidUntil * 0.6 + 0.02);
        if (d + shift - 0.025 * warp > upper || d + shift + 0.025 * warp < lower) d += shift;
        else d += shift + wob((horizontal ? ny : nx) * 2.7 + d * 1.3 + 4) * 0.025 * warp;
      }
      let a = 1 - smoother((d - solidUntil) / spread);
      if (edges > 0 && a < 1) {
        const e = Math.min(left ? x : 1e9, right ? w - 1 - x : 1e9, verticalEdge) / md;
        if (e < band * (1 + 0.25 * warp)) {
          const wv = warp ? 1 + wob(nx * 0.7 + ny * 1.3 + 9) * 0.25 * warp : 1;
          a = Math.max(a, 1 - smoother(e / (band * wv)));
        }
      }
      // keep the subject clear
      if (protect > 0 && sub && a > 0 && d > solidUntil * 0.6) {
        let s: number;
        if (sub.mask && sub.mw && sub.mh)
          s =
            sub.mask[
              Math.min(sub.mh - 1, Math.floor(ny * sub.mh)) * sub.mw + Math.min(sub.mw - 1, Math.floor(nx * sub.mw))
            ];
        else {
          const bx = Math.max(sub.box.x0 - nx, 0, nx - sub.box.x1),
            by = Math.max(sub.box.y0 - ny, 0, ny - sub.box.y1);
          s = Math.exp(-(bx * bx + by * by) / 0.004);
        }
        // the solid band by the text always stays solid; protection works in the fade
        const inFade = smoother((d - solidUntil * 0.6) / Math.max(0.02, solidUntil * 0.4));
        a *= 1 - protect * s * inFade;
      }
      // colour: main colour near the edge, second colour further in (or the other way for a glow)
      let colour = rgb;
      if (!same && d > 0) {
        if (d >= reach) colour = far;
        else {
          const u = smoother(d / reach);
          colour = oklabToRgb([c1[0] + (c2[0] - c1[0]) * u, c1[1] + (c2[1] - c1[1]) * u, c1[2] + (c2[2] - c1[2]) * u]);
        }
      }
      const [r, g, b] = colour;
      const n = (rand() + rand() - 1) * (1.2 + grain * 14);
      const i = (y * w + x) * 4;
      out[i] = r + n;
      out[i + 1] = g + n;
      out[i + 2] = b + n;
      out[i + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255 + (a > 0.004 && a < 0.996 ? (rand() - 0.5) * 2 : 0));
    }
  }
  return out;
}
