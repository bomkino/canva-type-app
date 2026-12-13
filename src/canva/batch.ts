import { storyChunk } from "../engine/columns";
import { fitHeadline } from "../engine/fit";
import { flowText } from "../engine/flow";
import { applyLaid } from "./edit";
import { breakParagraph } from "../engine/breaker";
import {
  openDesign,
  type DesignEditing as D,
  type RichtextFormatting,
  type TextRegion,
  type FontWeight,
} from "@canva/design";
import type { Font, ImageRef } from "@canva/asset";
import { WEIGHTS, measurer, specFor } from "../fonts/loader";
import {
  batchMatch,
  literalEdits,
  serialText,
  duplicates,
  firstBaseline,
  order,
  pagesFor,
  pastedCells,
  resize,
  spread,
  weightMap,
  type Anchor,
  type Bounds,
} from "../engine/batch";
import { fontName } from "./page";
import { hasOurs, stripOurs } from "../engine/markers";
import { hasFields } from "../engine/fields";
import { hasTabRuns } from "../engine/tabs";
import { widowBreaks, compileDictionary } from "../engine/composition";

type Content =
  | { type: "text"; regions: TextRegion[] }
  | { type: "rect"; fill?: D.FillOpts; stroke?: D.StrokeOpts }
  | { type: "shape"; paths: D.PathOpts[]; viewBox: D.AlignedBoxState }
  | { type: "embed"; url: string };
export type Item = Bounds & {
  index: number;
  rotation: number;
  transparency: number;
  locked: boolean;
  data: Content;
  kind: Content["type"];
  color?: string;
  font?: string;
  size?: number;
  weight?: string;
  image?: ImageRef;
};
export type Sheet = { id: string; number: number; items: Item[]; ignored: number; locked: boolean };
export type Scope = "picked" | "page" | "range" | "deck";
export type Property =
  | "kind"
  | "font"
  | "weight"
  | "size"
  | "color"
  | "image"
  | "width"
  | "height"
  | "left"
  | "top"
  | "rotation"
  | "transparency";
export type Tool =
  | "select"
  | "style"
  | "fit"
  | "properties"
  | "cells"
  | "split"
  | "join"
  | "gap"
  | "repeat"
  | "resize"
  | "baseline"
  | "duplicates"
  | "paste"
  | "swap"
  | "width"
  | "font"
  | "image"
  | "widows"
  | "justify"
  | "hyphenate"
  | "find"
  | "serial"
  | "move";
export type Settings = {
  tool: Tool;
  scope: Scope;
  pages: string;
  match: Property[];
  properties: string[];
  mode: string;
  x: number;
  y: number;
  count: number;
  anchor: Anchor;
  input: string;
  replacement?: string;
};
export const defaults: Settings = {
  tool: "select",
  scope: "page",
  pages: "all",
  match: ["kind"],
  properties: ["size"],
  mode: "",
  x: 0,
  y: 0,
  count: 1,
  anchor: "top left",
  input: "",
  replacement: "",
};

type Change = {
  index: number;
  action: "copy" | "layout" | "add" | "replace" | "delete" | "move" | "format" | "media" | "insert";
  item: Item;
  formatting?: RichtextFormatting;
  inserts?: { index: number; text: string; length: number }[];
};
type PagePlan = { page: Sheet; changes: Change[] };
export type Batch = { tool: Tool; pages: PagePlan[]; scope: Scope; summary: string; ignored: number; total: number };
export type Inputs = { font?: Font; images?: Map<string, ImageRef> };

function strokeOf(st: D.Stroke | undefined) {
  if (!st?.weight) return;
  const c = st.colorContainer.ref;
  if (c.type !== "solid") throw new Error("Unsupported outline");
  return { weight: st.weight, colorContainer: { type: "solid" as const, color: c.color } };
}

function fillOf(fill: D.Fill | D.PathFill): D.FillOpts | undefined {
  const c = fill.colorContainer.ref,
    m = fill.mediaContainer.ref;
  if (c?.type === "unsupported" || m?.type === "video") throw new Error("Unsupported fill");
  const media = m ? { type: "image" as const, imageRef: m.imageRef, flipX: m.flipX, flipY: m.flipY } : undefined;
  if (c) return { colorContainer: { type: "solid", color: c.color }, mediaContainer: media };
  if (media) return { mediaContainer: media };
  return undefined;
}

