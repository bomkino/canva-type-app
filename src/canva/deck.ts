// Deck-wide tools: global colours, Deck Details, parent slides, index tabs,
// strict Copy In / story view, Text Scramble and the handover pack.
// Everything is deterministic: the same deck and settings give the same result.

import { getDesignMetadata, getDesignToken, openDesign, requestExport } from "@canva/design";
import type { DesignEditing, TextRegion } from "@canva/design";
import { measurer } from "../fonts/loader";
import { decodeThreadTag, stripOurs } from "../engine/markers";
import { detectRoles } from "../engine/roles";
import type { RoleId } from "../engine/roles";
import { hasTabRuns, layoutTabs, stripTabs, TAB_RE } from "../engine/tabs";
import type { Leader } from "../engine/tabs";
import type { Details } from "../engine/fields";
import { fieldEdits, fieldsPlain, folio } from "../engine/fields";
import type { CopyBox, RoleLabel } from "../engine/copyformat";
import { labelOf, matchCopy, readCopy, writeCopy } from "../engine/copyformat";
import type { Palette } from "../engine/swatches";
import { normHex } from "../engine/swatches";
import { createScrambler, createWordMatcher } from "../scramble/scramble-text";
import { buildReplacementRuns } from "../scramble/replacement-runs";
import { SPACER, removeSpacers } from "./edit";
import type { Placed, TextEl } from "./page";
import { findTextByPlain, fontName, placedElements } from "./page";
import type { FlowSettings, Page, Report } from "./actions";
import {
  CAP_BODY,
  CAP_INDEX,
  DEFAULT_FLOW,
  clean,
  eachPage,
  flowOne,
  layoutThread,
  lockedNote,
  measureFor,
  notFound,
  onCurrentPage,
  paragraphSpecs,
  stripBox,
} from "./actions";

type El = DesignEditing.AbsoluteElement;
type Helpers = DesignEditing.PageHelpers;
const isLocked = (el: unknown) => !!(el as { locked?: boolean }).locked;
const FLOWED = /\u200B(\u200B?)(\n|\u2028)|\u200B[\u00A0\u2007\u2009\u200A]+\u2060/;

// ---------- where settings live ----------

/** A key for this design, so each deck keeps its own swatches, details and parent record. */
export async function designKey(): Promise<string> {
  try {
    const { token } = await getDesignToken();
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { designId?: string };
    if (payload.designId) return payload.designId;
  } catch {
    // fall through
  }
  try {
    return "title:" + ((await getDesignMetadata()).title ?? "untitled");
  } catch {
    return "untitled";
  }
}

