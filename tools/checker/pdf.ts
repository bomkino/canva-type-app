import { getDocument, GlobalWorkerOptions, Util, type PDFDocumentProxy } from "pdfjs-dist";
import type { Box, Page } from "../../src/engine/preflight";

// This worker lives in the same offline file. No imports from a CDN.
declare const WORKER_BASE64: string;
let workerUrl: string | undefined;
function worker() {
  workerUrl ??= URL.createObjectURL(
    new Blob([Uint8Array.from(atob(WORKER_BASE64), (ch) => ch.charCodeAt(0))], { type: "text/javascript" }),
  );
  const port = new Worker(workerUrl);
  GlobalWorkerOptions.workerPort = port;
  return port;
}

function guard<T>(promise: Promise<T>, port: Worker) {
  return new Promise<T>((resolve, reject) => {
    const fail = () => reject(Error("Reader unavailable. Try another browser or an unlocked file."));
    const timer = setTimeout(fail, 30000);
    port.addEventListener("error", fail, { once: true });
    promise.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      port.removeEventListener("error", fail);
    });
  });
}

async function readPage(doc: PDFDocumentProxy, n: number): Promise<Page> {
  const page = await doc.getPage(n);
  const viewport = page.getViewport({ scale: 1 });
  const { width, height } = viewport;
  const boxes: Box[] = [],
    extra: NonNullable<Page["extra"]> = [];
  const text = await page.getTextContent();
  let line: Box | undefined,
    baseline = 0;
  let angled = false;
  for (const part of text.items) {
    if (!("str" in part)) continue;
    const transform = Util.transform(viewport.transform, part.transform);
    const [a, b, c, d, x, y] = transform;
    const rotated = Math.abs(b) > 0.001 || Math.abs(c) > 0.001 || a < 0;
    const size = Math.hypot(c, d);
    if (rotated) angled = true;
    // Merge neighbouring horizontal runs. Accents and bold spans often
    // split a single word into several PDF text records.
    const w = part.width * viewport.scale;
    const ascent = text.styles[part.fontName]?.ascent ?? 0.8;
    const top = y - size * ascent;
    const previous = line?.rect;
    const gap = previous ? x - previous.left - previous.width : Infinity;
    if (line && previous && !rotated && Math.abs(y - baseline) < 0.8 && gap >= -1 && gap <= Math.max(1, size * 0.65)) {
      if (gap > size * 0.17 && !/\s$/.test(line.text) && !/^\s/.test(part.str)) line.text += " ";
      line.text += part.str;
      if (part.str.trim()) line.size = Math.min(line.size ?? Infinity, size);
      previous.width = Math.max(previous.width, x + w - previous.left);
      const bottom = Math.max(previous.top + previous.height, top + size);
      previous.top = Math.min(top, previous.top);
      previous.height = bottom - previous.top;
    } else if (part.str.trim()) {
      line = {
        key: "L" + (boxes.length + 1),
        text: part.str,
        size,
        rotated,
        rect: rotated ? undefined : { left: x, top, width: w, height: size },
      };
      boxes.push(line);
      baseline = y;
    }
    if (part.hasEOL || rotated) line = undefined;
  }
  if (angled) extra.push({ rule: "skipped", detail: "Angled text. Position unchecked." });
  const annotations = await page.getAnnotations();
  let notes = 0;
  for (const annotation of annotations) {
    if (annotation.subtype === "Link") {
      const link = annotation.unsafeUrl ?? annotation.url;
      if (typeof link === "string") boxes.push({ key: "Link " + (boxes.length + 1), text: "", links: [link] });
      else if (!annotation.dest && !annotation.action)
        extra.push({ rule: "link", detail: "Link without a readable destination" });
    } else if (["Text", "FreeText", "FileAttachment", "Stamp"].includes(annotation.subtype)) notes++;
  }
  if (notes) extra.push({ rule: "comments", detail: notes + " notes, stamps or attachments" });
  page.cleanup();
  return { number: n, id: String(n), width, height, source: "pdf", boxes, extra };
}

export async function readPdf(bytes: Uint8Array, progress: (n: number, total: number) => void) {
  const port = worker();
  const task = getDocument({
    data: bytes,
    useSystemFonts: true,
    useWasm: false,
    disableAutoFetch: true,
    disableStream: true,
    maxImageSize: 42000000,
  });
  const close = () => {
    void task.destroy().catch(() => undefined);
    port.terminate();
    GlobalWorkerOptions.workerPort = null;
  };
  const locked = new Promise<never>((_, reject) => {
    task.onPassword = () => reject(Error("Choose an unlocked PDF. Password-protected files cannot be read."));
  });
  try {
    const doc = await guard(Promise.race([task.promise, locked]), port);
    if (doc.numPages > 2500) throw Error("The limit is 2,500 pages. Export a smaller range.");
    const pages: Page[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      try {
        pages.push(await guard(readPage(doc, n), port));
      } catch (error) {
        if ((error as Error).message.startsWith("Reader unavailable")) throw error;
        pages.push({
          number: n,
          id: String(n),
          boxes: [],
          source: "pdf",
          extra: [{ rule: "skipped", detail: "Could not read this page." }],
        });
      }
      progress(n, doc.numPages);
    }
    return {
      pages,
      close,
      async preview(n: number) {
        const p = await doc.getPage(n);
        const base = p.getViewport({ scale: 1 });
        const scale = Math.min(2100 / base.width, 1800 / base.height, 4);
        const viewport = p.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        await guard(p.render({ canvas, viewport }).promise, port);
        p.cleanup();
        return canvas;
      },
    };
  } catch (e) {
    close();
    throw e;
  }
}
