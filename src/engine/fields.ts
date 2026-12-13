// Deck Details: title, version, date, footer and page numbers kept in one
// place. The author types {title}, {page} / {pages} and so on into any text;
// we swap each for its value wrapped in invisible marks, so the next Update
// finds and refreshes it. Nothing is guessed: only the fields typed are filled.

export const FIELDS = ["title", "subtitle", "client", "version", "date", "footer", "page", "pages"] as const;
export type FieldName = (typeof FIELDS)[number];
export type Details = Partial<Record<string, string>>;

const MARK = "\u2064"; // invisible plus
const bits = (n: number) =>
  n
    .toString(2)
    .padStart(4, "0")
    .replace(/1/g, "\u200D")
    .replace(/0/g, "\u200C");
const openOf = (name: string) => {
  const id = FIELDS.indexOf(name as FieldName);
  const code =
    id >= 0 ? bits(id) : Array.from(name, (c) => bits(c.charCodeAt(0) >> 4) + bits(c.charCodeAt(0) & 15)).join("");
  return MARK + code + MARK;
};
const decodeName = (b: string) => {
  const binary = b.replace(/\u200D/g, "1").replace(/\u200C/g, "0");
  if (binary.length === 4) return FIELDS[parseInt(binary, 2)];
  if (binary.length % 8 !== 0) return undefined;
  const key = (binary.match(/.{8}/g) ?? []).map((byte) => String.fromCharCode(parseInt(byte, 2))).join("");
  return /^[a-z][a-z0-9_-]*$/.test(key) ? key : undefined;
};
const CLOSE = MARK + MARK;
const FIELD_RE = /\u2064([\u200C\u200D]{4,})\u2064([^\u2064]*)\u2064\u2064/g;
const PLACEHOLDER_RE = /\{([a-z][a-z0-9_-]*)\}/gi;

// Match entire existing fields first. Never process placeholders inside their values.
const TOKEN_RE = new RegExp(FIELD_RE.source + "|" + PLACEHOLDER_RE.source, "gi");

export type FieldEdit = { index: number; length: number; text: string };

/** Edits that fill placeholders and refresh filled fields. Empty when nothing changes. */
export function fieldEdits(text: string, raw: Details): FieldEdit[] {
  if (!text.includes(MARK) && !text.includes("{")) return [];
  const edits: FieldEdit[] = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    const name = m[1] ? decodeName(m[1]) : m[3].toLowerCase();
    if (!name || !Object.prototype.hasOwnProperty.call(raw, name)) continue;
    const value = raw[name]?.replace(/\u2064/g, "");
    if (value === undefined || value === m[2]) continue;
    if (m[1]) {
      edits.push({ index: m.index + 2 + m[1].length, length: m[2].length, text: value });
    } else {
      edits.push({ index: m.index, length: m[0].length, text: openOf(name) + value + CLOSE });
    }
  }
  return edits.reverse();
}

/** Turn filled fields back into {placeholders}. */
export function unfill(text: string): string {
  return text.replace(FIELD_RE, (m, b: string) => {
    const name = decodeName(b);
    return name ? `{${name}}` : m; // not one of ours: leave it
  });
}

/** The plain words of a text with field marks removed (values kept). */
export const fieldsPlain = (t: string) => t.replace(FIELD_RE, "$2");

// no g flag here: a global regex remembers where .test() stopped and answers wrongly next time
export const hasFields = (t: string) => /\u2064/.test(t) || /\{([a-z][a-z0-9_-]*)\}/i.test(t);

/**
 * Put every {placeholder} of `before` back into `after`. For tools that rewrite
 * words one for one (Text Scramble): `after` must be as long as `before`.
 */
export function keepPlaceholders(before: string, after: string): string {
  if (before.length !== after.length) return after;
  let out = after;
  for (const m of before.matchAll(PLACEHOLDER_RE)) {
    if (m.index === undefined) continue;
    out = out.slice(0, m.index) + m[0] + out.slice(m.index + m[0].length);
  }
  return out;
}

/** "07", "7" or "VII"-free: page numbers are digits, padded to the width of the total if asked. */
export function folio(n: number, total: number, pad: boolean): { page: string; pages: string } {
  const w = pad ? String(total).length : 1;
  return { page: String(n).padStart(w, "0"), pages: String(total).padStart(w, "0") };
}

export const unfillEdits=(text:string)=>[...text.matchAll(FIELD_RE)].reverse().map(m=>({index:m.index,length:m[0].length,text:unfill(m[0])}));
