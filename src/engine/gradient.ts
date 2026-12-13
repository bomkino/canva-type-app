// Gradient maker: colours mixed in OKLab or OKLCH (no muddy middles), eased
// stops, organic warp (flowing noise), colour-point "mesh" and "aurora" fields,
// vignette, and fine dither + film grain so nothing bands on a projector.

export type Stop = { color: string; alpha: number; at: number }; // at 0..1
/** A colour placed on the canvas for mesh and aurora fields. */
export type ColorPoint = { x: number; y: number; color: string; alpha?: number; spread?: number };
export type GradientKind = "linear" | "radial" | "corner" | "conic" | "mesh" | "aurora";
export type Easing = "linear" | "smooth" | "soft" | "strong";
export type MixSpace = "oklab" | "oklch";

export type GradientSpec = {
  kind: GradientKind;
  angle: number; // degrees, 0 = left→right, 90 = top→bottom
  stops: Stop[];
  easing: Easing;
  grain: number; // 0..1 visible film grain (dither is always on)
  grainSize?: number; // 1 fine .. 3 coarse
  center?: { x: number; y: number }; // radial/conic centre 0..1
  points?: ColorPoint[]; // mesh / aurora
  warp?: number; // 0..1 organic flow
  warpScale?: number; // 0.5 broad .. 3 busy
  vignette?: number; // 0..1 darker edges
  space?: MixSpace; // oklch keeps colours vivid through the middle
  seed?: number;
  /** Radial only: reach the last stop at every edge of the box (an ellipse), not only at the corners. */
  ellipse?: boolean;
};

type Lab = [number, number, number];

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const v =
    h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h;
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

export function rgbToOklab([r, g, b]: [number, number, number]): Lab {
  const R = toLin(r / 255),
    G = toLin(g / 255),
    B = toLin(b / 255);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToRgb([L, a, b]: Lab): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const R = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const G = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const B = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return [R, G, B].map((c) => Math.max(0, Math.min(1, toSrgb(Math.max(0, c)))) * 255) as [number, number, number];
}

const ease = (t: number, e: Easing) => {
  if (e === "linear") return t;
  if (e === "smooth") return t * t * (3 - 2 * t);
  if (e === "soft") return t * t * t * (t * (t * 6 - 15) + 10);
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
};

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

/** Smooth gradient (Perlin-style) noise, and a couple of gentle octaves (fbm). Range about -1..1. */
function makeNoise(seed: number) {
  const perm = new Uint8Array(512);
  const r = rng(seed * 7919 + 13);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const gx = new Float32Array(256),
    gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const t = (i / 256) * Math.PI * 2;
    gx[i] = Math.cos(t);
    gy[i] = Math.sin(t);
  }
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const dot = (hx: number, hy: number, x: number, y: number) => {
    const g = perm[(perm[hx & 255] + hy) & 511];
    return gx[g] * x + gy[g] * y;
  };
  const noise = (x: number, y: number) => {
    const xi = Math.floor(x),
      yi = Math.floor(y);
    const xf = x - xi,
      yf = y - yi;
    const u = fade(xf),
      v = fade(yf);
    const a = dot(xi, yi, xf, yf),
      b = dot(xi + 1, yi, xf - 1, yf);
    const c = dot(xi, yi + 1, xf, yf - 1),
      d = dot(xi + 1, yi + 1, xf - 1, yf - 1);
    return ((a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v) * 1.414;
  };
  return (x: number, y: number) => noise(x, y) * 0.75 + noise(x * 1.93 + 17.1, y * 1.93 + 3.7) * 0.25;
}

const lerpHue = (a: number, b: number, u: number) => {
  let d = b - a;
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * u;
};

/** Mix two OKLab colours: straight in OKLab, or round the hue wheel in OKLCH (vivid). */
function mix(la: Lab, lb: Lab, u: number, space: MixSpace): Lab {
  if (space === "oklab") return [la[0] + (lb[0] - la[0]) * u, la[1] + (lb[1] - la[1]) * u, la[2] + (lb[2] - la[2]) * u];
  const ca = Math.hypot(la[1], la[2]),
    cb = Math.hypot(lb[1], lb[2]);
  // a grey end takes the other end's hue, so greys don't swing through a random hue
  const ha = ca < 0.02 ? Math.atan2(lb[2], lb[1]) : Math.atan2(la[2], la[1]);
  const hb = cb < 0.02 ? ha : Math.atan2(lb[2], lb[1]);
  const L = la[0] + (lb[0] - la[0]) * u;
  const C = ca + (cb - ca) * u;
  const H = lerpHue(ha, hb, u);
  return [L, C * Math.cos(H), C * Math.sin(H)];
}

