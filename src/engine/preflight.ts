// Shared, deterministic checks. No host handles or network calls.
import { type Bounds } from "./batch";
import { fieldsPlain } from "./fields";
import { stripOurs } from "./markers";

export const ruleNames = {
  placeholder: "Unfilled field",
  draft: "Draft marker",
  watched: "Watch list",
  repeated: "Repeated word",
  spaces: "Double space",
  glyph: "Replacement character",
  link: "Check link",
  small: "Small type",
  covered: "Layer above text",
  edge: "Outside page",
  inset: "Inside margin",
  stacked: "Stacked copies",
  overlap: "Text boxes intersect",
  colour: "Outside palette",
  contrast: "Low colour contrast",
  duplicate: "Repeated page text",
  noText: "No readable text",
  hidden: "Hidden slide",
  notes: "Speaker notes",
  comments: "Comments",
  skipped: "Incomplete check",
};
export type Rule = keyof typeof ruleNames;
export type Unit = "px" | "pt";
export type Box = {
  key: string;
  text: string;
  rect?: Bounds;
  size?: number;
  colours?: string[];
  links?: string[];
  background?: string;
  locked?: boolean;
  grouped?: boolean;
  rotated?: boolean;
  protected?: boolean;
  style?: string; // Preserves changes outside the checked properties for Apply.
  note?: boolean;
};
export type Finding = { page: number; rule: Rule; detail: string; key?: string; quote?: string; locked?: boolean };
export type Page = {
  number: number;
  id: string;
  width?: number;
  height?: number;
  boxes: Box[];
  artwork?: { layer: number; rect: Bounds }[];
  extra?: { rule: Rule; detail: string; key?: string }[];
  source: "canva" | "pdf" | "pptx";
};
export type Rules = {
  minimum: number;
  margin: number;
  watch: string;
  palette: string;
  contrast: number;
};
export const defaults: Rules = { minimum: 16, margin: 0, watch: "", palette: "", contrast: 4.5 };