function snapshot(el: D.AbsoluteElement, index: number): Item | undefined {
  let data: Content;
  if (el.type === "text") {
    const regions = el.text.readTextRegions().map((r) => ({ text: r.text, formatting: { ...r.formatting } }));
    data = { type: "text", regions };
  } else if (el.type === "rect") {
    data = { type: "rect", fill: fillOf(el.fill), stroke: strokeOf(el.stroke) };
  } else if (el.type === "shape") {
    const { left, top, width, height } = el.viewBox;
    const paths = el.paths.toArray().map((p) => {
      const fill = fillOf(p.fill);
      if (fill?.mediaContainer) throw new Error("Shape has picture");
      return {
        d: p.d,
        fill: fill ? { ...fill, isMediaEditable: p.fill.isMediaEditable } : undefined,
        stroke: strokeOf(p.stroke),
      };
    });
    data = { type: "shape", paths, viewBox: { left, top, width, height } };
  } else if (el.type === "embed") data = { type: "embed", url: el.url };
  else return;
  const { left, top, width, height, rotation, transparency, locked } = el;
  const item: Item = { index, left, top, width, height, rotation, transparency, locked, data, kind: data.type };
  if (data.type === "text") {
    const regions = data.regions;
    const uniform = <K extends keyof RichtextFormatting>(key: K) => {
      const v = regions[0]?.formatting?.[key];
      return regions.every((r) => r.formatting?.[key] === v) ? v : undefined;
    };
    item.font = uniform("fontRef");
    item.size = uniform("fontSize");
    item.color = uniform("color");
    item.weight = uniform("fontWeight");
  } else if (data.type === "rect") {
    item.color = data.fill?.colorContainer?.color;
    const m = data.fill?.mediaContainer;
    if (m?.type === "image") item.image = m.imageRef;
  }
  return item;
}

export function readSheet(page: D.AbsolutePage, number: number): Sheet {
  const items: Item[] = [];
  const rows = page.elements.toArray();
  rows.forEach((el, i) => {
    let item: Item | undefined;
    try {
      item = snapshot(el, i);
    } catch {
      return;
    }
    if (item) items.push(item);
  });
  return { number, id: page.id, items, locked: page.locked, ignored: rows.length - items.length };
}
export async function currentSheet() {
  let sheet: Sheet | undefined;
  await openDesign({ type: "current_page" }, async (s) => {
    if (s.page.type === "absolute") sheet = readSheet(s.page, 0);
  });
  if (!sheet || sheet.locked) throw new Error("Open an unlocked, fixed layout page.");
  return sheet;
}
export const words = (item: Item) =>
  item.data.type !== "text"
    ? ""
    : item.data.regions.length === 1
      ? item.data.regions[0].text
      : item.data.regions.map((r) => r.text).join("");
export const itemLabel = (t: Item) =>
  "#" +
  (t.index + 1) +
  " · " +
  (stripOurs(words(t))
    .replace(/[\u2060-\u2064\u200C\u200D]/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 42) || (t.image ? "Image" : t.kind)) +
  " (" +
  Math.round(t.left) +
  ", " +
  Math.round(t.top) +
  ")";
export function fromSelection(sheet: Sheet, selected: string[], images: string[]) {
  // Only index requested keys. A second occurrence, even locked, is ambiguous.
  const texts = new Map<string, number>();
  const pictures = new Map<string, number>();
  for (const text of selected) texts.set(text, -1);
  for (const image of images) pictures.set(image, -1);
  const remember = (index: Map<string, number>, key: string, item: Item) => {
    const prior = index.get(key);
    if (prior !== undefined) index.set(key, prior === -1 && !item.locked ? item.index : -2);
  };
  for (const item of sheet.items) {
    if (texts.size && item.kind === "text") remember(texts, words(item), item);
    if (pictures.size && item.image) remember(pictures, item.image, item);
  }
  const ids: number[] = [];
  const take = (index: Map<string, number>, keys: string[]) => {
    for (const key of keys) {
      const id = index.get(key);
      if (id === undefined || id < 0) throw new Error("Ambiguous or locked selection. Pick items by number instead.");
      ids.push(id);
      index.delete(key);
    }
  };
  take(texts, selected);
  take(pictures, images);
  return ids;
}
function textRegions(t: Item, editing = false) {
  if (t.data.type !== "text") throw new Error("Pick text boxes only.");
  if (!editing) return t.data.regions;
  const text = words(t);
  if (
    hasOurs(text) ||
    hasFields(text) ||
    hasTabRuns(text) ||
    /[\u2060-\u2064]/.test(text) ||
    t.data.regions.some((r) => r.formatting?.listLevel)
  )
    throw new Error("Use plain, unthreaded text without fields or lists.");
  return t.data.regions;
}
function single(t: Item, editing = false) {
  const regions = textRegions(t, editing);
  if (regions.length === 1) return regions[0].formatting ?? {};
  const first = JSON.stringify(regions[0]?.formatting);
  if (!regions.length || regions.some((r) => JSON.stringify(r.formatting) !== first))
    throw new Error("This operation needs one uniform style per box.");
  return regions[0].formatting ?? {};
}

