export const KEEP = "\u2060\u00A0\u2060";
export const SOFT = "\u2063\u00AD";
export const COMPOSITION = /\u2060\u00A0\u2060|\u2063\u00AD/g;
export const uncompose = (text: string) => text.replace(COMPOSITION, (m) => (m === KEEP ? " " : ""));

type Insert = { index: number; text: string; length: number };

// Bind the shortest tail meeting both limits. Refuse unbreakable overflow.
export function widowBreaks(text: string, width: (s: string) => number, box: number, minimum: number, percent: number) {
  if (
    !Number.isInteger(minimum) ||
    minimum < 2 ||
    minimum > 50 ||
    !Number.isFinite(percent) ||
    percent < 0 ||
    percent > 100
  )
    throw new Error("Use 2–50 words and 0–100 percent.");
  const edits: Insert[] = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    const words = [...line.matchAll(/\S+/g)];
    const end = words.length - 1;
    let i = end;
    while (i > 0 && (words.length - i < minimum || width(line.slice(words[i].index)) < (box * percent) / 100)) {
      const at = words[i].index - 1;
      if (line[at] !== " " || /\s/.test(line[at - 1])) throw new Error("Use single spaces between the last words.");
      edits.push({ index: offset + at, text: KEEP, length: 1 });
      i--;
    }
    if (i >= 0 && width(line.slice(words[i].index)) > box)
      throw new Error("The requested ending is wider than its box.");
    offset += line.length + 1;
  }
  return edits.sort((a, b) => b.index - a.index);
}

// Explicit discretionary points only. No inferred syllables or language.
export function dictionaryBreaks(text: string, source: string) {
  return compileDictionary(source)(text);
}

export function compileDictionary(source: string) {
  const entries = new Map<string, number[]>();
  for (const entry of source.split(/[\s,]+/).filter(Boolean)) {
    if (!/^[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)+$/u.test(entry)) throw new Error("Use words like ty-pog-ra-phy.");
    const parts = entry.split("-");
    const word = parts.join("");
    if (entries.has(word)) throw new Error("Duplicate dictionary entry.");
    let n = 0;
    entries.set(
      word,
      parts.slice(0, -1).map((part) => (n += part.length)),
    );
  }
  if (!entries.size) throw new Error("Add at least one hyphenated word.");
  return (text: string) => {
    const edits: Insert[] = [];
    for (const m of text.matchAll(/[\p{L}\p{M}]+/gu)) {
      for (const i of entries.get(m[0]) ?? []) edits.push({ index: m.index + i, text: SOFT, length: 0 });
    }
    return edits.sort((a, b) => b.index - a.index);
  };
}

export function keepPhrases(before: string, after: string, entries: string) {
  if (after.length !== before.length) throw new Error("Cannot keep exact character positions.");
  const result = after.split("");
  for (const phrase of entries
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)) {
    for (let i = before.indexOf(phrase); i >= 0; i = before.indexOf(phrase, i + 1)) {
      for (let j = 0; j < phrase.length; j++) result[i + j] = before[i + j];
    }
  }
  return result.join("");
}
