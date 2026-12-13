import { openDesign, type DesignEditing as D } from "@canva/design";
import { pagesFor, type Bounds } from "../engine/batch";
import {
  hex,
  intersects,
  repairPlan,
  type Box,
  type Change,
  type Fix,
  type Page,
  type Rules,
} from "../engine/preflight";
import { hasFields } from "../engine/fields";
import { hasOurs } from "../engine/markers";

// The SDK exposes rotation around the centre. Group children have local coordinates.
function bounds(el: D.AbsoluteElement, offset?: D.GroupElement): Bounds {
  const { width: w, height: h } = el;
  const angle = (el.rotation * Math.PI) / 180;
  const width = Math.abs(w * Math.cos(angle)) + Math.abs(h * Math.sin(angle));
  const height = Math.abs(w * Math.sin(angle)) + Math.abs(h * Math.cos(angle));
  return {
    width,
    height,
    left: (offset?.left ?? 0) + el.left + (w - width) / 2,
    top: (offset?.top ?? 0) + el.top + (h - height) / 2,
  };
}

export function snapshot(page: D.AbsolutePage, number: number, locked = false): Page {
  const boxes: Box[] = [],
    extra: NonNullable<Page["extra"]> = [];
  const artwork: NonNullable<Page["artwork"]> = [];
  const layers: { rect: Bounds; key: string; rectFill: boolean }[] = [];
  const dims = page.dimensions;
  if (!dims) extra.push({ rule: "skipped", detail: "Unbounded page. No page edge check." });
  const colour = page.background?.colorContainer.ref;
  const background = colour?.type === "solid" && !page.background?.mediaContainer.ref ? hex(colour.color) : undefined;
  const visit = (el: D.AbsoluteElement, key: string, parent?: D.GroupElement) => {
    if (el.type === "group") {
      if (el.rotation) extra.push({ rule: "skipped", key, detail: "Rotated group. Text checked without geometry." });
      el.contents.toArray().forEach((child, i) => visit(child, key + "." + (i + 1), el));
      return;
    }
    if (el.type === "unsupported") extra.push({ rule: "skipped", key, detail: "Unsupported layer." });
    const rect = parent?.rotation ? undefined : bounds(el, parent);
    if (rect) layers.push({ rect, key, rectFill: el.type === "rect" && !parent && !el.rotation });
    if (el.type !== "text") {
      if (rect) artwork.push({ rect, layer: Number(key.slice(1).split(".")[0]) });
      return;
    }
    const regions = el.text.readTextRegions();
    const text = regions.map((part) => part.text).join("");
    const colours = new Set<string>(),
      links = new Set<string>();
    let size = Infinity,
      missing = false;
    for (const part of regions) {
      if (!part.text.trim()) continue;
      const f = part.formatting;
      const c = f?.color && hex(f.color);
      if (c) colours.add(c);
      if (f?.link !== undefined) links.add(f.link);
      if (f?.fontSize) size = Math.min(size, f.fontSize);
      else missing = true;
    }
    if (missing) extra.push({ rule: "skipped", key, detail: "Some type sizes unavailable." });
    boxes.push({
      key,
      rect,
      text,
      size: Number.isFinite(size) ? size : undefined,
      colours: [...colours],
      links: [...links],
      locked: locked || page.locked || el.locked || !!parent?.locked,
      grouped: !!parent,
      rotated: !!el.rotation || !!parent?.rotation,
      protected:
        hasFields(text) ||
        hasOurs(text) ||
        /[\u2060-\u2064]/.test(text) ||
        regions.length !== 1 ||
        regions.some((part) => part.formatting?.listLevel || part.formatting?.link !== undefined),
      style: JSON.stringify([regions, el.rotation, el.transparency]),
    });
  };
  page.elements.toArray().forEach((el, i) => visit(el, "#" + (i + 1)));
  // Only compare nominal solid colours with no other geometry under the box.
  // Large pages have a bounded layer inspection budget.
  if (layers.length * boxes.length > 1000000) {
    extra.push({ rule: "skipped", detail: "Dense layout. Layer coverage and contrast unchecked." });
  } else {
    for (const box of boxes) {
      if (!box.rect || box.rotated || box.grouped) continue;
      const r = box.rect;
      let clear = true,
        above = false;
      for (const layer of layers) {
        if (layer.key === box.key) {
          above = true;
          continue;
        }
        if (!intersects(layer.rect, r)) continue;
        clear = false;
        const a = layer.rect;
        if (
          above &&
          layer.rectFill &&
          a.left <= r.left &&
          a.top <= r.top &&
          a.left + a.width >= r.left + r.width &&
          a.top + a.height >= r.top + r.height
        ) {
          extra.push({
            rule: "covered",
            key: box.key,
            detail: "Rectangle " + layer.key + " spans this text. Check visibility.",
          });
          break;
        }
      }
      if (clear && !extra.some((e) => e.rule === "skipped")) box.background = background;
    }
  }
  return { number, id: page.id, source: "canva", width: dims?.width, height: dims?.height, boxes, extra, artwork };
}

