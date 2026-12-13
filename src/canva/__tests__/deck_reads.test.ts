import { webcrypto } from "node:crypto";
import { TextEncoder } from "node:util";
import { getDesignMetadata, getDesignToken, openDesign } from "@canva/design";
import { exportCopy, handoverNotes, importCopy } from "../deck";
import { pageParagraphs } from "../actions";

Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
Object.assign(globalThis, { TextEncoder });

function fixture(count: number) {
  const reads = jest.fn();
  const sync = jest.fn();
  const pages = Array.from({ length: count }, (_, i) => ({
    id: "p" + (i + 1),
    type: "absolute",
    locked: false,
    copy: "Page " + (i + 1),
  }));
  const openPage = jest.fn(async (row: (typeof pages)[number], visit: (v: unknown) => Promise<void>) => {
    const text = {
      readPlaintext: () => row.copy,
      readTextRegions: () => {
        reads();
        return [{ text: row.copy, formatting: { fontSize: 20, color: "#cc3344" } }];
      },
      replaceText: ({ index, length }: { index: number; length: number }, value: string) => {
        row.copy = row.copy.slice(0, index) + value + row.copy.slice(index + length);
      },
    };
    const elements = [{ left: 5, top: 4, width: 300, height: 70, type: "text", text }];
    await visit({ page: { ...row, elements } });
    return { status: "executed" };
  });
  (getDesignToken as jest.Mock).mockResolvedValue({ token: "x." + btoa(JSON.stringify({ designId: "demo" })) + ".y" });
  (getDesignMetadata as jest.Mock).mockResolvedValue({ title: "Sample" });
  (openDesign as jest.Mock).mockImplementation(async (_, fn) =>
    fn({ pageRefs: { toArray: () => pages }, helpers: { openPage }, sync }),
  );
  return { sync, pages, openPage, reads };
}

test("one read per page for handover and export, one check per included page on import", async () => {
  const { sync, pages, openPage, reads } = fixture(100);
  const handover = await handoverNotes(undefined, undefined);
  expect(handover.text).toContain("100 pages");
  expect(handover.text).toContain("#CC3344");
  expect(handover.text).toContain("BODY: Page 100");
  expect(openPage).toHaveBeenCalledTimes(100);
  expect(reads).toHaveBeenCalledTimes(100);
  const copy = await exportCopy();
  expect(copy.boxes).toBe(100);
  expect(openPage).toHaveBeenCalledTimes(200);
  const first = copy.text.split("\n\n")[0].replace("BODY: Page 1", "BODY: First");
  pages.reverse();
  const result = await importCopy(first);
  expect(result.ok).toBe(true);
  expect(pages[99].copy).toBe("First");
  expect(pages[0].copy).toBe("Page 100");
  expect(openPage).toHaveBeenCalledTimes(301);
  expect(sync).toHaveBeenCalledTimes(1);
});

test("an unchanged included page edited between validation and sync aborts the import", async () => {
  const { sync, pages, openPage } = fixture(3);
  const copy = await exportCopy();
  const original = openPage.getMockImplementation();
  if (!original) throw new Error();
  openPage.mockImplementation(async (row, visit) => {
    if (openPage.mock.calls.length === 9) pages[2].copy = "Concurrent edit";
    return original(row, visit);
  });
  const result = await importCopy(copy.text.replace("BODY: Page 1", "BODY: First"));
  expect(result.ok).toBe(false);
  expect(sync).not.toHaveBeenCalled();
});

test("skipped SDK page fails export instead of publishing incomplete copy", async () => {
  const { openPage } = fixture(2);
  openPage.mockResolvedValueOnce({ status: "skipped" });
  await expect(exportCopy()).rejects.toThrow("Could not read slide");
});

test("Style Sync respects inherited locks and advances across paragraph formats", async () => {
  const regions = [
    { text: "Alpha\n", formatting: { fontSize: 18 } },
    { text: "Beta", formatting: { fontSize: 24 } },
  ];
  const content = { type: "text", text: { readPlaintext: () => "Alpha\nBeta", readTextRegions: () => regions } };
  const page = { elements: [{ type: "group", locked: true, contents: [content] }] };
  const paras = await pageParagraphs(page as never);
  expect(paras.map((p) => [p.size, p.locked])).toEqual([
    [18, true],
    [24, true],
  ]);
});
