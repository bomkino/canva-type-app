import { keepPhrases } from "../engine/composition";
import { numbering, namedValues, type Numbering } from "../engine/details";
import { pagesFor } from "../engine/batch";
// Deck-wide tools: global colours, Deck Details, parent slides, index tabs,
// strict Copy In / story view, Text Scramble and the handover pack.
// Everything is deterministic: the same deck and settings give the same result.

import { getDesignMetadata, getDesignToken, openDesign, requestExport } from "@canva/design";
import type { DesignEditing, TextRegion } from "@canva/design";
import { measurer } from "../fonts/loader";
import { decodeHang, decodeThreadTag, stripOurs } from "../engine/markers";
import { classifySizes } from "../engine/roles";
import type { RoleId } from "../engine/roles";
import { hasTabRuns, layoutTabs, stripTabs, TAB_RE } from "../engine/tabs";
import type { Leader } from "../engine/tabs";
import type { Details } from "../engine/fields";
import { fieldEdits, fieldsPlain, unfill, keepPlaceholders } from "../engine/fields";
import { storyIn, storyOut, type IdentifiedBox } from "../engine/story";
import type { RoleLabel } from "../engine/copyformat";
import { labelOf, matchCopy, readCopy, writeCopy } from "../engine/copyformat";
import type { Palette } from "../engine/swatches";
import { normHex, switchProblems } from "../engine/swatches";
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
  type PageScope,
  eachPage,
  splitCopiedThreads,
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

function overPages(scope: PageScope, fn: (page: Page, helpers: Helpers, index: number, total: number) => Promise<void>) {
  return eachPage(scope, fn, true);
}

/** Every element including the insides of groups. `locked` is true inside a locked group too. */
function everyElement(page: Page, fn: (el: El, inGroup: boolean, locked: boolean) => void) {
  page.elements.forEach((el) => {
    if (el.type === "group") el.contents.forEach((c) => fn(c as unknown as El, true, isLocked(el) || isLocked(c)));
    else fn(el, false, isLocked(el));
  });
}
/** Canva asks for lowercase hex when a colour is written. */
const canvaHex = (c: string) => c.toLowerCase();
/** An outline that shows: its colour box, else nothing. */
const strokeCol = (el: unknown): Col | undefined => {
  const s = (el as { stroke?: { weight?: number; colorContainer?: Col } }).stroke;
  return s && (s.weight ?? 0) > 0 ? s.colorContainer : undefined;
};

// ---------- GLOBAL COLOURS ----------

export type FoundColour = { hex: string; count: number; where: Set<"text" | "fill" | "shape" | "page"> };

type Col = { ref?: { type?: string; color?: string }; set: (s: { type: "solid"; color: string }) => void };
type PathLike = { fill?: { colorContainer?: Col }; stroke?: { colorContainer?: Col } };

/** Find every colour in the deck (or page): text, filled boxes, shapes, page backgrounds. */
function colourCollector() {
  const found = new Map<string, FoundColour>();
  const add = (c: string | undefined, where: "text" | "fill" | "shape" | "page", n = 1) => {
    const h = normHex(c);
    if (!h) return;
    const f = found.get(h) ?? { hex: h, count: 0, where: new Set() };
    f.count += n;
    f.where.add(where);
    found.set(h, f);
  };
  const visit = (page: Page, includeText = true) => {
    add((page.background?.colorContainer.ref as { color?: string } | undefined)?.color, "page");
    everyElement(page, (el) => {
      if (includeText && el.type === "text")
        for (const r of el.text.readTextRegions()) add(r.formatting?.color, "text", r.text.length);
      if (el.type === "rect") {
        add((el.fill.colorContainer.ref as { color?: string } | undefined)?.color, "fill");
        add(strokeCol(el)?.ref?.color, "fill");
      }
      if (el.type === "shape")
        el.paths.forEach((p) => {
          const pl = p as unknown as PathLike;
          add(pl.fill?.colorContainer?.ref?.color, "shape");
          add(pl.stroke?.colorContainer?.ref?.color, "shape");
        });
    });
  };
  return { add, visit, result: () => [...found.values()].sort((a, b) => b.count - a.count) };
}
export async function scanColours(scope: PageScope): Promise<FoundColour[]> {
  const collector = colourCollector();
  await eachPage(scope, async (page) => collector.visit(page), false);
  return collector.result();
}

