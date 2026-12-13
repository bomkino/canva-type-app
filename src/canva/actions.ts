import { pagesFor } from "../engine/batch";
import { unfillEdits } from "../engine/fields";
import { TAB_RE } from "../engine/tabs";
// Everything the panel's buttons do. Each action opens the current page (or
// every page), changes only what it must, and syncs once, so one Undo in
// Canva takes the whole change back.

import { openDesign } from "@canva/design";
import type { DesignEditing, RichtextFormatting, TextRegion } from "@canva/design";
import { upload } from "@canva/asset";
import type { FontRef, ImageRef } from "@canva/asset";
import { measurer, specFor } from "../fonts/loader";
import type { FontSpec } from "../engine/measure";
import type { Mode } from "../engine/breaker";
import type { Side } from "../engine/flow";
import { flowText } from "../engine/flow";
import type { BreakChar } from "../engine/markers";
import { hasTabRuns } from "../engine/tabs";
import { ZWSP, WJ, decodeHang, decodeThreadTag, encodeHang, encodeThreadTag, stripOurs } from "../engine/markers";
import { planDropCap, capIndent, capInsertion } from "../engine/dropcap";
import { planColumns } from "../engine/columns";
import { fitHeadline } from "../engine/fit";
import type { CleanupId, StyleRule } from "../engine/rules";
import { cleanupOps, findStyleRanges } from "../engine/rules";
import type { GradientSpec } from "../engine/gradient";
import type { Dir } from "../engine/feather";
import { DEFAULT_FEATHER, bestSide, edgeColour, findSubject, renderFeather } from "../engine/feather";
import { busyness, renderGradient, scrimSpec, hexToRgb } from "../engine/gradient";
import type { Box } from "../engine/layout";
import { clusters, defaultGrid, distribute, holder, layoutInside, snapToGrid, stack } from "../engine/layout";
import type { RoleId, RoleStyle } from "../engine/roles";
import { detectRoles } from "../engine/roles";
import { SPACER, applyLaid, removeSpacers, stripRange } from "./edit";
import type { Placed, ShapeMode, TextEl } from "./page";
import { baseFormat, findTextByPlain, fontName, imagePixels, obstaclesFor, overlaps, placedElements } from "./page";

export type FlowSettings = {
  mode: Mode;
  gap: number;
  side: Side;
  shape: ShapeMode;
  breakChar: BreakChar;
  /** Hang opening quotes into the margin (optical alignment). */
  hang: boolean;
  threshold?:number;
  hangAmount?:number;
  capMode?:"raised"|"hanging"|"dropped";
  capLetters?:number;
  gutter?:number;
  padding?:number;
  maxColumnHeight?:number;
  fitWidth?:number;
  fitMin?:number;
  exactLines?:boolean;
  momentWidth?:number;
  keepSource?:boolean;
};

export const DEFAULT_FLOW: FlowSettings = { mode: "pretty", gap: 24, side: "auto", shape: "auto", breakChar: "\n", hang: true };

export type Report = { ok: boolean; message: string; notes?: string[] };

export type Page = DesignEditing.AbsolutePage;
export type Helpers = DesignEditing.PageHelpers;

export const CAP_INDEX = 240; // thread index 240+lines marks a drop cap box
export const CAP_BODY = 239; // the body that goes with a cap

export async function onCurrentPage(fn: (page: Page, helpers: Helpers) => Promise<Report>): Promise<Report> {
  let result: Report = { ok: false, message: "Nothing happened." };
  await openDesign({ type: "current_page" }, async (session) => {
    if (session.page.type !== "absolute") {
      result = { ok: false, message: "This page type isn't supported." };
      return;
    }
    if(session.page.locked){result=lockedNote;return;}
    result = await fn(session.page, session.helpers);
    if (result.ok) await session.sync();
  });
  return result;
}

export async function measureFor(range: DesignEditing.TextElement["text"]) {
  const fmt = baseFormat(range.readTextRegions());
  const name = await fontName(fmt.fontRef);
  const { spec, exact } = await specFor({
    fontName: name,
    fontWeight: fmt.fontWeight,
    fontStyle: fmt.fontStyle,
    fontSize: fmt.fontSize ?? 24,
    letterSpacingEm: fmt.letterSpacingEm,
  });
  return { fmt, spec, exact, name, lineHeight: fmt.lineHeightEm ?? 1.4 };
}

/**
 * Each paragraph's own font, size and line height (boxes often mix a heading
 * and body). Run on stripped text: one entry per "\n" paragraph, as flowText splits.
 */
export async function paragraphSpecs(range: DesignEditing.TextElement["text"], fallback: Awaited<ReturnType<typeof measureFor>>) {
  const fonts: (FontSpec | undefined)[] = [];
  const lhs: (number | undefined)[] = [];
  let exact = fallback.exact;
  const text = range.readPlaintext();
  const regions = range.readTextRegions();
  const fmtAt = (i: number) => {
    let pos = 0;
    for (const r of regions) {
      if (i < pos + r.text.length) return r.formatting ?? {};
      pos += r.text.length;
    }
    return regions[regions.length - 1]?.formatting ?? {};
  };
  let start = 0;
  for (const par of text.split("\n")) {
    const vis = par.search(/[^\s\u200B-\u200D\u2060\u2063]/);
    const f = fmtAt(start + Math.max(0, vis));
    const name = await fontName(f.fontRef);
    const got = await specFor({ fontName: name, fontWeight: f.fontWeight, fontStyle: f.fontStyle, fontSize: f.fontSize ?? fallback.spec.sizePx, letterSpacingEm: f.letterSpacingEm });
    exact = exact && got.exact;
    fonts.push(got.spec);
    lhs.push(f.lineHeightEm);
    start += par.length + 1;
  }
  return { fonts, lhs, exact };
}

const HANG_EM = 0.42;
const tagIn = (t: string) => t.match(/\u2063[\u200C\u200D]{24}\u2063/)?.[0] ?? ""; // wherever it sits, even if someone typed in front of it

/** Remove our marks from a box. A hung box moves back to where the author put it. */
export async function stripBox(p: Placed & { el: TextEl }): Promise<void> {
  const before = p.el.text.readPlaintext();
  const legacy = before.includes("\u2060\u2060") ? Math.round((await measureFor(p.el.text)).spec.sizePx * HANG_EM) : 0;
  const hungBy = decodeHang(before, legacy);
  stripRange(p.el.text);
  if (hungBy) {
    (p.el as unknown as { left: number }).left += hungBy;
    p.rect = { ...p.rect, left: p.rect.left + hungBy };
  }
}

function nextThread(list:Placed[]){
  const used=new Set(list.map(p=>p.el.type==="text"?decodeThreadTag(p.el.text.readPlaintext())?.threadId:undefined));
  for(let id=1;id<=65535;id++)if(!used.has(id))return id;
  throw new Error("No thread IDs left.");
}

/** Copy-pasted columns and drop caps share a thread id. Give every copy its own id before anything is merged. */
export function splitCopiedThreads(list: Placed[]): void {
  const byThread = new Map<number, Map<number, (Placed & { el: TextEl })[]>>();
  for (const p of list) {
    if (p.el.type !== "text") continue;
    const t = decodeThreadTag(p.el.text.readPlaintext());
    if (!t) continue;
    const key = t.index >= CAP_INDEX ? CAP_INDEX : t.index; // caps of any depth are one slot
    const slots = byThread.get(t.threadId) ?? new Map<number, (Placed & { el: TextEl })[]>();
    slots.set(key, [...(slots.get(key) ?? []), p as Placed & { el: TextEl }]);
    byThread.set(t.threadId, slots);
  }
  for (const slots of byThread.values()) {
    const copies = Math.max(...[...slots.values()].map((v) => v.length));
    if (copies > 1 && [...slots.values()].some(boxes => boxes.length !== copies || boxes.some(b => b.el.locked || b.inGroup))) {
      throw new Error("Incomplete, locked or grouped thread copies. Separate the copies before re-flowing.");
    }
    for (let k = 1; k < copies; k++) {
      const fresh = nextThread(list);
      for (const boxes of slots.values()) {
        // copies sit together: the k-th box of each slot, top to bottom then left to right, is copy k
        const b = [...boxes].sort((p, q) => p.rect.top - q.rect.top || p.rect.left - q.rect.left)[k];
        if (!b) continue;
        const text = b.el.text.readPlaintext();
        const old = tagIn(text);
        const index = decodeThreadTag(text)?.index ?? 0;
        b.el.text.replaceText({ index: text.indexOf(old), length: old.length }, encodeThreadTag(fresh, index));
      }
    }
  }
}

export const hasList = (range: DesignEditing.TextElement["text"]) => range.readTextRegions().some((r) => (r.formatting?.listLevel ?? 0) > 0);
export const listNote: Report = { ok: false, message: "This text has bullets or numbers. Flow can't keep those yet, so nothing was changed. Turn the list off, or put it in its own box." };