function nativeCopy(t: Item, adding = false) {
  if (t.data.type === "text" && /[\u2061\u2063]/.test(words(t)))
    throw new Error("Use Back to original text before copying linked or marked text.");
  if (t.image && !adding)
    throw new Error("Canva cannot reproduce image crops in a new box. Use Replace image for existing frames.");
}
async function measureStyle(f: RichtextFormatting) {
  const { spec, exact } = await specFor({ ...f, fontSize: f.fontSize ?? 24, fontName: await fontName(f.fontRef) });
  if (!exact) throw new Error("Add the original font under Look before measuring.");
  const ctx = measurer(),
    metrics = ctx.metrics(spec);
  return { spec, ctx, baseline: firstBaseline(spec.sizePx, f.lineHeightEm ?? 1.4, metrics.ascent, metrics.descent) };
}

function textWith(t: Item, regions: TextRegion[]): Item {
  return { ...t, data: { type: "text", regions } };
}
function copyStyle(t: Item, source: Item, keys: string[]) {
  const item = { ...t };
  for (const k of ["top", "left", "rotation", "transparency"] as const) if (keys.includes(k)) item[k] = source[k];
  const formats = keys.filter((k) => !["top", "left", "rotation", "transparency", "width", "height"].includes(k));
  const patch: RichtextFormatting = {};
  if (formats.length) {
    const src = single(source);
    for (const name of formats) {
      const key = name === "size" ? "fontSize" : name;
      if (!(key in src) || src[key as keyof RichtextFormatting] == null) throw new Error("Source lacks " + name + ".");
      Object.assign(patch, { [key]: src[key as keyof RichtextFormatting] });
    }
    item.data = {
      type: "text",
      regions: textRegions(t).map((r) => ({ ...r, formatting: { ...r.formatting, ...patch } })),
    };
  }
  return { item, patch };
}