export async function scanDeck(range = "all", progress?: (done: number, total: number) => void) {
  const pages: Page[] = [];
  await openDesign({ type: "all_pages" }, async (s) => {
    const refs = s.pageRefs.toArray();
    const numbers = pagesFor(range, refs.length);
    for (const n of numbers) {
      const ref = refs[n - 1];
      const skipped: Page = {
        number: n,
        id: "",
        source: "canva",
        boxes: [],
        extra: [{ rule: "skipped", detail: "Page could not be inspected." }],
      };
      if (ref.type !== "absolute") pages.push(skipped);
      else {
        const result = await s.helpers.openPage(ref, async ({ page }) => {
          pages.push(snapshot(page, n, ref.locked));
        });
        if (result.status !== "executed") pages.push(skipped);
      }
      if (pages.length % 10 === 0) progress?.(pages.length, numbers.length);
    }
  });
  return pages;
}

export const changeId = (c: Change) => c.page + "|" + c.key;

// Apply the reviewed subset only. Recompute the allowed operations from the
// immutable snapshot. No writes survive a late failure on any target page.
export async function applyRepairs(pages: Page[], rules: Rules, fix: Fix, selected: Set<string>) {
  if (!selected.size) throw Error("Choose a change.");
  const plan = new Map<number, Change[]>();
  let count = 0,
    edits = 0;
  for (const change of repairPlan(pages, rules, fix)) {
    if (!selected.has(changeId(change))) continue;
    edits += change.deletions?.length ?? 1;
    const list = plan.get(change.page) ?? [];
    list.push(change);
    plan.set(change.page, list);
    count++;
  }
  if (count !== selected.size || edits > 10000) throw Error("Review up to 10,000 edits at once.");
  const stale = "Page changed. Nothing synced. Scan again.";
  await openDesign({ type: "all_pages" }, async (s) => {
    const refs = s.pageRefs.toArray();
    for (const original of pages) {
      const changes = plan.get(original.number);
      if (!changes) continue;
      const ref = refs[original.number - 1];
      if (!ref || ref.type !== "absolute" || ref.locked) throw Error(stale);
      const result = await s.helpers.openPage(ref, async ({ page }) => {
        if (page.locked || JSON.stringify(snapshot(page, original.number)) !== JSON.stringify(original))
          throw Error(stale);
        const elements = page.elements.toArray();
        for (const c of changes) {
          const el = elements[Number(c.key.slice(1)) - 1];
          if (!el || el.type !== "text" || el.locked) throw Error(stale);
          if (c.rect) {
            if (c.rect.left !== el.left) el.left = c.rect.left;
            if (c.rect.top !== el.top) el.top = c.rect.top;
          }
          if (c.deletions) for (const deletion of c.deletions) el.text.replaceText(deletion, "");
        }
      });
      if (result.status !== "executed") throw Error(stale);
    }
    await s.sync();
  });
  return count;
}