export const groupNote: Report = { ok: false, message: "Ungroup this text first, then try again." };
export const lockedNote: Report = { ok: false, message: "This text is locked. Unlock it first, then try again." };

export const notFound: Report = {
  ok: false,
  message: "Select a text box first (click it once), then press the button.",
};

export const approxNote = (exact: boolean, name?: string) =>
  exact ? [] : [`We don't have the file for ${name ?? "this font"}, so spacing is approximate. Add it under Fonts to make it exact.`];

// ---------- FLOW ----------

/** Set the selected text: prettier lines, and wrapped around anything it overlaps. */
export function flowSelected(plain: string, s: FlowSettings): Promise<Report> {
  return onCurrentPage(async (page) => {
    const list = placedElements(page);
    const target = findTextByPlain(list, plain);
    if (!target) return notFound;
    return flowOne(target, list, s);
  });
}

export async function flowOne(target: Placed & { el: TextEl }, list: Placed[], s: FlowSettings, allowThread = false): Promise<Report> {
  if (hasList(target.el.text)) return listNote;
  const range = target.el.text;
  if (target.el.locked || target.parent?.locked) return lockedNote;
  const before = range.readPlaintext();
  const tag = decodeThreadTag(before);
  if (tag && tag.index < CAP_BODY && !allowThread) return { ok: false, message: "This box is part of columns. Press Re-flow this page." };
  if (tag && tag.index >= CAP_INDEX) return { ok: false, message: "That's a drop cap. Select the paragraph next to it." };
  if (hasTabRuns(before)) return { ok: false, message: "This box has lined-up tabs (an index or table). Wrapping would undo them, so it was left alone." };
  const tagStr = tagIn(before);
  const tail = before.endsWith(ZWSP + WJ) ? ZWSP + WJ : "";
  await stripBox(target); // un-hung and back at the author's position
  const m = await measureFor(range);
  const per = await paragraphSpecs(range, m);
  const { obstacles, notes } = await obstaclesFor(target, list, s.shape,s.threshold);
  let dropCap: { lines: number; indent: number } | undefined;
  if (tag && tag.index === CAP_BODY) {
    const cap = list.find((p) => {
      if (p.el.type !== "text") return false;
      const t = decodeThreadTag(p.el.text.readPlaintext());
      return t && t.threadId === tag.threadId && t.index >= CAP_INDEX;
    });
    if (cap && cap.el.type === "text") {
      const ct = decodeThreadTag(cap.el.text.readPlaintext());
      const lines = (ct?.index ?? CAP_INDEX + 3) - CAP_INDEX;
      dropCap = { lines, indent: cap.rect.left+cap.rect.width*0.87<=target.rect.left ? 0 : Math.max(0,cap.rect.left + cap.rect.width * 0.87 - target.rect.left + m.spec.sizePx * 0.5) };
    }
  }
  const clean = range.readPlaintext();
  const wantHang = s.hang && !dropCap && !target.inGroup && !allowThread && (m.fmt.textAlign ?? "start") === "start" && /(^|\n)\s*[“"‘'«]/.test(clean);
  const hangPx = wantHang ? Math.round(m.spec.sizePx * (s.hangAmount??HANG_EM)) : 0;
  // the box moves left once so the quote marks sit outside the text edge; undone the same way
  const el = target.el as unknown as { left: number };
  const box = { ...target.rect };
  el.left -= hangPx;
  box.left = target.rect.left - hangPx; // page coordinates (el.left is relative inside a group)
  const res = flowText(
    {
      text: clean,
      box,
      font: m.spec,
      paragraphFonts: per.fonts,
      lineHeight: m.lineHeight,
      paragraphLineHeights: per.lhs,
      hang: wantHang ? hangPx : undefined,
      align: m.fmt.textAlign ?? "start",
      obstacles: obstacles.filter((o) => !(dropCap && o.kind === "box" && Math.abs(o.rect.left - target.rect.left) < 2 && o.rect.top <= target.rect.top + 2)),
      gap: s.gap,
      side: s.side,
      mode: s.mode,
      breakChar: s.breakChar,
      dropCap,
    },
    measurer(),
  );
  if (!applyLaid(range, tagStr + (wantHang ? encodeHang(hangPx) : "") + res.text + tail)) {
    el.left += hangPx;
    // put the author's text back the way it was
    if (tagStr || tail) applyLaid(range, tagStr + range.readPlaintext() + tail);
    return { ok: false, message: "Couldn't line up the text, so nothing was changed." };
  }
  const what = obstacles.length ? `Wrapped around ${obstacles.length} ${obstacles.length === 1 ? "thing" : "things"}` : "Set the lines";
  const extra = res.split ? ` ${res.split} run both sides.` : "";
  return { ok: true, message: `${what}: ${res.lines.length} lines.${extra}`, notes: [...notes, ...res.warnings, ...approxNote(m.exact && per.exact, m.name)] };
}

/** Put the text back exactly as it was written (our breaks, pads, caps and columns removed). */
export function restoreSelected(plain: string): Promise<Report> {
  return onCurrentPage(async (page, helpers) => {
    const list = placedElements(page);
    const target = findTextByPlain(list, plain);
    if (!target) return notFound;
    if(target.el.locked||target.parent?.locked)return lockedNote;
    const tag = decodeThreadTag(target.el.text.readPlaintext());
    if (tag && tag.index < CAP_BODY) return joinColumns(page, helpers, list, tag.threadId);
    if (tag && (tag.index === CAP_BODY || tag.index >= CAP_INDEX)) return removeDropCap(page, list, tag.threadId);
    await stripBox(target);
    removeSpacers(target.el.text);
    const range=target.el.text;
    for(const m of [...range.readPlaintext().matchAll(TAB_RE)].reverse()) range.replaceText({index:m.index,length:m[0].length},"\t");
    for(const {index,length,text} of unfillEdits(range.readPlaintext()))range.replaceText({index,length},text);
    for(const m of [...range.readPlaintext().matchAll(/\u2061(?:[\u200C\u200D]{64}\u200D?)?[\u200C\u200D]{8}\u2061/g)].reverse())range.replaceText({index:m.index,length:m[0].length},"");
    return { ok: true, message: "Back to the original text." };
  });
}

/** Re-flow every text we've set on this page (or the whole deck). */
export async function reflowAll(s: FlowSettings, scope: PageScope): Promise<Report> {
  let count = 0;
  const notes: string[] = [];
  const failed: string[] = [];
  const doPage = async (page: Page, helpers: Helpers) => {
    const list = placedElements(page);
    splitCopiedThreads(list);
    const threads = new Set<number>();
    for (const p of list) {
      if (p.el.type !== "text") continue;
      if (p.el.locked || p.parent?.locked) continue;
      const t = p.el.text.readPlaintext();
      if (!t.includes(ZWSP) && !t.includes("\u2063")) continue;
      const tag = decodeThreadTag(t);
      if (tag && tag.index < CAP_BODY) {
        threads.add(tag.threadId);
        continue;
      }
      if (tag && tag.index >= CAP_INDEX) continue;
      const r = await flowOne(p as Placed & { el: TextEl }, list, s);
      if (r.ok) count++;
      else failed.push(r.message);
      if (r.notes) notes.push(...r.notes);
    }
    for (const id of threads) {
      const r = await layoutThread(page, helpers, placedElements(page), id, undefined, s);
      if (r.ok) count++;
      else failed.push(r.message);
    }
  };
  await eachPage(scope, async (page, helpers) => {
    await doPage(page, helpers);
    if (failed.length) throw new Error("Nothing synced. " + failed[0]);
  }, true);
  return { ok: true, message: count ? `Re-flowed ${count} text ${count === 1 ? "box" : "boxes"}.` : "Nothing set by this app here yet.", notes: [...new Set(notes)] };
}

// ---------- PARAGRAPH SPACING ----------

/**
 * Canva has no "space after paragraph". We add a tiny empty paragraph between
 * paragraphs, sized to the space we want, holding only our spacer mark.
 * 0 removes them.
 */
export function spaceParagraphs(plain: string, em: number, s: FlowSettings): Promise<Report> {
  return onCurrentPage(async (page) => {
    const list = placedElements(page);
    const target = findTextByPlain(list, plain);
    if (!target) return notFound;
    if (target.el.locked || target.parent?.locked) return lockedNote;
    const range = target.el.text;
    const tg = decodeThreadTag(range.readPlaintext());
    if (tg) return { ok: false, message: tg.index >= CAP_BODY ? "This text has a drop cap. Press Back to original text first." : "This box is part of columns. Press Back to original text first." };
    if (hasList(range)) return listNote;
    const wasSet = /\u200B(\u200B?)(\n|\u2028)|\u200B[\u00A0\u2007\u2009\u200A]+\u2060/.test(range.readPlaintext());
    await stripBox(target);
    removeSpacers(range);
    if (em > 0) {
      const m = await measureFor(range);
      const text = range.readPlaintext();
      const at: number[] = [];
      for (let i = 0; i < text.length; i++) {
        if (text[i] !== "\n") continue;
        const prevEmpty = i === 0 || text[i - 1] === "\n";
        const nextEmpty = i + 1 >= text.length || text[i + 1] === "\n";
        if (!prevEmpty && !nextEmpty) at.push(i + 1);
      }
      if (at.length === 0) return { ok: false, message: "This text has one paragraph. Press Return between paragraphs first." };
      for (const i of at.reverse()) range.replaceText({ index: i, length: 0 }, SPACER + "\n");
      const size = Math.max(1, Math.round(m.spec.sizePx * em));
      const t2 = range.readPlaintext();
      for (let i = t2.indexOf(SPACER); i >= 0; i = t2.indexOf(SPACER, i + 1)) range.formatParagraph({ index: i, length: SPACER.length }, { fontSize: size, lineHeightEm: 1 });
    }
    if (wasSet) {
      const fresh = placedElements(page);
      const me = fresh.find((p) => p.el === target.el);
      if (me) await flowOne(me as Placed & { el: TextEl }, fresh, s);
    }
    return { ok: true, message: em > 0 ? "Space added between paragraphs." : "Paragraph space removed." };
  });
}

// ---------- DROP CAPS ----------

export function addDropCap(plain: string, lines: number, s: FlowSettings): Promise<Report> {
  return onCurrentPage(async (page, helpers) => {
    const list = placedElements(page);
    const target = findTextByPlain(list, plain);
    if (!target) return notFound;
    if (target.inGroup) return groupNote;
    if (target.el.locked || target.parent?.locked) return lockedNote;
    const range = target.el.text;
    if (decodeThreadTag(range.readPlaintext())) return { ok: false, message: "This text already has a drop cap or columns. Press Back to original text first." };
    if (hasList(range)) return listNote;
    await stripBox(target);
    const m = await measureFor(range);
    const text = range.readPlaintext();
    const plan = planDropCap(text, m.spec, m.lineHeight, target.rect, measurer(), { lines,letters:s.capLetters,placement:s.capMode });
    if (!plan) return { ok: false, message: "The text needs to start with a letter or number." };
    if(plan.capBox.left<0||plan.capBox.top<0||plan.indent>=target.rect.width)return {ok:false,message:"Leave more space for the cap."};
    const id = nextThread(list);
    // take the letter out of the body, tag the body
    const lead = text.length - text.trimStart().length;
    range.replaceText({ index: lead, length: plan.letter.length }, "");
    range.replaceText({ index: 0, length: 0 }, encodeThreadTag(id, CAP_BODY));
    const fmt: Partial<RichtextFormatting> = {
      fontRef: m.fmt.fontRef as FontRef | undefined,
      fontSize: plan.capFont.sizePx,
      lineHeightEm: 1,
      color: m.fmt.color,
      fontWeight: m.fmt.fontWeight,
      fontStyle: m.fmt.fontStyle,
    };
    const capState = helpers.elementStateBuilder.createTextElement({
      top: plan.capBox.top,
      left: plan.capBox.left,
      width: Math.max(10, plan.capBox.width),
      text: { regions: [{ text: encodeThreadTag(id, CAP_INDEX + plan.lines) + plan.letter + capIndent(lead), formatting: clean(fmt) }] },
    });
    page.elements.insertAfter(target.el, capState);
    const fresh = placedElements(page);
    const body = fresh.find((p) => p.el === target.el) ?? target;
    const r = await flowOne(body as Placed & { el: TextEl }, fresh, s);
    return { ok: r.ok, message: r.ok ? `Drop cap added, ${plan.lines} lines deep.` : r.message, notes: r.notes };
  });
}

function removeDropCap(page: Page, list: Placed[], id: number): Report {
  let cap: Placed | undefined;
  let body: Placed | undefined;
  for (const p of list) {
    if (p.el.type !== "text") continue;
    const t = decodeThreadTag(p.el.text.readPlaintext());
    if (!t || t.threadId !== id) continue;
    if ((t.index >= CAP_INDEX && cap) || (t.index === CAP_BODY && body)) throw new Error("Duplicate drop cap link. Re-flow the page first.");
    if (t.index >= CAP_INDEX) cap = p;
    if (t.index === CAP_BODY) body = p;
  }
  if (!cap || !body || cap.el.type !== "text" || body.el.type !== "text") return { ok: false, message: "Couldn't find both parts of the drop cap." };
  if(cap.inGroup||body.inGroup)return groupNote;
  if(cap.el.locked||body.el.locked)return lockedNote;
  const letter = stripOurs(cap.el.text.readPlaintext());
  stripRange(body.el.text);
  const at = capInsertion(cap.el.text.readPlaintext(), body.el.text.readPlaintext());
  body.el.text.replaceText({ index: at, length: 0 }, letter);
  if (!cap.inGroup) page.elements.delete(cap.el);
  return { ok: true, message: "Drop cap removed; the letter is back in the text." };
}

// ---------- COLUMNS ----------

export function makeColumns(plain: string, count: number, gutter: number, s: FlowSettings): Promise<Report> {
  return onCurrentPage(async (page, helpers) => {
    const list = placedElements(page);
    const target = findTextByPlain(list, plain);
    if (!target) return notFound;
    if (target.inGroup) return groupNote;
    if (target.el.locked || target.parent?.locked) return lockedNote;
    const tag = decodeThreadTag(target.el.text.readPlaintext());
    if (tag && tag.index >= CAP_BODY) return { ok: false, message: "Take the drop cap off first (Back to original text), then make columns." };
    const id = tag && tag.index < CAP_BODY ? tag.threadId : nextThread(list);
    if (!tag) target.el.text.replaceText({ index: 0, length: 0 }, encodeThreadTag(id, 0));
    return layoutThread(page, helpers, placedElements(page), id, { count, gutter }, s);
  });
}

/** Gather a thread's boxes, merge the story, and lay it out again across `count` columns. */
export async function layoutThread(
  page: Page,
  helpers: Helpers,
  list: Placed[],
  id: number,
  change: { count: number; gutter: number } | undefined,
  s: FlowSettings,
): Promise<Report> {
  const boxes = list
    .filter((p): p is Placed & { el: TextEl } => p.el.type === "text")
    .map((p) => ({ p, tag: decodeThreadTag(p.el.text.readPlaintext()) }))
    .filter((x) => x.tag && x.tag.threadId === id && x.tag.index < CAP_BODY)
    .sort((a, b) => (a.tag?.index ?? 0) - (b.tag?.index ?? 0))
    .map((x) => x.p);
  if (boxes.length === 0) return { ok: false, message: "Couldn't find the columns." };
  if (boxes.some((b,i)=>decodeThreadTag(b.el.text.readPlaintext())?.index!==i)) throw new Error("Duplicate or incomplete columns. Check each box before joining.");
  if(boxes.some(b=>b.el.locked))return lockedNote;
  if (boxes.some((b) => b.inGroup)) return groupNote; // before anything is touched
  const first = boxes[0];
  const last = boxes[boxes.length - 1];
  const count = change?.count ?? boxes.length;
  const gutter =
    change?.gutter ?? (boxes.length > 1 ? boxes[1].rect.left - (first.rect.left + first.rect.width) : 32);
  const area = {
    left: first.rect.left,
    top: first.rect.top,
    width: change && boxes.length === 1 ? first.rect.width : last.rect.left + last.rect.width - first.rect.left,
  };

  // merge the story's regions. A box that ended mid-paragraph kept its own trailing
  // space (or none, after a hyphen), so only a finished paragraph gets its return back.
  const regions: TextRegion[] = [];
  boxes.forEach((b, i) => {
    const continues = b.el.text.readPlaintext().endsWith(ZWSP + WJ);
    stripRange(b.el.text);
    removeSpacers(b.el.text);
    const rs = b.el.text.readTextRegions();
    regions.push(...rs);
    if (i < boxes.length - 1 && !continues && rs.length) regions.push({ text: "\n", formatting: rs[rs.length - 1]?.formatting });
  });
  const storyFmt = baseFormat(regions);
  const story = regions.map((r) => r.text).join("");
  const name = await fontName(storyFmt.fontRef);
  const { spec, exact } = await specFor({
    fontName: name,
    fontWeight: storyFmt.fontWeight,
    fontStyle: storyFmt.fontStyle,
    fontSize: storyFmt.fontSize ?? 24,
    letterSpacingEm: storyFmt.letterSpacingEm,
  });
  const plan = planColumns(story, area, count, gutter, spec, storyFmt.lineHeightEm ?? 1.4, measurer(), {
    mode: s.mode,
    breakChar: s.breakChar,
    threadId: id,
    maxHeight:count>1?s.maxColumnHeight||undefined:undefined,
  });

  // where each column's text sits in the story: count visible characters, which
  // survive any whitespace changes; the last column takes the rest of the story
  const visible = (t: string) => t.replace(/[\s\u200B-\u200D\u2060\u2063]/g, "").length;
  // each column also owns the white space (and blank lines, and spacers) that follow it,
  // except the one return that joining puts back
  let cursor = 0;
  const spans = plan.boxes.map((b, i) => {
    const a = cursor;
    if (i === plan.boxes.length - 1) return { a, z: story.length, drop: -1, continues: false };
    let need = visible(stripOurs(b.text));
    let k = a;
    while (k < story.length && need > 0) {
      if (!/[\s\u200B-\u200D\u2060\u2063]/.test(story[k])) need--;
      k++;
    }
    let n = k;
    while (n < story.length && /[\s\u2063]/.test(story[n])) n++;
    cursor = n;
    const nl = story.lastIndexOf("\n", n - 1);
    return { a, z: n, drop: nl >= k ? nl : -1, continues: nl < k };
  });

  // new boxes go where the old ones sat in the layer order; then the old ones go
  const made: TextEl[] = [];
  let anchor: DesignEditing.AbsoluteElement = first.el;
  plan.boxes.forEach((b, i) => {
    const { a, z, drop, continues } = spans[i];
    const slice = drop < 0 ? sliceRegions(regions, a, z) : [...sliceRegions(regions, a, drop), ...sliceRegions(regions, drop + 1, z)];
    const regs: TextRegion[] = [{ text: encodeThreadTag(id, i), formatting: slice[0]?.formatting }, ...slice];
    if (continues) regs.push({ text: ZWSP + WJ, formatting: slice[slice.length - 1]?.formatting });
    const st = helpers.elementStateBuilder.createTextElement({
      top: b.top,
      left: b.left,
      width: plan.columnWidth,
      text: { regions: regs.map((r) => ({ text: r.text, formatting: clean(r.formatting ?? {}) })) },
    });
    const el = page.elements.insertAfter(anchor, st);
    anchor = el;
    made.push(el);
  });
  for (const b of boxes) page.elements.delete(b.el);
  // set lines inside each column
  for (const el of made) {
    const t = el.text.readPlaintext();
    const tag = t.match(/^\u2063[\u200C\u200D]+\u2063/)?.[0] ?? "";
    const tail = t.endsWith(ZWSP + WJ) ? ZWSP + WJ : "";
    const body = t.slice(tag.length, t.length - tail.length);
    const trail = tail ? body.match(/[^\S\n]*$/)?.[0] ?? "" : ""; // the author's space before the next column
    const res = flowText(
      { text: body, box: { left: el.left, top: el.top, width: el.width, height: 4000 }, font: spec, lineHeight: storyFmt.lineHeightEm ?? 1.4, align: storyFmt.textAlign ?? "start", obstacles: [], gap: 0, side: "auto", mode: s.mode, breakChar: s.breakChar },
      measurer(),
    );
    if (!applyLaid(el.text, tag + res.text + trail + tail)) return { ok: false, message: "Couldn't set the lines in a column." };
  }
  return { ok: true, message: `Set in ${count} columns.`, notes: approxNote(exact, name) };
}

function joinColumns(page: Page, helpers: Helpers, list: Placed[], id: number): Promise<Report> {
  return layoutThread(page, helpers, list, id, { count: 1, gutter: 0 }, DEFAULT_FLOW).then((r) => {
    if (!r.ok) return r;
    // strip the tag from the single box
    for (const p of placedElements(page)) {
      if (p.el.type !== "text") continue;
      const t = decodeThreadTag(p.el.text.readPlaintext());
      if (t && t.threadId === id) stripRange(p.el.text);
    }
    return { ok: true, message: "Columns joined back into one box." };
  });
}

function sliceRegions(regions: TextRegion[], a: number, z: number): TextRegion[] {
  const out: TextRegion[] = [];
  let pos = 0;
  for (const r of regions) {
    const s = pos;
    const e = pos + r.text.length;
    pos = e;
    const lo = Math.max(a, s);
    const hi = Math.min(z, e);
    if (hi > lo) out.push({ text: r.text.slice(lo - s, hi - s), formatting: r.formatting });
  }
  return out.filter((r) => r.text.length > 0);
}

export const clean = (f: Partial<RichtextFormatting>): Partial<RichtextFormatting> => {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) if (v !== undefined) o[k] = v;
  return o as Partial<RichtextFormatting>;
};

