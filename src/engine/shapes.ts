// Obstacles that text flows around: boxes, circles, and picture outlines
// (from a cut-out's transparency). All coordinates are page pixels.

export type Rect = { left: number; top: number; width: number; height: number };

export type Obstacle =
  | { kind: "box"; rect: Rect }
  | { kind: "ellipse"; rect: Rect }
  | {
      kind: "mask";
      rect: Rect; // where the picture sits on the page
      /** For each row of the mask, the [min,max] opaque x as fractions 0..1, or null. */
      rows: ([number, number] | null)[];
    };

/** Horizontal span [x0,x1] the obstacle covers between y0 and y1 (page px), or null. */
export function spanInBand(o: Obstacle, y0: number, y1: number): [number, number] | null {
  const r = o.rect;
  const top = Math.max(y0, r.top);
  const bot = Math.min(y1, r.top + r.height);
  if (bot <= top) return null;
  if (o.kind === "box") return [r.left, r.left + r.width];
  if (o.kind === "ellipse") {
    const cy = r.top + r.height / 2;
    const ry = r.height / 2;
    const rx = r.width / 2;
    // widest point of the ellipse inside the band
    const yy = top <= cy && bot >= cy ? 0 : Math.min(Math.abs(top - cy), Math.abs(bot - cy));
    const t = 1 - (yy * yy) / (ry * ry);
    if (t <= 0) return null;
    const half = rx * Math.sqrt(t);
    const cx = r.left + rx;
    return [cx - half, cx + half];
  }
  const n = o.rows.length;
  if (n === 0) return null;
  const i0 = Math.max(0, Math.floor(((top - r.top) / r.height) * n));
  const i1 = Math.min(n - 1, Math.ceil(((bot - r.top) / r.height) * n));
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = i0; i <= i1; i++) {
    const row = o.rows[i];
    if (!row) continue;
    lo = Math.min(lo, row[0]);
    hi = Math.max(hi, row[1]);
  }
  if (lo === Infinity) return null;
  return [r.left + lo * r.width, r.left + hi * r.width];
}

/**
 * Read a picture's outline from RGBA pixels. Rows are sampled to `rowsOut`.
 * Pixels with alpha below `threshold` (0..255) count as empty.
 */
export function maskRowsFromAlpha(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  rowsOut = 200,
  threshold = 24,
): ([number, number] | null)[] {
  const rows: ([number, number] | null)[] = [];
  for (let r = 0; r < rowsOut; r++) {
    const y0 = Math.floor((r / rowsOut) * h);
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) / rowsOut) * h));
    let lo = w;
    let hi = -1;
    for (let y = y0; y < y1; y++) {
      const base = y * w * 4;
      for (let x = 0; x < w; x++) {
        if (data[base + x * 4 + 3] >= threshold) {
          if (x < lo) lo = x;
          break;
        }
      }
      for (let x = w - 1; x >= 0; x--) {
        if (data[base + x * 4 + 3] >= threshold) {
          if (x > hi) hi = x;
          break;
        }
      }
    }
    rows.push(hi < 0 ? null : [lo / w, (hi + 1) / w]);
  }
  return smoothRows(rows);
}

/** Widen each row by its neighbours so text keeps a calm contour (no jagged steps). */
function smoothRows(rows: ([number, number] | null)[], k = 3) {
  return rows.map((_, i) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = Math.max(0, i - k); j <= Math.min(rows.length - 1, i + k); j++) {
      const r = rows[j];
      if (!r) continue;
      lo = Math.min(lo, r[0]);
      hi = Math.max(hi, r[1]);
    }
    return lo === Infinity ? null : ([lo, hi] as [number, number]);
  });
}

/** True when a picture has real transparency worth following (a cut-out). */
export function hasCutout(data: Uint8ClampedArray): boolean {
  let clear = 0;
  const n = data.length / 4;
  for (let i = 3; i < data.length; i += 16) if (data[i] < 24) clear++;
  return clear / (n / 4) > 0.05;
}
