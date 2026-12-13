import { pagesFor } from "./batch";
import { FIELDS, folio, type Details } from "./fields";

export type Numbering = {
  values: Details;
  firstNumbered: number;
  pad: boolean;
  prefix?: string;
  roman?: boolean;
  omit?: string;
  chapters?: string;
  custom?: string;
  addNumbers?: boolean;
};
export function roman(n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 3999) throw new Error("Roman numbers require 1–3999.");
  let out = "";
  for (const [value, symbol] of [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ] as const) {
    while (n >= value) {
      out += symbol;
      n -= value;
    }
  }
  return out;
}
export function numbering(d: Numbering, total: number) {
  const first = Number.isFinite(d.firstNumbered) ? Math.max(1, Math.floor(d.firstNumbered)) : 1;
  const blocked = new Set(d.omit?.trim() ? pagesFor(d.omit, total) : []);
  const chapters = new Map<number, string>();
  for (const raw of d.chapters?.split("\n").filter((l) => l.trim()) ?? []) {
    const m = raw.trim().match(/^(\d+)\s*=(.*)$/);
    if (!m || +m[1] < first || +m[1] > total || chapters.has(+m[1]))
      throw new Error("Use one chapter per line, like 3=A-");
    chapters.set(+m[1], m[2]);
  }
  const count = Array.from({ length: total }, (_, i) => i + 1).filter((n) => n >= first && !blocked.has(n)).length;
  const render = (n: number) => (d.roman ? roman(n) : folio(n, count, d.pad).page);
  let number = 0,
    prefix = d.prefix ?? "";
  return Array.from({ length: total }, (_, i) => {
    if (chapters.has(i + 1)) {
      prefix = chapters.get(i + 1) ?? "";
      number = 0;
    }
    return {
      ...d.values,
      page: i + 1 >= first && !blocked.has(i + 1) ? prefix + render(++number) : "",
      pages: d.values.pages?.trim() || (count ? render(count) : "0"),
    };
  });
}

export function namedValues(
  raw: string,
  pageIds: readonly (string | undefined)[],
  labels: readonly string[],
  prior: Record<string, { target: number; id: string }>,
) {
  const values: Details = Object.create(null);
  const links: typeof prior = Object.create(null);
  for (const line of raw.split("\n").filter((l) => l.trim())) {
    const m = line.trim().match(/^(@?)([A-Za-z][A-Za-z0-9_-]*)\s*=(.*)$/);
    if (!m) throw new Error("Use name=value or @name=3 for a page reference.");
    const key = m[2].toLowerCase();
    if ((FIELDS as readonly string[]).includes(key) || key in values || key in Object.prototype)
      throw new Error("Reserved or duplicate field " + key + ".");
    if (!m[1]) values[key] = m[3];
    else {
      const target = Number(m[3]);
      const old = prior[key];
      const id = old?.target === target ? old.id : pageIds[target - 1];
      const index = id ? pageIds.indexOf(id) : -1;
      if (!Number.isInteger(target) || !id || index < 0 || !labels[index])
        throw new Error("Missing or unnumbered reference " + key + ". Rebind it to a numbered page.");
      links[key] = { id, target };
      values[key] = labels[index];
    }
  }
  return { links, values };
}
