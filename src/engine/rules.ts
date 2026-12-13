// Rules: friendly GREP. Text clean-ups that change characters, and styling
// rules that change colour, weight, italics or underline (the only inline
// styles a Canva app can set).

export type CleanupId =
  | "quotes"
  | "dashes"
  | "ellipsis"
  | "spaces"
  | "keepNames"
  | "keepNumbers"
  | "noOrphanWords";

export const CLEANUPS: { id: CleanupId; label: string; hint: string; on: boolean }[] = [
  { id: "quotes", label: "Curly quotes", hint: "\"Hi\" → “Hi”, it's → it’s", on: true },
  { id: "dashes", label: "Proper dashes", hint: "-- → —, 1990-95 → 1990–95", on: true },
  { id: "ellipsis", label: "Ellipsis", hint: "... → …", on: true },
  { id: "spaces", label: "Tidy spaces", hint: "Double spaces, space before ! ? :", on: true },
  { id: "keepNames", label: "Keep names together", hint: "Names you list never split across lines", on: true },
  { id: "keepNumbers", label: "Keep numbers with units", hint: "10 min, Ep 4, £2.5 m, 8 x 30'", on: true },
  { id: "noOrphanWords", label: "No lonely last word", hint: "Glues the last two words of short lines", on: false },
];

const NBSP = "\u00A0";

export type CleanupOp = { re: RegExp; to: (m: RegExpMatchArray) => string };

/** Each clean-up as regex operations, so the app can edit text in place. */
export function cleanupOps(on: Set<CleanupId>, names: string[] = []): CleanupOp[] {
  const ops: CleanupOp[] = [];
  const sub = (re: RegExp, tpl: string): CleanupOp => ({
    re,
    to: (m) => tpl.replace(/\$(\d)/g, (_, d: string) => m[Number(d)] ?? ""),
  });
  if (on.has("spaces")) ops.push(sub(/[ \t]{2,}/g, " "), sub(/ +([!?:;,.])/g, "$1"));
  if (on.has("ellipsis")) ops.push(sub(/\.{3}/g, "…"));
  if (on.has("dashes")) {
    ops.push(sub(/[ \t]*---[ \t]*/g, "—"), sub(/ -- /g, " — "), sub(/--/g, "—"));
    ops.push(sub(/(\d)[ \t]?-[ \t]?(\d)/g, "$1–$2"), sub(/ - /g, " – "));
  }
  if (on.has("quotes")) {
    ops.push(
      sub(/(^|[\s([{\u2014\u2013\u200B\u2060\u2063\u200C\u200D])"/g, "$1“"),
      sub(/"/g, "”"),
      sub(/(^|[\s([{\u2014\u2013\u200B\u2060\u2063\u200C\u200D])'/g, "$1‘"),
      sub(/'/g, "’"),
    );
  }
  if (on.has("keepNames")) {
    for (const n of names) {
      const parts = n.trim().split(/\s+/);
      if (parts.length < 2) continue;
      ops.push({ re: new RegExp(parts.map(escapeRe).join("[ \\t]+"), "g"), to: () => parts.join(NBSP) });
    }
  }
  if (on.has("keepNumbers")) {
    ops.push(
      sub(/(\d)[ \t]+(min|mins|m|bn|k|%|x|×|ep|eps|pages?|seasons?|episodes?)\b/gi, `$1${NBSP}$2`),
      sub(/\b(Ep|Episode|Season|S|No\.|p\.|pp\.)[ \t]+(\d)/g, `$1${NBSP}$2`),
      sub(/([£$€₹])[ \t]+(\d)/g, "$1$2"),
    );
  }
  if (on.has("noOrphanWords")) {
    ops.push({ re: /^([^\n]*\S[ \t]+\S+[ \t]+\S+[ \t]+\S+)[ \t]+(\S{1,10})$/gm, to: (m) => `${m[1]}${NBSP}${m[2]}` });
  }
  return ops;
}

export function applyCleanups(text: string, on: Set<CleanupId>, names: string[] = []): string {
  let t = text;
  for (const op of cleanupOps(on, names)) t = t.replace(op.re, (...args) => op.to(args.slice(0, -2) as unknown as RegExpMatchArray));
  return t;
}

export type StyleRule = {
  id: string;
  label: string;
  pattern: string; // regex source
  flags: string;
  style: { color?: string; fontWeight?: "bold" | "normal"; fontStyle?: "italic" | "normal"; decoration?: "underline" | "none" };
};

export const STYLE_PRESETS: StyleRule[] = [
  { id: "titles", label: "Titles in *stars* → italic", pattern: "\\*([^*\\n]+)\\*", flags: "g", style: { fontStyle: "italic" } },
  { id: "episodes", label: "Ep 1, Episode 4 → bold", pattern: "\\b(Ep|Episode)\\u00A0?\\s?\\d+\\b", flags: "gi", style: { fontWeight: "bold" } },
  { id: "money", label: "Money and numbers → accent", pattern: "[£$€₹]\\d[\\d.,]*\\s?(m|bn|k)?\\b", flags: "gi", style: { fontWeight: "bold" } },
  { id: "caps", label: "WORDS IN CAPS → bold", pattern: "\\b[A-Z]{3,}(\\s+[A-Z]{3,})*\\b", flags: "g", style: { fontWeight: "bold" } },
];

/** Find ranges to style. Returns [start,end) indexes and which characters to delete (e.g. the stars). */
export function findStyleRanges(text: string, rule: StyleRule): { start: number; end: number; strip?: [number, number][] }[] {
  let re: RegExp;
  try {
    re = new RegExp(rule.pattern, rule.flags.includes("g") ? rule.flags : rule.flags + "g");
  } catch {
    return [];
  }
  const out: { start: number; end: number; strip?: [number, number][] }[] = [];
  for (const m of text.matchAll(re)) {
    if (m.index === undefined || m[0].length === 0) continue;
    if (rule.id === "titles" && m[1] !== undefined) {
      out.push({ start: m.index + 1, end: m.index + 1 + m[1].length, strip: [[m.index, m.index + 1], [m.index + m[0].length - 1, m.index + m[0].length]] });
    } else out.push({ start: m.index, end: m.index + m[0].length });
  }
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