/** Default colour points for mesh/aurora when none are given: spread the stops around. */
export function defaultPoints(stops: Stop[], seed = 7): ColorPoint[] {
  const r = rng(seed * 31 + 5);
  const spots: [number, number][] = [
    [0.15, 0.2],
    [0.85, 0.25],
    [0.5, 0.85],
    [0.1, 0.9],
    [0.9, 0.85],
    [0.5, 0.4],
  ];
  return stops.map((s, i) => {
    const [x, y] = spots[i % spots.length];
    return { x: x + (r() - 0.5) * 0.12, y: y + (r() - 0.5) * 0.12, color: s.color, alpha: s.alpha, spread: 0.3 };
  });
}

/** Render to RGBA. Width/height in px (keep under ~2600 for upload size). */
export function renderGradient(spec: GradientSpec, w: number, h: number): Uint8ClampedArray {
  const stops = [...spec.stops].sort((a, b) => a.at - b.at);
  const labs = stops.map((s) => rgbToOklab(hexToRgb(s.color)));
  const space: MixSpace = spec.space ?? "oklab";
  const out = new Uint8ClampedArray(w * h * 4);
  const rad = (spec.angle * Math.PI) / 180;
  const dx = Math.cos(rad),
    dy = Math.sin(rad);
  const corners = [
    [0, 0],
    [w, 0],
    [0, h],
    [w, h],
  ].map(([x, y]) => x * dx + y * dy);
  const pmin = Math.min(...corners),
    pmax = Math.max(...corners);
  const cx = (spec.center?.x ?? 0.5) * w,
    cy = (spec.center?.y ?? 0.5) * h;
  const rmax = Math.max(
    ...[
      [0, 0],
      [w, 0],
      [0, h],
      [w, h],
    ].map(([x, y]) => Math.hypot(x - cx, y - cy)),
  );
  const seed = spec.seed ?? 7;
  const rand = rng(seed);
  const grain = Math.max(0, Math.min(1, spec.grain));
  const gsize = Math.max(1, Math.min(3, Math.round(spec.grainSize ?? 1)));
  const warp = Math.max(0, Math.min(1, spec.warp ?? (spec.kind === "aurora" ? 0.6 : 0)));
  const wscale = spec.warpScale ?? (spec.kind === "aurora" ? 1.4 : 1.2);
  const vignette = Math.max(0, Math.min(1, spec.vignette ?? 0));
  const noise = makeNoise(seed);
  const unit = Math.max(w, h);
  const field = spec.kind === "mesh";
  const pts = field ? (spec.points?.length ? spec.points : defaultPoints(stops, seed)) : [];
  const plabs = pts.map((p) => rgbToOklab(hexToRgb(p.color)));

  const conicMirror =
    stops.length > 1 &&
    (stops[0].color.toLowerCase() !== stops[stops.length - 1].color.toLowerCase() ||
      stops[0].alpha !== stops[stops.length - 1].alpha);
  const avg: Lab = [0, 1, 2].map((k) => labs.reduce((n, l) => n + l[k], 0) / labs.length) as Lab;
  const sample = (t: number): [Lab, number] => {
    if (stops.length === 1 || t <= stops[0].at) return [labs[0], stops[0].alpha];
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i],
        b = stops[i + 1];
      if (t <= b.at) {
        const u = ease((t - a.at) / Math.max(1e-6, b.at - a.at), spec.easing);
        return [mix(labs[i], labs[i + 1], u, space), a.alpha + (b.alpha - a.alpha) * u];
      }
    }
    const l = stops.length - 1;
    return [labs[l], stops[l].alpha];
  };

  // mesh: each point's influence is a soft gaussian; weights normalised.
  // Mixing many colours at once is done in OKLab (OKLCH hue averaging is unstable).
  const raw = new Float64Array(pts.length);
  const meshAt = (nx: number, ny: number): [Lab, number] => {
    let ws = 0,
      L = 0,
      A = 0,
      B = 0,
      al = 0;
    let pointIndex = 0;
    let best = Infinity;
    for (const p of pts) {
      const s = p.spread ?? 0.3;
      const d = ((nx - p.x) ** 2 + ((ny - p.y) * (h / unit) * (unit / w)) ** 2) / (2 * s * s);
      raw[pointIndex++] = d;
      if (d < best) best = d;
    }
    for (let i = 0; i < pts.length; i++) {
      // sharpen with the easing: "strong" gives clearer pools of colour, "linear" a haze
      const k = spec.easing === "strong" ? 2.4 : spec.easing === "soft" ? 1.2 : spec.easing === "smooth" ? 1.6 : 0.8;
      const wgt = Math.exp(-(raw[i] - best) * k);
      ws += wgt;
      L += plabs[i][0] * wgt;
      A += plabs[i][1] * wgt;
      B += plabs[i][2] * wgt;
      al += (pts[i].alpha ?? 1) * wgt;
    }
    return [[L / ws, A / ws, B / ws], al / ws];
  };

  // aurora: a dark sky (first colour) with glowing curtains, one per other colour.
  // Each curtain follows a flowing curve, fades softly upward, and has fine
  // vertical rays. Light adds in OKLab, so overlaps glow instead of going grey.
  const ribbons = labs
    .slice(1)
    .map((c, i) => ({
      c,
      a: stops[i + 1].alpha,
      base: 0.3 + (0.45 * (i + 0.5)) / Math.max(1, labs.length - 1),
      ph: i * 2.1 + 0.7 + seed * 0.13,
    }));
  // Ribbon path and intensity depend only on the column.
  const curtains =
    spec.kind === "aurora"
      ? ribbons.map((r) => {
          const amp = 0.12 + warp * 0.25;
          const path = new Float64Array(w),
            rays = new Float64Array(w);
          for (let x = 0; x < w; x++) {
            const nx = x / unit;
            path[x] =
              r.base +
              noise(nx * wscale * 1.6 + r.ph, r.ph * 0.37) * amp +
              Math.sin(nx * Math.PI * 2 * wscale * 0.5 + r.ph) * amp * 0.35;
            rays[x] = 0.72 + 0.28 * noise(nx * 38 + r.ph, 0.5 + r.ph);
          }
          return { ...r, path, rays };
        })
      : [];
  const auroraAt = (x: number, y: number): [Lab, number] => {
    const ny = y / h;
    let L = labs[0][0],
      A = labs[0][1],
      B = labs[0][2];
    for (const r of curtains) {
      const yc = r.path[x];
      const d = ny - yc;
      // sharp lower edge, long soft upper tail
      const body = d > 0 ? Math.exp(-((d / 0.07) ** 2)) : Math.exp(-((-d / 0.22) ** 1.6));
      const rays = r.rays[x];
      const k = Math.max(0, body * rays) * r.a;
      L += (r.c[0] - labs[0][0] * 0.3) * k * 0.9;
      A += r.c[1] * k;
      B += r.c[2] * k;
    }
    return [[Math.min(1, L), A, B], stops[0].alpha];
  };

  // Axis-aligned linear ramps can reuse the undithered channels for
  // every row. Grain and opacity noise still advance per pixel in order.
  const ramp = spec.kind === "linear" && dy === 0 && !warp && !vignette ? new Float64Array(w * 4) : undefined;
  if (ramp) {
    for (let x = 0; x < w; x++) {
      const [lab, alpha] = sample(Math.max(0, Math.min(1, (x * dx - pmin) / (pmax - pmin || 1))));
      ramp.set(oklabToRgb(lab), 4 * x);
      ramp[4 * x + 3] = alpha;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r: number, g: number, b: number, a: number;
      if (ramp) {
        const pos = x * 4;
        r = ramp[pos];
        g = ramp[pos + 1];
        b = ramp[pos + 2];
        a = ramp[pos + 3];
      } else {
        let fx = x,
          fy = y;
        if (warp > 0 && spec.kind !== "aurora") {
          // domain warp: bend the coordinates with flowing noise, like silk or smoke
          const sx = (x / unit) * wscale * 3,
            sy = (y / unit) * wscale * 3;
          const amp = warp * unit * 0.18;
          fx += noise(sx, sy) * amp;
          fy += noise(sx + 31.7, sy + 47.3) * amp;
        }
        let lab: Lab;
        if (spec.kind === "aurora") [lab, a] = auroraAt(x, y);
        else if (field) [lab, a] = meshAt(fx / w, fy / h);
        else {
          let t: number;
          if (spec.kind === "radial")
            t = spec.ellipse
              ? Math.hypot((fx - cx) / (w / 2), (fy - cy) / (h / 2))
              : Math.hypot(fx - cx, fy - cy) / rmax;
          else if (spec.kind === "corner") t = (fx / w + fy / h) / 2;
          else if (spec.kind === "conic") {
            t = ((Math.atan2(fy - cy, fx - cx) - rad + Math.PI * 4) % (Math.PI * 2)) / (Math.PI * 2);
            if (conicMirror) t = 1 - Math.abs(2 * t - 1); // ends differ: go round and back, no seam
          } else t = (fx * dx + fy * dy - pmin) / (pmax - pmin || 1);
          [lab, a] = sample(Math.max(0, Math.min(1, t)));
          if (spec.kind === "conic") {
            // soften the pinch at the centre into the average colour
            const k = Math.exp(-Math.hypot(fx - cx, fy - cy) / (unit * 0.06));
            lab = [lab[0] + (avg[0] - lab[0]) * k, lab[1] + (avg[1] - lab[1]) * k, lab[2] + (avg[2] - lab[2]) * k];
          }
        }
        if (vignette > 0) {
          const vx = x / w - 0.5,
            vy = y / h - 0.5;
          const v = Math.min(1, (vx * vx + vy * vy) * 2.2);
          const k = 1 - vignette * 0.75 * v * v * (3 - 2 * v);
          lab = [lab[0] * k, lab[1] * k, lab[2] * k];
        }
        [r, g, b] = oklabToRgb(lab);
      }
      // triangular dither (kills banding) plus film grain; coarse grain repeats per block
      const gi = gsize > 1 ? hashGrain(Math.floor(x / gsize), Math.floor(y / gsize), seed) : rand() + rand() - 1;
      const n = (rand() + rand() - 1) * 1.2 + gi * grain * 18;
      const i = (y * w + x) * 4;
      out[i] = r + n;
      out[i + 1] = g + n;
      out[i + 2] = b + n;
      out[i + 3] = Math.round(a * 255 + (a > 0 && a < 1 ? (rand() - 0.5) * 2 : 0));
    }
  }
  return out;
}

