import { fireEvent, screen } from "@testing-library/react";
import { renderInTestProvider } from "../../../utils/test_render";
import { App } from "../app";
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
  const sync=jest.fn();
  (selection.registerOnChange as jest.Mock).mockImplementation(({scope,onChange})=>{
    if(scope==="plaintext")void onChange({count:1,read:async()=>({contents:[{text:"Example"}]})});
    return ()=>undefined;
  });
  const rows=["Example","More"].map(text=>({type:"text",locked:false,left:20,top:50,width:100,height:40,text:{readTextRegions:()=>[{text}]}}));
  (openDesign as jest.Mock).mockImplementation(async(_,fn)=>fn({sync,page:{type:"absolute",locked:false,id:"fixture",elements:{toArray:()=>rows}}}));
  renderInTestProvider(<App />);
  fireEvent.click(screen.getByRole("button",{name:"Batch tools"}));
  await screen.findByText(/Selected:.*Example/);
  fireEvent.click(screen.getByRole("button",{name:"Use Canva selection"}));
  expect(await screen.findByText("2 matches on 1 page.")).toBeTruthy();
  expect(screen.queryByRole("button",{name:"Apply"})).toBeNull();
  expect(sync).not.toHaveBeenCalled();
});
