import { act, fireEvent, screen } from "@testing-library/react";
import { renderInTestProvider } from "../../../utils/test_render";
import { App } from "../app";
import { BatchReview } from "../batch_review";
import { defaults, planBatch, readSheet } from "../../../canva/batch";
import { openDesign, selection, getDesignToken } from "@canva/design";

jest.mock("@canva/design");

beforeEach(() => {
  (selection.registerOnChange as jest.Mock).mockReturnValue(() => undefined);
  (getDesignToken as jest.Mock).mockResolvedValue({ token: "x." + btoa(JSON.stringify({ designId: "D123" })) + ".y" });
});

test("every tab renders its panel without crashing", async () => {
  renderInTestProvider(<App />);
  for (const name of ["Flow", "Fit", "Look", "Stand out", "Deck", "Copy"]) {
    fireEvent.click(screen.getByRole("tab", { name }));
    expect(screen.getAllByRole("tabpanel", { hidden: true }).length).toBeGreaterThan(0);
  }
  expect(await screen.findByText("Find this deck’s colours".replace("’", "'"))).toBeTruthy();
  expect(screen.getByText("Get the deck's copy")).toBeTruthy();
  expect(screen.getByText("Line up index")).toBeTruthy();
});

test("Batch tools previews matches without a write", async () => {
  const sync = jest.fn();
  (selection.registerOnChange as jest.Mock).mockImplementation(({ scope, onChange }) => {
    if (scope === "plaintext") void onChange({ count: 1, read: async () => ({ contents: [{ text: "Example" }] }) });
    return () => undefined;
  });
  const rows = ["Example", "More"].map((text) => ({
    type: "text",
    locked: false,
    left: 20,
    top: 50,
    width: 100,
    height: 40,
    text: { readTextRegions: () => [{ text }] },
  }));
  (openDesign as jest.Mock).mockImplementation(async (_, fn) =>
    fn({ sync, page: { type: "absolute", locked: false, id: "fixture", elements: { toArray: () => rows } } }),
  );
  renderInTestProvider(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Batch tools" }));
  await screen.findByText(/Selected:.*Example/);
  fireEvent.click(screen.getByRole("button", { name: "Use Canva selection" }));
  expect(await screen.findByText("2 matches on 1 page.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
  expect(sync).not.toHaveBeenCalled();
});

test("review carries exclusions across result pages and applies only checked boxes", async () => {
  const rows = Array.from({ length: 11 }, (_, i) => ({
    type: "text",
    text: { readTextRegions: () => [{ text: "Book " + i }] },
  }));
  const sheet = readSheet({ id: "fixture", elements: { toArray: () => rows } } as never, 1);
  const plan = await planBatch(sheet, [], { ...defaults, tool: "find", input: "Book", replacement: "Part" }, [sheet]);
  const apply = jest.fn();
  renderInTestProvider(<BatchReview plan={plan} busy={false} apply={apply} />);
  expect(screen.getAllByRole("checkbox")).toHaveLength(5);
  fireEvent.click(screen.getByRole("checkbox", { name: /#1 · Book/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  fireEvent.click(screen.getByRole("checkbox", { name: /#11 · Book/ }));
  expect(screen.getByText("9 occurrences · 9 edits on 1 page.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  expect(apply.mock.calls[0][0].pages[0].changes.map((c: { index: number }) => c.index)).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 9,
  ]);
});

test("a slow selection read cannot replace a more recent pick", async () => {
  let release: () => void = () => undefined;
  const pending = new Promise<void>((done) => {
    release = done;
  });
  (selection.registerOnChange as jest.Mock).mockImplementation(({ scope, onChange }) => {
    if (scope === "plaintext") {
      void onChange({
        count: 1,
        read: async () => {
          await pending;
          return { contents: [{ text: "Earlier" }] };
        },
      });
      void onChange({ count: 1, read: async () => ({ contents: [{ text: "Latest" }] }) });
    }
    return () => undefined;
  });
  renderInTestProvider(<App />);
  await screen.findByText(/Selected:.*Latest/);
  await act(async () => {
    release();
    await pending;
  });
  expect(screen.getByText(/Selected:.*Latest/)).toBeTruthy();
  expect(screen.queryByText(/Selected:.*Earlier/)).toBeNull();
});
