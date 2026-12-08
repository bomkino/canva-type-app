// Reading the current page: text boxes, pictures and shapes, with page
// coordinates, plus picture outlines for wrapping around people.

import type { DesignEditing, RichtextFormatting, TextRegion } from "@canva/design";
import { findFonts, getTemporaryUrl } from "@canva/asset";
import type { FontRef, ImageRef } from "@canva/asset";
import type { Obstacle, Rect } from "../engine/shapes";
import { hasCutout, maskRowsFromAlpha } from "../engine/shapes";
import { stripOurs } from "../engine/markers";
import { stripTabs } from "../engine/tabs";

type El = DesignEditing.AbsoluteElement;
export type TextEl = Extract<El, { type: "text" }>;

export type Placed = { el: El; rect: Rect; inGroup: boolean; parent?: El };

/** Every element on the page with page coordinates (groups opened one level deep). */
export function placedElements(page: DesignEditing.AbsolutePage): Placed[] {
  const out: Placed[] = [];
  page.elements.forEach((el) => {
    const rect = { left: el.left, top: el.top, width: el.width, height: el.height };
    if (el.type === "group") {
      el.contents.forEach((c) => {
        out.push({
          el: c as unknown as El,
          rect: { left: el.left + c.left, top: el.top + c.top, width: c.width, height: c.height },
          inGroup: true,
          parent: el,
        });
      });
      return;
    }
    out.push({ el, rect, inGroup: false });
  });
  return out;
}

const norm = (s: string) =>
  stripTabs(stripOurs(s))
    .replace(/[\u200B-\u200D\u2060-\u2064]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Find the text element whose words match the selected text. */
export function findTextByPlain(list: Placed[], plain: string): (Placed & { el: TextEl }) | undefined {
  const want = norm(plain);
  const texts = list.filter((p): p is Placed & { el: TextEl } => p.el.type === "text");
  const exact = texts.filter((p) => norm(p.el.text.readPlaintext()) === want);
  if (exact.length > 1) throw new Error("Two text boxes on this page have the same words. Change one slightly, then try again.");
  return exact[0] ?? texts.find((p) => want.length > 8 && norm(p.el.text.readPlaintext()).includes(want));
}

export const overlaps = (a: Rect, b: Rect, pad = 0) =>
  a.left < b.left + b.width + pad && b.left < a.left + a.width + pad && a.top < b.top + b.height + pad && b.top < a.top + a.height + pad;

/** First paragraph's formatting: what we measure with. */
export function baseFormat(regions: TextRegion[]): Partial<RichtextFormatting> {
  const f: Partial<RichtextFormatting> = {};
  for (const r of regions) {
    const g = r.formatting ?? {};
    for (const k of Object.keys(g) as (keyof RichtextFormatting)[]) {
      if (f[k] === undefined) (f as Record<string, unknown>)[k] = g[k];
    }
    if (f.fontRef && f.fontSize) break;
  }
  return f;
}

const fontNames = new Map<string, string>();
export async function fontName(ref: FontRef | undefined): Promise<string | undefined> {
  if (!ref) return undefined;
  const hit = fontNames.get(ref);
  if (hit) return hit;
  try {
    const res = await findFonts({ fontRefs: [ref] });
    const name = res.fonts[0]?.name;
    if (name) fontNames.set(ref, name);
    return name;
  } catch {
    return undefined;
  }
}

/** Load a picture's pixels (small) through a temporary URL. */
const pixelCache = new Map<string, { data: Uint8ClampedArray; w: number; h: number }>();
export async function imagePixels(ref: ImageRef, maxW = 360): Promise<{ data: Uint8ClampedArray; w: number; h: number } | undefined> {
  const key = `${ref}|${maxW}`;
  const hit = pixelCache.get(key);
  if (hit) return hit;
  const got = await loadPixels(ref, maxW);
  if (got) pixelCache.set(key, got);
  return got;
}

async function loadPixels(ref: ImageRef, maxW: number): Promise<{ data: Uint8ClampedArray; w: number; h: number } | undefined> {
  try {
    const { url } = await getTemporaryUrl({ type: "image", ref });
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error("image load failed"));
      img.src = url;
    });
    const scale = Math.min(1, maxW / img.naturalWidth);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) return undefined;
    g.drawImage(img, 0, 0, w, h);
    return { data: g.getImageData(0, 0, w, h).data, w, h };
  } catch {
    return undefined;
  }
}

export type ShapeMode = "auto" | "box" | "circle" | "outline";

const looksRound = (d: string, w: number, h: number) => /[ACac]/.test(d) && !/[LHVlhv]/.test(d) && Math.abs(w - h) / Math.max(w, h) < 0.15;

/** Turn elements that overlap the text into obstacles. */
export async function obstaclesFor(
  target: Placed,
  list: Placed[],
  mode: ShapeMode,
): Promise<{ obstacles: Obstacle[]; notes: string[] }> {
  const notes: string[] = [];
  const obstacles: Obstacle[] = [];
  const area: Rect = { ...target.rect, height: target.rect.height + 4000 }; // text may grow down
  for (const p of list) {
    if (p.el === target.el) continue;
    if (!overlaps(area, p.rect)) continue;
    const t = target.rect;
    const covers = p.rect.left <= t.left + 2 && p.rect.top <= t.top + 2 &&
      p.rect.left + p.rect.width >= t.left + t.width - 2 && p.rect.top + p.rect.height >= t.top + t.height - 2;
    if (covers) continue; // a background or card behind the text, not something to wrap around
    const el = p.el;
    if (el.type === "text") continue; // other text never pushes text
    if (mode === "box") {
      obstacles.push({ kind: "box", rect: p.rect });
      continue;
    }
    if (mode === "circle") {
      obstacles.push({ kind: "ellipse", rect: p.rect });
      continue;
    }
    const media = el.type === "rect" ? el.fill.mediaContainer.ref : undefined;
    if (media && media.type === "image") {
      const px = await imagePixels(media.imageRef);
      if (px && hasCutout(px.data)) {
        const ar = p.rect.width / p.rect.height;
        if (Math.abs(px.w / px.h - ar) > 0.03 * ar) {
          notes.push("A cut-out is cropped in its frame, so it's treated as a box.");
          obstacles.push({ kind: "box", rect: p.rect });
          continue;
        }
        let rows = maskRowsFromAlpha(px.data, px.w, px.h, 240);
        const flip = media as unknown as { flipX?: boolean; flipY?: boolean };
        if (flip.flipX) rows = rows.map((r) => (r ? ([1 - r[1], 1 - r[0]] as [number, number]) : r));
        if (flip.flipY) rows = [...rows].reverse();
        obstacles.push({ kind: "mask", rect: p.rect, rows });
        notes.push("Following the cut-out's outline.");
        continue;
      }
      if (!px) notes.push("Couldn't read a picture's pixels, so it's treated as a box.");
      obstacles.push({ kind: "box", rect: p.rect });
      continue;
    }
    if (el.type === "shape") {
      let round = false;
      el.paths.forEach((path) => {
        if (looksRound(path.d, p.rect.width, p.rect.height)) round = true;
      });
      obstacles.push({ kind: round ? "ellipse" : "box", rect: p.rect });
      continue;
    }
    obstacles.push({ kind: "box", rect: p.rect });
  }
  return { obstacles, notes };
}
