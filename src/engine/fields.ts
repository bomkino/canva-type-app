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
const openOf=(name:string)=>{
  const id=FIELDS.indexOf(name as FieldName);
  const code=id>=0?bits(id):Array.from(name,c=>bits(c.charCodeAt(0)>>4)+bits(c.charCodeAt(0)&15)).join("");
  return MARK+code+MARK;
};
const decodeName=(b:string)=>{
  const binary=b.replace(/\u200D/g,"1").replace(/\u200C/g,"0");
  if(binary.length===4)return FIELDS[parseInt(binary,2)];
  if(binary.length%8!==0)return undefined;
  const key=(binary.match(/.{8}/g)??[]).map(byte=>String.fromCharCode(parseInt(byte,2))).join("");
  return /^[a-z][a-z0-9_-]*$/.test(key)?key:undefined;
};
const CLOSE = MARK + MARK;
const FIELD_RE = /\u2064([\u200C\u200D]{4,})\u2064([^\u2064]*)\u2064\u2064/g;
const PLACEHOLDER_RE = /\{([a-z][a-z0-9_-]*)\}/gi;

export type FieldEdit = { index: number; length: number; text: string };

/** Edits that fill placeholders and refresh filled fields. Empty when nothing changes. */
export function fieldEdits(text: string, raw: Details): FieldEdit[] {
  // values can't hold our marks
  const values: Details = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v?.replace(/\u2064/g, "")]));
  const edits: FieldEdit[] = [];
  for (const m of text.matchAll(FIELD_RE)) {
    if (m.index === undefined || !m[1]) continue;
    const name = decodeName(m[1]);
    if (!name) continue;
    const v = Object.prototype.hasOwnProperty.call(values,name)?values[name]:undefined;
    if (v === undefined || v === m[2]) continue;
    // replace only the value, so its formatting stays
    edits.push({ index: m.index + 2 + m[1].length, length: (m[2] ?? "").length, text: v });
  }
  const filled = [...text.matchAll(FIELD_RE)].map((f) => [f.index ?? 0, (f.index ?? 0) + f[0].length]);
  for (const m of text.matchAll(PLACEHOLDER_RE)) {
    if (m.index === undefined || !m[1]) continue;
    // a {placeholder} typed inside a filled value is part of that value
    if (filled.some(([a, b]) => (m.index as number) >= a && (m.index as number) < b)) continue;
    const name = m[1].toLowerCase() as FieldName;
    const v = Object.prototype.hasOwnProperty.call(values,name)?values[name]:undefined;
    if (v === undefined) continue;
    edits.push({ index: m.index, length: m[0].length, text: openOf(name) + v + CLOSE });
  }
  return edits.sort((a, b) => b.index - a.index);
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
