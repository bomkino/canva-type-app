/** Synthetic workloads. Run with npx tsx tools/benchmark.ts. No network or host. */
import { createHash } from "node:crypto";
import { matchCopy } from "../src/engine/copyformat";
import { fieldEdits } from "../src/engine/fields";
import { fitHeadline } from "../src/engine/fit";
import { FixedMeasurer } from "../src/engine/measure";
import { renderGradient } from "../src/engine/gradient";
import { DEFAULT_FEATHER, renderFeather, findSubject } from "../src/engine/feather";

const deck = Array.from({ length: 10000 }, (_, i) => ({
  slide: Math.floor(i / 10) + 1,
  label: "BODY" as const,
  n: (i % 10) + 1,
  text: "Box " + i,
}));
const file = deck.map((item, i) => (i % 20 === 0 ? { ...item, text: "Updated " + i } : { ...item }));
const reordered = file.slice().reverse();
const filled = fieldEdits("{title}", { title: "A" })[0].text;
const fields = (filled + " {title} ").repeat(2000);
const measurer = new FixedMeasurer();
const font = { family: "Test", weight: 400, italic: false, sizePx: 20, letterSpacingEm: 0 };
const stops = [
  { at: 0, color: "#001122", alpha: 1 },
  { at: 1, color: "#ee7654", alpha: 0.8 },
];
const pixels = Uint8ClampedArray.from({ length: 256 * 144 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 177 + 11) % 251));
const cases: Record<string, () => unknown> = {
  "Match 10k boxes, 1k pages": () => matchCopy(file, deck),
  "Match reordered 10k boxes": () => matchCopy(reordered, deck),
  "Refresh 4k fields": () => fieldEdits(fields, { title: "B" }),
  "Fit 100 headlines, four lines": () =>
    Array.from({ length: 100 }, (_, i) =>
      fitHeadline("A headline with a few short words on slide " + i, font, 1.4, { width: 400 + i }, measurer, {
        maxLines: 4,
        exactLines: true,
      }),
    ),
  "Mask 256x144": () => findSubject(pixels, 256, 144),
  "Fade 960x540": () => renderFeather({ ...DEFAULT_FEATHER, from: "left", color: "#aa9944" }, 960, 540),
  "Linear 960x540": () => renderGradient({ kind: "linear", angle: 0, easing: "smooth", grain: 0.2, stops }, 960, 540),
};
process.stdout.write("Node " + process.version + " · median of 7 after 2 warmups · ms · output SHA-256 prefix\n");
for (const [name, run] of Object.entries(cases)) {
  run();
  run();
  const times: number[] = [];
  let result: unknown;
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    result = run();
    times.push(performance.now() - start);
  }
  const hash = createHash("sha256")
    .update(result instanceof Uint8ClampedArray ? Buffer.from(result) : JSON.stringify(result))
    .digest("hex")
    .slice(0, 12);
  process.stdout.write(
    name.padEnd(32) +
      times
        .sort((a, b) => a - b)[3]
        .toFixed(2)
        .padStart(9) +
      "   " +
      hash +
      "\n",
  );
}