export async function planBatch(
  base: Sheet,
  ids: number[],
  s: Settings,
  pages: Sheet[],
  assets: Inputs = {},
): Promise<Batch> {
  if (base.locked) throw new Error("Source page is locked.");
  if ((s.scope === "picked" || s.scope === "page") && (pages.length !== 1 || !sameSheet(base, pages[0])))
    throw new Error("Source changed. Read the page again.");
  if (["swap", "gap", "join"].includes(s.tool) && s.scope !== "picked") throw new Error("Pick items on one page.");
  const targets = new Map<number, Item>();
  if (ids.length) for (const t of base.items) targets.set(t.index, t);
  const pick = ids.map((i) => targets.get(i));
  const findAll = s.tool === "find" && s.scope !== "picked" && !ids.length;
  if ((!pick.length && !findAll) || pick.some((t) => !t || t.locked))
    throw new Error("Choose an unlocked source item.");
  if (new Set(ids).size !== ids.length) throw new Error("Pick each item once.");
  const selected = pick as Item[],
    source = selected[0];
  const metrics = new Map<string, ReturnType<typeof measureStyle>>();
  const measured = (t: Item) => {
    const f = single(t, true);
    const key = JSON.stringify([f.fontRef, f.fontSize, f.fontStyle, f.fontWeight, f.letterSpacingEm, f.lineHeightEm]);
    const hit = metrics.get(key);
    if (hit) return hit;
    const pending = measureStyle(f);
    metrics.set(key, pending);
    return pending;
  };
  const plans: PagePlan[] = [];
  let ignored = 0,
    total = 0,
    cell = 0;
  const { tool, x, y, count, mode, anchor } = s;
  if (tool === "style" && (selected.length !== 2 || s.scope === "picked" || selected.some((t) => t.kind !== "text")))
    throw new Error("Pick the old style first, then the new style. Choose the page or range to search.");
  if (tool === "fit" && (!Number.isInteger(count) || count < 1 || count > 12 || x < 6 || x > 800 || y < 0))
    throw new Error("Use 1–12 lines, a size of 6–800 px and a non-negative width.");
  if (![x, y, count].every(Number.isFinite)) throw new Error("Enter finite values.");
  const continuous = tool === "cells" && mode === "continuous";
  let remaining = continuous ? s.input.replace(/\r\n?/g, "\n") : "";
  if (continuous && (!remaining.trim() || hasOurs(remaining) || !Number.isInteger(count) || count < 1 || count > 500))
    throw new Error("Enter plain text and 1–500 lines per box.");
  const cells = tool === "cells" && !continuous ? pastedCells(s.input) : [];
  if (tool === "repeat" && (!Number.isInteger(count) || count < 1 || count > 1000 || (!x && !y)))
    throw new Error("Choose 1–1,000 copies and a nonzero offset.");
  const weightMapping = tool === "font" ? weightMap(s.input, Object.keys(WEIGHTS)) : new Map();
  const aliases = new Map<ImageRef, ImageRef>();
  if (tool === "image") {
    const names = s.input
      .trim()
      .split(/\r?\n/)
      .map((l) => l.trim());
    if (names.length !== selected.length || !names[0])
      throw new Error("Enter one replacement filename per source in pick order.");
    selected.forEach((item, i) => {
      const ref = assets.images?.get(names[i]);
      if (!item.image || !ref || aliases.has(item.image))
        throw new Error("Pick each source image once and match every filename exactly.");
      aliases.set(item.image, ref);
    });
  }
  const eligible =
    tool === "width" && (mode === "widest" || mode === "narrowest") && s.scope !== "picked"
      ? batchMatch(
          pages.flatMap((p) => (p.locked ? [] : p.items)),
          source,
          s.match,
        ).filter((t) => !t.locked)
      : selected;
  const breaks = tool === "hyphenate" ? compileDictionary(s.input) : undefined;
  const width =
    tool !== "width"
      ? 0
      : mode === "widest"
        ? eligible.reduce((w, t) => Math.max(w, t.width), -Infinity)
        : mode === "narrowest"
          ? eligible.reduce((w, t) => Math.min(w, t.width), Infinity)
          : mode === "exact"
            ? x
            : source.width;
  for (const page of pages) {
    if (page.locked) {
      ignored += page.items.length + page.ignored;
      continue;
    }
    const changes: Change[] = [];
    const put = (
      action: Change["action"],
      item: Item,
      inserts?: Change["inserts"],
      formatting?: RichtextFormatting,
    ) => {
      total += inserts?.length ?? 1;
      if (total > 10000) throw new Error("Over 10,000 edits. Use a smaller range.");
      changes.push({ action, index: item.index, item, inserts, formatting });
    };
    const free = page.items.filter((t) => !t.locked);
    ignored += page.ignored + page.items.length - free.length;
    const found =
      s.scope === "picked"
        ? selected
        : findAll
          ? free.filter((t) => t.kind === "text")
          : tool === "image"
            ? free.filter((t) => t.image && aliases.has(t.image))
            : tool === "paste"
              ? []
              : batchMatch(free, source, s.match);
    const same = (t: Item) => base.id === page.id && t.index === source.index;
    const replace = (t: Item, w: number, h: number) => {
      nativeCopy(t);
      if (t.rotation) throw new Error("Unrotate before resizing.");
      if (t.kind === "text" && (h !== t.height || anchor.includes("bottom") || !anchor.includes("top")))
        throw new Error("Canva sets text height. Use a top anchor and width only.");
      if (t.width !== w || t.height !== h) put("replace", { ...t, ...resize(t, w, h, anchor) });
    };
    if (tool === "paste") {
      if (page.id !== base.id)
        for (const t of selected.slice().sort((a, b) => a.index - b.index)) {
          nativeCopy(t, true);
          put("add", t);
        }
    } else if (tool === "swap") {
      if (found.length !== 2) throw new Error("Swap requires two items.");
      for (const [a, b] of [
        [found[0], found[1]],
        [found[1], found[0]],
      ]) {
        if (mode === "content") put("replace", textWith(a, [{ text: words(b), formatting: single(a, true) }]));
        else if (mode === "style") put("replace", textWith(a, [{ text: words(a), formatting: single(b, true) }]));
        else if (mode === "dimensions") replace(a, b.width, a.kind === "text" ? a.height : b.height);
        else put("move", { ...a, left: b.left, top: b.top });
      }
    } else if (tool === "join") {
      if (found.length < 2) throw new Error("Choose at least two boxes.");
      const sorted = order(found);
      const regions: TextRegion[] = [];
      sorted.forEach((t, i) => {
        if (i) regions.push({ text: "\n", formatting: regions[regions.length - 1]?.formatting });
        regions.push(...textRegions(t, true));
        if (i) put("delete", t);
      });
      put("replace", textWith(sorted[0], regions));
    } else if (tool === "gap") {
      const vertical = mode !== "horizontal" && mode !== "horizontal exact";
      for (const { item, at } of spread(found, vertical, mode.includes("exact") ? x : undefined)) {
        if ((vertical ? item.top : item.left) !== at) put("move", { ...item, [vertical ? "top" : "left"]: at });
      }
    } else if (tool === "duplicates") {
      const safe = found.filter((t) => !t.image && t.kind !== "embed" && !/[\u2061\u2063]/.test(words(t)));
      ignored += found.length - safe.length;
      for (const t of duplicates(safe, ({ index, ...rest }) => JSON.stringify(rest))) put("delete", t);
    } else
      for (const t of tool === "cells" || tool === "serial" ? order(found) : found) {
        switch (tool) {
          case "select":
            put("move", t);
            break;
          case "style":
          case "properties": {
            const donor = tool === "style" ? selected[1] : source;
            if (base.id === page.id && t.index === donor.index) break;
            if (!s.properties.length) throw new Error("Choose properties to paste.");
            const { item, patch } = copyStyle(t, donor, s.properties);
            if (s.properties.includes("width") || s.properties.includes("height")) {
              nativeCopy(t);
              if (t.kind === "text" && s.properties.includes("height")) throw new Error("Text height is set by Canva.");
              if (s.properties.includes("width")) item.width = donor.width;
              if (s.properties.includes("height")) item.height = donor.height;
            }
            if (JSON.stringify(t) === JSON.stringify(item)) break;
            if (t.width !== item.width || t.height !== item.height) put("replace", item);
            else put("move", item, undefined, Object.keys(patch).length ? patch : undefined);
            break;
          }
          case "repeat":
            nativeCopy(t, true);
            for (let n = 1; n <= count; n++) put("add", { ...t, left: t.left + x * n, top: t.top + y * n });
            break;
          case "move":
            if (x || y) put("move", { ...t, left: t.left + x, top: t.top + y });
            break;
          case "width":
            replace(t, width, t.height);
            break;
          case "resize":
            replace(t, x, y === 0 ? t.height : y);
            break;
          case "baseline": {
            if (t.rotation || source.rotation) throw new Error("Baseline needs unrotated boxes.");
            const delta = (await measured(source)).baseline - (await measured(t)).baseline;
            if (!same(t)) put("move", { ...t, top: source.top + delta });
            break;
          }
          case "cells": {
            if (continuous && !remaining) break;
            const formatting = single(t, true);
            let text: string;
            if (continuous) {
              const { spec, ctx } = await measured(t);
              text = storyChunk(remaining, t.width, count, spec, ctx);
              remaining = remaining.slice(text.length);
            } else text = cells[cell++];
            if (!text?.trim()) throw new Error("Missing or empty cell. Check the target count.");
            if (words(t) !== text) put("replace", textWith(t, [{ text, formatting }]));
            break;
          }
          case "split": {
            const parts = words(t).split("\n");
            if (parts.length < 2) break;
            if (parts.some((p) => !p.trim()) || t.rotation)
              throw new Error("Remove empty paragraphs and rotation before splitting.");
            const formatting = single(t, true);
            const height = (formatting.fontSize ?? 24) * (formatting.lineHeightEm ?? 1.4);
            let top = t.top;
            const { spec, ctx } = await measured(t);
            for (const [i, text] of parts.entries()) {
              const lines = breakParagraph(text, ctx, spec, {
                mode: "greedy",
                slot: () => ({ x: 0, width: t.width }),
              }).length;
              put(i ? "add" : "replace", { ...textWith(t, [{ text, formatting }]), top });
              top += Math.max(1, lines) * height + x;
            }
            break;
          }
          case "image": {
            const imageRef = t.image && aliases.get(t.image);
            if (!imageRef) throw new Error("Pick rectangle images only.");
            put("media", { ...t, image: imageRef });
            break;
          }
          case "font": {
            if (!assets.font || !source.font) throw new Error("Choose a source with one font and a replacement.");
            const font = assets.font;
            if (t.font !== source.font) break;
            const regions = textRegions(t);
            const changed = regions.map((r) => {
              const f = r.formatting ?? {};
              const old = f.fontWeight ?? "normal";
              const weight: FontWeight = weightMapping.get(old) ?? old;
              if (!font.weights.some((w) => w.weight === weight && w.styles.includes(f.fontStyle ?? "normal")))
                throw new Error("Missing " + weight + " " + (f.fontStyle ?? "normal") + " in " + font.name + ".");
              return { ...r, formatting: { ...f, fontRef: font.ref, fontWeight: weight } };
            });
            if (
              changed.some(
                (r, i) =>
                  r.formatting.fontRef !== regions[i].formatting?.fontRef ||
                  r.formatting.fontWeight !== (regions[i].formatting?.fontWeight ?? "normal"),
              )
            )
              put("format", textWith(t, changed));
            break;
          }
          case "justify":
            if (textRegions(t, true).every((r) => r.formatting?.textAlign === "justify")) break;
            put(
              "format",
              textWith(
                t,
                textRegions(t).map((r) => ({ ...r, formatting: { ...r.formatting, textAlign: "justify" } })),
              ),
            );
            break;
          case "fit": {
            const formatting = single(t, true);
            const { ctx, spec } = await measured(t);
            const width = y ? Math.min(y, t.width) : t.width;
            const text = words(t);
            const lineHeight = formatting.lineHeightEm ?? 1.4;
            const exactLines = mode === "exact";
            const { sizePx } = fitHeadline(text, spec, lineHeight, { width }, ctx, {
              maxLines: count,
              minSize: x,
              keepLines: true,
              exactLines,
            });
            const result = flowText(
              {
                text,
                box: { top: t.top, left: t.left, width, height: t.height },
                font: { ...spec, sizePx },
                lineHeight,
                align: formatting.textAlign ?? "start",
                gap: 0,
                mode: "balance",
                breakChar: "\n",
                side: "auto",
                obstacles: [],
              },
              ctx,
            );
            if (
              result.skipped ||
              sizePx < x ||
              !text.trim() ||
              stripOurs(result.text) !== text ||
              result.lines.length > count ||
              (exactLines && result.lines.length !== count) ||
              result.lines.some((l) => l.width > width)
            ) {
              throw new Error("Cannot fit " + itemLabel(t) + " within the requested limits.");
            }
            put("layout", {
              ...textWith(t, [{ text: result.text, formatting: { ...formatting, fontSize: sizePx } }]),
              size: sizePx,
            });
            break;
          }
          case "find": {
            if (t.kind !== "text") break;
            const text = words(t);
            const inserts = literalEdits(text, s.input, s.replacement ?? "", mode === "whole", 10000 - total);
            if (!inserts.length) break;
            const regions = textRegions(t, true);
            // Mixed styles remain untouched outside the matched span. A match
            // crossing two different styles has no unambiguous replacement.
            let stop = 0,
              j = inserts.length - 1;
            for (const region of regions) {
              stop += region.text.length;
              while (j >= 0 && inserts[j].index < stop) {
                if (inserts[j].index + inserts[j].length > stop)
                  throw new Error("Match crosses styles in " + itemLabel(t) + ". Narrow the search.");
                j--;
              }
            }
            if (!s.replacement?.trim()) {
              let end = text.length;
              // Backwards ranges are disjoint. Only inspect the surviving text.
              let empty = true;
              for (const hit of inserts) {
                if (text.slice(hit.index + hit.length, end).trim()) {
                  empty = false;
                  break;
                }
                end = hit.index;
              }
              if (empty && !text.slice(0, end).trim()) throw new Error("Replacement would empty " + itemLabel(t) + ".");
            }
            put("copy", t, inserts);
            break;
          }
          case "serial": {
            const value = serialText(s.input, x, y, count, cell++);
            single(t, true);
            const text = words(t);
            if (value !== text) put("copy", t, [{ index: 0, length: text.length, text: value }]);
            break;
          }
          case "hyphenate": {
            textRegions(t, true);
            const inserts = breaks?.(words(t)) ?? [];
            if (inserts.length) put("insert", t, inserts);
            break;
          }
          case "widows": {
            const { ctx, spec } = await measured(t);
            const inserts = widowBreaks(words(t), (v) => ctx.width(v, spec), t.width, count, x);
            if (inserts.length) put("insert", t, inserts);
            break;
          }
          default:
            throw new Error("Unknown batch tool.");
        }
      }
    if (changes.length) plans.push({ page, changes });
  }
  if (remaining) throw new Error("Story does not fit. Add boxes or increase lines per box.");
  if (tool === "cells" && cell !== cells.length) throw new Error("Cell count differs from target count.");
  return summarize(tool, s.scope, plans, ignored);
}

