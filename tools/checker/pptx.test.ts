import { TextDecoder } from "node:util";
import { strToU8, zipSync } from "fflate";
import { inspect, defaults } from "../../src/engine/preflight";
import { readSlides } from "./pptx";

Object.assign(globalThis, { TextDecoder });
const xml = (s: string) => strToU8(s);
const root = 'xmlns:p="urn:p" xmlns:a="urn:a" xmlns:r="urn:test/relationships"';
const relations = (rows: string) => xml("<Relationships>" + rows + "</Relationships>");
const slide = (body: string, hidden = false) =>
  xml(
    "<p:sld " +
      root +
      (hidden ? ' show="0"' : "") +
      "><p:sp><p:txBody><a:p>" +
      body +
      "</a:p></p:txBody></p:sp></p:sld>",
  );
const deck = {
  "ppt/presentation.xml": xml(
    "<p:presentation " +
      root +
      '><p:sldIdLst><p:sldId id="12" r:id="second"/><p:sldId id="18" r:id="first"/></p:sldIdLst></p:presentation>',
  ),
  "ppt/_rels/presentation.xml.rels": relations(
    '<Relationship Id="first" Type="slide" Target="slides/slide1.xml"/><Relationship Id="second" Type="slide" Target="/ppt/slides/slide2.xml"/>',
  ),
  "ppt/slides/slide1.xml": slide('<a:r><a:rPr sz="1000"/><a:t>Done</a:t></a:r>'),
  "ppt/slides/slide2.xml": slide(
    '<a:r><a:rPr sz="800"><a:hlinkClick r:id="url"/></a:rPr><a:t>TB</a:t></a:r><a:r><a:rPr sz="1200"/><a:t>D</a:t></a:r>',
    true,
  ),
  "ppt/slides/_rels/slide2.xml.rels": relations(
    '<Relationship Id="note" Type="notesSlide" Target="../notesSlides/notesSlide1.xml"/><Relationship Id="url" Type="hyperlink" Target="file:///demo" TargetMode="External"/><Relationship Id="comment" Type="comments" Target="../comments/comment1.xml"/>',
  ),
  "ppt/notesSlides/notesSlide1.xml": xml(
    "<p:notes " +
      root +
      '><p:sp><p:ph type="sldNum"/><a:p><a:t>1</a:t></a:p></p:sp><p:sp><p:ph type="body"/><a:p><a:t>Remove before sharing</a:t></a:p></p:sp></p:notes>',
  ),
};
test("PPTX uses presentation order and finds hidden content, comments and split markers", () => {
  const { pages } = readSlides(zipSync(deck));
  expect(pages[0].boxes.map((b) => b.text)).toEqual(["TBD", "Remove before sharing"]);
  const found = inspect(pages, { ...defaults, minimum: 10, watch: "remove" });
  expect(found.every((f) => f.page === 1)).toBe(true);
  expect(found.map((f) => f.rule).sort()).toEqual(["comments", "draft", "hidden", "link", "notes", "small", "watched"]);
});
test("missing files cannot produce a silent pass", () => {
  expect(() => readSlides(zipSync({}))).toThrow();
  const { pages } = readSlides(zipSync({ ...deck, "ppt/slides/slide1.xml": xml("<broken") }));
  expect(pages[1].extra?.[0].rule).toBe("skipped");
});

test("checks picture actions, missing hover targets and notes without double counting text links", () => {
  const entries = {
    ...deck,
    "ppt/slides/slide2.xml": xml(
      "<p:sld " +
        root +
        '><p:pic><a:hlinkClick r:id="url"/><a:hlinkMouseOver r:id="missing"/></p:pic>' +
        '<p:sp><p:txBody><a:p><a:r><a:rPr sz="1400"><a:hlinkClick r:id="url"/></a:rPr><a:t>Link</a:t></a:r></a:p></p:txBody></p:sp></p:sld>',
    ),
    "ppt/notesSlides/notesSlide1.xml": xml(
      "<p:notes " + root + '><p:sp><a:p><a:hlinkClick r:id="note"/><a:t>Read me</a:t></a:p></p:sp></p:notes>',
    ),
    "ppt/notesSlides/_rels/notesSlide1.xml.rels": relations(
      '<Relationship Id="note" Type="hyperlink" Target="https://example.com/" TargetMode="External"/>',
    ),
  };
  const { pages } = readSlides(zipSync(entries));
  expect(
    inspect(pages, defaults)
      .filter((f) => f.rule === "link")
      .map((f) => f.key),
  ).toEqual(["Box 1", "Slide object", "Slide object", "Notes"]);
});
