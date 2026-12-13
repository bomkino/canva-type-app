import { createHash } from "node:crypto";
import { renderGradient, type GradientSpec } from "../gradient";
import { renderFeather, findSubject, DEFAULT_FEATHER } from "../feather";

// Reference bytes from e9a80e9. Exercise both the general code and the
// unwarped fast paths, with and without an edge mask.
test("60 gradients and 60 fades keep the reference pixels", () => {
  const hash = createHash("sha256");
  for (const kind of ["linear", "mesh", "corner", "radial", "aurora", "conic"] as const)
    for (let i = 0; i < 10; i++) {
      const g: GradientSpec = {
        kind,
        angle: i < 3 ? 0 : i * 42,
        warp: i % 3 === 0 ? 0.7 : 0,
        vignette: i % 3 === 2 ? 0.1 : 0,
        space: i % 2 ? "oklab" : "oklch",
        grain: i * 0.1,
        grainSize: (i % 3) + 1,
        easing: (["smooth", "linear", "strong", "soft"] as const)[i % 4],
        seed: i,
        stops: [
          { at: 0, color: "#002244", alpha: 1 },
          { at: 0.3, color: "#eb7764", alpha: 0.3 },
          { at: 1, color: "#332288", alpha: 1 },
        ],
      };
      hash.update(renderGradient(g, 113, 77));
    }
  const px = Uint8ClampedArray.from({ length: 96 * 60 * 4 }, (_, j) => (j % 4 === 3 ? 255 : (j * 36 + 123) % 247));
  const subject = findSubject(px, 96, 60);
  for (let i = 0; i < 60; i++) {
    const s = {
      ...DEFAULT_FEATHER,
      reach: [0, 0.2, 0.7, 1][i % 4],
      softness: i % 2 ? 0.3 : 0.9,
      edges: i % 4 ? 0.8 : 0,
      from: (["left", "right", "top", "bottom"] as const)[i % 4],
      warp: i % 3 ? 0.8 : 0,
      offset: (i % 5) * 0.1,
      seed: i,
      color: "#132233",
      color2: i % 3 === 2 ? undefined : "#AA4411",
    };
    hash.update(renderFeather(s, 107, 83, i % 2 ? subject : undefined));
  }
  expect(hash.digest("hex")).toBe("9ce619ecbb12633463fe681cd5b16654bd8640be86f4006056d1253b19603e5d");
});