// This is only for independent per-box changes. Joins, swaps, cell order
// and numbered series must stay intact as a unit.
export function excludeChanges(batch: Batch, excluded: Set<string>) {
  if (!excluded.size) return batch;
  if (batch.tool !== "find") throw new Error("This tool requires all changes.");
  const plans = batch.pages
    .map((p) => ({ ...p, changes: p.changes.filter((c) => !excluded.has(changeKey(p.page, c.index))) }))
    .filter((p) => p.changes.length);
  return summarize(batch.tool, batch.scope, plans, batch.ignored);
}
export const changeKey = (page: Sheet, index: number) => page.id + "|" + index;

function summarize(tool: Tool, scope: Scope, plans: PagePlan[], ignored: number): Batch {
  const total = plans.reduce((acc, p) => acc + p.changes.length, 0);
  const hits =
    tool === "find"
      ? plans.reduce((acc, p) => acc + p.changes.reduce((n, c) => n + (c.inserts?.length ?? 0), 0), 0)
      : 0;
  const what = tool === "select" ? (total === 1 ? " match" : " matches") : total === 1 ? " edit" : " edits";
  const skipped = ignored ? " " + ignored + " locked or unsupported skipped." : "";
  const crops = plans.some((p) => p.changes.some((c) => c.item.image && (c.action === "add" || c.action === "media")))
    ? " Check image crops after Apply."
    : "";
  return {
    tool,
    pages: plans,
    scope,
    total,
    ignored,
    summary:
      (hits ? hits + (hits === 1 ? " occurrence · " : " occurrences · ") : "") +
      total +
      what +
      " on " +
      plans.length +
      (plans.length === 1 ? " page." : " pages.") +
      skipped +
      crops,
  };
}

