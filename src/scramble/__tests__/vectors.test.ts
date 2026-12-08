// The same vectors ship with every copy of the Text Scramble engine
// (Figma, InDesign, Raycast). Same seed, same input: same output, everywhere.
import { scrambleTexts, type ScrambleOptions } from "../scramble-text";
import { buildReplacementRuns } from "../replacement-runs";
import vectors from "../test-vectors.json";

type V = { inputs: string[]; options: ScrambleOptions; outputs: string[] };

test("reproduces every shared test vector exactly", () => {
  expect((vectors as V[]).length).toBeGreaterThanOrEqual(10);
  for (const { inputs, options, outputs } of vectors as V[]) expect(scrambleTexts(inputs, options)).toEqual(outputs);
});

test("our invisible marks pass through untouched", () => {
  const src = "Hello\u200B\nworld \u200B\u00A0\u00A0\u2060again \u2063\u200C\u200D\u2063";
  const out = scrambleTexts([src], { seed: "x" })[0];
  const marks = (t: string) => [...t].filter((c) => "\u200B\u2060\u2063\u200C\u200D\u00A0\n".includes(c)).join("");
  expect(marks(out)).toBe(marks(src));
  expect(buildReplacementRuns(src, out).every((r) => !/[\u200B\u2060\u2063]/.test(r.replacement))).toBe(true);
});