export function loadFor<T>(kind: string, key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(`cta-${kind}-${key}`);
    return v ? ({ ...fallback, ...(JSON.parse(v) as T) } as T) : fallback;
  } catch {
    return fallback;
  }
}
export function saveFor<T>(kind: string, key: string, value: T): boolean {
  try {
    localStorage.setItem(`cta-${kind}-${key}`, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Run over every page (or just this one), with helpers, in one session and one sync. */
async function overPages(scope: "page" | "deck", fn: (page: Page, helpers: Helpers, index: number, total: number) => Promise<void>): Promise<{ locked: number }> {
  let locked = 0;
  if (scope === "page") {
    await openDesign({ type: "current_page" }, async (s) => {
      if (s.page.type !== "absolute") return;
      if (s.page.locked) {
        locked++;
        return;
      }
      await fn(s.page, s.helpers, 0, 1);
      await s.sync();
    });
    return { locked };
  }
  await openDesign({ type: "all_pages" }, async (s) => {
    const refs = s.pageRefs.toArray();
    for (let i = 0; i < refs.length; i++) {
      const ref = refs[i];
      if (ref.type !== "absolute") continue;
      if (ref.locked) {
        locked++;
        continue;
      }
      await s.helpers.openPage(ref, async (o) => {
        if (o.page.type === "absolute") await fn(o.page, o.helpers, i, refs.length);
      });
    }
    await s.sync();
  });
  return { locked };
}

/** Every element including the insides of groups. */
function everyElement(page: Page, fn: (el: El, inGroup: boolean) => void) {
  page.elements.forEach((el) => {
    if (el.type === "group") el.contents.forEach((c) => fn(c as unknown as El, true));
    else fn(el, false);
  });
}

// ---------- GLOBAL COLOURS ----------

export type FoundColour = { hex: string; count: number; where: Set<"text" | "fill" | "shape" | "page"> };

type Col = { ref?: { type?: string; color?: string }; set: (s: { type: "solid"; color: string }) => void };
type PathLike = { fill?: { colorContainer?: Col }; stroke?: { colorContainer?: Col } };

/** Find every colour in the deck (or page): text, filled boxes, shapes, page backgrounds. */
export async function scanColours(scope: "page" | "deck"): Promise<FoundColour[]> {
  const found = new Map<string, FoundColour>();
  const add = (c: string | undefined, where: "text" | "fill" | "shape" | "page", n = 1) => {
    const h = normHex(c);
    if (!h) return;
    const f = found.get(h) ?? { hex: h, count: 0, where: new Set() };
    f.count += n;
    f.where.add(where);
    found.set(h, f);
  };
  const visit = (page: Page) => {
    add((page.background?.colorContainer.ref as { color?: string } | undefined)?.color, "page");
    everyElement(page, (el) => {
      if (el.type === "text") for (const r of el.text.readTextRegions()) add(r.formatting?.color, "text", r.text.length);
      if (el.type === "rect") add((el.fill.colorContainer.ref as { color?: string } | undefined)?.color, "fill");
      if (el.type === "shape")
        el.paths.forEach((p) => {
          const pl = p as unknown as PathLike;
          add(pl.fill?.colorContainer?.ref?.color, "shape");
          add(pl.stroke?.colorContainer?.ref?.color, "shape");
        });
    });
  };
  await eachPage(scope, async (page) => visit(page), false);
  return [...found.values()].sort((a, b) => b.count - a.count);
}

/** Replace colours exactly (same hex only) everywhere in scope. Pictures keep their colours. */
export async function replaceColours(map: Map<string, string>, scope: "page" | "deck"): Promise<Report> {
  if (map.size === 0) return { ok: false, message: "Nothing to change: no colour has a new value." };
  let changed = 0;
  let lockedEls = 0;
  const to = (c: string | undefined) => {
    const h = normHex(c);
    return h ? map.get(h) : undefined;
  };
  const swap = (c: Col | undefined) => {
    const n = to(c?.ref?.color);
    if (c && n) {
      c.set({ type: "solid", color: n });
      changed++;
    }
  };
  const { locked } = await overPages(scope, async (page) => {
    swap(page.background?.colorContainer as unknown as Col);
    everyElement(page, (el) => {
      if (isLocked(el)) {
        lockedEls++;
        return;
      }
      if (el.type === "text") {
        let at = 0;
        for (const r of el.text.readTextRegions()) {
          const n = to(r.formatting?.color);
          if (n && r.text.length) {
            el.text.formatText({ index: at, length: r.text.length }, { color: n });
            changed++;
          }
          at += r.text.length;
        }
      }
      if (el.type === "rect") swap(el.fill.colorContainer as unknown as Col);
      if (el.type === "shape")
        el.paths.forEach((p) => {
          const pl = p as unknown as PathLike;
          swap(pl.fill?.colorContainer);
          swap(pl.stroke?.colorContainer);
        });
    });
  });
  const notes: string[] = [];
  if (lockedEls) notes.push(`${lockedEls} locked ${lockedEls === 1 ? "element was" : "elements were"} left alone.`);
  if (locked) notes.push(`${locked} locked ${locked === 1 ? "page was" : "pages were"} left alone.`);
  notes.push("Pictures, gradients and weave plates keep their own colours.");
  return { ok: true, message: changed ? `Changed ${changed} colour ${changed === 1 ? "use" : "uses"}.` : "None of those colours are used here.", notes };
}

export async function switchMode(p: Palette, map: Map<string, string>, to: "night" | "day"): Promise<Report> {
  const r = await replaceColours(map, "deck");
  return { ...r, message: r.ok ? `Switched the deck to ${to}. ${r.message}` : r.message };
}

// ---------- DECK DETAILS ----------

export type DetailSettings = { values: Details; firstNumbered: number; pad: boolean };
export const DEFAULT_DETAILS: DetailSettings = { values: {}, firstNumbered: 1, pad: true };

function detailsFor(d: DetailSettings, index: number, total: number): Details {
  const first = Math.max(1, d.firstNumbered);
  const count = total - first + 1;
  const n = index + 1 - first + 1;
  const f = folio(Math.max(0, n), Math.max(1, count), d.pad);
  return { ...d.values, page: n >= 1 ? f.page : "", pages: d.values.pages?.trim() ? d.values.pages : f.pages };
}

function fillPage(page: Page, values: Details): { edits: number; locked: number } {
  let edits = 0;
  let locked = 0;
  everyElement(page, (el) => {
    if (el.type !== "text") return;
    const es = fieldEdits(el.text.readPlaintext(), values);
    if (!es.length) return;
    if (isLocked(el)) {
      locked++;
      return;
    }
    for (const e of es) el.text.replaceText({ index: e.index, length: e.length }, e.text);
    edits += es.length;
  });
  return { edits, locked };
}

/** Fill {title}, {page} / {pages} and the rest across the deck, and refresh ones filled before. */
export async function applyDetails(d: DetailSettings): Promise<Report> {
  let edits = 0;
  let lockedEls = 0;
  const { locked } = await overPages("deck", async (page, _h, i, total) => {
    const r = fillPage(page, detailsFor(d, i, total));
    edits += r.edits;
    lockedEls += r.locked;
  });
  const notes = [lockedEls ? `${lockedEls} locked text ${lockedEls === 1 ? "box" : "boxes"} skipped.` : "", locked ? `${locked} locked ${locked === 1 ? "page" : "pages"} skipped.` : ""].filter(Boolean);
  return {
    ok: true,
    message: edits ? `Updated ${edits} ${edits === 1 ? "field" : "fields"}.` : "No fields found. Type {title}, {page} / {pages}, {version}, {date}, {footer} or {client} into any text, then press Update.",
    notes,
  };
}

// ---------- PARENT SLIDES ----------

const PMARK = "\u2061";
const ptag = (k: number) => PMARK + k.toString(2).padStart(8, "0").replace(/1/g, "\u200D").replace(/0/g, "\u200C") + PMARK;
const PTAG_RE = /\u2061([\u200C\u200D]{8})\u2061/;
const ptagOf = (t: string) => {
  const m = t.match(PTAG_RE);
  return m && m[1] ? parseInt(m[1].replace(/\u200D/g, "1").replace(/\u200C/g, "0"), 2) : undefined;
};
export const isParentCopy = (t: string) => PTAG_RE.test(t);

export type ParentSettings = { parent: number; targets: string; onTop: boolean };
export const DEFAULT_PARENT: ParentSettings = { parent: 1, targets: "", onTop: false };
type ParentRecord = { sigs: string[]; textPos: Record<string, [number, number]> };

/** "2-20, 22" → [2..20, 22]. Strict: anything else is an error. */
export function parsePages(s: string, total: number): number[] | string {
  const out = new Set<number>();
  for (const part of s.split(",").map((x) => x.trim()).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!m) return `"${part}" isn't a page or a range like 2-20.`;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b > total || a > b) return `${part}: pages run 1 to ${total}.`;
    for (let i = a; i <= b; i++) out.add(i);
  }
  return out.size ? [...out].sort((x, y) => x - y) : "Type the pages to push to, like 2-20.";
}

const r1 = (n: number) => Math.round(n);
function sigOf(el: El): string | undefined {
  const box = `${r1(el.left)}|${r1(el.top)}|${r1(el.width)}|${r1(el.height)}`;
  if (el.type === "rect") {
    const media = el.fill.mediaContainer.ref as { type?: string; imageRef?: string } | undefined;
    const col = (el.fill.colorContainer.ref as { color?: string } | undefined)?.color;
    return `r|${box}|${media?.imageRef ?? ""}|${col ?? ""}`;
  }
  if (el.type === "shape") {
    let ds = "";
    el.paths.forEach((p) => (ds += p.d.length + ":" + p.d.slice(0, 40) + ";"));
    return `s|${box}|${ds}`;
  }
  return undefined;
}

type Copyable = { make: (h: Helpers) => unknown; sig?: string; k: number; text: boolean };

function copiesOf(page: Page, skipped: string[]): Copyable[] {
  const out: Copyable[] = [];
  let k = 0;
  page.elements.forEach((el) => {
    const base = { top: el.top, left: el.left, rotation: (el as { rotation?: number }).rotation, transparency: (el as { transparency?: number }).transparency };
    if (el.type === "text") {
      const t = el.text.readPlaintext();
      if (decodeThreadTag(t)) {
        skipped.push("a drop cap or column box");
        return;
      }
      const kk = k++;
      const regions = el.text.readTextRegions().map((r) => ({ text: r.text, formatting: clean(r.formatting ?? {}) }));
      // tag the copy at its start so the next push can find it
      const withTag = isParentCopy(t) ? regions : [{ text: ptag(kk), formatting: regions[0]?.formatting }, ...regions];
      out.push({ k: kk, text: true, make: (h) => h.elementStateBuilder.createTextElement({ ...base, width: el.width, text: { regions: withTag as TextRegion[] } } as never) });
      return;
    }
    if (el.type === "rect") {
      const media = el.fill.mediaContainer.ref as { type?: string; imageRef?: string; flipX?: boolean; flipY?: boolean } | undefined;
      const col = el.fill.colorContainer.ref as { type?: string; color?: string } | undefined;
      const fill: Record<string, unknown> = {};
      if (media?.type === "image" && media.imageRef) fill.mediaContainer = { type: "image", imageRef: media.imageRef, flipX: media.flipX, flipY: media.flipY };
      else if (col?.color) fill.colorContainer = { type: "solid", color: col.color };
      else {
        skipped.push("a box with a video or unusual fill");
        return;
      }
      out.push({ k: k++, text: false, sig: sigOf(el), make: (h) => h.elementStateBuilder.createRectElement({ ...base, width: el.width, height: el.height, fill } as never) });
      return;
    }
    if (el.type === "shape") {
      const paths: unknown[] = [];
      let ok = true;
      el.paths.forEach((p) => {
        const pl = p as unknown as PathLike & { d: string };
        const c = pl.fill?.colorContainer?.ref?.color;
        if (!c) ok = false;
        paths.push({ d: pl.d, fill: { colorContainer: { type: "solid", color: c } } });
      });
      if (!ok) {
        skipped.push("a shape with a picture inside");
        return;
      }
      const vb = el.viewBox;
      out.push({ k: k++, text: false, sig: sigOf(el), make: (h) => h.elementStateBuilder.createShapeElement({ ...base, width: el.width, height: el.height, viewBox: { top: vb.top, left: vb.left, width: vb.width, height: vb.height }, paths } as never) });
      return;
    }
    skipped.push(el.type === "group" ? "a group (ungroup it on the parent)" : `an element of type ${el.type}`);
  });
  return out;
}

/**
 * Copy the parent page's items to the target pages. The copies from the last
 * push are replaced; a text copy that was moved by hand counts as detached and
 * is left alone (and listed). Boxes and shapes are found by their exact place
 * and look, so one changed by hand is left alone too.
 */
export async function pushParent(ps: ParentSettings, details: DetailSettings | undefined): Promise<Report> {
  const key = await designKey();
  const last = loadFor<ParentRecord>("parent-record", key, { sigs: [], textPos: {} });
  const skipped: string[] = [];
  const detached: string[] = [];
  let pushedTo = 0;
  let error: string | undefined;
  const fresh: ParentRecord = { sigs: [], textPos: {} };
  await openDesign({ type: "all_pages" }, async (s) => {
    const refs = s.pageRefs.toArray();
    const targets = parsePages(ps.targets, refs.length);
    if (typeof targets === "string") {
      error = targets;
      return;
    }
    if (ps.parent < 1 || ps.parent > refs.length) {
      error = `The parent page must be between 1 and ${refs.length}.`;
      return;
    }
    const pref = refs[ps.parent - 1];
    if (pref.type !== "absolute") {
      error = "The parent page can't be read.";
      return;
    }
    let items: Copyable[] = [];
    await s.helpers.openPage(pref, async (o) => {
      if (o.page.type !== "absolute") return;
      // copies carry a tag; the parent's own text is left as it is
      items = copiesOf(o.page, skipped);
      o.page.elements.forEach((el) => {
        const sg = sigOf(el);
        if (sg) fresh.sigs.push(sg);
      });
    });
    if (items.length === 0) {
      error = "The parent page has nothing to push.";
      return;
    }
    for (const t of targets) {
      if (t === ps.parent) continue;
      const ref = refs[t - 1];
      if (ref.type !== "absolute" || ref.locked) {
        skipped.push(`page ${t} (locked)`);
        continue;
      }
      await s.helpers.openPage(ref, async (o) => {
        if (o.page.type !== "absolute") return;
        const page = o.page;
        const keepK = new Set<number>();
        const doomed: El[] = [];
        page.elements.forEach((el) => {
          if (el.type === "text") {
            const k = ptagOf(el.text.readPlaintext());
            if (k === undefined) return;
            const was = last.textPos[`${t}|${k}`];
            if (was && (Math.abs(was[0] - el.left) > 1 || Math.abs(was[1] - el.top) > 1)) {
              keepK.add(k);
              detached.push(`page ${t}`);
              return;
            }
            doomed.push(el);
            return;
          }
          const sg = sigOf(el);
          if (sg && last.sigs.includes(sg) && !isLocked(el)) doomed.push(el);
        });
        for (const el of doomed) page.elements.delete(el);
        const list = items.filter((it) => !(it.text && keepK.has(it.k)));
        if (ps.onTop) for (const it of list) page.elements.insertBefore(undefined, it.make(o.helpers) as never);
        else for (const it of [...list].reverse()) page.elements.insertAfter(undefined, it.make(o.helpers) as never);
        // remember where text copies sit, to spot hand-moved ones next time
        page.elements.forEach((el) => {
          if (el.type !== "text") return;
          const k = ptagOf(el.text.readPlaintext());
          if (k !== undefined) fresh.textPos[`${t}|${k}`] = [el.left, el.top];
        });
        if (details) fillPage(page, detailsFor(details, t - 1, refs.length));
        pushedTo++;
      });
    }
    if (!error) await s.sync();
  });
  if (error) return { ok: false, message: error };
  saveFor("parent-record", key, fresh);
  const notes: string[] = [];
  if (detached.length) notes.push(`Moved by hand, so left alone: ${[...new Set(detached)].join(", ")}.`);
  if (skipped.length) notes.push(`Not copied: ${[...new Set(skipped)].join(", ")}.`);
  return { ok: true, message: `Pushed ${items_count(fresh)} parent ${items_count(fresh) === 1 ? "item" : "items"} to ${pushedTo} ${pushedTo === 1 ? "page" : "pages"}.`, notes };
}
const items_count = (r: ParentRecord) => r.sigs.length + new Set(Object.keys(r.textPos).map((k) => k.split("|")[1])).size;

// ---------- INDEX (tabs and dot leaders) ----------

export function setTabs(plain: string, leader: Leader, kind: "index" | "table"): Promise<Report> {
  return onCurrentPage(async (page) => {
    const list = placedElements(page);
    const target = findTextByPlain(list, plain);
    if (!target) return notFound;
    if (isLocked(target.el)) return lockedNote;
    const range = target.el.text;
    // our earlier runs go back to plain tabs, keeping formatting
    const t0 = range.readPlaintext();
    const back = [...t0.matchAll(TAB_RE)].filter((m) => m.index !== undefined).reverse();
    for (const m of back) range.replaceText({ index: m.index as number, length: m[0].length }, "\t");
    const text = range.readPlaintext();
    if (!text.includes("\t")) return { ok: false, message: "Put a tab between the parts of each line (title, Tab, page number), then press again." };
    if (FLOWED.test(text)) return { ok: false, message: "This box was flowed. Press Back to original text first." };
    const m = await measureFor(range);
    const per = await paragraphSpecs(range, m);
    const res = layoutTabs({ text, width: target.rect.width, font: m.spec, rowFonts: per.fonts, leader, kind }, measurer());
    // swap each tab for its run, from the end
    const laidRuns = [...res.text.matchAll(TAB_RE)].map((x) => x[0]);
    const tabs = [...text.matchAll(/\t/g)].map((x) => x.index as number);
    if (laidRuns.length !== tabs.length) return { ok: false, message: "Couldn't line up the tabs, so nothing was changed." };
    for (let i = tabs.length - 1; i >= 0; i--) range.replaceText({ index: tabs[i], length: 1 }, laidRuns[i]);
    return { ok: true, message: `Lined up ${res.columns} columns${leader === "dots" && kind === "index" ? " with dot leaders" : ""}. Press again after editing.`, notes: [...res.warnings, ...(m.exact ? [] : [`We don't have ${m.name ?? "this font"}'s file, so the line-up is approximate. Add it under Fonts.`])] };
  });
}

/** Turn pasted CSV (or tab-separated) text into rows of tab-separated cells. */
export function csvToTabs(src: string): string {
  const rows: string[][] = [];
  const delim = src.includes("\t") ? "\t" : src.split("\n")[0].split(";").length > src.split("\n")[0].split(",").length ? ";" : ",";
  let row: string[] = [];
  let cell = "";
  let q = false;
  const s = src.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch === "\n" ? " " : ch;
      continue;
    }
    if (ch === '"' && cell === "") q = true;
    else if (ch === delim) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.map((r) => r.join("\t")).join("\n");
}