function build(item: Item, h: D.PageHelpers) {
  const { left, top, width, height, rotation, transparency, data } = item;
  const base = { left, top, width, rotation, transparency };
  const builder = h.elementStateBuilder;
  switch (data.type) {
    case "text":
      return builder.createTextElement({ ...base, text: { regions: data.regions } });
    case "rect":
      return builder.createRectElement({ ...base, height, fill: data.fill, stroke: data.stroke });
    case "shape":
      return builder.createShapeElement({ ...base, height, viewBox: data.viewBox, paths: data.paths });
    case "embed":
      return builder.createEmbedElement({ ...base, height, url: data.url });
    default:
      throw new Error("Unsupported element.");
  }
}

export function applyPage(plan: PagePlan, page: D.AbsolutePage, h: D.PageHelpers, tool?: Tool) {
  const current = readSheet(page, plan.page.number);
  if (page.locked || JSON.stringify(current) !== JSON.stringify(plan.page))
    throw new Error("Page changed. Preview again.");
  const list = page.elements;
  const original = list.toArray();
  // Additions precede replacements so a split can use the original anchor.
  const anchors = new Set(plan.changes.filter((c) => c.action === "replace").map((c) => c.index));
  const additions = plan.changes.filter((c) => c.action === "add");
  for (const c of additions) if (!anchors.has(c.index)) list.insertBefore(undefined, build(c.item, h));
  // Inserting after the same anchor reverses order, so start with the last paragraph.
  for (const c of additions.reverse()) if (anchors.has(c.index)) list.insertAfter(original[c.index], build(c.item, h));
  for (const { action, index, item, inserts, formatting } of plan.changes) {
    if (action === "add") continue;
    const el = original[index];
    if (!el || el.locked || el.type === "unsupported") throw new Error("Target is unavailable.");
    if (action === "move") {
      if (el.left !== item.left) el.left = item.left;
      if (el.top !== item.top) el.top = item.top;
      if (el.rotation !== item.rotation) el.rotation = item.rotation;
      if (el.transparency !== item.transparency) el.transparency = item.transparency;
      if (formatting && el.type === "text")
        el.text.formatParagraph({ index: 0, length: el.text.readPlaintext().length }, formatting);
    } else if (action === "replace") {
      list.insertAfter(el, build(item, h));
      list.delete(el);
    } else if (action === "delete") list.delete(el);
    else if (action === "media" && el.type === "rect" && item.image) {
      const old = el.fill.mediaContainer.ref;
      if (old?.type !== "image") throw new Error("Image has changed.");
      el.fill.mediaContainer.set({ type: "image", imageRef: item.image, flipX: old.flipX, flipY: old.flipY });
    } else if (action === "layout" && el.type === "text" && item.size) {
      if (!applyLaid(el.text, words(item))) throw new Error("Could not fit this text.");
      el.text.formatParagraph({ index: 0, length: el.text.readPlaintext().length }, { fontSize: item.size });
    } else if ((action === "insert" || action === "copy") && inserts && el.type === "text") {
      for (const { index: at, length, text } of inserts) el.text.replaceText({ index: at, length }, text);
    } else if (action === "format" && el.type === "text" && item.data.type === "text") {
      let at = 0;
      for (const r of item.data.regions) {
        const bounds = { index: at, length: r.text.length };
        if (bounds.length && r.formatting) {
          const { fontRef, fontWeight, textAlign } = r.formatting;
          if (tool === "font" && fontRef) el.text.formatParagraph(bounds, { fontRef });
          if (tool === "justify" && textAlign) el.text.formatParagraph(bounds, { textAlign });
          if (tool === "font" && fontWeight) el.text.formatText(bounds, { fontWeight });
        }
        at += bounds.length;
      }
    } else throw new Error("Unsupported change.");
  }
}