// ---------- FIT ----------

function perStyleChanges(range:TextEl["text"]){
  return new Set(range.readTextRegions().map(({formatting:f})=>JSON.stringify([f?.fontRef,f?.fontStyle,f?.fontWeight,f?.fontSize,f?.letterSpacingEm,f?.lineHeightEm]))).size>1;
}

export function fitSelected(plain: string, maxLines: number, s: FlowSettings): Promise<Report> {
  return onCurrentPage(async (page) => {
    const list = placedElements(page);
    const target = findTextByPlain(list, plain);
    if (!target) return notFound;
    if (target.el.locked || target.parent?.locked) return lockedNote;
    const range = target.el.text;
    if (decodeThreadTag(range.readPlaintext())) return { ok: false, message: "Fit works on a plain text box. Press Back to original text first." };
    await stripBox(target);
    const m = await measureFor(range);
    const text = range.readPlaintext();
    // the author's own line breaks stay; each paragraph gets at least one line
    const pars = text.split("\n").filter((t) => t.trim()).length;
    const width=s.fitWidth?Math.min(s.fitWidth,target.rect.width):target.rect.width;
    if(s.exactLines&&(pars>maxLines||!m.exact))return {ok:false,message:"Exact fit needs the real font and enough lines for every paragraph."};
    const r = fitHeadline(text, m.spec, m.lineHeight, { width }, measurer(), { maxLines: Math.max(maxLines, pars), minSize:s.fitMin||8, exactLines:s.exactLines,keepLines: true });
    if(s.exactLines||s.fitWidth||s.fitMin){
      if(perStyleChanges(range))return {ok:false,message:"Constrained fit requires one font and size."};
      const spec={...m.spec,sizePx:r.sizePx};
      const result=flowText({text,box:{...target.rect,width},font:spec,lineHeight:m.lineHeight,align:m.fmt.textAlign??"start",gap:0,mode:"balance",breakChar:s.breakChar,side:"auto",obstacles:[]},measurer());
      if(result.skipped||result.lines.length>maxLines||(s.exactLines&&result.lines.length!==maxLines)||result.lines.some(l=>l.width>width)||!applyLaid(range,result.text))return {ok:false,message:"Cannot meet the requested limits."};
      range.formatParagraph({index:0,length:range.readPlaintext().length},{fontSize:r.sizePx});
      return {ok:true,message:"Fit "+result.lines.length+" lines at "+r.sizePx+" px.",notes:approxNote(m.exact,m.name)};
    }
    const k = Math.min(800, Math.max(6, Math.floor(r.sizePx))) / m.spec.sizePx;
    if (k < 0.5) return { ok: false, message: "That's a lot of text for a headline. Fit works best on a short heading." };
    // scale every paragraph by the same amount, so a headline keeps its strapline
    const per = await paragraphSpecs(range, m);
    let at = 0;
    text.split("\n").forEach((par, i) => {
      const size = Math.min(800, Math.max(6, Math.floor((per.fonts[i]?.sizePx ?? m.spec.sizePx) * k)));
      range.formatParagraph({ index: at, length: Math.max(1, par.length) }, { fontSize: size });
      at += par.length + 1;
    });
    const fresh = placedElements(page);
    const me = fresh.find((p) => p.el === target.el) ?? target;
    const res = await flowOne(me as Placed & { el: TextEl }, fresh, { ...s, mode: "balance", hang: false });
    if(!res.ok)return res;
    return { ok: true, message: `Sized to ${Math.floor(r.sizePx)} px on ${r.lines.length} ${r.lines.length === 1 ? "line" : "lines"}.`, notes: res.notes };
  });
}

