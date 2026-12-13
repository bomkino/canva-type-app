// Strict Copy In and story view. One plain-text format, in both directions:
//
//   === Slide 04 ===
//   TITLE: Katie
//   BODY: First paragraph
//     second paragraph (two spaces = a new paragraph in the same box)
//   BODY 2: Text of the second body box on the slide
//
// Labels are the Style Sync roles (DISPLAY, TITLE, HEADING, BODY, SMALL),
// numbered in reading order when a slide has more than one. Copy In never
// guesses: any unknown label, missing box or extra box stops the run and
// says which line, and nothing changes.

export const ROLE_LABELS = ["DISPLAY", "TITLE", "HEADING", "BODY", "SMALL"] as const;
export type RoleLabel = (typeof ROLE_LABELS)[number];

export type CopyBox = { slide: number; label: RoleLabel; n: number; text: string };

const key = (b: { slide: number; label: string; n: number }) => `${b.slide}|${b.label}|${b.n}`;
export const labelOf = (b: { label: RoleLabel; n: number }) => (b.n > 1 ? `${b.label} ${b.n}` : b.label);

function groupSlides(boxes: CopyBox[]) {
  const bySlide = new Map<number, CopyBox[]>();
  for (const b of boxes) {
    const group = bySlide.get(b.slide);
    if (group) group.push(b);
    else bySlide.set(b.slide, [b]);
  }
  return bySlide;
}

/** Story view: every box's words in the strict format. */
export function writeCopy(boxes: CopyBox[]): string {
  const bySlide = groupSlides(boxes);
  const out: string[] = [];
  for (const slide of [...bySlide.keys()].sort((a, b) => a - b)) {
    if (out.length) out.push("");
    out.push(`=== Slide ${String(slide).padStart(2, "0")} ===`);
    for (const b of bySlide.get(slide) ?? []) {
      const [first, ...rest] = b.text.split("\n");
      out.push(`${labelOf(b)}: ${first}`);
      for (const r of rest) out.push(`  ${r}`);
    }
  }
  return out.join("\n") + "\n";
}

export type CopyProblem = { line: number; message: string };

/** Read the strict format. Returns problems instead of guessing. */
export function readCopy(src: string): { boxes: CopyBox[]; problems: CopyProblem[] } {
  const boxes: CopyBox[] = [];
  const problems: CopyProblem[] = [];
  let slide: number | undefined;
  let cur: CopyBox | undefined;
  // blank lines inside a box (an empty paragraph) survive editors that trim "  " to ""
  let last: CopyBox | undefined;
  let blanks = 0;
  const seen = new Set<string>();
  src.replace(/\r\n?/g, "\n").split("\n").forEach((line, i) => {
    const ln = i + 1;
    const head = line.match(/^===\s*Slide\s+(\d{1,6})\s*===\s*$/i);
    if (head) {
      slide = Number(head[1]);
      cur = undefined;
      last = undefined;
      blanks = 0;
      return;
    }
    if (line.startsWith("  ") && line.trim() !== "" && (cur || (last && blanks > 0))) {
      if (!cur && last) {
        cur = last;
        cur.text += "\n".repeat(blanks);
      }
      blanks = 0;
      (cur as CopyBox).text += "\n" + line.slice(2);
      return;
    }
    if (line.trim() === "") {
      if (cur) last = cur;
      if (cur && line.startsWith("  ")) {
        cur.text += "\n" + line.slice(2);
        return;
      }
      cur = undefined;
      if (last) blanks++;
      return;
    }
    blanks = 0;
    last = undefined;
    if (line.startsWith("  ")) {
      problems.push({ line: ln, message: "An indented line must follow a labelled line." });
      return;
    }
    const lab = line.match(/^([A-Z]+)(?:\s+(\d{1,6}))?:\s?(.*)$/);
    if (!lab) {
      problems.push({ line: ln, message: `Expected "LABEL: text", found "${line.slice(0, 30)}".` });
      return;
    }
    if (slide === undefined) {
      problems.push({ line: ln, message: "Put a slide line (=== Slide 04 ===) before the first label." });
      return;
    }
    if (!(ROLE_LABELS as readonly string[]).includes(lab[1])) {
      problems.push({ line: ln, message: `Unknown label ${lab[1]}. Use ${ROLE_LABELS.join(", ")}.` });
      return;
    }
    const b: CopyBox = { slide, label: lab[1] as RoleLabel, n: lab[2] ? Number(lab[2]) : 1, text: lab[3] ?? "" };
    if (seen.has(key(b))) {
      problems.push({ line: ln, message: `Slide ${slide} has ${labelOf(b)} twice.` });
      return;
    }
    seen.add(key(b));
    boxes.push(b);
    cur = b;
  });
  return { boxes, problems };
}

/**
 * Match the file to the deck, slide by slide. Slides not in the file are left
 * alone; on a slide that is in the file, every box must be named exactly once.
 */
export function matchCopy(
  file: CopyBox[],
  deck: CopyBox[],
): { changes: { box: CopyBox; text: string }[]; problems: string[] } {
  const problems: string[] = [];
  const changes: { box: CopyBox; text: string }[] = [];
  // The parser has already rejected duplicate keys. Most full exports stay
  // in order. Check every identity before using this allocation-light path.
  if (
    file.length === deck.length &&
    file.every((b, i) => {
      const d = deck[i];
      return d.slide === b.slide && d.label === b.label && d.n === b.n;
    })
  ) {
    for (let i = 0; i < file.length; i++) {
      if (deck[i].text !== file[i].text) changes.push({ box: deck[i], text: file[i].text });
    }
    return { changes, problems };
  }
  const slides = new Set(file.map((b) => b.slide));
  const bySlide = groupSlides(deck);
  const deckKeys = new Map<string, CopyBox>();
  for (const b of deck) deckKeys.set(key(b), b);
  const fileKeys = new Set(file.map(key));
  for (const s of [...slides].sort((a, b) => a - b)) {
    const onDeck = bySlide.get(s) ?? [];
    if (onDeck.length === 0) {
      problems.push(`Slide ${s}: the deck has no slide ${s} with text (or no text boxes on it).`);
      continue;
    }
    for (const d of onDeck)
      if (!fileKeys.has(key(d))) problems.push(`Slide ${s}: the file is missing ${labelOf(d)} (the deck has it).`);
  }
  for (const f of file) {
    const d = deckKeys.get(key(f));
    if (!d) {
      if (bySlide.has(f.slide)) problems.push(`Slide ${f.slide}: the deck has no ${labelOf(f)} box.`);
      continue;
    }
    if (d.text !== f.text) changes.push({ box: d, text: f.text });
  }
  return { changes, problems: [...new Set(problems)] };
}
