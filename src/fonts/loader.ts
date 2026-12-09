// Loads real font files into the app so text is measured with the same shapes
// Canva draws. Bundled OFL fonts load on demand; users can add their own files
// ("Teach a font"), kept in this browser only.

import { CanvasMeasurer } from "../engine/measure";
import type { FontSpec } from "../engine/measure";
import { BUNDLED_FONTS } from "./bundled.generated";

export const measurer = (() => {
  let m: CanvasMeasurer | undefined;
  return () => (m ??= new CanvasMeasurer());
})();

const loaded = new Map<string, Promise<boolean>>();
const TAUGHT_KEY = "cta-taught-fonts-v1";

/** Family name we register in the iframe for a Canva font name. */
export const localFamily = (canvaName: string) => `CTA ${canvaName}`;

type Taught = { name: string; weight: string; style: string; data: string };

function readTaught(): Taught[] {
  try {
    return JSON.parse(localStorage.getItem(TAUGHT_KEY) ?? "[]") as Taught[];
  } catch {
    return [];
  }
}

export function taughtFontNames(): string[] {
  return [...new Set(readTaught().map((t) => t.name))];
}

export function bundledFontNames(): string[] {
  return Object.keys(BUNDLED_FONTS);
}

/** Save a font file the user picked, under the Canva font name it belongs to. */
export async function teachFont(name: string, file: File, weight = "100 1000", style = "normal") {
  const buf = await file.arrayBuffer();
  let bin = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const data = btoa(bin);
  const list = readTaught().filter((t) => !(t.name === name.toLowerCase() && t.style === style && t.weight === weight));
  list.push({ name: name.toLowerCase(), weight, style, data });
  try {
    localStorage.setItem(TAUGHT_KEY, JSON.stringify(list));
  } catch {
    // storage full: keep it for this session only
  }
  loaded.delete(name.toLowerCase());
  await ensureFont(name);
}

const mimeFor = (b64: string) => (b64.startsWith("d09GMg") ? "font/woff2" : b64.startsWith("d09GRg") ? "font/woff" : "font/ttf");

/** Load a Canva font by name. Resolves true when we hold its real file. */
export function ensureFont(canvaName: string): Promise<boolean> {
  const key = canvaName.toLowerCase();
  const hit = loaded.get(key);
  if (hit) return hit;
  const p = (async () => {
    const faces = [
      ...readTaught().filter((t) => t.name === key),
      ...(BUNDLED_FONTS[key] ?? []),
    ];
    if (faces.length === 0) return false;
    const fam = localFamily(canvaName);
    let ok = false;
    for (const f of faces) {
      try {
        const face = new FontFace(fam, `url(data:${mimeFor(f.data)};base64,${f.data})`, {
          weight: f.weight,
          style: f.style,
        });
        await face.load();
        document.fonts.add(face);
        ok = true;
      } catch {
        // a bad file: skip it
      }
    }
    if (ok) measurer().markExact(fam);
    return ok;
  })();
  loaded.set(key, p);
  return p;
}

export const WEIGHTS: Record<string, number> = {
  thin: 100,
  extralight: 200,
  light: 300,
  normal: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  ultrabold: 800,
  heavy: 900,
};

/** Build a FontSpec for measuring from Canva formatting. */
export async function specFor(opts: {
  fontName: string | undefined;
  fontWeight?: string;
  fontStyle?: string;
  fontSize: number;
  letterSpacingEm?: number;
}): Promise<{ spec: FontSpec; exact: boolean }> {
  const name = opts.fontName ?? "Open Sans";
  const exact = await ensureFont(name);
  return {
    exact: exact && !!opts.fontName,
    spec: {
      family: exact ? localFamily(name) : "sans-serif",
      weight: WEIGHTS[opts.fontWeight ?? "normal"] ?? 400,
      italic: opts.fontStyle === "italic",
      sizePx: opts.fontSize,
      letterSpacingEm: opts.letterSpacingEm ?? 0,
    },
  };
}

/** Forget a font file the user added. */
export function forgetFont(name: string) {
  const list = readTaught().filter((t) => t.name !== name.toLowerCase());
  try {
    localStorage.setItem(TAUGHT_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
  loaded.delete(name.toLowerCase());
}