// ---------- AUTO LAYOUT ----------

export type TidyKind = "stack" | "spread" | "grid" | "cards";

/**
 * One-press auto layout. Things sitting inside a card (a rectangle, shape or
 * picture that holds them) move with their card. "cards" lays out what's in
 * each card with even padding and gaps, like Figma's auto layout.
 */
export function tidyPage(kind: TidyKind, gap: number, align: "start" | "center" | "end" = "start", cardPadding?:number): Promise<Report> {
  return onCurrentPage(async (page) => {
    const dims = page.dimensions ?? { width: 1920, height: 1080 };
    const g = defaultGrid(dims.width, dims.height);
    type It = { box: Box; el: DesignEditing.AbsoluteElement; canHold: boolean };
    const items: It[] = [];
    page.elements.forEach((el) => {
      if (el.locked || el.type === "unsupported") return;
      if (el.width >= dims.width * 0.95 && el.height >= dims.height * 0.95) return; // backgrounds
      items.push({ box: { id: String(items.length), left: el.left, top: el.top, width: el.width, height: el.height }, el, canHold: el.type !== "text" });
    });
    if (items.length === 0) return { ok: false, message: "Nothing to tidy on this page." };
    const holders = items.filter((i) => i.canHold).map((i) => i.box);
    const parentOf = new Map<string, string>();
    for (const it of items) {
      const h = holder(it.box, holders);
      if (h) parentOf.set(it.box.id, h.id);
    }
    const byId = new Map(items.map((i) => [i.box.id, i]));
    const childrenOf = (id: string) => items.filter((i) => parentOf.get(i.box.id) === id);
    const target = new Map<string, Box>(); // new position per id
    const moveTree = (id: string, dx: number, dy: number) => {
      for (const c of childrenOf(id)) {
        const cur = target.get(c.box.id) ?? c.box;
        target.set(c.box.id, { ...cur, left: cur.left + dx, top: cur.top + dy });
        moveTree(c.box.id, dx, dy);
      }
    };
    const notes: string[] = [];

    if (kind === "cards") {
      const cards = items.filter((i) => childrenOf(i.box.id).length > 0);
      if (cards.length === 0) return { ok: false, message: "No cards here. Put text or pictures on top of a rectangle or shape first." };
      for (const card of cards) {
        const kids = childrenOf(card.box.id).map((k) => target.get(k.box.id) ?? k.box);
        const spanX = Math.max(...kids.map((k) => k.left + k.width)) - Math.min(...kids.map((k) => k.left));
        const spanY = Math.max(...kids.map((k) => k.top + k.height)) - Math.min(...kids.map((k) => k.top));
        const direction = kids.length > 1 && spanX > spanY * 1.5 ? "row" : "column";
        const padding = cardPadding??Math.max(16, Math.round(Math.min(card.box.width, card.box.height) * 0.08));
        const res = layoutInside(card.box, kids, { direction, padding, gap, align });
        for (const b of res.boxes) {
          const old = target.get(b.id) ?? byId.get(b.id)?.box;
          if (old) moveTree(b.id, b.left - old.left, b.top - old.top);
          target.set(b.id, b);
        }
        if (res.need.height > card.box.height + 1 || res.need.width > card.box.width + 1)
          notes.push("A card is too small for what's in it. Make it bigger, then press again.");
      }
    } else {
      // text wrapped around something, and what it wraps around, stay put (moving them would break the wrap)
      const wrapped = items.filter((i) => i.el.type === "text" && /\u200B[\u00A0\u2007\u2009\u200A]+\u2060/.test(i.el.text.readPlaintext()));
      const frozen = new Set(items.filter((i) => wrapped.some((w) => w === i || overlaps(w.box, i.box))).map((i) => i.box.id));
      if (frozen.size) notes.push("Wrapped text and its pictures were left where they are.");
      const top = items.filter((i) => !parentOf.has(i.box.id) && !frozen.has(i.box.id)).map((i) => i.box);
      let boxes: Box[];
      if (kind === "grid") boxes = snapToGrid(top, dims.width, g);
      else boxes = clusters(top).flatMap((c) => (kind === "stack" ? stack(c, gap, g) : distribute(c)));
      for (const b of boxes) {
        const old = byId.get(b.id)?.box;
        if (!old) continue;
        target.set(b.id, b);
        moveTree(b.id, b.left - old.left, b.top - old.top);
      }
    }

    let moved = 0;
    for (const [id, b] of target) {
      const it = byId.get(id);
      if (!it) continue;
      if (Math.abs(b.left - it.el.left) < 0.5 && Math.abs(b.top - it.el.top) < 0.5) continue;
      moved++;
      const mv = it.el as unknown as { left: number; top: number };
      mv.left = b.left;
      mv.top = b.top;
    }
    return { ok: true, message: moved ? `Tidied ${moved} ${moved === 1 ? "thing" : "things"}.` : "Already tidy.", notes };
  });
}

