import { uncompose } from "./composition";
// Invisible markers so every change the app makes can be found and undone.
// Our line breaks are ZWSP + break char; our padding is ZWSP + pad run + WJ.
// Canva keeps these characters as ordinary text, so nothing is stored elsewhere.

export const ZWSP = "\u200B"; // marks "this break or pad was added by the app"
export const WJ = "\u2060"; // closes a pad run
export const HAIR = "\u200A"; // smallest pad unit
export const THIN = "\u2009";
export const FIGURE = "\u2007"; // pad unit, width of a digit
export const NBSP = "\u00A0";
/** At the start of a box (after any tag): "this box was moved left to hang its quotes". */
export const HANG = "\u2060\u2060";
const HANG_RE = /\u2060\u2060(?:[\u200C\u200D]{10}\u2060)?/g;
/** The hang mark, carrying how many px the box was moved (so it can always be moved back exactly). */
export const encodeHang = (px: number) =>
  HANG + Math.max(0, Math.min(1023, Math.round(px))).toString(2).padStart(10, "0").replace(/1/g, "\u200D").replace(/0/g, "\u200C") + "\u2060";
/** Px a box was moved left to hang its quotes; 0 when it isn't hung. `legacy` is used for marks written before the amount was stored. */
export function decodeHang(text: string, legacy = 0): number {
  const m = text.match(/\u2060\u2060([\u200C\u200D]{10})\u2060/);
  if (m && m[1]) return parseInt(m[1].replace(/\u200D/g, "1").replace(/\u200C/g, "0"), 2);
  return text.replace(new RegExp(`${ZWSP}[${HAIR}${THIN}${FIGURE}${NBSP} ]*${WJ}`, "g"), "").includes(HANG) ? legacy : 0;
}

/** Break character used for our soft breaks. "\n" works everywhere; "\u2028" may avoid paragraph spacing. */
export type BreakChar = "\n" | "\u2028";

export const OUR_BREAK = (b: BreakChar) => ZWSP + b;

const PAD_RE = new RegExp(`${ZWSP}[${HAIR}${THIN}${FIGURE}${NBSP} ]*${WJ}`, "g");
const BREAK_RE = /\u200B(\u200B?)(\n|\u2028)/g; // ZWSP ZWSP = break that replaced no space
const THREAD_RE = /\u2063[\u200C\u200D]+\u2063/g; // thread id tag, see encodeThreadTag

/** Remove everything the app added and return the author's original text. */
export function stripOurs(text: string): string {
  return uncompose(text)
    .replace(THREAD_RE, "")
    .replace(PAD_RE, "")
    .replace(HANG_RE, "")
    .replace(BREAK_RE, (_m, glued: string) => (glued ? "" : " "));
}

/** True when the text carries any of our marks. */
export function hasOurs(text: string): boolean {
  return text.includes(ZWSP) || text.includes("\u2060\u00A0\u2060") || /\u2063/.test(text);
}

/** Encode a small integer pair as invisible characters: thread id and box index. */
export function encodeThreadTag(threadId: number, index: number): string {
  const bits = (n: number, len: number) =>
    n
      .toString(2)
      .padStart(len, "0")
      .split("")
      .map((b) => (b === "1" ? "\u200D" : "\u200C"))
      .join("");
  return "\u2063" + bits(threadId & 0xffff, 16) + bits(index & 0xff, 8) + "\u2063";
}

export function decodeThreadTag(text: string): { threadId: number; index: number } | undefined {
  const m = text.match(/\u2063([\u200C\u200D]{24})\u2063/);
  if (!m || !m[1]) return undefined;
  const s = m[1].replace(/\u200D/g, "1").replace(/\u200C/g, "0");
  return { threadId: parseInt(s.slice(0, 16), 2), index: parseInt(s.slice(16), 2) };
}

/** Build a pad run that measures close to `px`, using the given unit widths. */
export function makePad(
  px: number,
  unit: { figure: number; thin: number; hair: number; nbsp?: number },
): string {
  if (px <= 0.5) return "";
  let rest = px;
  let out = "";
  const take = (ch: string, w: number) => {
    if (w <= 0) return;
    const n = Math.floor(rest / w);
    if (n > 0) {
      out += ch.repeat(n);
      rest -= n * w;
    }
  };
  // largest units first; NBSP exists in every font, the others may not
  const units: [string, number][] = [
    [NBSP, unit.nbsp ?? 0],
    [FIGURE, unit.figure],
    [THIN, unit.thin],
    [HAIR, unit.hair],
  ];
  units.sort((a, b) => b[1] - a[1]);
  for (const [ch, w] of units) take(ch, w);
  return ZWSP + out + WJ;
}