/** Place a new text box holding the table, then line it up. */
export async function placeTable(csv: string, leader: Leader): Promise<Report> {
  const body = csvToTabs(csv);
  if (!body.trim()) return { ok: false, message: "Paste a table first (from a spreadsheet, or CSV)." };
  const r = await onCurrentPage(async (page, helpers) => {
    const dims = page.dimensions ?? { width: 1920, height: 1080 };
    const st = helpers.elementStateBuilder.createTextElement({
      top: Math.round(dims.height * 0.2),
      left: Math.round(dims.width * 0.08),
      width: Math.round(dims.width * 0.84),
      text: { regions: [{ text: body, formatting: { fontSize: Math.round(dims.height / 36), lineHeightEm: 1.5 } }] },
    });
    page.elements.insertBefore(undefined, st);
    return { ok: true, message: "" };
  });
  if (!r.ok) return r;
  return setTabs(body, leader, "table");
}

// ---------- COPY IN / STORY VIEW ----------

const LABEL_OF: Record<RoleId, RoleLabel> = { display: "DISPLAY", title: "TITLE", heading: "HEADING", body: "BODY", small: "SMALL" };

type DeckBox = CopyBox & { el: TextEl; locked: boolean; fields: boolean; flowed: boolean; tabs: boolean; spacerSize?: number };