export function hex(value: string) {
  const digits = value.trim().replace(/^#/, "").toUpperCase();
  if (!/^(?:[0-9A-F]{3}|[0-9A-F]{6})$/.test(digits)) return undefined;
  return "#" + (digits.length === 3 ? digits.replace(/./g, "$&$&") : digits);
}

function light(c: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const channel = parseInt(c.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function ratio(a: string, b: string) {
  const x = light(a),
    y = light(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export const intersects = (a: Bounds, b: Bounds) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
export const unit = (page: Page): Unit => (page.source === "canva" ? "px" : "pt");

export function readable(text: string) {
  return fieldsPlain(stripOurs(text))
    .replace(/\u2061[\u200C\u200D]+\u2061/g, "")
    .replace(/[\u200B\u2060-\u2064]/g, "");
}
const short = (value: string, index = 0) => {
  const start = Math.max(0, index - 20);
  return (
    (start ? "…" : "") +
    value
      .slice(start, start + 70)
      .replace(/\s+/g, " ")
      .trim() +
    (value.length > start + 70 ? "…" : "")
  );
};

export function validateRules(r: Rules) {
  if (![r.minimum, r.margin, r.contrast].every((n) => Number.isFinite(n) && n >= 0) || r.contrast > 21)
    throw Error("Use non-negative limits. Contrast cannot exceed 21.");
  const palette = new Set<string>();
  for (const value of r.palette.split(/[\s,]+/).filter(Boolean)) {
    const c = hex(value);
    if (!c) throw Error("Use three or six hex digits per colour.");
    palette.add(c);
  }
  const watch = [
    ...new Set(
      r.watch
        .split(/\r?\n/)
        .map((term) => term.trim())
        .filter(Boolean),
    ),
  ];
  return { watch, palette };
}

export function inspect(pages: Page[], r: Rules): Finding[] {
  const { watch, palette } = validateRules(r);
  const results: Finding[] = [];
  const seen = new Map<string, number>();
  for (const page of pages) {
    const pageText: string[] = [];
    const boxes = new Map<string, Box>();
    const add = (rule: Rule, detail: string, key?: string, index = 0) => {
      const b = key ? boxes.get(key) : undefined;
      results.push({
        page: page.number,
        rule,
        detail,
        key,
        quote: b ? short(readable(b.text), index) : undefined,
        locked: b?.locked,
      });
    };
    const positions: { rect: Bounds; key: string; text: string }[] = [];
    for (const box of page.boxes) {
      const { key, rect, size } = box;
      boxes.set(key, box);
      const text = readable(box.text);
      const content = text.replace(/\s+/g, " ").trim();
      if (content && !box.note) pageText.push(content);
      const field = text.match(/\{[a-z][\w-]*\}/i);
      if (field) add("placeholder", field[0], key, field.index);
      const draft = text.match(/\b(?:TBD|TBC|FIXME|TODO|LOREM\s+IPSUM)\b/i);
      if (draft) add("draft", draft[0], key, draft.index);
      const word = text.match(/(?<![\p{L}\p{N}\p{M}_])([\p{L}\p{M}]{2,})[ \t]+\1(?![\p{L}\p{N}\p{M}_])/iu);
      if (word) add("repeated", word[0], key, word.index);
      const space = text.match(/\S {2,}(?=\S)/);
      if (space) add("spaces", "Between words", key, space.index);
      if (text.includes("\uFFFD")) add("glyph", "U+FFFD", key, text.indexOf("\uFFFD"));
      if (watch.length) {
        const lower = text.toLowerCase();
        for (const term of watch) {
          const i = lower.indexOf(term.toLowerCase());
          if (i >= 0) add("watched", term, key, i);
        }
      }
      for (const link of new Set(box.links ?? [])) {
        if (
          /^(?:file:|[A-Z]:[\\/]|\\\\|https?:\/\/(?:localhost|127\.0\.0\.1|example\.(?:com|org|net))(?=[:/?#]|$))|^#?$|[\s{}]/i.test(
            link,
          )
        )
          add("link", "Local, placeholder or malformed destination", key);
      }
      if (!content || box.note) continue;
      if (size !== undefined && size < r.minimum) add("small", +size.toFixed(2) + " " + unit(page), key);
      for (const colour of new Set(box.colours ?? [])) {
        if (palette.size && !palette.has(colour)) add("colour", colour, key);
        if (box.background && r.contrast) {
          const value = ratio(colour, box.background);
          if (value < r.contrast) add("contrast", value.toFixed(2) + "∶1 · " + colour + " / " + box.background, key);
        }
      }
      if (!rect || !page.width || !page.height) continue;
      const gap = Math.min(
        rect.left,
        rect.top,
        page.width - rect.left - rect.width,
        page.height - rect.top - rect.height,
      );
      if (gap < -0.01) add("edge", +(-gap).toFixed(2) + " " + unit(page) + " beyond edge", key);
      else if (gap < r.margin - 0.01) add("inset", +gap.toFixed(2) + " " + unit(page) + " from edge", key);
      if (!box.rotated && page.source !== "pdf") positions.push({ rect, key, text: content });
    }
    for (const extra of page.extra ?? []) add(extra.rule, extra.detail, extra.key);
    if (!pageText.length && !page.extra?.some((e) => e.rule === "skipped"))
      add("noText", "Check artwork and any outlined text.");
    if (pageText.length) {
      const signature = JSON.stringify(pageText);
      const first = seen.get(signature);
      if (first !== undefined) add("duplicate", "Same text in order as page " + first);
      else seen.set(signature, page.number);
    }
    // Sweep vertically. One pair per later box, preferring exact stacks.
    positions.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    const exact = new Map<string, string>();
    let active: typeof positions = [];
    let tests = 0;
    for (const item of positions) {
      const { rect, key, text } = item;
      const signature = JSON.stringify([rect.left, rect.top, rect.width, rect.height, text]);
      const previous = exact.get(signature);
      if (previous) {
        add("stacked", "Same text and bounds as " + previous, key);
        continue;
      }
      exact.set(signature, key);
      if (tests > 1000000) continue;
      tests += active.length;
      if (tests > 1000000) {
        add("skipped", "Dense layout. Some intersections unchecked.");
        continue;
      }
      active = active.filter((a) => a.rect.top + a.rect.height > rect.top);
      const hit = active.find((a) => intersects(a.rect, rect));
      if (hit) add("overlap", "Intersects " + hit.key, key);
      active.push(item);
    }
  }
  return results;
}

export type Change = {
  page: number;
  key: string;
  from: string;
  to: string;
  rect?: Bounds;
  deletions?: { index: number; length: number }[];
};
const contains = (outer: Bounds, inner: Bounds) =>
  outer.left <= inner.left &&
  outer.top <= inner.top &&
  outer.left + outer.width >= inner.left + inner.width &&
  outer.top + outer.height >= inner.top + inner.height;
export type Fix = "margin" | "spaces";
export function repairPlan(pages: Page[], rules: Rules, fix: Fix): Change[] {
  validateRules(rules);
  const changes: Change[] = [];
  for (const p of pages) {
    if (p.source !== "canva") continue;
    const candidates: Change[] = [];
    for (const b of p.boxes) {
      if (b.locked || b.grouped || b.protected || b.rotated || !b.text.trim()) continue;
      if (fix === "spaces") {
        const deletions = Array.from(b.text.matchAll(/\S( {2,})(?=\S)/g), (m) => ({
          index: m.index + 2,
          length: m[1].length - 1,
        })).reverse();
        if (!deletions.length) continue;
        const start = Math.max(0, deletions[deletions.length - 1].index - 15);
        const from = b.text.slice(start, start + 50);
        changes.push({
          page: p.number,
          key: b.key,
          from: from.replace(/ /g, "·"),
          to: from.replace(/(\S) {2,}(?=\S)/g, "$1 ") + (deletions.length > 1 ? "  ×" + deletions.length : ""),
          deletions,
        });
        continue;
      }
      const r = b.rect,
        m = rules.margin;
      if (!r || !p.width || !p.height || p.extra?.some((e) => e.rule === "skipped")) continue;
      if (r.width + 2 * m > p.width || r.height + 2 * m > p.height) continue;
      const left = Math.max(m, Math.min(r.left, p.width - r.width - m));
      const top = Math.max(m, Math.min(r.top, p.height - r.height - m));
      if (Math.abs(r.left - left) <= 0.01 && Math.abs(r.top - top) <= 0.01) continue;
      const rect = { ...r, left, top };
      if (p.boxes.some((other) => other !== b && (!other.rect || intersects(rect, other.rect)))) continue;
      const layer = Number(b.key.slice(1));
      // A background behind both positions is fine. Do not move text under
      // a higher layer, across a picture edge or onto new artwork.
      if (
        p.artwork?.some(
          (a) => intersects(rect, a.rect) && (a.layer > layer || !contains(a.rect, r) || !contains(a.rect, rect)),
        )
      )
        continue;
      candidates.push({ page: p.number, key: b.key, from: r.left + ", " + r.top, to: left + ", " + top, rect });
    }
    // A subset is safe too. No two destinations may intersect one another
    // or the original position of a box that might be left unchecked.
    for (const c of candidates) {
      if (!candidates.some((other) => other !== c && c.rect && other.rect && intersects(c.rect, other.rect)))
        changes.push(c);
    }
  }
  return changes;
}

export function reportText(rows: Finding[]) {
  return rows
    .map((f) =>
      ["p" + f.page, f.key, f.locked ? "Locked" : "", ruleNames[f.rule], f.detail, f.quote].filter(Boolean).join(" · "),
    )
    .join("\n");
}

// The output can go straight into a page range control, even for disjoint lists.
export function pageRange(numbers: Iterable<number>) {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const groups: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const first = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++;
    groups.push(first === sorted[i] ? String(first) : first + "-" + sorted[i]);
  }
  return groups.join(", ");
}

export function targetsFor(pages: Page[], findings: Finding[]) {
  const flagged = new Set(findings.map((f) => f.page));
  const ids = new Map<number, string>();
  for (const p of pages) if (p.source === "canva" && p.id && flagged.has(p.number)) ids.set(p.number, p.id);
  return { range: pageRange(ids.keys()), ids };
}

export function verifyTargets(targets: ReturnType<typeof targetsFor>, pages: { number: number; id: string }[]) {
  if (pages.length !== targets.ids.size || pages.some((p) => targets.ids.get(p.number) !== p.id))
    throw Error("Flagged pages moved or changed. Check the deck again.");
}