function hashGrain(x: number, y: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + seed * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

/** A soft shade for text on photos: dark (or light) fading out from the text side. */
export function scrimSpec(opts: {
  color: string;
  strength: number;
  from: "bottom" | "top" | "left" | "right" | "center";
}): GradientSpec {
  const s = Math.max(0, Math.min(1, opts.strength));
  const angle = { bottom: 90, top: 270, left: 180, right: 0, center: 0 }[opts.from];
  return {
    kind: opts.from === "center" ? "radial" : "linear",
    ellipse: opts.from === "center",
    angle,
    easing: "soft",
    grain: 0.15,
    stops:
      opts.from === "center"
        ? [
            { color: opts.color, alpha: s, at: 0 },
            { color: opts.color, alpha: s * 0.6, at: 0.45 },
            { color: opts.color, alpha: 0, at: 1 },
          ]
        : [
            { color: opts.color, alpha: 0, at: 0 },
            { color: opts.color, alpha: s * 0.55, at: 0.55 },
            { color: opts.color, alpha: s, at: 1 },
          ],
  };
}

/** How busy a region is (0 calm .. 1 very busy) and its average lightness, from RGBA pixels. */
export function busyness(data: Uint8ClampedArray, w: number, h: number): { busy: number; light: number } {
  let sum = 0,
    sum2 = 0,
    edge = 0,
    n = 0;
  const lum = (i: number) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w - 2; x += 2) {
      const i = (y * w + x) * 4;
      const L = lum(i);
      sum += L;
      sum2 += L * L;
      edge += Math.abs(L - lum(i + 8));
      n++;
    }
  }
  if (n === 0) return { busy: 0, light: 0.5 };
  const mean = sum / n;
  const sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
  return { busy: Math.min(1, (sd / 80) * 0.5 + (edge / n / 25) * 0.5), light: mean / 255 };
}