/** The author's words of a box: our marks, spacers and leader runs taken out; field values kept. */
const wordsOf = (t: string) =>
  fieldsPlain(stripTabs(stripOurs(t)))
    .replace(/\u2063\u2063\n?/g, "")
    .replace(/[\u2060\u2061\u2062\u2063\u2064\u200B-\u200D]/g, "")
    .replace(/\n+$/, "");

/** Read every eligible box, in reading order, with its strict label. */
async function deckBoxes(page: Page, slide: number, roleBySize: Map<string, RoleId> | undefined, samples: { size: number; font?: string; chars: number }[]): Promise<DeckBox[]> {
  const boxes: { p: Placed & { el: TextEl }; size: number; font?: string }[] = [];
  for (const p of placedElements(page)) {
    if (p.el.type !== "text") continue;
    const t = p.el.text.readPlaintext();
    const tag = decodeThreadTag(t);
    if (tag) continue; // drop caps and columns: edit those by hand
    if (isParentCopy(t)) continue; // repeats on every page; edit the parent
    if (!wordsOf(t).trim()) continue;
    const f = p.el.text.readTextRegions().find((r) => r.text.replace(/[\s\u200B-\u2064]/g, ""))?.formatting ?? {};
    const size = f.fontSize ?? 0;
    const font = await fontName(f.fontRef);
    boxes.push({ p: p as Placed & { el: TextEl }, size, font });
    samples.push({ size, font, chars: wordsOf(t).length });
  }
  if (!roleBySize) return [];
  // reading order: rows (tops within 12 px), then left to right
  boxes.sort((a, b) => (Math.abs(a.p.rect.top - b.p.rect.top) > 12 ? a.p.rect.top - b.p.rect.top : a.p.rect.left - b.p.rect.left));
  const counts = new Map<RoleLabel, number>();
  return boxes.map(({ p, size, font }) => {
    const role = roleBySize.get(`${Math.round(size * 10)}|${font ?? ""}`) ?? "body";
    const label = LABEL_OF[role];
    const n = (counts.get(label) ?? 0) + 1;
    counts.set(label, n);
    const raw = p.el.text.readPlaintext();
    const sp = p.el.text.readTextRegions();
    let spacerSize: number | undefined;
    for (const r of sp) if (r.text.includes(SPACER)) spacerSize = r.formatting?.fontSize;
    return { slide, label, n, text: wordsOf(raw), el: p.el, locked: isLocked(p.el), fields: /\u2064/.test(raw), flowed: FLOWED.test(raw), tabs: hasTabRuns(raw), spacerSize };
  });
}

