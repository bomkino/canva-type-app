/** Run with npx tsx tools/selection_benchmark.ts [source root]. */
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deepStrictEqual } from "node:assert";

async function run() {
  const dir = await mkdtemp(join(tmpdir(), "type-tools-"));
  const outfile = join(dir, "local.cjs");
  try {
    // Use the same TypeScript transform for both versions. No host calls.
    await build({
      entryPoints: [resolve(process.argv[2] ?? ".", "src/canva/batch.ts")],
      bundle: true,
      platform: "node",
      outfile,
      plugins: [
        {
          name: "offline",
          setup(builder) {
            builder.onResolve({ filter: /^@canva\// }, (args) => ({ path: args.path, namespace: "offline" }));
            builder.onLoad({ filter: /.*/, namespace: "offline" }, () => ({
              contents: "export const openDesign=undefined,findFonts=undefined,getTemporaryUrl=undefined;",
            }));
          },
        },
      ],
    });
    const { fromSelection } = await import(outfile);
    const items = Array.from({ length: 2000 }, (_, index) => ({
      index,
      kind: "text",
      data: { type: "text", regions: [{ text: "Box " + index }] },
      locked: false,
    }));
    const sheet = { items };
    const expected = items.filter((item) => item.index % 2 === 0).map((item) => item.index);
    const names = expected.map((i) => items[i].data.regions[0].text);
    const times: number[] = [];
    for (let i = 0; i < 31; i++) {
      const start = performance.now();
      const result = fromSelection(sheet, names, []);
      const elapsed = performance.now() - start;
      deepStrictEqual(result, expected);
      if (i >= 10) times.push(elapsed);
    }
    process.stdout.write(
      "1,000 picks in 2,000 boxes · median of 21 after 10 warmups · " +
        times.sort((a, b) => a - b)[10].toFixed(3) +
        " ms\n",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
void run();
