import { COMPOSITION, KEEP } from "../engine/composition";
// Apply a laid-out string to a Canva text range without losing inline styles.
// We only insert or remove our own invisible marks and swap the spaces where
// lines break; every other character (and its formatting) stays untouched.
// A break that replaced no space (after a hyphen or dash) is ZWSP+ZWSP+break,
// so stripping gives back exactly what the author typed.

import type { RichtextRange } from "@canva/design";
import { WJ, ZWSP } from "../engine/markers";

const PAD_RE = new RegExp(`${ZWSP}[\u200A\u2009\u2007\u00A0 ]*${WJ}`, "g");
const BREAK_RE = /\u200B(\u200B?)(\n|\u2028)/g;
const THREAD_RE = /\u2063[\u200C\u200D]+\u2063/g;

type Edit = { index: number; length: number; text: string };

/** Apply from the end backwards; equal-index inserts keep their order. */
function applyEdits(range: RichtextRange, edits: Edit[]) {
  edits
    .map((e, k) => ({ e, k }))
    .sort((a, b) => b.e.index - a.e.index || b.k - a.k)
    .forEach(({ e }) => range.replaceText({ index: e.index, length: e.length }, e.text));
}

/** Remove all our marks from the range. Our breaks become spaces again where they replaced one. */
export function stripRange(range: RichtextRange): string {
  const t = range.readPlaintext();
  const edits: Edit[] = [];
  for(const m of t.matchAll(COMPOSITION)) edits.push({index:m.index,length:m[0].length,text:m[0]===KEEP?" ":""});
  for (const re of [THREAD_RE, PAD_RE]) {
    for (const m of t.matchAll(re)) if (m.index !== undefined) edits.push({ index: m.index, length: m[0].length, text: "" });
  }
  // the hang mark, once pads are gone (pads end in a single WJ)
  const noPads = t.replace(PAD_RE, (x) => "\u0001".repeat(x.length));
  for (const m of noPads.matchAll(/\u2060\u2060(?:[\u200C\u200D]{10}\u2060)?/g)) if (m.index !== undefined) edits.push({ index: m.index, length: m[0].length, text: "" });
  for (const m of t.matchAll(BREAK_RE)) {
    if (m.index !== undefined) edits.push({ index: m.index, length: m[0].length, text: m[1] ? "" : " " });
  }
  applyEdits(range, edits);
  return range.readPlaintext();
}

/** Our paragraph spacer: an empty paragraph holding only this mark. */
export const SPACER = "\u2063\u2063";

/** Take out spacer paragraphs (the mark and the return after it). */
export function removeSpacers(range: RichtextRange): void {
  const t = range.readPlaintext();
  const edits: Edit[] = [];
  for (const m of t.matchAll(/\u2063\u2063\n?/g)) if (m.index !== undefined) edits.push({ index: m.index, length: m[0].length, text: "" });
  applyEdits(range, edits);
}

/** The thread tag at the start of a range, if any. */
export function leadingTag(text: string): string {
  return text.match(/^\u2063[\u200C\u200D]+\u2063/)?.[0] ?? "";
}

/**
 * Turn `clean` (what the range holds now) into `laid` (clean + our marks) by
 * small edits. Returns false if the two don't line up (then nothing changed).
 */
export function applyLaid(range: RichtextRange, laid: string): boolean {
  const clean = range.readPlaintext();
  const edits: Edit[] = [];
  let i = 0;
  let j = 0;
  while (j < laid.length) {
    const ch = laid[j];
    if (ch === "\u2063") {
      const end = laid.indexOf("\u2063", j + 1);
      if (end < 0) return false;
      const tag = laid.slice(j, end + 1);
      if (clean.startsWith(tag, i)) i += tag.length;
      else edits.push({ index: i, length: 0, text: tag });
      j = end + 1;
      continue;
    }
    if (ch === WJ && laid[j + 1] === WJ) {
      const mark = /^\u2060\u2060(?:[\u200C\u200D]{10}\u2060)?/.exec(laid.slice(j, j + 13))?.[0] ?? WJ + WJ;
      if (clean.startsWith(mark, i)) i += mark.length;
      else edits.push({ index: i, length: 0, text: mark });
      j += mark.length;
      continue;
    }
    if (ch === ZWSP) {
      const nx = laid[j + 1];
      if (nx === ZWSP && (laid[j + 2] === "\n" || laid[j + 2] === "\u2028")) {
        // glued break (after a dash): nothing of the author's is replaced
        const mark = laid.slice(j, j + 3);
        if (clean.startsWith(mark, i)) i += 3;
        else edits.push({ index: i, length: 0, text: mark });
        j += 3;
        continue;
      }
      if (nx === "\n" || nx === "\u2028") {
        if (clean[i] !== undefined && clean[i] === " ") {
          edits.push({ index: i, length: 1, text: ZWSP + nx });
          i++;
        } else edits.push({ index: i, length: 0, text: ZWSP + ZWSP + nx });
        j += 2;
        continue;
      }
      const padM = /^\u200B[\u00A0\u2007\u2009\u200A ]*\u2060/.exec(laid.slice(j, j + 400));
      if (padM) {
        const pad = padM[0];
        if (clean.startsWith(pad, i)) i += pad.length;
        else edits.push({ index: i, length: 0, text: pad });
        j += pad.length;
        continue;
      }
      // otherwise it's the author's own zero-width space: an ordinary character
    }
    if (clean[i] === ch) {
      i++;
      j++;
      continue;
    }
    // laid text normalises whitespace; accept any space-like char in clean
    if (clean[i] !== undefined && /\s/.test(clean[i]) && clean[i] !== "\n") {
      if (/\s/.test(ch) && ch !== "\n") {
        i++;
        j++;
      } else i++;
      continue;
    }
    return false;
  }
  applyEdits(range, edits);
  return true;
}