/** Two passes over the scope: roles across all pages, then labelled boxes. */
async function collectDeck(fn?: (boxes: DeckBox[], page: Page, helpers: Helpers) => Promise<void>): Promise<DeckBox[]> {
  const samples: { size: number; font?: string; chars: number }[] = [];
  await openDesign({ type: "all_pages" }, async (s) => {
    const refs = s.pageRefs.toArray();
    for (let i = 0; i < refs.length; i++) {
      const ref = refs[i];
      if (ref.type !== "absolute") continue;
      await s.helpers.openPage(ref, async (o) => {
        if (o.page.type === "absolute") await deckBoxes(o.page, i + 1, undefined, samples);
      });
    }
  });
  const { assign } = detectRoles(samples.map((x, i) => ({ key: String(i), fontSize: x.size, fontName: x.font, chars: x.chars })));
  const roleBySize = new Map<string, RoleId>();
  samples.forEach((x, i) => roleBySize.set(`${Math.round(x.size * 10)}|${x.font ?? ""}`, assign.get(String(i)) as RoleId));
  const all: DeckBox[] = [];
  await openDesign({ type: "all_pages" }, async (s) => {
    const refs = s.pageRefs.toArray();
    for (let i = 0; i < refs.length; i++) {
      const ref = refs[i];
      if (ref.type !== "absolute") continue;
      await s.helpers.openPage(ref, async (o) => {
        if (o.page.type !== "absolute") return;
        const boxes = await deckBoxes(o.page, i + 1, roleBySize, []);
        all.push(...boxes);
        if (fn) await fn(boxes, o.page, o.helpers);
      });
    }
    if (fn) await s.sync();
  });
  return all;
}