// ---------- PULL QUOTES AND BIG NUMBERS ----------

export function pullQuote(plain: string, s: FlowSettings): Promise<Report> {
  return onCurrentPage(async (page, helpers) => {
    const list = placedElements(page);
    const target = findTextByPlain(list, plain);
    if (!target) return notFound;
    if (target.inGroup) return groupNote;
    if (target.el.locked || target.parent?.locked) return lockedNote;
    const range = target.el.text;
    const tg = decodeThreadTag(range.readPlaintext());
    if (tg) return { ok: false, message: tg.index >= CAP_BODY ? "This text has a drop cap. Press Back to original text first." : "This box is part of columns. Press Back to original text first." };
    if(!s.keepSource)await stripBox(target as Placed & { el: TextEl });
    const m = await measureFor(range);
    const raw = stripOurs(range.readPlaintext()).trim().replace(/^[“"'‘]+|[”"'’]+$/g, "");
    // "quote — Name" or "quote" on one paragraph and the name on the next
    const byLine = raw.split(/\n+/);
    const dash = raw.match(/^([\s\S]*?)[”"’']?\s*[—–―]\s*([^—–―\n]{2,80})$/);
    let quote = raw;
    let who: string | undefined;
    if (dash) {
      quote = dash[1];
      who = dash[2];
    } else if (byLine.length > 1 && byLine[byLine.length - 1].length < 80) {
      who = byLine.pop()?.replace(/^[—–―-]\s*/, "");
      quote = byLine.join(" ");
    }
    quote = quote.trim().replace(/^[“"'‘]+|[”"'’]+$/g, "");
    const dims = page.dimensions ?? { width: 1920, height: 1080 };
    const W = s.momentWidth||Math.min(dims.width * 0.62, Math.max(target.rect.width, dims.width * 0.45));
    const left = Math.max(dims.width * 0.08, target.rect.left);
    const top = target.rect.top;
    const fit = fitHeadline(quote, m.spec, 1.1, { width: W }, measurer(), { maxLines: 4, maxSize: dims.height / 9 });
    const size = Math.floor(fit.sizePx);
    const color = m.fmt.color ?? "#111111";
    const base = { fontRef: m.fmt.fontRef as FontRef | undefined, color, fontWeight: m.fmt.fontWeight, fontStyle: m.fmt.fontStyle };
    const mark = helpers.elementStateBuilder.createTextElement({
      top: top - size * 0.55,
      left: left - size * 0.62,
      width: size * 1.2,
      text: { regions: [{ text: "“", formatting: clean({ ...base, fontSize: Math.round(size * 2.4), lineHeightEm: 1 }) }] },
    });
    const q = helpers.elementStateBuilder.createTextElement({
      top,
      left,
      width: W,
      text: { regions: [{ text: quote, formatting: clean({ ...base, fontSize: size, lineHeightEm: 1.1 }) }] },
    });
    const markEl = page.elements.insertAfter(target.el, mark);
    const qEl = page.elements.insertAfter(markEl, q);
    if(!s.keepSource)page.elements.delete(target.el);
    if (who) {
      const a = helpers.elementStateBuilder.createTextElement({
        top: top + fit.lines.length * size * 1.1 + size * 0.5,
        left,
        width: W,
        text: { regions: [{ text: "— " + who, formatting: clean({ ...base, fontSize: Math.max(14, Math.round(size * 0.32)), lineHeightEm: 1.3, letterSpacingEm: 0.04 }) }] },
      });
      page.elements.insertAfter(qEl, a);
    }
    const fresh = placedElements(page);
    const me = fresh.find((p) => p.el === qEl);
    if (me) await flowOne(me as Placed & { el: TextEl }, fresh, { ...s, mode: "balance" });
    return { ok: true, message: "Pull quote made. Use Undo to revert." };
  });
}

const NUM = String.raw`[£$€₹]?\s?\d(?:[\d.,]*\d)?\s?(?:%|×|(?:m|bn|k|x)(?![a-z]))?`;

export function bigNumber(plain: string,s:FlowSettings=DEFAULT_FLOW): Promise<Report> {
  return onCurrentPage(async (page, helpers) => {
    const list = placedElements(page);
    const target = findTextByPlain(list, plain);
    if (!target) return notFound;
    if (target.inGroup) return groupNote;
    if (target.el.locked || target.parent?.locked) return lockedNote;
    const range = target.el.text;
    const tg = decodeThreadTag(range.readPlaintext());
    if (tg) return { ok: false, message: tg.index >= CAP_BODY ? "This text has a drop cap. Press Back to original text first." : "This box is part of columns. Press Back to original text first." };
    if(!s.keepSource)await stripBox(target as Placed & { el: TextEl });
    const m = await measureFor(range);
    const raw = stripOurs(range.readPlaintext()).trim();
    const hit = raw.match(new RegExp(NUM, "i"));
    if (!hit || hit.index === undefined) return { ok: false, message: "Couldn't find a number in that text." };
    const num = hit[0].trim();
    const label = (raw.slice(0, hit.index) + " " + raw.slice(hit.index + hit[0].length)).replace(/\s+/g, " ").replace(/^[\s:–—-]+/, "").trim();
    const dims = page.dimensions ?? { width: 1920, height: 1080 };
    const W = s.momentWidth||Math.max(target.rect.width, dims.width * 0.3);
    const fitN = fitHeadline(num, { ...m.spec, weight: 700 }, 0.9, { width: W, height: dims.height * 0.45 }, measurer(), { maxLines: 1 });
    const size = Math.floor(fitN.sizePx);
    const base = { fontRef: m.fmt.fontRef as FontRef | undefined, color: m.fmt.color };
    const n = helpers.elementStateBuilder.createTextElement({
      top: target.rect.top,
      left: target.rect.left,
      width: W,
      text: { regions: [{ text: num, formatting: clean({ ...base, fontSize: size, lineHeightEm: 0.9, fontWeight: "bold" }) }] },
    });
    const nEl = page.elements.insertAfter(target.el, n);
    if(!s.keepSource)page.elements.delete(target.el);
    if (label) {
      const l = helpers.elementStateBuilder.createTextElement({
        top: target.rect.top + size * 0.95,
        left: target.rect.left + size * 0.04,
        width: W,
        text: { regions: [{ text: label, formatting: clean({ ...base, fontSize: Math.max(16, Math.round(size * 0.16)), lineHeightEm: 1.25 }) }] },
      });
      page.elements.insertAfter(nEl, l);
    }
    return { ok: true, message: `Big number: ${num}.` };
  });
}

// ---------- STYLE SYNC ----------

export type Para = {
  range: DesignEditing.TextElement["text"];
  index: number;
  length: number;
  size: number;
  font?: string;
  chars: number;
  lineHeight?: number;
  letterSpacing?: number;
  caps: boolean;
  locked: boolean;
};

/** Paragraphs of every text box on a page. Our soft breaks don't end a paragraph. */
export async function pageParagraphs(page: Page): Promise<Para[]> {
  const paras: Para[] = [];
  for (const p of placedElements(page)) {
    if (p.el.type !== "text") continue;
    const locked = !!(page.locked || p.el.locked || p.parent?.locked);
    const range = p.el.text;
    const text = range.readPlaintext();
    const tg = decodeThreadTag(text);
    if (tg && tg.index >= CAP_INDEX) continue; // a drop cap letter is not a role
    // formatting at each character offset: find the run that holds it
    const regions = range.readTextRegions();
    const starts: number[] = [];
    let pos = 0;
    for (const r of regions) {
      starts.push(pos);
      pos += r.text.length;
    }
    // Paragraph offsets are monotone, so only traverse style runs once.
    let k = 0;
    const fmtAt = (i: number) => {
      while (k + 1 < starts.length && starts[k + 1] <= i) k++;
      return regions[k]?.formatting ?? {};
    };
    let parStart = 0;
    for (let i = 0; i <= text.length; i++) {
      const end = i === text.length;
      if (!end && text[i] !== "\n") continue;
      if (!end && text[i - 1] === ZWSP) continue; // our break, same paragraph
      const body = text.slice(parStart, i);
      const visibleAt = parStart + body.search(/[^\s\u200B-\u200D\u2060\u2063]/);
      if (visibleAt >= parStart && body.trim()) {
        const f = fmtAt(visibleAt);
        const words = stripOurs(body);
        if (f.fontSize)
          paras.push({
            range,
            index: parStart,
            length: Math.max(1, i - parStart),
            size: f.fontSize,
            font: await fontName(f.fontRef),
            chars: words.length,
            lineHeight: f.lineHeightEm,
            letterSpacing: f.letterSpacingEm,
            caps: /[A-Z]/.test(words) && words === words.toUpperCase(),
            locked,
          });
      }
      parStart = i + 1;
    }
  }
  return paras;
}

export type PageScope = "page" | "deck" | { pages: string };

/** Each operation owns one editing session. The callback receives the absolute deck index. */
export async function eachPage(
  scope: PageScope,
  fn: (page: Page, helpers: Helpers, index: number, total: number) => Promise<void>,
  save: boolean,
) {
  let locked = 0;
  if (scope === "page") {
    await openDesign({ type: "current_page" }, async (session) => {
      if (session.page.type !== "absolute") throw new Error("Open a fixed layout page.");
      if (save && session.page.locked) throw new Error("This page is locked.");
      await fn(session.page, session.helpers, 0, 1);
      if (save) await session.sync();
    });
  } else {
    await openDesign({ type: "all_pages" }, async (session) => {
      const refs = session.pageRefs.toArray();
      const numbers = pagesFor(scope === "deck" ? "all" : scope.pages, refs.length);
      for (const number of numbers) {
        const ref = refs[number - 1];
        if (ref.type !== "absolute") throw new Error("Unsupported page " + number + ". Narrow the range.");
        if (save && ref.locked) { locked++; continue; }
        const result = await session.helpers.openPage(ref, async (o) => {
          if (save && o.page.locked) { locked++; return; }
          await fn(o.page, o.helpers, number - 1, refs.length);
        });
        if (result.status !== "executed") throw new Error("Unable to open page " + number + ". Nothing synced.");
      }
      if (save && locked < numbers.length) await session.sync();
    });
  }
  return { locked };
}

export const sampleOf = (p: Para, i: number) => ({ key: String(i), fontSize: p.size, fontName: p.font, chars: p.chars });
const mostCommonOf = (xs: (number | undefined)[]) => {
  const m = new Map<number, number>();
  for (const x of xs) if (x !== undefined) m.set(Math.round(x * 1000) / 1000, (m.get(Math.round(x * 1000) / 1000) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
};

/** Read the deck's roles. Line height and tracking start from what's already there. */
export async function scanRoles(scope: PageScope): Promise<{ roles: RoleStyle[]; count: number }> {
  const paras: Para[] = [];
  await eachPage(scope, async (page) => void paras.push(...(await pageParagraphs(page))), false);
  const { roles, assign } = detectRoles(paras.map(sampleOf));
  for (const r of roles) {
    const mine = paras.filter((p, i) => assign.get(String(i)) === r.id && !p.caps);
    const lh = mostCommonOf(mine.map((p) => p.lineHeight));
    const ls = mostCommonOf(mine.map((p) => p.letterSpacing));
    if (lh) r.lineHeight = lh;
    if (ls !== undefined) r.letterSpacing = Math.round(ls * 1000);
  }
  return { roles, count: paras.length };
}

/**
 * Apply each role to every paragraph of that role. Roles are worked out across
 * the whole scope (not page by page), so "body" means the same size everywhere.
 * All-caps paragraphs keep their own tracking (caps need more air).
 */
export async function applyRoles(roles: RoleStyle[], scanned: RoleStyle[], scope: PageScope): Promise<Report> {
  // only what the user changed is written; nothing changed means nothing happens
  const changes = roles
    .map((r) => {
      const was = scanned.find((x) => x.id === r.id);
      const f: Partial<RichtextFormatting> = {};
      if (!was || r.fontSize !== was.fontSize) f.fontSize = Math.min(800, Math.max(1, r.fontSize));
      if (!was || Math.abs(r.lineHeight - was.lineHeight) > 1e-6) f.lineHeightEm = Math.min(2.5, Math.max(0.5, r.lineHeight));
      if (!was || r.letterSpacing !== was.letterSpacing) f.letterSpacingEm = r.letterSpacing / 1000;
      return { id: r.id, f };
    })
    .filter((c) => Object.keys(c.f).length > 0);
  if (changes.length === 0) return { ok: false, message: "Nothing changed yet. Change a size, line height or letter spacing, then press Apply." };
  // pass 1: the scope's role thresholds
  const all: Para[] = [];
  await eachPage(scope, async (page) => void all.push(...(await pageParagraphs(page))), false);
  const { assign } = detectRoles(all.map(sampleOf));
  const roleBySize = new Map<string, RoleId>();
  all.forEach((p, i) => roleBySize.set(`${Math.round(p.size * 10)}|${p.font ?? ""}`, assign.get(String(i)) as RoleId));
  // pass 2: format
  let changed = 0;
  let locked = 0;
  await eachPage(
    scope,
    async (page) => {
      for (const p of await pageParagraphs(page)) {
        const id = roleBySize.get(`${Math.round(p.size * 10)}|${p.font ?? ""}`);
        const change = changes.find((c) => c.id === id);
        if (!change) continue;
        if (p.locked) {
          locked++;
          continue;
        }
        const fmt: Partial<RichtextFormatting> = { ...change.f };
        // all-caps lines keep their own (usually wider) tracking, but never go tighter than a caps minimum
        if (p.caps && fmt.letterSpacingEm !== undefined) fmt.letterSpacingEm = Math.max(fmt.letterSpacingEm, p.letterSpacing ?? CAPS_TRACKING, CAPS_TRACKING);
        if (!Object.keys(fmt).length) continue;
        p.range.formatParagraph({ index: p.index, length: p.length }, fmt);
        changed++;
      }
    },
    true,
  );
  const notes = locked ? [`${locked} locked ${locked === 1 ? "paragraph was" : "paragraphs were"} left alone.`] : [];
  return { ok: true, message: `Styled ${changed} ${changed === 1 ? "paragraph" : "paragraphs"}. Press Re-flow if any text was wrapped.`, notes };
}

/** Capitals read best with a little extra tracking (InDesign habit: +50 to +100). */
const CAPS_TRACKING = 0.06;

// ---------- RULES ----------

export async function applyRules(
  on: Set<CleanupId>,
  names: string[],
  styles: StyleRule[],
  scope: PageScope,
  flow: FlowSettings = DEFAULT_FLOW,
): Promise<Report> {
  let edits = 0;
  let locked = 0;
  const ops = cleanupOps(on, names);
  const opsKeepLines = cleanupOps(new Set([...on].filter((c) => c !== "noOrphanWords")), names);
  const MARK = /[\u200B\u2060\u2063]/;
  const work = async (page: Page, helpers: Helpers) => {
    const list = placedElements(page);
    splitCopiedThreads(list);
    const reflow: (Placed & { el: TextEl })[] = [];
    const threads = new Set<number>();
    for (const p of list) {
      if (p.el.type !== "text") continue;
      if (p.el.locked || p.parent?.locked) {
        locked++;
        continue;
      }
      const tp = p as Placed & { el: TextEl };
      const range = tp.el.text;
      const before = range.readPlaintext();
      const tag = decodeThreadTag(before);
      const flowed = !tag && /\u200B(\u200B?)(\n|\u2028)|\u200B[\u00A0\u2007\u2009\u200A]+\u2060/.test(before);
      // flowed boxes go back to the author's text first, so rules see real lines and paragraphs
      if (flowed) await stripBox(tp);
      const n0 = edits;
      for (const op of tag ? opsKeepLines : ops) {
        const t = range.readPlaintext();
        const ms = [...t.matchAll(op.re)].filter((m) => m.index !== undefined && !MARK.test(m[0]));
        for (const m of ms.reverse()) {
          const to = op.to(m);
          if (to === m[0]) continue;
          range.replaceText({ index: m.index as number, length: m[0].length }, to);
          edits++;
        }
      }
      for (const rule of styles) {
        const t = range.readPlaintext();
        const found = findStyleRanges(t, rule).reverse();
        for (const f of found) {
          if (MARK.test(t.slice(f.start, f.end))) continue;
          range.formatText({ index: f.start, length: f.end - f.start }, rule.style);
          for (const [a, b] of (f.strip ?? []).sort((x, y) => y[0] - x[0])) range.replaceText({ index: a, length: b - a }, "");
          edits++;
        }
      }
      if (flowed) reflow.push(tp);
      else if (tag && edits > n0) {
        if (tag.index < CAP_BODY) threads.add(tag.threadId);
        else if (tag.index === CAP_BODY) reflow.push(tp);
      }
    }
    for (const tp of reflow) {
      const result = await flowOne(tp, placedElements(page), flow);
      if (!result.ok) throw new Error("Nothing synced. " + result.message);
    }
    for (const id of threads) {
      const result = await layoutThread(page, helpers, placedElements(page), id, undefined, flow);
      if (!result.ok) throw new Error("Nothing synced. " + result.message);
    }
  };
  await eachPage(scope, work, true);
  const notes = locked ? [`${locked} locked text ${locked === 1 ? "box was" : "boxes were"} left alone.`] : [];
  return { ok: true, message: edits ? `Made ${edits} ${edits === 1 ? "fix" : "fixes"}. Wrapped text was re-set.` : "Nothing to fix.", notes };
}

// ---------- GRADIENTS AND SHADE ----------

export function gradientDataUrl(spec: GradientSpec, w: number, h: number): string {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) throw new Error("Canvas not available");
  const px = renderGradient(spec, w, h);
  g.putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
  return c.toDataURL("image/png");
}

export async function uploadPng(dataUrl: string, w: number, h: number, name: string) {
  const img = await upload({
    type: "image",
    name,
    mimeType: "image/png",
    url: dataUrl,
    thumbnailUrl: dataUrl,
    aiDisclosure: "none",
    width: w,
    height: h,
  });
  await img.whenUploaded();
  return img.ref;
}

/** Add a gradient as the page's bottom layer (or on top, for overlays). */
export async function addGradient(spec: GradientSpec, where: "back" | "front"): Promise<Report> {
  let dims = { width: 1920, height: 1080 };
  await openDesign({ type: "current_page" }, async (session) => {
    if (session.page.type === "absolute" && session.page.dimensions) dims = session.page.dimensions;
  });
  const scale = Math.min(1, 1600 / Math.max(dims.width, dims.height));
  const w = Math.round(dims.width * scale);
  const h = Math.round(dims.height * scale);
  const ref = await uploadPng(gradientDataUrl(spec, w, h), w, h, "Gradient");
  return onCurrentPage(async (page, helpers) => {
    const st = helpers.elementStateBuilder.createRectElement({
      top: 0,
      left: 0,
      width: dims.width,
      height: dims.height,
      fill: { mediaContainer: { type: "image", imageRef: ref } },
    });
    const first = page.elements.toArray()[0];
    if (where === "back") page.elements.insertBefore(first, st);
    else page.elements.insertBefore(undefined, st);
    return { ok: true, message: where === "back" ? "Gradient added behind everything." : "Gradient added on top of everything. Send it backward to slide it under your text." };
  });
}

/** A soft shade behind the selected text so it reads on a busy photo. */
export async function addShade(plain: string, strengthOverride?: number): Promise<Report> {
  // read first (pixels), then draw, then insert
  let info:
    | { rect: { left: number; top: number; width: number; height: number }; color: string; light: boolean; busy: number; page: { width: number; height: number } }
    | undefined;
  await openDesign({ type: "current_page" }, async (session) => {
    if (session.page.type !== "absolute") return;
    const list = placedElements(session.page);
    const target = findTextByPlain(list, plain);
    if (!target) return;
    const fmt = baseFormat(target.el.text.readTextRegions());
    const [r, g, b] = hexToRgb(fmt.color ?? "#000000");
    const textLight = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5;
    let busy = 0.5;
    const under = list.find((p) => p.el !== target.el && p.el.type === "rect" && overlaps(p.rect, target.rect) && p.el.fill.mediaContainer.ref?.type === "image");
    if (under && under.el.type === "rect") {
      const media = under.el.fill.mediaContainer.ref;
      if (media && media.type === "image") {
        const px = await imagePixels(media.imageRef, 240);
        if (px) {
          const sx = px.w / under.rect.width;
          const sy = px.h / under.rect.height;
          const x0 = Math.max(0, Math.floor((target.rect.left - under.rect.left) * sx));
          const y0 = Math.max(0, Math.floor((target.rect.top - under.rect.top) * sy));
          const x1 = Math.min(px.w, Math.ceil((target.rect.left + target.rect.width - under.rect.left) * sx));
          const y1 = Math.min(px.h, Math.ceil((target.rect.top + target.rect.height - under.rect.top) * sy));
          if (x1 > x0 + 2 && y1 > y0 + 2) {
            const cw = x1 - x0;
            const sub = new Uint8ClampedArray(cw * (y1 - y0) * 4);
            for (let y = y0; y < y1; y++) sub.set(px.data.subarray((y * px.w + x0) * 4, (y * px.w + x1) * 4), (y - y0) * cw * 4);
            busy = busyness(sub, cw, y1 - y0).busy;
          }
        }
      }
    }
    info = {
      rect: target.rect,
      color: textLight ? "#000000" : "#FFFFFF",
      light: textLight,
      busy,
      page: session.page.dimensions ?? { width: 1920, height: 1080 },
    };
  });
  if (!info) return notFound;
  const { rect, page } = info;
  const cy = rect.top + rect.height / 2;
  const from = cy > page.height * 0.62 ? "bottom" : cy < page.height * 0.38 ? "top" : "center";
  const strength = strengthOverride ?? Math.min(0.85, 0.3 + info.busy * 0.55);
  const spec = scrimSpec({ color: info.color, strength, from });
  // shade area: text box grown, reaching the page edge on its side
  const padX = Math.max(rect.width * 0.35, 120);
  const padY = Math.max(rect.height * 0.6, 120);
  let area = { left: rect.left - padX, top: rect.top - padY, width: rect.width + padX * 2, height: rect.height + padY * 2 };
  if (from === "bottom") area = { left: 0, top: rect.top - padY * 1.5, width: page.width, height: page.height - (rect.top - padY * 1.5) };
  if (from === "top") area = { left: 0, top: 0, width: page.width, height: rect.top + rect.height + padY * 1.5 };
  const w = Math.max(16, Math.round(Math.min(1400, area.width) / 2));
  const h = Math.max(16, Math.round((w * area.height) / area.width));
  const ref = await uploadPng(gradientDataUrl(spec, w, h), w, h, "Text shade");
  return onCurrentPage(async (pg, helpers) => {
    const list = placedElements(pg);
    const target = findTextByPlain(list, plain);
    if (!target) return notFound;
    const st = helpers.elementStateBuilder.createRectElement({
      top: Math.round(area.top),
      left: Math.round(area.left),
      width: Math.round(area.width),
      height: Math.round(area.height),
      fill: { mediaContainer: { type: "image", imageRef: ref } },
    });
    pg.elements.insertBefore(target.parent ?? target.el, st);
    return { ok: true, message: `Shade added (${Math.round(strength * 100)}% — the photo looked ${info && info.busy > 0.55 ? "busy" : "calm"}).` };
  });
}

/** The colours already on this page (text and solid fills), darkest first, up to five. */
export async function pageColours(): Promise<string[]> {
  const seen = new Map<string, number>();
  const add = (c: unknown, weight: number) => {
    if (typeof c !== "string" || !/^#[0-9a-f]{6}$/i.test(c)) return;
    const k = c.toUpperCase();
    seen.set(k, (seen.get(k) ?? 0) + weight);
  };
  await openDesign({ type: "current_page" }, async (session) => {
    if (session.page.type !== "absolute") return;
    for (const p of placedElements(session.page)) {
      const el = p.el as unknown as {
        type: string;
        text?: DesignEditing.TextElement["text"];
        fill?: { colorContainer?: { ref?: { type?: string; color?: string } } };
        paths?: { forEach: (fn: (path: { fill?: { colorContainer?: { ref?: { color?: string } } } }) => void) => void };
      };
      if (el.type === "text" && el.text) for (const r of el.text.readTextRegions()) add(r.formatting?.color, r.text.length);
      if (el.type === "rect") add(el.fill?.colorContainer?.ref?.color, p.rect.width * p.rect.height / 1000);
      if (el.type === "shape") el.paths?.forEach((path) => add(path.fill?.colorContainer?.ref?.color, p.rect.width * p.rect.height / 1000));
    }
  });
  const lum = (h: string) => {
    const [r, g, b] = hexToRgb(h);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  return [...seen.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([c]) => c)
    .sort((a, b) => lum(a) - lum(b));
}

// ---------- MAKE TEXT STAND OUT (picture melts into colour) ----------

export type StandOutOptions = {
  side: "auto" | Dir;
  colour: "picture" | "page" | "custom";
  custom: string;
  custom2?: string;
  reach: number;
  softness: number;
  edges: number;
  protect: number;
  warp: number;
  grain: number;
  /** Also paint the page background in the same colour, so the picture sits in it seamlessly. */
  matchPage: boolean;
  offset?:number;
};

export const DEFAULT_STAND_OUT: StandOutOptions = {
  side: "auto",
  colour: "picture",
  custom: "#16121F",
  ...DEFAULT_FEATHER,
  matchPage: true,
};

type PicInfo = { el: DesignEditing.AbsoluteElement; rect: { left: number; top: number; width: number; height: number }; ref: ImageRef };

/**
 * The picture melts into a colour on the side where the text sits; faces and the
 * subject stay clear. With text selected we use the picture it sits on or next
 * to; with nothing selected, the biggest picture on the page.
 */
export async function standOut(plain: string, o: StandOutOptions): Promise<Report> {
  // 1. read: picture, text position, page colour
  let pic: Omit<PicInfo, "el"> | undefined;
  let textAt: { x: number; y: number } | undefined;
  let pageColour: string | undefined;
  let dims = { width: 1920, height: 1080 };
  let readErr: Report | undefined;
  await openDesign({ type: "current_page" }, async (session) => {
    if (session.page.type !== "absolute") return;
    const page = session.page;
    dims = page.dimensions ?? dims;
    pageColour = (page.background?.colorContainer.ref as { color?: string } | undefined)?.color;
    const list = placedElements(page);
    const pics = list.filter((p) => p.el.type === "rect" && p.el.fill.mediaContainer.ref?.type === "image");
    if (pics.length === 0) {
      readErr = { ok: false, message: "Add a picture to the page first, then press again." };
      return;
    }
    let chosen = pics.sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height)[0];
    const target = plain ? findTextByPlain(list, plain) : undefined;
    if (target) {
      const dist = (p: Placed) => {
        const cx = p.rect.left + p.rect.width / 2, cy = p.rect.top + p.rect.height / 2;
        const tx = target.rect.left + target.rect.width / 2, ty = target.rect.top + target.rect.height / 2;
        return (overlaps(p.rect, target.rect) ? 0 : 1) * 1e7 + Math.hypot(cx - tx, cy - ty) - p.rect.width * p.rect.height * 1e-4;
      };
      chosen = [...pics].sort((a, b) => dist(a) - dist(b))[0];
      textAt = {
        x: (target.rect.left + target.rect.width / 2 - chosen.rect.left) / chosen.rect.width,
        y: (target.rect.top + target.rect.height / 2 - chosen.rect.top) / chosen.rect.height,
      };
    }
    if (chosen.el.type !== "rect") return;
    const media = chosen.el.fill.mediaContainer.ref;
    if (!media || media.type !== "image") return;
    pic = { rect: chosen.rect, ref: media.imageRef };
  });
  if (readErr) return readErr;
  if (!pic) return { ok: false, message: "Couldn't read the picture." };
  const small = await imagePixels(pic.ref, 96);
  if (!small) return { ok: false, message: "Couldn't read the picture's pixels." };

  // 2. plan: subject, side, colour
  const sub = findSubject(small.data, small.w, small.h);
  const side: Dir = o.side === "auto" ? bestSide(sub, textAt) : o.side;
  const colour =
    o.colour === "custom" ? o.custom : o.colour === "page" && pageColour ? pageColour : edgeColour(small.data, small.w, small.h, side);
  const r = pic.rect;
  const melt: Partial<Record<Dir, boolean>> = {
    left: r.left > 2,
    top: r.top > 2,
    right: r.left + r.width < dims.width - 2,
    bottom: r.top + r.height < dims.height - 2,
  };
  const scale = Math.min(1, 1400 / Math.max(r.width, r.height));
  const w = Math.max(16, Math.round(r.width * scale));
  const h = Math.max(16, Math.round(r.height * scale));
  const px = renderFeather({ ...o, from: side, color: colour, color2: o.colour === "custom" ? o.custom2 : undefined, melt, seed: 11 }, w, h, sub);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) return { ok: false, message: "Canvas not available." };
  g.putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
  const ref = await uploadPng(c.toDataURL("image/png"), w, h, "Text stand-out fade");

  // 3. write: the fade right above the picture, page colour to match
  const placed = pic;
  return onCurrentPage(async (page, helpers) => {
    const list = placedElements(page);
    const again = list.find((p) => p.el.type === "rect" && p.el.fill.mediaContainer.ref?.type === "image" && (p.el.fill.mediaContainer.ref as { imageRef?: ImageRef }).imageRef === placed.ref && Math.abs(p.rect.left - placed.rect.left) < 1 && Math.abs(p.rect.top - placed.rect.top) < 1);
    if (!again) return { ok: false, message: "The picture moved while we worked. Press again." };
    const st = helpers.elementStateBuilder.createRectElement({
      top: again.rect.top,
      left: again.rect.left,
      width: again.rect.width,
      height: again.rect.height,
      fill: { mediaContainer: { type: "image", imageRef: ref } },
    });
    if (again.inGroup && again.parent) page.elements.insertAfter(again.parent, st);
    else page.elements.insertAfter(again.el, st);
    const notes: string[] = [];
    if (o.matchPage && page.background && o.colour !== "page") {
      page.background.colorContainer.set({ type: "solid", color: colour });
      notes.push("The page background now matches, so the picture melts into it.");
    }
    if (sub.confidence < 0.2) notes.push("Couldn't tell clearly who the subject is, so the fade stays near the edge. Use Reach to push it further.");
    const sideWord = { left: "left", right: "right", top: "top", bottom: "bottom" }[side];
    return { ok: true, message: `The picture now melts into ${colour} from the ${sideWord}. Put your text there.`, notes };
  });
}
