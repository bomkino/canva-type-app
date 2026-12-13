/** Explicit targeting. Page numbers in the UI are one-based. */
export function pagesFor(source: string, total: number): number[] {
  const parts = source.split(",").map((p) => p.trim().toLowerCase());
  const include = new Set<number>(),
    exclude = new Set<number>();
  for (const part of parts) {
    const negative = part.startsWith("!");
    const token = negative ? part.slice(1).trim() : part;
    const range = token.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    const all = ["all", "odd", "even"].includes(token);
    if (!all && !range) throw new Error("Use pages like 2-10, 14 or odd, !3.");
    const from = range ? Number(range[1]) : 1;
    const to = range ? Number(range[2] ?? range[1]) : total;
    if (from < 1 || to > total || from > to) throw new Error("Pages run from 1 to " + total + ".");
    for (let n = from; n <= to; n++) {
      if ((token === "odd" && n % 2 === 0) || (token === "even" && n % 2 === 1)) continue;
      (negative ? exclude : include).add(n);
    }
  }
  const result = [...include].filter((n) => !exclude.has(n)).sort((a, b) => a - b);
  if (!result.length) throw new Error("No pages in this range.");
  return result;
}

export type Bounds = { left: number; top: number; width: number; height: number };
export type Anchor =
  "top left" | "top" | "top right" | "left" | "centre" | "right" | "bottom left" | "bottom" | "bottom right";
export function resize(box: Bounds, width: number, height: number, anchor: Anchor) {
  if (![width, height].every((n) => Number.isFinite(n) && n > 0)) throw new Error("Dimensions must be positive.");
  const x = anchor.includes("left") ? 0 : anchor.includes("right") ? 1 : 0.5;
  const y = anchor.includes("top") ? 0 : anchor.includes("bottom") ? 1 : 0.5;
  return { left: box.left + (box.width - width) * x, top: box.top + (box.height - height) * y, width, height };
}

export function spread<T extends Bounds>(items: T[], vertical: boolean, gap?: number) {
  const pos = vertical ? "top" : "left",
    size = vertical ? "height" : "width";
  const sorted = items.slice().sort((a, b) => a[pos] - b[pos]);
  const [a, b] = sorted;
  if (!a || !b) throw new Error("Pick at least two items on the same page.");
  const interval = gap ?? b[pos] - a[pos] - a[size];
  if (!Number.isFinite(interval)) throw new Error("Enter a gap in pixels.");
  let next = a[pos];
  return sorted.map((item) => {
    const at = next;
    next += item[size] + interval;
    return { item, at };
  });
}

// Preserve empty cells and embedded quoted tabs/newlines. Empty values must
// never silently shift later rows into the wrong text box.
export function pastedCells(input: string) {
  const s = input.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const out: string[] = [];
  let part = "",
    quoted = false,
    closed = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch !== '"') part += ch;
      else if (s[i + 1] === '"') {
        part += ch;
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === "\t" || ch === "\n") {
      out.push(part);
      part = "";
      closed = false;
    } else if (closed) throw new Error("Unexpected text after a quoted cell.");
    else if (!part && ch === '"') quoted = true;
    else part += ch;
  }
  if (quoted) throw new Error("Unclosed quote in pasted cells.");
  return [...out, part];
}

export function order<T extends Bounds>(items: T[]) {
  return items.slice().sort((a, b) => a.top - b.top || a.left - b.left);
}

export function firstBaseline(size: number, lineHeight: number, ascent: number, descent: number) {
  return (size * (lineHeight + ascent - descent)) / 2;
}

export function duplicates<T>(items: T[], key: (t: T) => string) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const value = key(item);
    if (seen.has(value)) return true;
    seen.add(value);
    return false;
  });
}

export function weightMap(input: string, names: readonly string[]) {
  const map = new Map<string, string>();
  if (input.trim())
    for (const line of input.split(",")) {
      const [a, b, ...rest] = line.trim().split(/\s*=\s*/);
      if (!names.includes(a) || !names.includes(b) || rest.length || map.has(a))
        throw new Error("Use weight pairs like normal=medium, bold=heavy.");
      map.set(a, b);
    }
  return map;
}

export function batchMatch<T extends object>(items: T[], source: T, attributes: (keyof T)[]) {
  if (!attributes.length || attributes.some((k) => source[k] == null))
    throw new Error("Pick a property present on the source.");
  return items.filter((item) => attributes.every((k) => item[k] === source[k]));
}

// Find immutable UTF-16 ranges first. Backwards edits keep the remaining
// offsets stable and never re-match text we just inserted.
export function literalEdits(source: string, find: string, replace: string, whole: boolean, limit = 10000) {
  if (!find.length) throw new Error("Enter text to find.");
  if (/[\r\n\u200B\u2028\u2029\u2060-\u2064]/.test(find + replace)) throw new Error("Use plain text on one line.");
  const edits: { index: number; length: number; text: string }[] = [];
  if (find === replace) return edits;
  const part = /[\p{L}\p{N}\p{M}_]/u;
  for (let i = source.indexOf(find); i >= 0;) {
    const end = i + find.length;
    if (
      !whole ||
      (!part.test(Array.from(source.slice(Math.max(0, i - 2), i)).pop() ?? "") &&
        !part.test(Array.from(source.slice(end, end + 2))[0] ?? ""))
    ) {
      if (edits.length >= limit) throw new Error("Over 10,000 edits. Use a smaller range.");
      edits.push({ index: i, length: find.length, text: replace });
      i = source.indexOf(find, end);
    } else i = source.indexOf(find, i + 1);
  }
  return edits.reverse();
}

export function serialText(pattern: string, start: number, increment: number, digits: number, index: number) {
  const number = start + increment * index;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(increment) || !increment || !Number.isSafeInteger(number))
    throw new Error("Use whole numbers and a nonzero step.");
  if (!Number.isInteger(digits) || digits < 1 || digits > 12) throw new Error("Choose 1–12 digits.");
  if (!pattern.includes("{n}") || /[\r\n\u200B\u2028\u2029\u2060-\u2064]/.test(pattern))
    throw new Error("Include {n} for the number.");
  const label = (number < 0 ? "-" : "") + String(Math.abs(number)).padStart(digits, "0");
  return pattern.split("{n}").join(label);
}