/** Story view: all the deck's words in the strict format. */
export async function exportCopy(): Promise<{ text: string; boxes: number }> {
  const boxes = await collectDeck();
  return { text: writeCopy(boxes), boxes: boxes.length };
}

/** Replace only the middle that changed, so formatting at both ends stays. */
function replaceMinimal(range: TextEl["text"], next: string) {
  const cur = range.readPlaintext();
  let a = 0;
  while (a < cur.length && a < next.length && cur[a] === next[a]) a++;
  let z = 0;
  while (z < cur.length - a && z < next.length - a && cur[cur.length - 1 - z] === next[next.length - 1 - z]) z++;
  range.replaceText({ index: a, length: cur.length - a - z }, next.slice(a, next.length - z));
}

/** Strict Copy In: check everything first; change nothing unless every line matches. */
export async function importCopy(src: string, flow: FlowSettings = DEFAULT_FLOW): Promise<Report> {
  const { boxes: file, problems } = readCopy(src);
  if (problems.length) return { ok: false, message: `Nothing changed. ${problems.length} ${problems.length === 1 ? "line needs" : "lines need"} fixing.`, notes: problems.slice(0, 12).map((p) => `Line ${p.line}: ${p.message}`) };
  if (file.length === 0) return { ok: false, message: "The copy is empty." };
  // pass 1: check against the deck
  const deck = await collectDeck();
  const m = matchCopy(file, deck);
  const errs = [...m.problems];
  for (const c of m.changes) {
    const d = c.box as DeckBox;
    if (d.locked) errs.push(`Slide ${d.slide} ${labelOf(d)} is locked.`);
    if (d.fields) errs.push(`Slide ${d.slide} ${labelOf(d)} holds Deck Details; change it under Deck › Details.`);
  }
  if (errs.length) return { ok: false, message: `Nothing changed. The copy and the deck don't match in ${errs.length} ${errs.length === 1 ? "place" : "places"}.`, notes: errs.slice(0, 12) };
  if (m.changes.length === 0) return { ok: true, message: "The deck already has exactly this copy." };
  // pass 2: apply, matching boxes by slide and label again
  const want = new Map(m.changes.map((c) => [`${c.box.slide}|${c.box.label}|${c.box.n}`, c.text]));
  let done = 0;
  const relineup: number[] = [];
  await collectDeck(async (boxes, page) => {
    for (const b of boxes) {
      const next = want.get(`${b.slide}|${b.label}|${b.n}`);
      if (next === undefined) continue;
      const p = placedElements(page).find((x) => x.el === b.el) as (Placed & { el: TextEl }) | undefined;
      if (!p) continue;
      if (b.flowed) await stripBox(p);
      removeSpacers(b.el.text);
      if (b.tabs) {
        // leader runs back to plain tabs; the author presses Line up again
        const t0 = b.el.text.readPlaintext();
        for (const mm of [...t0.matchAll(TAB_RE)].reverse()) b.el.text.replaceText({ index: mm.index as number, length: mm[0].length }, "\t");
        relineup.push(b.slide);
      }
      replaceMinimal(b.el.text, next);
      if (b.spacerSize) {
        const t = b.el.text.readPlaintext();
        const at: number[] = [];
        for (let i = 0; i < t.length; i++) if (t[i] === "\n" && t[i - 1] !== "\n" && t[i + 1] !== undefined && t[i + 1] !== "\n") at.push(i + 1);
        for (const i of at.reverse()) b.el.text.replaceText({ index: i, length: 0 }, SPACER + "\n");
        const t2 = b.el.text.readPlaintext();
        for (let i = t2.indexOf(SPACER); i >= 0; i = t2.indexOf(SPACER, i + 1)) b.el.text.formatParagraph({ index: i, length: SPACER.length }, { fontSize: b.spacerSize, lineHeightEm: 1 });
      }
      if (b.flowed) await flowOne(p, placedElements(page), flow);
      done++;
    }
  });
  const notes = relineup.length ? [`Press Line up index again on ${relineup.length === 1 ? "slide" : "slides"} ${[...new Set(relineup)].join(", ")}.`] : [];
  return { ok: true, message: `Copy In: changed ${done} ${done === 1 ? "box" : "boxes"}. Everything else was already the same.`, notes };
}

