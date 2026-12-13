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

const loaded = new Map<string, Promise<FontFace[]>>();
async function unload(name:string) {
  const key=name.toLowerCase();
  const existing=loaded.get(key);
  loaded.delete(key);
  if(existing)for(const face of await existing)document.fonts.delete(face);
}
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
export async function teachFont(name: string, file: File, weight = "400", style = "normal") {
  name=name.trim();
  if(!name || /["\\\r\n]/.test(name))throw new Error("Enter the font family used in Canva.");
  const buf = await file.arrayBuffer();
  // Validate before changing either storage or the registered face.
  await new FontFace(localFamily(name),buf.slice(0),{weight,style}).load();
  let bin = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const data = btoa(bin);
  const list = readTaught().filter((t) => !(t.name === name.toLowerCase() && t.style === style && t.weight === weight));
  list.push({ name: name.toLowerCase(), weight, style, data });
  try {
    localStorage.setItem(TAUGHT_KEY, JSON.stringify(list));
  } catch {
    throw new Error("Font storage is full or disabled. Remove a saved font and retry.");
  }
  await unload(name);
  await ensureFont(name);
}

const mimeFor = (b64: string) => (b64.startsWith("d09GMg") ? "font/woff2" : b64.startsWith("d09GRg") ? "font/woff" : "font/ttf");

/** Cache only successfully registered faces. An italic cannot stand in for a roman. */
function facesFor(canvaName:string) {
  const key = canvaName.toLowerCase();
  const hit = loaded.get(key);
  if (hit) return hit;
  const p = (async () => {
    const sources = [
      ...(BUNDLED_FONTS[key] ?? []),
      ...readTaught().filter((t) => t.name === key),
    ];
    const fam = localFamily(canvaName);
    const faces:FontFace[]=[];
    for (const f of sources) {
      try {
        const face = new FontFace(fam, "url(data:"+mimeFor(f.data)+";base64,"+f.data+")", {
          weight: f.weight,
          style: f.style,
        });
        await face.load();
        document.fonts.add(face);
        faces.push(face);
      } catch {
        // A face may be unsupported by this browser.
      }
    }
    if (faces.length) measurer().markExact(fam);
    return faces;
  })();
  loaded.set(key,p);
  return p;
}

export async function ensureFont(canvaName:string) {
  return (await facesFor(canvaName)).length>0;
}

export function coversFace(face:Pick<FontFace,"weight"|"style">,weight:number,style:string){
  const [min,max=min]=face.weight.split(/\s+/).map(Number);
  return face.style===style&&weight>=min&&weight<=max;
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
  const faces = await facesFor(name);
  const weight = WEIGHTS[opts.fontWeight ?? "normal"] ?? 400;
  const exact = faces.some(face=>coversFace(face,weight,opts.fontStyle??"normal"));
  return {
    exact: exact && !!opts.fontName,
    spec: {
      family: faces.length ? localFamily(name) : "sans-serif",
      weight,
      italic: opts.fontStyle === "italic",
      sizePx: opts.fontSize,
      letterSpacingEm: opts.letterSpacingEm ?? 0,
    },
  };
}

/** Forget a font file the user added. */
export async function forgetFont(name: string) {
  const list = readTaught().filter((t) => t.name !== name.toLowerCase());
  try {
    localStorage.setItem(TAUGHT_KEY, JSON.stringify(list));
  } catch {
    throw new Error("Could not remove this file from local storage.");
  }
  await unload(name);
}
