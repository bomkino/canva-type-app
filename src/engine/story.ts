import { readCopy, writeCopy, type CopyBox } from "./copyformat";

export type IdentifiedBox = CopyBox & { pageId: string; fingerprint: string };

// Omit the mutable slide position. A file can follow its original page through
// a reorder, but it cannot overwrite a page edited since the file was made.
export function pageProof(boxes: IdentifiedBox[]) {
  return JSON.stringify(boxes.map((b) => [b.pageId, b.label, b.n, b.text, b.fingerprint]));
}

async function digest(s: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(bytes).slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function keys(design: string, boxes: IdentifiedBox[]) {
  if (!design || design.startsWith("title:") || design === "untitled")
    throw new Error("Reopen this design to identify it safely.");
  const bySlide = new Map<number, IdentifiedBox[]>();
  for (const b of boxes) {
    if (!b.pageId) throw new Error("Missing page ID.");
    if (!bySlide.has(b.slide)) bySlide.set(b.slide, []);
    bySlide.get(b.slide)?.push(b);
  }
  return Promise.all(
    [...bySlide].map(async ([slide, list]) => ({
      slide,
      token: await digest(JSON.stringify([design, pageProof(list)])),
    })),
  );
}

export async function storyOut(design: string, boxes: IdentifiedBox[]) {
  const index = new Map((await keys(design, boxes)).map((x) => [x.slide, x.token]));
  return writeCopy(boxes).replace(
    /^=== Slide (\d+) ===$/gm,
    (_, n: string) => "=== Slide " + n + " [" + index.get(Number(n)) + "] ===",
  );
}

export async function storyIn(design: string, src: string, boxes: IdentifiedBox[]) {
  const live = await keys(design, boxes);
  const byToken = new Map(live.map((x) => [x.token, x.slide]));
  const seen = new Set<number>();
  const replaced = src.replace(/^===\s*Slide[^\n]*$/gim, (line) => {
    const m = line.trim().match(/^=== Slide \d+ \[([a-f0-9]{32})\] ===$/);
    const slide = m && byToken.get(m[1]);
    if (!slide || seen.has(slide) || live.length !== byToken.size)
      throw new Error("Missing, changed or duplicate slide. Get fresh copy and keep each slide header intact.");
    seen.add(slide);
    return "=== Slide " + slide + " ===";
  });
  const parsed = readCopy(replaced);
  if (!parsed.problems.length && new Set(parsed.boxes.map((b) => b.slide)).size !== seen.size)
    throw new Error("Empty slide. Include every labelled box or omit the entire slide.");
  return parsed;
}