// ---------- TEXT SCRAMBLE ----------

export type ScrambleSettings = { seed: string; keep: string; numbers: boolean };

/**
 * Swap the words for invented words of the same shape, keeping every style.
 * Run it on a copy of the deck: the original words are not kept.
 */
export async function scrambleDeck(scope: "page" | "deck", o: ScrambleSettings, flow: FlowSettings = DEFAULT_FLOW): Promise<Report> {
  const keep = o.keep.trim() ? createWordMatcher(o.keep.split(/[\n,]/).map((x) => x.trim()).filter(Boolean)) : undefined;
  const scr = createScrambler({ seed: o.seed || undefined, scrambleNumbers: o.numbers });
  let boxes = 0;
  let locked = 0;
  const r = await overPages(scope, async (page, helpers) => {
    const reflow: (Placed & { el: TextEl })[] = [];
    const threads = new Set<number>();
    for (const p of placedElements(page)) {
      if (p.el.type !== "text") continue;
      if (isLocked(p.el)) {
        locked++;
        continue;
      }
      const range = p.el.text;
      const src = range.readPlaintext();
      const out = scr.scramble(src, keep ? (tok) => !keep(tok) : undefined);
      if (out === src) continue;
      const runs = buildReplacementRuns(src, out);
      for (const run of [...runs].reverse()) range.replaceText({ index: run.start, length: run.end - run.start }, run.replacement);
      boxes++;
      const tag = decodeThreadTag(src);
      if (tag && tag.index < CAP_BODY) threads.add(tag.threadId);
      else if (FLOWED.test(src) && !(tag && tag.index >= CAP_INDEX)) reflow.push(p as Placed & { el: TextEl });
    }
    // word widths changed: set wrapped text and columns again
    for (const p of reflow) await flowOne(p, placedElements(page), flow);
    for (const id of threads) await layoutThread(page, helpers, placedElements(page), id, undefined, flow);
  });
  const notes = [locked ? `${locked} locked text ${locked === 1 ? "box was" : "boxes were"} left alone.` : "", r.locked ? `${r.locked} locked ${r.locked === 1 ? "page" : "pages"} skipped.` : "", "Scrambled copy is a disguise for drafts, not redaction: check names in pictures, notes and file names before sharing."].filter(Boolean);
  return { ok: true, message: `Scrambled ${boxes} text ${boxes === 1 ? "box" : "boxes"}. One Undo puts it back.`, notes };
}