const sameSheet = (a: Sheet, b: Sheet) =>
  a === b || JSON.stringify({ ...a, number: 0 }) === JSON.stringify({ ...b, number: 0 });
export async function readBatchPages(base: Sheet, s: Settings) {
  if (!sameSheet(base, await currentSheet())) throw new Error("Source changed. Read this page again.");
  const pages: Sheet[] = [];
  if (s.scope === "picked" || s.scope === "page") pages.push(base);
  else
    await openDesign({ type: "all_pages" }, async (session) => {
      const refs = session.pageRefs.toArray();
      for (const n of pagesFor(s.scope === "deck" ? "all" : s.pages, refs.length)) {
        const ref = refs[n - 1];
        if (ref.type !== "absolute") throw new Error("Unsupported page " + n + ". Narrow the range.");
        const result = await session.helpers.openPage(ref, async ({ page }) => {
          const sheet = readSheet(page, n);
          if (sheet.id === base.id && !sameSheet(sheet, base)) throw new Error("Source changed. Read again.");
          pages.push(sheet);
        });
        if (result.status === "skipped") throw new Error("Could not open page " + n + ".");
      }
    });
  return pages;
}

export async function commitBatch(batch: Batch, base: Sheet) {
  if (batch.tool === "select") throw new Error("Choose a tool for these matches.");
  if (!batch.total) throw new Error("Nothing to apply.");
  if (batch.scope === "page" || batch.scope === "picked") {
    await openDesign({ type: "current_page" }, async (session) => {
      if (session.page.type !== "absolute") throw new Error("Unsupported page.");
      applyPage(batch.pages[0], session.page, session.helpers, batch.tool);
      await session.sync();
    });
  } else {
    if (!sameSheet(base, await currentSheet())) throw new Error("Source changed. Preview again.");
    await openDesign({ type: "all_pages" }, async (session) => {
      const refs = session.pageRefs.toArray();
      for (const plan of batch.pages) {
        const ref = refs[plan.page.number - 1];
        if (!ref || ref.type !== "absolute" || ref.locked) throw new Error("Pages changed. Preview again.");
        const response = await session.helpers.openPage(ref, async ({ page, helpers }) =>
          applyPage(plan, page, helpers, batch.tool),
        );
        if (response.status !== "executed") throw new Error("Could not edit every target. Nothing synced.");
      }
      await session.sync();
    });
  }
  return { ok: true, message: batch.summary };
}
