import { build, transform } from "esbuild";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
const read = (file: string) => readFileSync(file, "utf8");
async function pack() {
  const code = await transform(read("node_modules/pdfjs-dist/build/pdf.worker.min.mjs"), {
    format: "iife",
    define: { "import.meta.url": "self.location.href" },
    minify: true,
    legalComments: "inline",
  });
  const worker = Buffer.from(code.code).toString("base64");
  const result = await build({
    entryPoints: ["tools/checker/main.ts"],
    write: false,
    platform: "browser",
    format: "esm",
    bundle: true,
    minify: true,
    legalComments: "inline",
    define: { WORKER_BASE64: JSON.stringify(worker) },
  });
  const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const licences = [
    "Blind spot checker · pitch.dog · CC0 1.0",
    read("LICENSE"),
    "PDF.js · Mozilla Foundation · Apache 2.0",
    read("node_modules/pdfjs-dist/LICENSE"),
    "fflate · MIT",
    read("node_modules/fflate/LICENSE"),
  ].join("\n\n");
  const html = read("tools/checker/index.html")
    .replace("/* APP_CSS */", () => read("tools/checker/ui.css"))
    .replace("/* LICENCES */", () => licences.replace(/&/g, "&amp;").replace(/</g, "&lt;"))
    .replace("/* APP_JS */", () => js);
  mkdirSync("dist", { recursive: true });
  writeFileSync("dist/Blind-spot-checker.html", html);
}
void pack();
