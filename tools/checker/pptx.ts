import { unzipSync } from "fflate";
import type { Box, Page } from "../../src/engine/preflight";

type NodeWithElements = Element | Document;
function nodes(root: NodeWithElements, name: string) {
  return Array.from(root.getElementsByTagNameNS("*", name));
}
function plain(root: NodeWithElements) {
  return nodes(root, "p")
    .map((p) =>
      nodes(p, "t")
        .map((x) => x.textContent)
        .join(""),
    )
    .filter(Boolean)
    .join("\n");
}
function relationshipId(el: Element) {
  return Array.from(el.attributes).find((a) => a.localName === "id" && a.namespaceURI?.endsWith("/relationships"))
    ?.value;
}

// Only slide text, notes, comments and relationship XML are needed.
// Media, embedded files, macros and external targets are never opened.
export function readSlides(bytes: Uint8Array) {
  let expanded = 0;
  const files = unzipSync(bytes, {
    filter: (entry) => {
      if (
        !/^ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|(?:slides|notesSlides|comments)\/(?:_rels\/)?[^/]+\.xml(?:\.rels)?)$/.test(
          entry.name,
        )
      )
        return false;
      expanded += entry.originalSize;
      if (entry.originalSize > 12000000 || expanded > 96000000)
        throw Error("Too much slide XML. Export a smaller range.");
      return true;
    },
  });
  const parse = (path: string) => {
    const data = files[path];
    if (!data) throw Error("Missing presentation data. Export a fresh PPTX.");
    const xml = new TextDecoder().decode(data);
    if (/<!DOCTYPE/i.test(xml)) throw Error("Unsupported slide markup.");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (nodes(doc, "parsererror").length) throw Error("Unreadable presentation XML.");
    return doc;
  };
  const relationships = (path: string) => {
    const p = path.lastIndexOf("/");
    const rel = path.slice(0, p + 1) + "_rels/" + path.slice(p + 1) + ".rels";
    if (!files[rel]) return [];
    return nodes(parse(rel), "Relationship").map((el) => {
      const target = el.getAttribute("Target") ?? "";
      const external = el.getAttribute("TargetMode") === "External";
      // Resolve package-relative names only. URL construction does no I/O.
      const resolved = external ? undefined : new URL(target, "https://package.invalid/" + path);
      return {
        id: el.getAttribute("Id"),
        type: el.getAttribute("Type")?.split("/").pop(),
        target,
        file: resolved?.host !== "package.invalid" ? undefined : decodeURIComponent(resolved.pathname.slice(1)),
      };
    });
  };
  // PowerPoint can put both click and hover actions on pictures, shapes
  // and text. Track the nodes already attributed to a text box.
  const linkReader = (rels: ReturnType<typeof relationships>) => {
    const targets = new Map(rels.map((r) => [r.id, r.target]));
    const checked = new Set<Element>();
    return (root: NodeWithElements) => {
      const result: string[] = [];
      for (const tag of ["hlinkClick", "hlinkMouseOver"]) {
        for (const action of nodes(root, tag)) {
          if (checked.has(action)) continue;
          checked.add(action);
          const id = relationshipId(action);
          if (!id && action.getAttribute("action")) continue;
          result.push(id ? (targets.get(id) ?? "") : "");
        }
      }
      return result;
    };
  };
  const path = "ppt/presentation.xml";
  const order = nodes(parse(path), "sldId");
  const slides = new Map(
    relationships(path)
      .filter((r) => r.type === "slide" && r.id)
      .map((r) => [r.id, r.file]),
  );
  if (!order.length || order.length > 2500) throw Error("Choose a presentation with 1–2,500 slides.");
  const pages: Page[] = order.map((el, i) => {
    const number = i + 1;
    const boxes: Box[] = [],
      extra: NonNullable<Page["extra"]> = [];
    const slide = slides.get(relationshipId(el) ?? "");
    if (!slide) throw Error("Missing slide reference.");
    try {
      const doc = parse(slide);
      const links = relationships(slide);
      const readLinks = linkReader(links);
      if (/^(0|false|off)$/i.test(doc.documentElement.getAttribute("show") ?? "1"))
        extra.push({ rule: "hidden", detail: "Hidden in slideshow" });
      let unknownSize = false;
      for (const body of nodes(doc, "txBody")) {
        const text = plain(body);
        if (!text.trim()) continue;
        let size = Infinity;
        for (const run of nodes(body, "r")) {
          const value = Number(nodes(run, "rPr")[0]?.getAttribute("sz")) / 100;
          if (value > 0) size = Math.min(size, value);
          else if (run.textContent?.trim()) unknownSize = true;
        }
        const urls = readLinks(body);
        boxes.push({
          key: "Box " + (boxes.length + 1),
          text,
          size: Number.isFinite(size) ? size : undefined,
          links: urls,
        });
      }
      const otherLinks = readLinks(doc);
      if (otherLinks.length) boxes.push({ key: "Slide object", text: "", links: otherLinks });
      if (unknownSize) extra.push({ rule: "skipped", detail: "Some sizes use inherited styles." });
      for (const rel of links) {
        if (rel.type === "comments" || rel.type === "comment")
          extra.push({ rule: "comments", detail: "Attached comments file" });
        if (rel.type !== "notesSlide" || !rel.file) continue;
        const noteDoc = parse(rel.file);
        const noteLinks = linkReader(relationships(rel.file))(noteDoc);
        const notes = nodes(noteDoc, "sp")
          .filter((n) => {
            const kind = nodes(n, "ph")[0]?.getAttribute("type");
            return !kind || kind === "body";
          })
          .map(plain)
          .filter((s) => s.trim())
          .join("\n");
        if (notes || noteLinks.length) {
          boxes.push({ key: "Notes", text: notes, note: true, links: noteLinks });
          extra.push({ rule: "notes", detail: "Contains speaker notes" });
        }
      }
    } catch {
      extra.push({ rule: "skipped", detail: "Some slide content could not be read." });
    }
    return { number, id: slide, source: "pptx", boxes, extra };
  });
  return { pages, close: () => undefined };
}
