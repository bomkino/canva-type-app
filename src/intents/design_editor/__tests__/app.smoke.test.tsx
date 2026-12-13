import { fireEvent, screen } from "@testing-library/react";
import { renderInTestProvider } from "../../../utils/test_render";
import { App } from "../app";
import { selection, getDesignToken } from "@canva/design";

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
