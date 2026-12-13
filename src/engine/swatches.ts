// Global colours: named swatches for the deck, exact-match replacement, and a
// night/day pair for each swatch. Matching is exact (same hex), never "close
// enough", so nothing changes that you didn't name.

import { hexToRgb, oklabToRgb, rgbToOklab } from "./gradient";

export type Swatch = { name: string; night: string; day?: string };
export type Palette = { swatches: Swatch[]; mode: "night" | "day" };

export const normHex = (c: string | undefined) => {
  if (!c) return undefined;
  const m = c.trim().match(/^#?([0-9a-f]{6})$/i) ?? c.trim().match(/^#?([0-9a-f]{3})$/i);
  if (!m || !m[1]) return undefined;
  const h = m[1].length === 3 ? m[1].split("").map((x) => x + x).join("") : m[1];
  return "#" + h.toUpperCase();
};

const toHex = (rgb: [number, number, number]) => "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("").toUpperCase();

/**
 * A starting day colour for a night colour: same hue, lightness mirrored
 * (dark becomes light and the other way round), chroma kept. A fixed rule;
 * you can change any of them.
 */
export function suggestDay(night: string): string {
  const lab = rgbToOklab(hexToRgb(night));
  const L = 1.02 - lab[0];
  return toHex(oklabToRgb([Math.max(0.05, Math.min(0.98, L)), lab[1], lab[2]]));
}

/** The replacement map for switching the whole deck to a mode. */
export function switchMap(p: Palette, to: "night" | "day"): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of p.swatches) {
    const n = normHex(s.night);
    const d = normHex(s.day);
    if (!n || !d || n === d) continue;
    if (to === "day") map.set(n, d);
    else map.set(d, n);
  }
  return map;
}

/** Names for colours found in the deck, by lightness and hue: a starting point you rename. */
export function autoName(hex: string, i: number): string {
  const [L, a, b] = rgbToOklab(hexToRgb(hex));
  const C = Math.hypot(a, b);
  const tone = L < 0.25 ? "Night" : L < 0.45 ? "Deep" : L < 0.7 ? "Mid" : L < 0.9 ? "Light" : "Paper";
  if (C < 0.03) return `${tone} ${i + 1}`;
  const h = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  const hue = h < 20 || h >= 345 ? "Pink" : h < 60 ? "Red" : h < 95 ? "Orange" : h < 120 ? "Yellow" : h < 170 ? "Green" : h < 250 ? "Blue" : h < 300 ? "Violet" : "Plum";
  return `${tone} ${hue}`;
}

/** Give every swatch its own name ("Deep Blue", "Deep Blue 2"), so two colours are never taken for one. */
export function uniqueNames(swatches: Swatch[]): Swatch[] {
  const seen = new Set<string>();
  return swatches.map((s) => {
    let name = s.name;
    for (let n = 2; seen.has(name.trim().toLowerCase()); n++) name = `${s.name} ${n}`;
    seen.add(name.trim().toLowerCase());
    return name === s.name ? s : { ...s, name };
  });
}

/**
 * Why a night/day switch could not be undone by switching back. Matching is by
 * exact colour, so two swatches that end up the same colour in one mode can't
 * be told apart afterwards. Empty when the switch is safe both ways.
 */
export function switchProblems(p: Palette): string[] {
  const problems: string[] = [];
  for (const mode of ["night", "day"] as const) {
    const by = new Map<string, string[]>();
    for (const s of p.swatches) {
      const c = mode === "night" ? normHex(s.night) : (normHex(s.day) ?? normHex(s.night));
      if (!c) continue;
      by.set(c, [...(by.get(c) ?? []), s.name]);
    }
    for (const [c, names] of by) if (names.length > 1) problems.push(`${names.join(" and ")} are both ${c} in ${mode} mode.`);
  }
  return problems;
}

/** Pairs of swatches a set of colour changes would make identical: [changed, other, colour]. */
export function mergesWith(current: (string | undefined)[], next: (string | undefined)[]): [number, number, string][] {
  const out: [number, number, string][] = [];
  const after = current.map((c, i) => normHex(next[i]) ?? normHex(c));
  current.forEach((c, i) => {
    const to = normHex(next[i]);
    if (!to || to === normHex(c)) return;
    after.forEach((o, j) => {
      if (j !== i && o === to && !(normHex(next[j]) === to && j < i)) out.push([i, j, to]);
    });
  });
  return out;
}

/** Expand one chosen pair to its exact sRGB mixtures with black and white.
 * Only stage swatches already on the list. Leave existing manual edits alone.
 */
export function stageShades(colours:string[],pending:Record<number,string>) {
  const keys=Object.keys(pending).map(Number);
  const i=keys[0];
  const from=normHex(colours[i]),to=normHex(pending[i]);
  if(keys.length!==1||!from||!to||from===to)throw new Error("Change one base swatch first.");
  const map=new Map<string,string>();
  for(const edge of [0,255])for(let k=1;k<=9;k++){
    const mix=(value:string)=>{
      const [r,g,b]=hexToRgb(value);
      const blend=(v:number)=>(v*(10-k)+edge*k)/10;
      return toHex([blend(r),blend(g),blend(b)]);
    };
    const a=mix(from),b=mix(to);
    if(a===from||a===b||!colours.some(c=>normHex(c)===a))continue;
    if(map.has(a)&&map.get(a)!==b)throw new Error("Two ratios give the same shade. Change that swatch directly.");
    map.set(a,b);
  }
  const result={...pending};
  colours.forEach((colour,index)=>{
    const replacement=map.get(normHex(colour)??"");
    if(replacement)result[index]=replacement;
  });
  return result;
}