/** Replace colours exactly (same hex only) everywhere in scope. Pictures keep their colours. */
export async function replaceColours(map: Map<string, string>, scope: PageScope): Promise<Report> {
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
      c.set({ type: "solid", color: canvaHex(n) });
      changed++;
    }
  };
  const { locked } = await overPages(scope, async (page) => {
    swap(page.background?.colorContainer as unknown as Col);
    everyElement(page, (el, _g, elLocked) => {
      if (elLocked) {
        lockedEls++;
        return;
      }
      if (el.type === "text") {
        let at = 0;
        for (const r of el.text.readTextRegions()) {
          const n = to(r.formatting?.color);
          if (n && r.text.length) {
            el.text.formatText({ index: at, length: r.text.length }, { color: canvaHex(n) });
            changed++;
          }
          at += r.text.length;
        }
      }
      if (el.type === "rect") {
        swap(el.fill.colorContainer as unknown as Col);
        swap(strokeCol(el));
      }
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
  // colours are matched exactly, so a switch that makes two swatches the same colour can't be switched back
  const clash = switchProblems(p);
  if (clash.length) return { ok: false, message: "Nothing changed. Switching would merge colours, and switching back couldn't tell them apart. Give each swatch its own night and day colour, or press Look for colours again to drop swatches that share one.", notes: clash.slice(0, 8) };
  const r = await replaceColours(map, "deck");
  return { ...r, message: r.ok ? `Switched the deck to ${to}. ${r.message}` : r.message };
}

// ---------- DECK DETAILS ----------

export type DetailSettings = Numbering;
export const DEFAULT_DETAILS: DetailSettings = { values: {}, firstNumbered: 1, pad: true };

export function detailsFor(d:DetailSettings,index:number,total:number):Details {
  return numbering(d,total)[index];
}

async function prepareDetails(d:DetailSettings){
  const metadata=Array.from((await getDesignMetadata()).pageMetadata);
  const ids=metadata.map(p=>p.type==="absolute"?p.id:undefined);
  const labels=numbering(d,ids.length);
  const key=await designKey();
  const prior=loadFor<Record<string,{target:number;id:string}>>("refs",key,{});
  const {values,links}=namedValues(d.custom??"",ids,labels.map(l=>l.page),prior);
  if((Object.keys(links).length||Object.keys(prior).length)&&(key.startsWith("title:")||key==="untitled"||!saveFor("refs",key,links)))throw new Error("Page references need design identity and storage.");
  return (page:Page,n:number,total:number)=>{
    if(total!==ids.length||!labels[n]||(ids[n]&&ids[n]!==page.id))throw new Error("Page order changed. Retry.");
    return {...values,...labels[n]};
  };
}

function fillPage(page: Page, values: Details): { edits: number; locked: number } {
  let edits = 0;
  let locked = 0;
  everyElement(page, (el, _g, elLocked) => {
    if (el.type !== "text") return;
    const es = fieldEdits(el.text.readPlaintext(), values);
    if (!es.length) return;
    if (elLocked) {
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
  const prepared=await prepareDetails(d);
  const { locked } = await overPages("deck", async (page, h, i, total) => {
    const values=prepared(page,i,total);
    if(d.addNumbers&&values.page&&page.dimensions&&!placedElements(page).some(p=>p.el.type==="text"&&/\{page\}/i.test(unfill(p.el.text.readPlaintext())))){
      const {width,height}=page.dimensions;
      page.elements.insertBefore(undefined,h.elementStateBuilder.createTextElement({
        left:width*0.75,top:height*0.92,width:width*0.2,text:{regions:[{text:"{page}",formatting:{fontSize:Math.max(6,Math.round(height/45)),textAlign:"end"}}]}
      }));
    }
    const r = fillPage(page, values);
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
const ptag = (k: number,owner:string) => PMARK + owner + k.toString(2).padStart(8, "0").replace(/1/g, "\u200D").replace(/0/g, "\u200C") + PMARK;
export const PTAG_RE = /\u2061(?:([\u200C\u200D]{64})(\u200D)?)?([\u200C\u200D]{8})\u2061/;
const ptagOf = (t: string,owner:string) => {
  const m = t.match(PTAG_RE);
  return m && m[1]===owner ? parseInt(m[3].replace(/\u200D/g, "1").replace(/\u200C/g, "0"), 2) : undefined;
};
export const isParentCopy = (t: string) => PTAG_RE.test(t);

export function detachParent(plain:string):Promise<Report>{
  return onCurrentPage(async page=>{
    const target=findTextByPlain(placedElements(page),plain);
    if(!target)return notFound;
    if(target.el.locked||target.inGroup)return lockedNote;
    const range=target.el.text;
    const m=range.readPlaintext().match(PTAG_RE);
    if(!m||m.index===undefined)return {ok:false,message:"Select a parent text copy."};
    const text=m[1]?PMARK+m[1]+"\u200D"+m[3]+PMARK:"";
    range.replaceText({index:m.index,length:m[0].length},text);
    return {ok:true,message:"Detached this text from its parent."};
  });
}

export type ParentSettings = { parent: number; targets: string; onTop: boolean };
export const DEFAULT_PARENT: ParentSettings = { parent: 1, targets: "", onTop: false };
export type ParentRecord = { sigs: string[]; textPos: Record<string, [number, number]> };

/** "2-20, 22" → [2..20, 22]. Strict: anything else is an error. */
export function parsePages(s: string, total: number): number[] | string {
  try {return pagesFor(s,total);} catch(e){return (e as Error).message;}
}

function sigOf(el: El): string | undefined {
  if(el.type!=="rect"&&el.type!=="shape")return;
  const box=[el.type,el.left,el.top,el.width,el.height,el.rotation,el.transparency];
  if(el.type==="rect"){
    const m=el.fill.mediaContainer.ref;
    return JSON.stringify([...box,m?.type==="image"?[m.imageRef,!!m.flipX,!!m.flipY]:m?.type,el.fill.colorContainer.ref,strokeOpts(el)]);
  }
  if(el.type==="shape"){
    const v=el.viewBox;
    return JSON.stringify([...box,[v.left,v.top,v.width,v.height],el.paths.toArray().map(p=>[p.d,p.fill.colorContainer.ref,p.fill.mediaContainer.ref,strokeOpts(p)])]);
  }
  return undefined;
}

type Copyable = { make: (h: Helpers) => unknown; sig?: string; k: number; text: boolean; left: number; top: number };

/** A visible outline as builder options; "bad" when it has a colour we can't copy. */
function strokeOpts(el: unknown): { weight: number; colorContainer: { type: "solid"; color: string } } | "bad" | undefined {
  const st = (el as { stroke?: { weight?: number; colorContainer?: Col } }).stroke;
  if (!st || !((st.weight ?? 0) > 0)) return undefined;
  const c = st.colorContainer?.ref?.color;
  return c ? { weight: st.weight as number, colorContainer: { type: "solid", color: c } } : "bad";
}

/** Take a parent-copy tag out of text regions (a parent page can itself hold a copy from an earlier push). */
export function withoutParentTag<T extends { text: string }>(regions: T[]): T[] {
  const m = regions.map((r) => r.text).join("").match(PTAG_RE);
  if (!m || m.index === undefined) return regions;
  const from = m.index;
  const to = from + m[0].length;
  let pos = 0;
  const out: T[] = [];
  for (const r of regions) {
    const a = Math.max(0, from - pos);
    const z = Math.min(r.text.length, to - pos);
    const text = a < z ? r.text.slice(0, a) + r.text.slice(z) : r.text;
    pos += r.text.length;
    if (text) out.push({ ...r, text });
  }
  return out;
}

/**
 * What to do with a text copy found on a target page. Never a guess: with no
 * record of the last push we compare with where the parent has the item now,
 * and when even that is missing the copy is left alone.
 */
export function copyFate(at: [number, number], was: [number, number] | undefined, parentNow: [number, number] | undefined, locked: boolean): "replace" | "detached" | "locked" | "unknown" {
  if (locked) return "locked";
  const ref = was ?? parentNow;
  if (!ref) return "unknown";
  return Math.abs(ref[0] - at[0]) > 1 || Math.abs(ref[1] - at[1]) > 1 ? "detached" : "replace";
}

function copiesOf(page: Page, skipped: string[],owner:string): Copyable[] {
  const out: Copyable[] = [];
  let k = 0;
  page.elements.forEach((el) => {
    if(isLocked(el)||(el.type==="text"&&isParentCopy(el.text.readPlaintext()))){skipped.push("locked or inherited item");return;}
    const base = { top: el.top, left: el.left, rotation: (el as { rotation?: number }).rotation, transparency: (el as { transparency?: number }).transparency };
    const at = { left: el.left, top: el.top };
    if (el.type === "text") {
      const t = el.text.readPlaintext();
      if (decodeThreadTag(t)) {
        skipped.push("a drop cap or column box");
        return;
      }
      if (k > 255) {
        // the tag holds 8 bits; a copy we couldn't find again would pile up on every push
        skipped.push("text after the 255th item");
        return;
      }
      const kk = k++;
      const regions = withoutParentTag(el.text.readTextRegions().map((r) => ({ text: r.text, formatting: clean(r.formatting ?? {}) })));
      // tag the copy at its start so the next push can find it
      const withTag = [{ text: ptag(kk,owner), formatting: regions[0]?.formatting }, ...regions];
      out.push({ k: kk, text: true, ...at, make: (h) => h.elementStateBuilder.createTextElement({ ...base, width: el.width, text: { regions: withTag as TextRegion[] } } as never) });
      return;
    }
    if (el.type === "rect") {
      const media = el.fill.mediaContainer.ref as { type?: string; imageRef?: string; flipX?: boolean; flipY?: boolean } | undefined;
      const col = el.fill.colorContainer.ref as { type?: string; color?: string } | undefined;
      const stroke = strokeOpts(el);
      const fill: Record<string, unknown> = {};
      if (media?.type === "image" && media.imageRef) fill.mediaContainer = { type: "image", imageRef: media.imageRef, flipX: media.flipX, flipY: media.flipY };
      else if (!media && col?.color) fill.colorContainer = { type: "solid", color: col.color };
      else if (media || col || !stroke) {
        // (an empty box with an outline, a frame, is fine)
        skipped.push("a box with a video or unusual fill");
        return;
      }
      if (stroke === "bad") {
        skipped.push("a box with an unusual outline");
        return;
      }
      out.push({ k: k++, text: false, ...at, sig: sigOf(el), make: (h) => h.elementStateBuilder.createRectElement({ ...base, width: el.width, height: el.height, fill, ...(stroke ? { stroke } : {}) } as never) });
      return;
    }
    if (el.type === "shape") {
      const paths: unknown[] = [];
      let ok = true;
      el.paths.forEach((p) => {
        const pl = p as unknown as { d: string; fill?: { colorContainer?: Col; mediaContainer?: { ref?: unknown } } };
        const cref = pl.fill?.colorContainer?.ref;
        const stroke = strokeOpts(p);
        // a picture inside, a fill that isn't a plain colour, or nothing to draw at all
        if (pl.fill?.mediaContainer?.ref || (cref && !cref.color) || stroke === "bad" || (!cref?.color && !stroke)) ok = false;
        paths.push({ d: pl.d, ...(cref?.color ? { fill: { colorContainer: { type: "solid", color: cref.color } } } : {}), ...(stroke && stroke !== "bad" ? { stroke } : {}) });
      });
      if (!ok) {
        skipped.push("a shape with a picture or unusual fill");
        return;
      }
      const vb = el.viewBox;
      out.push({ k: k++, text: false, ...at, sig: sigOf(el), make: (h) => h.elementStateBuilder.createShapeElement({ ...base, width: el.width, height: el.height, viewBox: { top: vb.top, left: vb.left, width: vb.width, height: vb.height }, paths } as never) });
      return;
    }
    skipped.push(el.type === "group" ? "a group (ungroup it on the parent)" : `an element of type ${el.type}`);
  });
  return out;
}

/** The record after a push: pages pushed now are replaced, every other page keeps what it had. */
export function mergeParentRecord(last: ParentRecord, pushed: number[], now: ParentRecord): ParentRecord {
  const textPos: Record<string, [number, number]> = {};
  const done = new Set(pushed.map(String));
  for (const [key, v] of Object.entries(last.textPos ?? {})) if (!done.has(key.split("|")[0])) textPos[key] = v;
  Object.assign(textPos, now.textPos);
  // older looks stay known (pages not pushed this time still hold those copies), newest first, bounded
  return { sigs: [...new Set([...now.sigs, ...(last.sigs ?? [])])].slice(0, 600), textPos };
}

/**
 * Copy the parent page's items to the target pages. The copies from the last
 * push are replaced; a text copy that was moved by hand counts as detached and
 * is left alone (and listed), on this push and every later one. Boxes and
 * shapes are found by their exact place and look, so one changed by hand is
 * left alone too.
 */
export async function pushParent(ps: ParentSettings, details: DetailSettings | undefined): Promise<Report> {
  const key = await designKey();
  // the record says which boxes are copies; a key shared by two decks with one title could delete the wrong box
  if (key.startsWith("title:") || key === "untitled") return { ok: false, message: "Canva didn't tell the app which design this is, so Push is off for now (it could mix up two decks with the same name). Reopen the app and try again." };
  const prepared=details?await prepareDetails(details):undefined;
  let recordKey="";
  type Records=Record<string,ParentRecord>;
  let records:Records={};
  let owner="";
  const skipped: string[] = [];
  const detached: string[] = [];
  const lockedCopies: string[] = [];
  const unknown: string[] = [];
  const pushedPages: number[] = [];
  let error: string | undefined;
  let count = 0;

  await openDesign({ type: "all_pages" }, async (s) => {
    const refs = s.pageRefs.toArray();
    const targets = parsePages(ps.targets, refs.length);
    if (typeof targets === "string") {
      error = targets;
      return;
    }
    if (!Number.isInteger(ps.parent) || ps.parent < 1 || ps.parent > refs.length) {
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
      recordKey=key+"-"+o.page.id;
      const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(recordKey)));
      owner=Array.from(bytes.slice(0,8),b=>b.toString(2).padStart(8,"0")).join("").replace(/1/g,"\u200D").replace(/0/g,"\u200C");
      records=loadFor<Records>("parents-2",recordKey,{});
      items = copiesOf(o.page, skipped,owner);
    });
    if (items.length === 0) {
      error = "The parent page has nothing to push.";
      return;
    }
    count = items.length;
    for (const t of targets) {
      if (t === ps.parent) continue;
      const ref = refs[t - 1];
      if (ref.type !== "absolute" || ref.locked) {
        skipped.push(ref.type !== "absolute" ? `page ${t} (not a page we can edit)` : `page ${t} (locked)`);
        continue;
      }
      await s.helpers.openPage(ref, async (o) => {
        if (o.page.type !== "absolute") return;
        const page = o.page;
        const last=records[page.id]??{sigs:[],textPos:{}};
        const now:ParentRecord={sigs:[],textPos:{}};
        const keepK = new Set<number>();
        const seenK=new Set<number>();
        const media=new Map<string,El[]>();
        for(const el of page.elements.toArray()){
          const sig=sigOf(el);
          if(sig)media.set(sig,[...(media.get(sig)??[]),el]);
        }
        const replacedK = new Set<number>();
        const doomed: El[] = [];
        page.elements.forEach((el) => {
          if (el.type === "text") {
            const plain=el.text.readPlaintext();
            const tag=plain.match(PTAG_RE);
            if(tag&&!tag[1])throw new Error("Legacy parent copy on page "+t+". Remove the old link first.");
            const k = ptagOf(plain,owner);
            if(k===undefined)return;
            if(seenK.has(k))throw new Error("Duplicate parent link on page "+t+". Resolve copies first.");
            seenK.add(k);
            if(tag?.[2]){keepK.add(k);detached.push("page "+t);return;}
            const was=last.textPos?.[k];
            const fate=copyFate([el.left,el.top],was,undefined,isLocked(el));
            if (fate === "replace") {
              replacedK.add(k);
              doomed.push(el);
              return;
            }
            keepK.add(k);
            // a kept copy keeps its old record, so it still counts as moved on the next push
            if (was) now.textPos[k] = was;
            (fate === "locked" ? lockedCopies : fate === "detached" ? detached : unknown).push(`page ${t}`);
            return;
          }
          const sg = sigOf(el);
          if(sg&&last.sigs.includes(sg)){
            if(media.get(sg)?.length!==1||isLocked(el))throw new Error("Locked or ambiguous graphic on page "+t+". Exclude that page.");
            doomed.push(el);
          }
        });
        for(const it of items)if(it.sig){
          if((media.has(it.sig)&&!last.sigs.includes(it.sig))||now.sigs.includes(it.sig))throw new Error("Conflicting graphic on page "+t+". Exclude that page.");
          now.sigs.push(it.sig);
        }
        records[page.id]=now;
        for (const el of doomed) page.elements.delete(el);
        const list = items.filter((it) => !(it.text && keepK.has(it.k) && !replacedK.has(it.k)));
        if (ps.onTop) for (const it of list) page.elements.insertBefore(undefined, it.make(o.helpers) as never);
        else for (const it of [...list].reverse()) page.elements.insertAfter(undefined, it.make(o.helpers) as never);
        // remember where the new text copies sit, to spot hand-moved ones next time
        for (const it of list) if (it.text) now.textPos[it.k] = [it.left, it.top];
        if (prepared) fillPage(page, prepared(page, t-1,refs.length));
        pushedPages.push(t);
      });
    }
    if (!error && pushedPages.length) await s.sync();
  });
  if (error) return { ok: false, message: error };
  const pages = (xs: string[]) => [...new Set(xs)].join(", ");
  const notes: string[] = [];
  if (detached.length) notes.push(`Moved by hand, so left alone: ${pages(detached)}.`);
  if (lockedCopies.length) notes.push(`Locked copies left alone: ${pages(lockedCopies)}.`);
  if (unknown.length) notes.push(`Copies we couldn't place (no record of the last push here, and the parent no longer has that text) left alone: ${pages(unknown)}. Delete them by hand if they're old.`);
  if (skipped.length) notes.push(`Not copied: ${pages(skipped)}.`);
  if (pushedPages.length === 0) return { ok: false, message: "Nothing was pushed: none of those pages can be changed.", notes };
  if (!saveFor("parents-2",recordKey,records)) notes.push("Couldn't save the record of this push in this browser. The next push may not find these boxes and shapes: check for doubles.");
  return { ok: true, message: `Pushed ${count} parent ${count === 1 ? "item" : "items"} to ${pushedPages.length} ${pushedPages.length === 1 ? "page" : "pages"}.`, notes };
}

// ---------- INDEX (tabs and dot leaders) ----------

export function setTabs(plain: string, leader: Leader, kind: "index" | "table",decimal?:"."|","): Promise<Report> {
  return onCurrentPage(async (page) => {
    const list = placedElements(page);
    const target = findTextByPlain(list, plain);
    if (!target) return notFound;
    if (isLocked(target.el)) return lockedNote;
    if (target.parent && isLocked(target.parent)) return lockedNote;
    const range = target.el.text;
    // our earlier runs go back to plain tabs, keeping formatting
    const t0 = range.readPlaintext();
    if (decodeThreadTag(t0)) return { ok: false, message: "This box is part of columns or a drop cap. Press Back to original text first." };
    const back = [...t0.matchAll(TAB_RE)].filter((m) => m.index !== undefined).reverse();
    for (const m of back) range.replaceText({ index: m.index as number, length: m[0].length }, "\t");
    const text = range.readPlaintext();
    if (!text.includes("\t")) return { ok: false, message: "Put a tab between the parts of each line (title, Tab, page number), then press again." };
    if (FLOWED.test(text)) return { ok: false, message: "This box was flowed. Press Back to original text first." };
    const m = await measureFor(range);
    const per = await paragraphSpecs(range, m);
    const res = layoutTabs({ text, width: target.rect.width, font: m.spec, rowFonts: per.fonts, leader, kind,decimal }, measurer());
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
export async function placeTable(csv: string, leader: Leader,decimal?:"."|","): Promise<Report> {
  const body = csvToTabs(csv);
  if (!body.trim()) return { ok: false, message: "Paste a table first (from a spreadsheet, or CSV)." };
  if (!body.includes("\t")) return { ok: false, message: "That has one column, so there is nothing to line up. Paste rows with commas, semicolons or tabs between the cells." };
  return onCurrentPage(async (page, helpers) => {
    const dims=page.dimensions??{width:1920,height:1080};
    const st=helpers.elementStateBuilder.createTextElement({
      top:Math.round(dims.height*0.2),left:Math.round(dims.width*0.08),width:Math.round(dims.width*0.84),
      text:{regions:[{text:body,formatting:{fontSize:Math.round(dims.height/36),lineHeightEm:1.5}}]},
    });
    const el=page.elements.insertBefore(undefined,st);
    const measured=await measureFor(el.text);
    const laid=layoutTabs({text:body,width:el.width,font:measured.spec,leader,kind:"table",decimal},measurer());
    if(laid.warnings.length)return {ok:false,message:laid.warnings[0]};
    el.text.replaceText({index:0,length:body.length},laid.text);
    return {ok:true,message:"Placed and aligned the table.",notes:measured.exact?[]:["Font measurement is approximate."]};
  });
}

// ---------- COPY IN / STORY VIEW ----------

const LABEL_OF: Record<RoleId, RoleLabel> = { display: "DISPLAY", title: "TITLE", heading: "HEADING", body: "BODY", small: "SMALL" };

type DeckBox = IdentifiedBox & { locked: boolean; fields: boolean; flowed: boolean; tabs: boolean; spacerSize?: number };

/** The author's words of a box: our marks, spacers and leader runs taken out; field values kept. */
// the author's own joiners (emoji, Persian, Indic) stay; only our marks go
const wordsOf = (t: string) =>
  fieldsPlain(stripTabs(stripOurs(t)))
    .replace(new RegExp(PTAG_RE.source, "g"), "")
    .replace(/\u200B\u2060/g, "")
    .replace(/\u2063\u2063\n?/g, "")
    .replace(/[\u2060-\u2064]/g, "")
    .replace(/\n+$/, "");

// Only plain records leave an openPage callback. Keep the live target
// separately for the duration of a checked write.
type StoryRow = Omit<DeckBox, "label" | "n"> & { size: number; left: number; top: number };
type LiveRow = { row: StoryRow; p: Placed & { el: TextEl } };
function inventory() {
  return {
    colours: colourCollector(),
    pictures: 0,
    pages: 0,
    fonts: new Map<NonNullable<TextRegion["formatting"]>["fontRef"], number>(),
  };
}
function readStoryPage(page: Page, slide: number, locked: boolean, report?: ReturnType<typeof inventory>) {
  const rows: LiveRow[] = [];
  const read = (el: TextEl) => {
    const regions = el.text.readTextRegions();
    if (report)
      for (const r of regions) {
        const ref = r.formatting?.fontRef;
        if (ref) report.fonts.set(ref, (report.fonts.get(ref) ?? 0) + r.text.length);
        report.colours.add(r.formatting?.color, "text", r.text.length);
      }
    return regions;
  };
  if (report) report.colours.visit(page, false);
  for (const p of placedElements(page)) {
    if (report && p.el.type === "rect" && p.el.fill.mediaContainer.ref?.type === "image") report.pictures++;
    if (p.el.type !== "text") continue;
    const raw = p.el.text.readPlaintext();
    const text = decodeThreadTag(raw) || isParentCopy(raw) ? "" : wordsOf(raw);
    if (!text.trim()) {
      if (report) read(p.el);
      continue;
    }
    const sp = read(p.el);
    const size = sp.find((r) => r.text.replace(/[\s\u200B-\u2064]/g, ""))?.formatting?.fontSize ?? 0;
    let spacerSize: number | undefined;
    for (const r of sp) if (r.text.includes(SPACER)) spacerSize = r.formatting?.fontSize;
    rows.push({
      p: p as LiveRow["p"],
      row: {
        slide,
        pageId: page.id,
        size,
        left: p.rect.left,
        top: p.rect.top,
        fingerprint: report ? "" : JSON.stringify([p.rect, p.el.rotation, sp]),
        text,
        locked: locked || page.locked || isLocked(p.el) || (!!p.parent && isLocked(p.parent)),
        fields: /\u2064/.test(raw),
        flowed: FLOWED.test(raw) || decodeHang(raw, 1) > 0,
        tabs: hasTabRuns(raw),
        spacerSize,
      },
    });
  }
  return rows;
}
const readingOrder = (a: StoryRow, b: StoryRow) => (Math.abs(a.top - b.top) > 12 ? a.top - b.top : a.left - b.left);

// Role assignment depends only on size and character count. No font names
// or second SDK pass needed. Preserve sample order for tied character counts.
async function collectDeck(report?: ReturnType<typeof inventory>): Promise<DeckBox[]> {
  const pages: StoryRow[][] = [];
  await openDesign({ type: "all_pages" }, async (session) => {
    const refs = session.pageRefs.toArray();
    if (report) report.pages = refs.length;
    for (const [i, ref] of refs.entries()) {
      if (ref.type !== "absolute") continue;
      const result = await session.helpers.openPage(ref, async ({ page }) => {
        pages.push(readStoryPage(page, i + 1, ref.locked, report).map((item) => item.row));
      });
      if (result.status !== "executed") throw new Error("Could not read slide " + (i + 1) + ". Try again.");
    }
  });
  const byChars = new Map<number, number>();
  for (const page of pages)
    for (const row of page) {
      const size = Math.round(row.size);
      byChars.set(size, (byChars.get(size) ?? 0) + row.text.length);
    }
  const roleOf = classifySizes(byChars);
  return pages.flatMap((group) => {
    const counts = new Map<RoleLabel, number>();
    return group.sort(readingOrder).map((r) => {
      const label = LABEL_OF[roleOf(r.size)];
      const n = (counts.get(label) ?? 0) + 1;
      counts.set(label, n);
      return { ...r, label, n };
    });
  });
}

// Reopen every included slide, even if only one of them has edits. Compare
// positions, styles, text and page identity before allowing the single sync.
async function writeCheckedCopy(
  deck: DeckBox[],
  slides: Set<number>,
  edit: (boxes: (DeckBox & { el: TextEl; p: LiveRow["p"] })[], page: Page) => Promise<void>,
  complete: () => boolean,
) {
  const before = new Map<number, DeckBox[]>();
  for (const b of deck) {
    if (!slides.has(b.slide)) continue;
    const group = before.get(b.slide);
    if (group) group.push(b);
    else before.set(b.slide, [b]);
  }
  let saved = false;
  await openDesign({ type: "all_pages" }, async (session) => {
    const refs = session.pageRefs.toArray();
    for (const [slide, original] of before) {
      const ref = refs[slide - 1];
      if (!ref || ref.type !== "absolute") return;
      let matched = false;
      const result = await session.helpers.openPage(ref, async ({ page }) => {
        if (page.id !== original[0].pageId) return;
        const live = readStoryPage(page, slide, ref.locked).sort((a, b) => readingOrder(a.row, b.row));
        if (original.length !== live.length) return;
        // Page ID and count were checked above. Compare the original
        // strings directly instead of re-encoding all rich text as JSON.
        if (live.some(({ row }, i) => row.text !== original[i].text || row.fingerprint !== original[i].fingerprint))
          return;
        const boxes = live.map(({ row, p }, i) => ({
          ...row,
          label: original[i].label,
          n: original[i].n,
          el: p.el,
          p,
        }));
        matched = true;
        await edit(boxes, page);
      });
      if (!matched || result.status !== "executed") return;
    }
    if (complete() && before.size === slides.size) {
      await session.sync();
      saved = true;
    }
  });
  return saved;
}

/** Story view: all the deck's words in the strict format. */
export async function exportCopy(): Promise<{ text: string; boxes: number }> {
  const boxes = await collectDeck();
  return { text: await storyOut(await designKey(),boxes), boxes: boxes.length };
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
  const deck = await collectDeck();
  const { boxes: file, problems } = await storyIn(await designKey(),src,deck);
  if (problems.length) return { ok: false, message: `Nothing changed. ${problems.length} ${problems.length === 1 ? "line needs" : "lines need"} fixing.`, notes: problems.slice(0, 12).map((p) => `Line ${p.line}: ${p.message}`) };
  if (file.length === 0) return { ok: false, message: "The copy is empty." };
  // pass 1: check against the deck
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
  const want = new Map(m.changes.map((c) => [`${c.box.slide}|${c.box.label}|${c.box.n}`, { text: c.text, from: c.box.text }]));
  let done = 0;
  let stale = false;
  const relineup: number[] = [];
  const unflowed: number[] = [];
  const saved=await writeCheckedCopy(deck,new Set(file.map(b=>b.slide)),async (boxes,page)=>{
    for (const b of boxes) {
      const w = want.get(`${b.slide}|${b.label}|${b.n}`);
      if (w === undefined) continue;
      // the box must be the one that was checked: same words, still free to change
      if (b.text !== w.from || b.locked || b.fields) {
        stale = true;
        return;
      }
      const next = w.text;
      const p = b.p;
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
      if (b.flowed && !(await flowOne(p, placedElements(page), flow)).ok) unflowed.push(b.slide);
      done++;
    }
  }, () => !stale && done === want.size);
  if (!saved) return { ok: false, message: "Nothing changed. The deck changed while Copy In was checking it. Press Get the deck's copy and try again." };
  const slides = (xs: number[]) => `${new Set(xs).size === 1 ? "slide" : "slides"} ${[...new Set(xs)].join(", ")}`;
  const notes = [relineup.length ? `Press Line up index again on ${slides(relineup)}.` : "", unflowed.length ? `The new words couldn't be wrapped again on ${slides(unflowed)}. Press Re-flow there.` : ""].filter(Boolean);
  return { ok: true, message: `Copy In: changed ${done} ${done === 1 ? "box" : "boxes"}. Everything else was already the same.`, notes };
}

// ---------- TEXT SCRAMBLE ----------

export type ScrambleSettings = { seed: string; keep: string; numbers: boolean; phrases?:string };
const DEFAULT_SEED = "scramble";

/**
 * Swap the words for invented words of the same shape, keeping every style.
 * Run it on a copy of the deck: the original words are not kept.
 */
export async function scrambleDeck(scope: PageScope, o: ScrambleSettings, flow: FlowSettings = DEFAULT_FLOW): Promise<Report> {
  const keep = o.keep.trim() ? createWordMatcher(o.keep.split(/[\n,]/).map((x) => x.trim()).filter(Boolean)) : undefined;
  // no seed typed still means a fixed seed: the same deck and settings always give the same words
  const scr = createScrambler({ seed: o.seed.trim() || DEFAULT_SEED, scrambleNumbers: o.numbers });
  let boxes = 0;
  let locked = 0;
  let tabbed = 0;
  const r = await overPages(scope, async (page, helpers) => {
    splitCopiedThreads(placedElements(page));
    const reflow: (Placed & { el: TextEl })[] = [];
    const threads = new Set<number>();
    for (const p of placedElements(page)) {
      if (p.el.type !== "text") continue;
      if (isLocked(p.el) || (p.parent && isLocked(p.parent))) {
        locked++;
        continue;
      }
      const range = p.el.text;
      const src = range.readPlaintext();
      // {title}, {page} and the rest stay as typed, so Deck Details still finds them
      const out = keepPhrases(src,keepPlaceholders(src, scr.scramble(src, keep ? (tok) => !keep(tok) : undefined)),o.phrases??"");
      if (out === src) continue;
      if (hasTabRuns(src)) tabbed++;
      const runs = buildReplacementRuns(src, out);
      for (const run of [...runs].reverse()) range.replaceText({ index: run.start, length: run.end - run.start }, run.replacement);
      boxes++;
      const tag = decodeThreadTag(src);
      if (tag && tag.index < CAP_BODY) threads.add(tag.threadId);
      else if (FLOWED.test(src) && !(tag && tag.index >= CAP_INDEX)) reflow.push(p as Placed & { el: TextEl });
    }
    // word widths changed: set wrapped text and columns again
    for (const p of reflow) {
      const result = await flowOne(p, placedElements(page), flow);
      if (!result.ok) throw new Error("Nothing synced. " + result.message);
    }
    for (const id of threads) {
      const result = await layoutThread(page, helpers, placedElements(page), id, undefined, flow);
      if (!result.ok) throw new Error("Nothing synced. " + result.message);
    }
  });
  const notes = [locked ? `${locked} locked text ${locked === 1 ? "box was" : "boxes were"} left alone.` : "", tabbed ? `${tabbed} lined-up ${tabbed === 1 ? "index or table has" : "indexes or tables have"} new word widths. Press Line up again on ${tabbed === 1 ? "it" : "them"}.` : "", r.locked ? `${r.locked} locked ${r.locked === 1 ? "page" : "pages"} skipped.` : "", "Scrambled copy is a disguise for drafts, not redaction: check names in pictures, notes and file names before sharing."].filter(Boolean);
  return { ok: true, message: `Scrambled ${boxes} text ${boxes === 1 ? "box" : "boxes"}. One Undo puts it back.`, notes };
}

// ---------- HANDOVER PACK ----------

export type Snapshot = { at: string; copy: string };

/** A plain-text handover sheet: fonts, colours, slides, and what changed since the last send. */
export async function handoverNotes(palette: Palette | undefined, last: Snapshot | undefined): Promise<{ text: string; copy: string }> {
  const fonts = new Map<string, number>();
  const report = inventory();
  const boxes = await collectDeck(report);
  const story = writeCopy(boxes);
  const { pages, pictures } = report;
  const colours = report.colours.result();
  for (const [ref, characters] of report.fonts) {
    const name = await fontName(ref);
    if (name) fonts.set(name, (fonts.get(name) ?? 0) + characters);
  }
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
    const after = new Map(boxes.map((b) => [`${b.slide}|${labelOf(b)}`, b.text]));
    const changed: string[] = [];
    for (const [k, v] of after) if (!before.has(k)) changed.push(`- Slide ${k.split("|")[0]} ${k.split("|")[1]}: new`);
    else if (before.get(k) !== v) changed.push(`- Slide ${k.split("|")[0]} ${k.split("|")[1]}: changed`);
    for (const k of before.keys()) if (!after.has(k)) changed.push(`- Slide ${k.split("|")[0]} ${k.split("|")[1]}: removed`);
    lines.push(`(compared with the send of ${last.at})`, ...(changed.length ? changed : ["- No copy changes."]));
  }
  lines.push("", "COPY", story);
  return { text: lines.join("\n"), copy: story };
}

/** Ask Canva to export the deck (PDF and PowerPoint); returns download links. */
export async function exportDeck(): Promise<{ ok: boolean; urls: string[]; message: string }> {
  const r = await requestExport({ acceptedFileTypes: ["pdf_standard", "pptx"] });
  if (r.status !== "completed") return { ok: false, urls: [], message: "Export cancelled." };
  return { ok: true, urls: r.exportBlobs.map((b) => b.url), message: `Exported ${r.exportBlobs.length} ${r.exportBlobs.length === 1 ? "file" : "files"}.` };
}