// ---------- HANDOVER PACK ----------

export type Snapshot = { at: string; copy: string };

/** A plain-text handover sheet: fonts, colours, slides, and what changed since the last send. */
export async function handoverNotes(palette: Palette | undefined, last: Snapshot | undefined): Promise<{ text: string; copy: string }> {
  const fonts = new Map<string, number>();
  let pages = 0;
  let pictures = 0;
  await openDesign({ type: "all_pages" }, async (s) => {
    const refs = s.pageRefs.toArray();
    pages = refs.length;
    for (const ref of refs) {
      if (ref.type !== "absolute") continue;
      await s.helpers.openPage(ref, async (o) => {
        if (o.page.type !== "absolute") return;
        for (const p of placedElements(o.page)) {
          if (p.el.type === "text")
            for (const r of p.el.text.readTextRegions()) {
              const n = await fontName(r.formatting?.fontRef);
              if (n) fonts.set(n, (fonts.get(n) ?? 0) + r.text.length);
            }
          if (p.el.type === "rect" && p.el.fill.mediaContainer.ref?.type === "image") pictures++;
        }
      });
    }
  });
  const colours = await scanColours("deck");
  const story = await exportCopy();
  const meta = await getDesignMetadata().catch(() => ({ title: undefined }));
  const named = new Map((palette?.swatches ?? []).flatMap((sw) => [[normHex(sw.night) ?? "", sw.name], [normHex(sw.day) ?? "", `${sw.name} (day)`]]));
  const lines: string[] = [];
  lines.push(`HANDOVER · ${meta.title ?? "Untitled deck"}`, `Made ${new Date().toISOString().slice(0, 10)} · ${pages} pages · ${pictures} pictures`, "");
  lines.push("FONTS", ...[...fonts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => `- ${n}`), "");
  lines.push("COLOURS", ...colours.slice(0, 24).map((c) => `- ${c.hex}${named.get(c.hex) ? `  ${named.get(c.hex)}` : ""}  (${[...c.where].join(", ")})`), "");
  lines.push("CHANGES SINCE LAST SEND");
  if (!last) lines.push("- First send: nothing to compare with yet.");
  else {
    const before = new Map(readCopy(last.copy).boxes.map((b) => [`${b.slide}|${labelOf(b)}`, b.text]));
    const after = new Map(readCopy(story.text).boxes.map((b) => [`${b.slide}|${labelOf(b)}`, b.text]));
    const changed: string[] = [];
    for (const [k, v] of after) if (!before.has(k)) changed.push(`- Slide ${k.split("|")[0]} ${k.split("|")[1]}: new`);
    else if (before.get(k) !== v) changed.push(`- Slide ${k.split("|")[0]} ${k.split("|")[1]}: changed`);
    for (const k of before.keys()) if (!after.has(k)) changed.push(`- Slide ${k.split("|")[0]} ${k.split("|")[1]}: removed`);
    lines.push(`(compared with the send of ${last.at})`, ...(changed.length ? changed : ["- No copy changes."]));
  }
  lines.push("", "COPY", story.text);
  return { text: lines.join("\n"), copy: story.text };
}

/** Ask Canva to export the deck (PDF and PowerPoint); returns download links. */
export async function exportDeck(): Promise<{ ok: boolean; urls: string[]; message: string }> {
  const r = await requestExport({ acceptedFileTypes: ["pdf_standard", "pptx"] });
  if (r.status !== "completed") return { ok: false, urls: [], message: "Export cancelled." };
  return { ok: true, urls: r.exportBlobs.map((b) => b.url), message: `Exported ${r.exportBlobs.length} ${r.exportBlobs.length === 1 ? "file" : "files"}.` };
}

