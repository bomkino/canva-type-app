import { PagePicker } from "./page_scope";
import type { PageScope } from "../../canva/actions";
import { CheckPanel } from "./check_panel";
import { scanDeck } from "../../canva/preflight";
import type { Page as CheckPage, targetsFor } from "../../engine/preflight";
import { BatchPanel } from "./batch_panel";
// The panel. Six tabs, one big button each, good defaults; the finer
// settings sit behind "More settings" so it never feels like a cockpit.

import {
  Accordion,
  AccordionItem,
  Alert,
  Button,
  Checkbox,
  Column,
  Columns,
  ColorSelector,
  FileInput,
  FileInputItem,
  FormField,
  ImageCard,
  MultilineInput,
  NumberInput,
  Rows,
  SegmentedControl,
  Select,
  Slider,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  Text,
  TextInput,
  Title,
} from "@canva/app-ui-kit";
import { selection } from "@canva/design";
import { useIntl } from "react-intl";
import type { IntlShape } from "react-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import * as styles from "styles/components.css";
import type { FlowSettings, Report, StandOutOptions, TidyKind } from "../../canva/actions";
import {
  DEFAULT_FLOW,
  addDropCap,
  addGradient,
  addShade,
  applyRoles,
  applyRules,
  bigNumber,
  fitSelected,
  flowSelected,
  gradientDataUrl,
  makeColumns,
  pageColours,
  pullQuote,
  reflowAll,
  restoreSelected,
  DEFAULT_STAND_OUT,
  scanRoles,
  spaceParagraphs,
  standOut,
  tidyPage,
} from "../../canva/actions";
import type { CleanupId, StyleRule } from "../../engine/rules";
import { CLEANUPS, STYLE_PRESETS } from "../../engine/rules";
import type { Easing, GradientKind, GradientSpec } from "../../engine/gradient";
import type { RoleStyle } from "../../engine/roles";
import { CopyPanel, DeckPanel, IndexSection } from "./deck_tabs";
import { bundledFontNames, forgetFont, taughtFontNames, teachFont } from "../../fonts/loader";

const SPACE = " ";
const SETTINGS_KEY = "cta-settings-v2";

type Saved = {
  flow: FlowSettings;
  names: string;
  cleanups: CleanupId[];
  styleIds: string[];
};

const loadSaved = (): Saved => {
  const d: Saved = {
    flow: DEFAULT_FLOW,
    names: "",
    cleanups: CLEANUPS.filter((c) => c.on).map((c) => c.id),
    styleIds: ["titles"],
  };
  try {
    const got = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<Saved>;
    return { ...d, ...got, flow: { ...DEFAULT_FLOW, ...(got.flow ?? {}) } };
  } catch {
    return d;
  }
};

const stop = (color: string, at: number, alpha = 1) => ({ color, alpha, at });

const gradientPresets = (intl: IntlShape): { label: string; spec: GradientSpec }[] => [
  { label: intl.formatMessage({ defaultMessage: "Aurora", description: "Option name in the app panel" }), spec: { kind: "aurora", angle: 0, easing: "smooth", grain: 0.2, warp: 0.5, stops: [stop("#07080F", 0), stop("#2FBF8F", 0.5), stop("#8E3BC7", 1)] } },
  { label: intl.formatMessage({ defaultMessage: "Silk", description: "Option name in the app panel" }), spec: { kind: "linear", angle: 100, easing: "smooth", grain: 0.18, warp: 0.45, space: "oklch", stops: [stop("#F7A3D3", 0), stop("#EF633D", 0.5), stop("#171715", 1)] } },
  { label: intl.formatMessage({ defaultMessage: "Peach mesh", description: "Option name in the app panel" }), spec: { kind: "mesh", angle: 0, easing: "smooth", grain: 0.22, warp: 0.2, stops: [stop("#F7A3D3", 0), stop("#EF633D", 0.33), stop("#2A1230", 0.66), stop("#F4F0E7", 1)] } },
  { label: intl.formatMessage({ defaultMessage: "Plum glow", description: "Option name in the app panel" }), spec: { kind: "radial", angle: 0, easing: "soft", grain: 0.3, warp: 0.2, vignette: 0.45, center: { x: 0.3, y: 0.35 }, stops: [stop("#8E3B6B", 0), stop("#2A1230", 0.55), stop("#0E0710", 1)] } },
  { label: intl.formatMessage({ defaultMessage: "Halo", description: "Option name in the app panel" }), spec: { kind: "conic", angle: 0, easing: "smooth", grain: 0.2, warp: 0.25, vignette: 0.35, space: "oklch", stops: [stop("#D24599", 0), stop("#F2B134", 0.5), stop("#D24599", 1)] } },
  { label: intl.formatMessage({ defaultMessage: "Night", description: "Option name in the app panel" }), spec: { kind: "linear", angle: 90, easing: "smooth", grain: 0.25, vignette: 0.3, stops: [stop("#1B1530", 0), stop("#06060A", 1)] } },
  { label: intl.formatMessage({ defaultMessage: "Paper", description: "Option name in the app panel" }), spec: { kind: "corner", angle: 0, easing: "soft", grain: 0.45, warp: 0.15, stops: [stop("#F4F0E7", 0), stop("#D7B7A9", 1)] } },
  { label: intl.formatMessage({ defaultMessage: "Fade to black", description: "Option name in the app panel" }), spec: { kind: "linear", angle: 90, easing: "soft", grain: 0.15, stops: [stop("#000000", 0, 0), stop("#000000", 1, 0.85)] } },
];

const kinds = (intl: IntlShape): { value: GradientKind; label: string }[] => [
  { value: "linear", label: intl.formatMessage({ defaultMessage: "Straight", description: "Option name in the app panel" }) },
  { value: "radial", label: intl.formatMessage({ defaultMessage: "Glow", description: "Option name in the app panel" }) },
  { value: "corner", label: intl.formatMessage({ defaultMessage: "Corner", description: "Option name in the app panel" }) },
  { value: "conic", label: intl.formatMessage({ defaultMessage: "Halo (sweep)", description: "Option name in the app panel" }) },
  { value: "mesh", label: intl.formatMessage({ defaultMessage: "Mesh (colour pools)", description: "Option name in the app panel" }) },
  { value: "aurora", label: intl.formatMessage({ defaultMessage: "Aurora (curtains of light)", description: "Option name in the app panel" }) },
];

const sides = (intl: IntlShape): { value: FlowSettings["side"]; label: string }[] => [
  { value: "auto", label: intl.formatMessage({ defaultMessage: "Widest side (best)", description: "Option name in the app panel" }) },
  { value: "left", label: intl.formatMessage({ defaultMessage: "Left of it", description: "Option name in the app panel" }) },
  { value: "right", label: intl.formatMessage({ defaultMessage: "Right of it", description: "Option name in the app panel" }) },
  { value: "both", label: intl.formatMessage({ defaultMessage: "Both sides (jumps across)", description: "Option name in the app panel" }) },
  { value: "jump", label: intl.formatMessage({ defaultMessage: "Skip past it (above and below)", description: "Option name in the app panel" }) },
  { value: "inside", label: intl.formatMessage({ defaultMessage: "Inside the shape", description: "Option name in the app panel" }) },
];

/** Translated names for the engine's rule lists (the engine stays text-free of i18n). */
const cleanupText = (intl: IntlShape): Record<CleanupId, [string, string]> => ({
  quotes: [intl.formatMessage({ defaultMessage: "Curly quotes", description: "Name of a text clean-up rule" }), intl.formatMessage({ defaultMessage: "\"Hi\" \u2192 \u201cHi\u201d, it''s \u2192 it\u2019s", description: "Example of what a text clean-up rule does" })],
  dashes: [intl.formatMessage({ defaultMessage: "Proper dashes", description: "Name of a text clean-up rule" }), intl.formatMessage({ defaultMessage: "-- \u2192 \u2014, 1990-95 \u2192 1990\u201395", description: "Example of what a text clean-up rule does" })],
  ellipsis: [intl.formatMessage({ defaultMessage: "Ellipsis", description: "Name of a text clean-up rule" }), intl.formatMessage({ defaultMessage: "... \u2192 \u2026", description: "Example of what a text clean-up rule does" })],
  spaces: [intl.formatMessage({ defaultMessage: "Tidy spaces", description: "Name of a text clean-up rule" }), intl.formatMessage({ defaultMessage: "Double spaces, space before ! ? :", description: "Example of what a text clean-up rule does" })],
  keepNames: [intl.formatMessage({ defaultMessage: "Keep names together", description: "Name of a text clean-up rule" }), intl.formatMessage({ defaultMessage: "Names you list never split across lines", description: "Example of what a text clean-up rule does" })],
  keepNumbers: [intl.formatMessage({ defaultMessage: "Keep numbers with units", description: "Name of a text clean-up rule" }), intl.formatMessage({ defaultMessage: "10 min, Ep 4, \u00a32.5 m, 8 x 30''", description: "Example of what a text clean-up rule does" })],
  noOrphanWords: [intl.formatMessage({ defaultMessage: "No lonely last word", description: "Name of a text clean-up rule" }), intl.formatMessage({ defaultMessage: "Glues the last two words of short lines", description: "Example of what a text clean-up rule does" })],
});
const presetText = (intl: IntlShape): Record<string, string> => ({
  titles: intl.formatMessage({ defaultMessage: "Titles in *stars* \u2192 italic", description: "Name of an automatic styling rule" }),
  episodes: intl.formatMessage({ defaultMessage: "Ep 1, Episode 4 \u2192 bold", description: "Name of an automatic styling rule" }),
  money: intl.formatMessage({ defaultMessage: "Money and numbers \u2192 accent", description: "Name of an automatic styling rule" }),
  caps: intl.formatMessage({ defaultMessage: "WORDS IN CAPS \u2192 bold", description: "Name of an automatic styling rule" }),
});

export const App = () => {
  const intl = useIntl();
  const saved = useMemo(loadSaved, []);
  const [plain, setPlain] = useState<string>("");
  const [count, setCount] = useState(0);
  const [batch,setBatch]=useState(false);
  const [flagged,flag]=useState<ReturnType<typeof targetsFor>>();
  const [checks,showChecks]=useState<CheckPage[]>();
  const [scanning,progress]=useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | undefined>();
  const [flow, setFlow] = useState<FlowSettings>(saved.flow);
  const [capLines, setCapLines] = useState("3");
  const [cols, setCols] = useState("2");
  const [fitLines, setFitLines] = useState("2");
  const [tidyGap, setTidyGap] = useState(32);
  const [tidyAlign, setTidyAlign] = useState<"start" | "center" | "end">("start");
  const [paraSpace, setParaSpace] = useState("0.6");
  const [roles, setRoles] = useState<RoleStyle[]>([]);
  const [scanned, setScanned] = useState<RoleStyle[]>([]);
  const [scanId, setScanId] = useState(0);
  const [flowScope, setFlowScope] = useState<PageScope>("page");
  const [scope, setScope] = useState<PageScope>("deck");
  const [cleanups, setCleanups] = useState<Set<CleanupId>>(new Set(saved.cleanups));
  const [names, setNames] = useState(saved.names);
  const [styleIds, setStyleIds] = useState<Set<string>>(new Set(saved.styleIds));
  const [custom, setCustom] = useState({ pattern: "", bold: true, italic: false, color: "" });
  const [shade,setShade]=useState(0);
  const [so, setSo] = useState<StandOutOptions>(DEFAULT_STAND_OUT);
  const cleanupLabels = useMemo(() => cleanupText(intl), [intl]);
  const presetLabels = useMemo(() => presetText(intl), [intl]);
  const gradients = useMemo(() => gradientPresets(intl), [intl]);
  const [grad, setGrad] = useState<GradientSpec>(gradients[0].spec);
  const [activeTab, setActiveTab] = useState("flow");
  const [gradientOpen, showGradient] = useState(false);
  const texts = useRef<string[]>([]);
  const panel = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState("");
  const [fontWeight, setFontWeight] = useState("400");
  const [fontItalic, setFontItalic] = useState(false);
  const [teachName, setTeachName] = useState("");
  const [taught, setTaught] = useState(taughtFontNames);

  useEffect(() => {
    let latest = 0;
    const clear = selection.registerOnChange({
      scope: "plaintext",
      onChange: async (e) => {
        const ticket = ++latest;
        texts.current = [];
        setPlain("");
        setCount(e.count);
        if (!e.count) return;
        try {
          const data = await e.read();
          if (ticket !== latest) return;
          texts.current = data.contents.map((c) => c.text);
          setPlain(texts.current[0] ?? "");
        } catch {
          if (ticket === latest) setReport({ ok: false, message: "Selection changed. Select the text again." });
        }
      },
    });
    return () => {
      latest++;
      clear();
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({ flow, names, cleanups: [...cleanups], styleIds: [...styleIds] } satisfies Saved),
      );
    } catch {
      // storage may be off; settings then last for this session
    }
  }, [flow, names, cleanups, styleIds]);

  useEffect(() => {
    if (batch || checks || activeTab !== "gradient" || !gradientOpen) return;
    const timer = setTimeout(() => {
      try {
        setPreview(gradientDataUrl(grad, 320, 180));
      } catch {
        setPreview("");
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [grad, batch, checks, activeTab, gradientOpen]);

  useEffect(() => {
    if (report && !report.ok && panel.current) panel.current.scrollTop = 0;
  }, [report]);

  const run = async (fn: () => Promise<Report>) => {
    setBusy(true);
    setReport(undefined);
    try {
      setReport(await fn());
    } catch (err) {
      setReport({ ok: false, message: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      setBusy(false);
    }
  };

  const flowNumber=(label:string,key:"capLetters"|"gutter"|"maxColumnHeight"|"threshold"|"fitWidth"|"fitMin"|"momentWidth"|"padding",fallback:number,min:number,max:number)=>(
    <FormField label={label} control={()=><NumberInput key={key+String(flow[key])} defaultValue={flow[key]??fallback} min={min} max={max} onChangeComplete={v=>setFlow(prev=>({...prev,[key]:v}))}/>}/>
  );
  const needText = !plain;
  const hint = needText
    ? intl.formatMessage({ defaultMessage: "Select a text box on the page.", description: "Empty text selection" })
    : count > 1
      ? batch
        ? intl.formatMessage(
            { defaultMessage: "{count} text boxes selected.", description: "Batch text selection" },
            { count },
          )
        : intl.formatMessage(
            {
              defaultMessage: "{count} boxes selected. Buttons act on the first one, “{text}”.",
              description: "Selection preview",
            },
            { count, text: plain.slice(0, 30).replace(/\s+/g, " ") + (plain.length > 30 ? "…" : "") },
          )
      : intl.formatMessage(
          { defaultMessage: "Selected: “{text}”", description: "Single selection" },
          { text: plain.slice(0, 40).replace(/\s+/g, " ") + (plain.length > 40 ? "…" : "") },
        );

  const styleRules: StyleRule[] = [
    ...STYLE_PRESETS.filter((r) => styleIds.has(r.id)),
    ...(custom.pattern
      ? [
          {
            id: "custom",
            pattern: custom.pattern,
            flags: "g",
            style: {
              fontWeight: custom.bold ? ("bold" as const) : undefined,
              fontStyle: custom.italic ? ("italic" as const) : undefined,
              color: custom.color || undefined,
            },
          },
        ]
      : []),
  ];

  return (
    <div ref={panel} className={styles.scrollContainer}>
      <Rows spacing="2u">
        <Title size="small">{checks?intl.formatMessage({defaultMessage:"Blind spot checker",description:"Deck inspection heading"}):intl.formatMessage({ defaultMessage: "Set your type", description: "Section heading in the app panel" })}</Title>
        {!checks&&<Text size="small" tone="tertiary">
          {hint}
        </Text>}
        {report && (
          <Alert tone={report.ok ? "positive" : "critical"} onDismiss={() => setReport(undefined)}>
            {[report.message, ...(report.notes ?? [])].join(SPACE)}
          </Alert>
        )}
        {checks||batch?<Button variant="secondary" stretch disabled={busy} onClick={()=>{setBatch(false);showChecks(undefined);flag(undefined);setReport(undefined);}}>
          {intl.formatMessage({defaultMessage:"Back to type and deck",description:"Exit deck check or batch tools"})}
        </Button>:<Columns spacing="1u">
          <Column><Button variant="secondary" stretch disabled={busy} onClick={()=>{setBatch(true);setReport(undefined);}}>
            {intl.formatMessage({defaultMessage:"Batch tools",description:"Open batch tools"})}
          </Button></Column>
          <Column><Button variant="secondary" stretch disabled={busy} onClick={async()=>{
            setBusy(true);setReport(undefined);progress("…");
            try{showChecks(await scanDeck("all",(done,total)=>progress(done+" / "+total)));}
            catch(e){setReport({ok:false,message:(e as Error).message});}
            finally{setBusy(false);progress("");}
          }}>{scanning||intl.formatMessage({defaultMessage:"Check deck",description:"Scan the entire deck for issues"})}</Button></Column>
        </Columns>}
        {checks&&<CheckPanel batch={targets=>{flag(targets);showChecks(undefined);setReport(undefined);setBatch(true);if(panel.current)panel.current.scrollTop=0;}} pages={checks} onRead={showChecks} busy={busy} run={run}/>}
        <div hidden={!batch}>{batch&&<BatchPanel flagged={flagged} busy={busy} run={run} texts={texts}/>}</div>
        <div hidden={batch||!!checks}><Tabs onSelect={id=>{setActiveTab(id);setReport(undefined);}}>
          <Rows spacing="2u">
            <TabList>
              <Tab id="flow">{intl.formatMessage({ defaultMessage: "Flow", description: "Tab name in the app panel" })}</Tab>
              <Tab id="fit">{intl.formatMessage({ defaultMessage: "Fit", description: "Tab name in the app panel" })}</Tab>
              <Tab id="look">{intl.formatMessage({ defaultMessage: "Look", description: "Tab name in the app panel" })}</Tab>
              <Tab id="gradient">{intl.formatMessage({ defaultMessage: "Stand out", description: "Tab name in the app panel" })}</Tab>
              <Tab id="deck">{intl.formatMessage({ defaultMessage: "Deck", description: "Tab name in the app panel" })}</Tab>
              <Tab id="copy">{intl.formatMessage({ defaultMessage: "Copy", description: "Tab name in the app panel" })}</Tab>
            </TabList>
            <TabPanels>
              {/* ---------------- FLOW ---------------- */}
              <TabPanel id="flow">
                <Rows spacing="2u">
                  <Text size="small">{intl.formatMessage({ defaultMessage: "Prettier lines, no lonely last words. Put the text over a picture or shape and it flows around it. Cut-outs (background removed) wrap around the person.", description: "Help text in the app panel" })}</Text>
                  <Button variant="primary" stretch loading={busy} disabled={needText} onClick={() => run(() => flowSelected(plain, flow))}>{intl.formatMessage({ defaultMessage: "Flow text", description: "Button label in the app panel" })}</Button>
                  <FormField
                    label={intl.formatMessage({ defaultMessage: "Drop cap", description: "Label of a setting in the app panel" })}
                    control={() => (
                      <SegmentedControl
                        value={capLines}
                        onChange={setCapLines}
                        options={[
                          { value: "2", label: intl.formatMessage({ defaultMessage: "2 lines", description: "Option name in the app panel" }) },
                          { value: "3", label: intl.formatMessage({ defaultMessage: "3 lines", description: "Option name in the app panel" }) },
                          { value: "4", label: intl.formatMessage({ defaultMessage: "4 lines", description: "Option name in the app panel" }) },
                        ]}
                      />
                    )}
                  />
                  <Accordion><AccordionItem title={intl.formatMessage({defaultMessage:"Cap and column settings",description:"Type and image settings"})}><Rows spacing="1u">
                    <FormField label={intl.formatMessage({defaultMessage:"Position",description:"Type and image settings"})} control={()=><Select stretch value={flow.capMode??"dropped"} onChange={v=>setFlow({...flow,capMode:v as FlowSettings["capMode"]})} options={[{value:"dropped",label:intl.formatMessage({defaultMessage:"Dropped",description:"Type and image settings"})},{value:"raised",label:intl.formatMessage({defaultMessage:"Raised",description:"Type and image settings"})},{value:"hanging",label:intl.formatMessage({defaultMessage:"Hanging in margin",description:"Type and image settings"})}]}/>}/>
                    {flowNumber(intl.formatMessage({defaultMessage:"Initial letters",description:"Type and image settings"}),"capLetters",1,1,12)}
                    {flowNumber(intl.formatMessage({defaultMessage:"Column gutter in px",description:"Type and image settings"}),"gutter",40,0,1000)}
                    {flowNumber(intl.formatMessage({defaultMessage:"Height limit in px · 0 balances freely",description:"Type and image settings"}),"maxColumnHeight",0,0,10000)}
                  </Rows></AccordionItem></Accordion>
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => addDropCap(plain, Number(capLines), flow))}>{intl.formatMessage({ defaultMessage: "Add drop cap", description: "Button label in the app panel" })}</Button>
                  <FormField
                    label={intl.formatMessage({ defaultMessage: "Columns", description: "Label of a setting in the app panel" })}
                    control={() => (
                      <SegmentedControl
                        value={cols}
                        onChange={setCols}
                        options={[
                          { value: "1", label: intl.formatMessage({ defaultMessage: "1", description: "Option name in the app panel" }) },
                          { value: "2", label: intl.formatMessage({ defaultMessage: "2", description: "Option name in the app panel" }) },
                          { value: "3", label: intl.formatMessage({ defaultMessage: "3", description: "Option name in the app panel" }) },
                        ]}
                      />
                    )}
                  />
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => makeColumns(plain, Number(cols), flow.gutter??40, flow))}>{intl.formatMessage({ defaultMessage: "Set columns", description: "Button label in the app panel" })}</Button>
                  <FormField
                    label={intl.formatMessage({ defaultMessage: "Space between paragraphs", description: "Label of a setting in the app panel" })}
                    control={() => (
                      <SegmentedControl
                        value={paraSpace}
                        onChange={setParaSpace}
                        options={[
                          { value: "0", label: intl.formatMessage({ defaultMessage: "None", description: "Option name in the app panel" }) },
                          { value: "0.35", label: intl.formatMessage({ defaultMessage: "S", description: "Option name in the app panel" }) },
                          { value: "0.6", label: intl.formatMessage({ defaultMessage: "M", description: "Option name in the app panel" }) },
                          { value: "1", label: intl.formatMessage({ defaultMessage: "L", description: "Option name in the app panel" }) },
                        ]}
                      />
                    )}
                  />
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => spaceParagraphs(plain, Number(paraSpace), flow))}>{intl.formatMessage({ defaultMessage: "Set paragraph space", description: "Button label in the app panel" })}</Button>
                  <Text size="small" tone="tertiary">{intl.formatMessage({ defaultMessage: "Edited the words? Press Re-flow. It re-sets everything this app made.", description: "Help text in the app panel" })}</Text>
                  <PagePicker scope={flowScope} onChange={setFlowScope}/>
                  <Button variant="secondary" stretch disabled={busy} onClick={() => run(() => reflowAll(flow, flowScope))}>{intl.formatMessage({ defaultMessage: "Re-flow", description: "Reflow previously set text in scope" })}</Button>
                  <Button variant="tertiary" stretch disabled={needText || busy} onClick={() => run(() => restoreSelected(plain))}>{intl.formatMessage({ defaultMessage: "Back to original text", description: "Button label in the app panel" })}</Button>
                  <Accordion>
                    <AccordionItem title={intl.formatMessage({ defaultMessage: "More settings", description: "Heading of a collapsible section in the app panel" })}>
                      <Rows spacing="2u">
                        <FormField
                          label={intl.formatMessage({ defaultMessage: "Lines", description: "Label of a setting in the app panel" })}
                          control={() => (
                            <SegmentedControl
                              value={flow.mode}
                              onChange={(v) => setFlow({ ...flow, mode: v as FlowSettings["mode"] })}
                              options={[
                                { value: "pretty", label: intl.formatMessage({ defaultMessage: "Pretty", description: "Option name in the app panel" }) },
                                { value: "balance", label: intl.formatMessage({ defaultMessage: "Balanced", description: "Option name in the app panel" }) },
                                { value: "greedy", label: intl.formatMessage({ defaultMessage: "Plain", description: "Option name in the app panel" }) },
                              ]}
                            />
                          )}
                        />
                        <FormField
                          label={intl.formatMessage({ defaultMessage: "Wrap around", description: "Label of a setting in the app panel" })}
                          control={() => (
                            <SegmentedControl
                              value={flow.shape}
                              onChange={(v) => setFlow({ ...flow, shape: v as FlowSettings["shape"] })}
                              options={[
                                { value: "auto", label: intl.formatMessage({ defaultMessage: "Auto", description: "Option name in the app panel" }) },
                                { value: "box", label: intl.formatMessage({ defaultMessage: "Box", description: "Option name in the app panel" }) },
                                { value: "circle", label: intl.formatMessage({ defaultMessage: "Circle", description: "Option name in the app panel" }) },
                              ]}
                            />
                          )}
                        />
                        <FormField
                          label={intl.formatMessage({ defaultMessage: "Text goes", description: "Label of a setting in the app panel" })}
                          control={() => <Select stretch value={flow.side} options={sides(intl)} onChange={(v) => setFlow({ ...flow, side: v })} />}
                        />
                        {flowNumber(intl.formatMessage({defaultMessage:"Cut-out alpha threshold",description:"Type and image settings"}),"threshold",24,1,255)}
                        <FormField label={intl.formatMessage({defaultMessage:"Hanging punctuation · percent of type size",description:"Type and image settings"})} control={()=><Slider min={0} max={100} step={1} value={Math.round((flow.hangAmount??0.42)*100)} onChange={v=>setFlow({...flow,hangAmount:v/100})}/>}/>
                        <Checkbox
                          label={intl.formatMessage({ defaultMessage: "Hang quote marks", description: "Label of a checkbox in the app panel" })}
                          description={intl.formatMessage({ defaultMessage: "Opening quotes sit outside the text edge, so the words line up (moves the box slightly left).", description: "Help text under a setting in the app panel" })}
                          checked={flow.hang}
                          onChange={(_, v) => setFlow({ ...flow, hang: v })}
                        />
                        <FormField
                          label={intl.formatMessage({ defaultMessage: "Gap around pictures: {value} px", description: "Label of a setting in the app panel" }, { value: flow.gap })}
                          control={() => <Slider min={0} max={120} step={2} value={flow.gap} onChange={(v) => setFlow({ ...flow, gap: v })} />}
                        />
                        <FormField
                          label={intl.formatMessage({ defaultMessage: "Line break type", description: "Label of a setting in the app panel" })}
                          description={intl.formatMessage({ defaultMessage: "Try Soft if your text has paragraph spacing.", description: "Help text under a setting in the app panel" })}
                          control={() => (
                            <SegmentedControl
                              value={flow.breakChar === "\n" ? "hard" : "soft"}
                              onChange={(v) => setFlow({ ...flow, breakChar: v === "hard" ? "\n" : "\u2028" })}
                              options={[
                                { value: "hard", label: intl.formatMessage({ defaultMessage: "Standard", description: "Option name in the app panel" }) },
                                { value: "soft", label: intl.formatMessage({ defaultMessage: "Soft", description: "Option name in the app panel" }) },
                              ]}
                            />
                          )}
                        />
                        <Button variant="tertiary" onClick={() => setFlow(DEFAULT_FLOW)}>{intl.formatMessage({ defaultMessage: "Reset to defaults", description: "Button label in the app panel" })}</Button>
                      </Rows>
                    </AccordionItem>
                  </Accordion>
                </Rows>
              </TabPanel>

              {/* ---------------- FIT ---------------- */}
              <TabPanel id="fit">
                <Rows spacing="2u">
                  <Text size="small">{intl.formatMessage({ defaultMessage: "Make a headline fill its box exactly, in even lines.", description: "Help text in the app panel" })}</Text>
                  <FormField
                    label={flow.exactLines?intl.formatMessage({defaultMessage:"Exactly",description:"Type and image settings"}):intl.formatMessage({ defaultMessage: "Up to", description: "Label of a setting in the app panel" })}
                    control={() => (
                      <SegmentedControl
                        value={fitLines}
                        onChange={setFitLines}
                        options={[
                          { value: "1", label: intl.formatMessage({ defaultMessage: "1 line", description: "Option name in the app panel" }) },
                          { value: "2", label: intl.formatMessage({ defaultMessage: "2", description: "Option name in the app panel" }) },
                          { value: "3", label: intl.formatMessage({ defaultMessage: "3", description: "Option name in the app panel" }) },
                          { value: "4", label: intl.formatMessage({ defaultMessage: "4", description: "Option name in the app panel" }) },
                        ]}
                      />
                    )}
                  />
                  <Accordion><AccordionItem title={intl.formatMessage({defaultMessage:"Fit limits",description:"Type and image settings"})}><Rows spacing="1u">
                    <Checkbox label={intl.formatMessage({defaultMessage:"Require exact line count",description:"Type and image settings"})} checked={!!flow.exactLines} onChange={(_,v)=>setFlow({...flow,exactLines:v})}/>
                    {flowNumber(intl.formatMessage({defaultMessage:"Minimum size in px",description:"Type and image settings"}),"fitMin",8,6,800)}
                    {flowNumber(intl.formatMessage({defaultMessage:"Maximum line width · 0 uses box",description:"Type and image settings"}),"fitWidth",0,0,10000)}
                  </Rows></AccordionItem></Accordion>
                  <Button variant="primary" stretch loading={busy} disabled={needText} onClick={() => run(() => fitSelected(plain, Number(fitLines), flow))}>{intl.formatMessage({ defaultMessage: "Fit headline to box", description: "Button label in the app panel" })}</Button>
                  <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Moments", description: "Section heading in the app panel" })}</Title>
                  <Text size="small">{intl.formatMessage({ defaultMessage: "Turn the selected text into a big quote or a big number.", description: "Help text in the app panel" })}</Text>
                  {flowNumber(intl.formatMessage({defaultMessage:"Quote or number width · 0 uses default",description:"Type and image settings"}),"momentWidth",0,0,10000)}
                  <Checkbox label={intl.formatMessage({defaultMessage:"Keep source box behind the result",description:"Type and image settings"})} checked={!!flow.keepSource} onChange={(_,v)=>setFlow({...flow,keepSource:v})}/>
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => pullQuote(plain, flow))}>{intl.formatMessage({ defaultMessage: "Pull quote", description: "Button label in the app panel" })}</Button>
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => bigNumber(plain,flow))}>{intl.formatMessage({ defaultMessage: "Big number", description: "Button label in the app panel" })}</Button>
                  <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Tidy the page", description: "Section heading in the app panel" })}</Title>
                  <Text size="small">{intl.formatMessage({ defaultMessage: "One press, like auto layout. Press again after changes.", description: "Help text in the app panel" })}</Text>
                  {(
                    [
                      ["stack", "Stack with even gaps"],
                      ["spread", "Spread evenly"],
                      ["grid", "Snap to grid"],
                      ["cards", "Lay out inside cards"],
                    ] as [TidyKind, string][]
                  ).map(([k, label]) => (
                    <Button key={k} variant={k === "stack" ? "primary" : "secondary"} stretch disabled={busy} onClick={() => run(() => tidyPage(k, tidyGap, tidyAlign,flow.padding))}>
                      {label}
                    </Button>
                  ))}
                  {flowNumber(intl.formatMessage({defaultMessage:"Card padding in px · clear for auto",description:"Type and image settings"}),"padding",16,0,1000)}
                  <FormField label={intl.formatMessage({ defaultMessage: "Gap: {value} px", description: "Label of a setting in the app panel" }, { value: tidyGap })} control={() => <Slider min={0} max={160} step={4} value={tidyGap} onChange={setTidyGap} />} />
                  <FormField
                    label={intl.formatMessage({ defaultMessage: "Inside cards, line up", description: "Label of a setting in the app panel" })}
                    control={() => (
                      <SegmentedControl
                        value={tidyAlign}
                        onChange={(v) => setTidyAlign(v as "start" | "center" | "end")}
                        options={[
                          { value: "start", label: intl.formatMessage({ defaultMessage: "Start", description: "Option name in the app panel" }) },
                          { value: "center", label: intl.formatMessage({ defaultMessage: "Centre", description: "Option name in the app panel" }) },
                          { value: "end", label: intl.formatMessage({ defaultMessage: "End", description: "Option name in the app panel" }) },
                        ]}
                      />
                    )}
                  />
                  <IndexSection busy={busy} run={run} flow={flow} plain={plain} />
                </Rows>
              </TabPanel>

              {/* ---------------- LOOK ---------------- */}
              <TabPanel id="look">
                <Rows spacing="2u">
                  <PagePicker scope={scope} onChange={v=>{setScope(v);setRoles([]);setScanned([]);}}/>
                  <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Style Sync", description: "Section heading in the app panel" })}</Title>
                  <Text size="small">{intl.formatMessage({ defaultMessage: "Finds your text styles by size. Change a style once and every matching paragraph follows.", description: "Help text in the app panel" })}</Text>
                  <Button variant="primary" stretch loading={busy} onClick={() => run(async () => {
                    const r = await scanRoles(scope);
                    setRoles(r.roles);
                    setScanned(r.roles);
                    setScanId((n) => n + 1);
                    return { ok: true, message: `Found ${r.roles.length} styles in ${r.count} paragraphs.` };
                  })}>{intl.formatMessage({ defaultMessage: "Find my styles", description: "Button label in the app panel" })}</Button>
                  {roles.map((r, i) => (
                    <Rows key={r.id} spacing="1u">
                      <Text>
                        <strong>{r.label}</strong>
                        {r.fontName ? intl.formatMessage({ defaultMessage: " · {value}", description: "Text in a Text in the app panel" }, { value: r.fontName }) : ""}
                      </Text>
                      <FormField label={intl.formatMessage({ defaultMessage: "Size (px)", description: "Label of a setting in the app panel" })} control={() => <NumberInput key={`s${scanId}${r.id}`} defaultValue={r.fontSize} min={1} max={800} onChangeComplete={(v) => { if (v !== undefined && Number.isFinite(v)) setRoles((rs) => rs.map((x, j) => (j === i ? { ...x, fontSize: v } : x))); }} />} />
                      <FormField label={intl.formatMessage({ defaultMessage: "Line height", description: "Label of a setting in the app panel" })} control={() => <NumberInput key={`l${scanId}${r.id}`} defaultValue={r.lineHeight} min={0.5} max={2.5} step={0.05} onChangeComplete={(v) => { if (v !== undefined && Number.isFinite(v)) setRoles((rs) => rs.map((x, j) => (j === i ? { ...x, lineHeight: v } : x))); }} />} />
                      <FormField label={intl.formatMessage({ defaultMessage: "Letter spacing", description: "Label of a setting in the app panel" })} control={() => <NumberInput key={`t${scanId}${r.id}`} defaultValue={r.letterSpacing} min={-200} max={800} step={5} onChangeComplete={(v) => { if (v !== undefined && Number.isFinite(v)) setRoles((rs) => rs.map((x, j) => (j === i ? { ...x, letterSpacing: v } : x))); }} />} />
                    </Rows>
                  ))}
                  {roles.length > 0 && (
                    <Button variant="primary" stretch disabled={busy} onClick={() => run(() => applyRoles(roles, scanned, scope))}>{intl.formatMessage({ defaultMessage: "Apply styles", description: "Button label in the app panel" })}</Button>
                  )}

                  <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Rules", description: "Section heading in the app panel" })}</Title>
                  <Text size="small">{intl.formatMessage({ defaultMessage: "Clean-ups and automatic styling, like GREP but friendly.", description: "Help text in the app panel" })}</Text>
                  {CLEANUPS.map((c) => (
                    <Checkbox
                      key={c.id}
                      label={cleanupLabels[c.id][0]}
                      description={cleanupLabels[c.id][1]}
                      checked={cleanups.has(c.id)}
                      onChange={(_, on) => {
                        const n = new Set(cleanups);
                        if (on) n.add(c.id);
                        else n.delete(c.id);
                        setCleanups(n);
                      }}
                    />
                  ))}
                  <FormField label={intl.formatMessage({ defaultMessage: "Names to keep together (one per line)", description: "Label of a setting in the app panel" })} control={() => <MultilineInput value={names} onChange={setNames} minRows={2} placeholder={intl.formatMessage({ defaultMessage: "Ada Lovelace\nMidnight Harbour", description: "Example text shown in an empty input" })} />} />
                  {STYLE_PRESETS.map((r) => (
                    <Checkbox
                      key={r.id}
                      label={presetLabels[r.id]}
                      checked={styleIds.has(r.id)}
                      onChange={(_, on) => {
                        const n = new Set(styleIds);
                        if (on) n.add(r.id);
                        else n.delete(r.id);
                        setStyleIds(n);
                      }}
                    />
                  ))}
                  <Accordion>
                    <AccordionItem title={intl.formatMessage({ defaultMessage: "Your own rule (advanced)", description: "Heading of a collapsible section in the app panel" })}>
                      <Rows spacing="1u">
                        <FormField label={intl.formatMessage({ defaultMessage: "Find (pattern)", description: "Label of a setting in the app panel" })} description={intl.formatMessage({ defaultMessage: "A regular expression, e.g. \\bS\\d+\\b", description: "Help text under a setting in the app panel" })} control={() => <TextInput value={custom.pattern} onChange={(v) => setCustom({ ...custom, pattern: v })} />} />
                        <Checkbox label={intl.formatMessage({ defaultMessage: "Bold", description: "Label of a checkbox in the app panel" })} checked={custom.bold} onChange={(_, v) => setCustom({ ...custom, bold: v })} />
                        <Checkbox label={intl.formatMessage({ defaultMessage: "Italic", description: "Label of a checkbox in the app panel" })} checked={custom.italic} onChange={(_, v) => setCustom({ ...custom, italic: v })} />
                        <FormField label={intl.formatMessage({ defaultMessage: "Colour (optional)", description: "Label of a setting in the app panel" })} control={() => <TextInput value={custom.color} placeholder={intl.formatMessage({ defaultMessage: "#D24599", description: "Example text shown in an empty input" })} onChange={(v) => setCustom({ ...custom, color: v })} />} />
                      </Rows>
                    </AccordionItem>
                  </Accordion>
                  <Button variant="primary" stretch loading={busy} onClick={() => run(() => applyRules(cleanups, names.split("\n").map((s) => s.trim()).filter(Boolean), styleRules, scope, flow))}>{intl.formatMessage({ defaultMessage: "Apply rules", description: "Button label in the app panel" })}</Button>

                  <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Fonts", description: "Section heading in the app panel" })}</Title>
                  <Text size="small">
                    {intl.formatMessage(
                      { defaultMessage: "{count} families available for measurement. Add a file for each weight and style.", description: "Help text in the Fonts section; count is how many fonts the app can measure" },
                      { count: bundledFontNames().length + taught.length },
                    )}
                  </Text>
                  <FormField label={intl.formatMessage({ defaultMessage: "Font name as it appears in Canva", description: "Label of a setting in the app panel" })} control={() => <TextInput value={teachName} onChange={setTeachName} placeholder={intl.formatMessage({ defaultMessage: "Brand Sans", description: "Example text shown in an empty input" })} />} />
                  <FormField label={intl.formatMessage({defaultMessage:"File weight",description:"Font registration"})} control={()=><Select stretch value={fontWeight} onChange={setFontWeight}
                    options={Array.from({length:9},(_,i)=>({value:String(100*(i+1)),label:String(100*(i+1))})).concat({value:"100 1000",label:intl.formatMessage({defaultMessage:"Variable · 100 to 1000",description:"Variable font weight range"})})}/>}/>
                  <Checkbox label={intl.formatMessage({defaultMessage:"Italic file",description:"Font registration"})} checked={fontItalic} onChange={(_,v)=>setFontItalic(v)}/>
                  <FileInput
                    accept={[".ttf", ".otf", ".woff", ".woff2"]}
                    stretchButton
                    disabled={busy||!teachName.trim()}
                    onDropAcceptedFiles={files=>run(async()=>{
                      await teachFont(teachName,files[0],fontWeight,fontItalic?"italic":"normal");
                      setTaught(taughtFontNames());
                      return {ok:true,message:"Saved "+teachName+" on this device."};
                    })}
                  />
                  {taught.map((t) => (
                    <FileInputItem key={t} label={t} onDeleteClick={() => run(async()=>{
                      await forgetFont(t); setTaught(taughtFontNames());
                      return {ok:true,message:"Removed "+t+" from this device."};
                    })} />
                  ))}
                </Rows>
              </TabPanel>

              {/* ---------------- GRADIENT ---------------- */}
              <TabPanel id="gradient">
                <Rows spacing="2u">
                  <Text size="small">{intl.formatMessage({ defaultMessage: "Your picture melts into a colour where the text goes. Faces and the subject stay clear, and the text stands out on top.", description: "Help text in the app panel" })}</Text>
                  <Text size="small" tone="tertiary">{intl.formatMessage({ defaultMessage: "Select your text first (or nothing, for the biggest picture), then press.", description: "Help text in the app panel" })}</Text>
                  <Button variant="primary" stretch loading={busy} onClick={() => run(() => standOut(plain, so))}>{intl.formatMessage({ defaultMessage: "Make text stand out", description: "Button label in the app panel" })}</Button>
                  <FormField
                    label={intl.formatMessage({ defaultMessage: "Melt into", description: "Label of a setting in the app panel" })}
                    control={() => (
                      <SegmentedControl
                        value={so.colour}
                        onChange={(v) => setSo({ ...so, colour: v as StandOutOptions["colour"] })}
                        options={[
                          { value: "picture", label: intl.formatMessage({ defaultMessage: "Picture''s own", description: "Option name in the app panel" }) },
                          { value: "page", label: intl.formatMessage({ defaultMessage: "Page colour", description: "Option name in the app panel" }) },
                          { value: "custom", label: intl.formatMessage({ defaultMessage: "Pick", description: "Option name in the app panel" }) },
                        ]}
                      />
                    )}
                  />
                  {so.colour === "custom" && (
                    <Rows spacing="1u">
                      <ColorSelector color={so.custom} onChange={(c) => setSo({ ...so, custom: c })} />
                      <Checkbox label={intl.formatMessage({ defaultMessage: "Blend into a second colour", description: "Label of a checkbox in the app panel" })} checked={!!so.custom2} onChange={(_, v) => setSo({ ...so, custom2: v ? "#2A1230" : undefined })} />
                      {so.custom2 && <ColorSelector color={so.custom2} onChange={(c) => setSo({ ...so, custom2: c })} />}
                    </Rows>
                  )}
                  <FormField
                    label={intl.formatMessage({ defaultMessage: "Colour comes in from", description: "Label of a setting in the app panel" })}
                    control={() => (
                      <Select
                        stretch
                        value={so.side}
                        onChange={(v) => setSo({ ...so, side: v as StandOutOptions["side"] })}
                        options={[
                          { value: "auto", label: intl.formatMessage({ defaultMessage: "Where my text is (best)", description: "Option name in the app panel" }) },
                          { value: "left", label: intl.formatMessage({ defaultMessage: "Left", description: "Option name in the app panel" }) },
                          { value: "right", label: intl.formatMessage({ defaultMessage: "Right", description: "Option name in the app panel" }) },
                          { value: "top", label: intl.formatMessage({ defaultMessage: "Top", description: "Option name in the app panel" }) },
                          { value: "bottom", label: intl.formatMessage({ defaultMessage: "Bottom", description: "Option name in the app panel" }) },
                        ]}
                      />
                    )}
                  />
                  <Accordion>
                    <AccordionItem title={intl.formatMessage({ defaultMessage: "Fine-tune", description: "Heading of a collapsible section in the app panel" })}>
                      <Rows spacing="2u">
                        <FormField label={intl.formatMessage({defaultMessage:"Fade offset · percent",description:"Type and image settings"})} control={()=><Slider min={-100} max={100} step={1} value={Math.round((so.offset??0)*100)} onChange={v=>setSo({...so,offset:v/100})}/>}/>
                        <FormField label={intl.formatMessage({ defaultMessage: "Reach: {value}%", description: "Label of a setting in the app panel" }, { value: Math.round(so.reach * 100) })} description={intl.formatMessage({ defaultMessage: "How far the colour comes into the picture.", description: "Help text under a setting in the app panel" })} control={() => <Slider min={10} max={100} value={Math.round(so.reach * 100)} onChange={(v) => setSo({ ...so, reach: v / 100 })} />} />
                        <FormField label={intl.formatMessage({ defaultMessage: "Softness: {value}%", description: "Label of a setting in the app panel" }, { value: Math.round(so.softness * 100) })} control={() => <Slider min={5} max={100} value={Math.round(so.softness * 100)} onChange={(v) => setSo({ ...so, softness: v / 100 })} />} />
                        <FormField label={intl.formatMessage({ defaultMessage: "Melt the other edges: {value}%", description: "Label of a setting in the app panel" }, { value: Math.round(so.edges * 100) })} control={() => <Slider min={0} max={100} value={Math.round(so.edges * 100)} onChange={(v) => setSo({ ...so, edges: v / 100 })} />} />
                        <FormField label={intl.formatMessage({ defaultMessage: "Keep faces clear: {value}%", description: "Label of a setting in the app panel" }, { value: Math.round(so.protect * 100) })} control={() => <Slider min={0} max={100} value={Math.round(so.protect * 100)} onChange={(v) => setSo({ ...so, protect: v / 100 })} />} />
                        <FormField label={intl.formatMessage({ defaultMessage: "Organic edge: {value}%", description: "Label of a setting in the app panel" }, { value: Math.round(so.warp * 100) })} control={() => <Slider min={0} max={100} value={Math.round(so.warp * 100)} onChange={(v) => setSo({ ...so, warp: v / 100 })} />} />
                        <FormField label={intl.formatMessage({ defaultMessage: "Grain: {value}%", description: "Label of a setting in the app panel" }, { value: Math.round(so.grain * 100) })} control={() => <Slider min={0} max={100} value={Math.round(so.grain * 100)} onChange={(v) => setSo({ ...so, grain: v / 100 })} />} />
                        <Checkbox label={intl.formatMessage({ defaultMessage: "Match the page background", description: "Label of a checkbox in the app panel" })} description={intl.formatMessage({ defaultMessage: "Paints the page the same colour, so the picture sits in it seamlessly.", description: "Help text under a setting in the app panel" })} checked={so.matchPage} onChange={(_, v) => setSo({ ...so, matchPage: v })} />
                        <Button variant="tertiary" onClick={() => setSo(DEFAULT_STAND_OUT)}>{intl.formatMessage({ defaultMessage: "Reset to defaults", description: "Button label in the app panel" })}</Button>
                      </Rows>
                    </AccordionItem>
                  </Accordion>
                  <Button variant="tertiary" onClick={()=>run(async()=>{localStorage.setItem("cta-paint-1",JSON.stringify({so,shade,grad}));return {ok:true,message:"Saved fade, shade and gradient."};})}>{intl.formatMessage({defaultMessage:"Save these effects",description:"Type and image settings"})}</Button>
                  <Button variant="tertiary" onClick={()=>run(async()=>{const saved=localStorage.getItem("cta-paint-1");if(!saved)throw new Error("Save effects first.");const paint=JSON.parse(saved);setSo(paint.so);setGrad(paint.grad);setShade(paint.shade);return {ok:true,message:"Loaded effects."};})}>{intl.formatMessage({defaultMessage:"Load saved effects",description:"Type and image settings"})}</Button>
                  <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Quick shade", description: "Section heading in the app panel" })}</Title>
                  <Text size="small">{intl.formatMessage({ defaultMessage: "No room to melt the picture? Adds a soft shade right behind the selected text.", description: "Help text in the app panel" })}</Text>
                  <FormField label={intl.formatMessage({defaultMessage:"Shade strength · 0 uses image contrast",description:"Type and image settings"})} control={()=><Slider min={0} max={100} step={1} value={shade} onChange={v=>setShade(v)}/>}/>
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => addShade(plain,shade?shade/100:undefined))}>{intl.formatMessage({ defaultMessage: "Shade behind text", description: "Button label in the app panel" })}</Button>
                  <Accordion>
                    <AccordionItem expanded={gradientOpen} onClick={()=>showGradient(v=>!v)} title={intl.formatMessage({ defaultMessage: "Plain gradient backgrounds (extra)", description: "Heading of a collapsible section in the app panel" })}>
                      <Rows spacing="2u">
                      <Text size="small">{intl.formatMessage({ defaultMessage: "Soft, organic gradients mixed like light, with fine grain so they never band on a projector.", description: "Help text in the app panel" })}</Text>
                      {preview && <ImageCard thumbnailUrl={preview} alt={intl.formatMessage({ defaultMessage: "Gradient preview", description: "Text of the alt of a ImageCard in the app panel" })} ariaLabel={intl.formatMessage({ defaultMessage: "Gradient preview", description: "Text of the ariaLabel of a ImageCard in the app panel" })} borderRadius="standard" thumbnailAspectRatio={16 / 9} onClick={() => setGrad({ ...grad, seed: ((grad.seed??7)%9999)+1 })} />}
                      <Text size="small" tone="tertiary">{intl.formatMessage({ defaultMessage: "Click the preview for the next variation. Enter a number to revisit one.", description: "Help text in the app panel" })}</Text>
                      <FormField label={intl.formatMessage({defaultMessage:"Variation",description:"Repeatable gradient seed"})}
                        control={({id})=><NumberInput id={id} key={grad.seed??7} min={1} max={9999} defaultValue={grad.seed??7}
                          onChangeComplete={seed=>{if(seed&&Number.isInteger(seed)&&seed!==(grad.seed??7))setGrad(prev=>({...prev,seed}));}}/>}/>
                      <FormField
                        label={intl.formatMessage({ defaultMessage: "Start from", description: "Label of a setting in the app panel" })}
                        control={() => (
                          <Select
                            stretch
                            value={gradients.find((p) => p.spec.kind === grad.kind && p.spec.stops === grad.stops)?.label ?? ""}
                            placeholder={intl.formatMessage({ defaultMessage: "Pick a look", description: "Example text shown in an empty input" })}
                            options={gradients.map((p) => ({ value: p.label, label: p.label }))}
                            onChange={(v) => {
                              const p = gradients.find((x) => x.label === v);
                              if (p) setGrad({ ...p.spec, seed: grad.seed });
                            }}
                          />
                        )}
                      />
                      <Button
                        variant="secondary"
                        stretch
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            const cs = await pageColours();
                            if (cs.length < 2) return { ok: false, message: "This page has fewer than two colours to use." };
                            setGrad({ ...grad, stops: cs.map((c, i) => ({ color: c, alpha: 1, at: i / (cs.length - 1) })) });
                            return { ok: true, message: `Using ${cs.length} colours from this page.` };
                          })
                        }
                      >{intl.formatMessage({ defaultMessage: "Use this page''s colours", description: "Button label in the app panel" })}</Button>
                      <Button variant="primary" stretch loading={busy} onClick={() => run(() => addGradient(grad, "back"))}>{intl.formatMessage({ defaultMessage: "Add behind the page", description: "Button label in the app panel" })}</Button>
                      <Button variant="secondary" stretch disabled={busy} onClick={() => run(() => addGradient(grad, "front"))}>{intl.formatMessage({ defaultMessage: "Add as an overlay", description: "Button label in the app panel" })}</Button>
                      <Accordion>
                        <AccordionItem title={intl.formatMessage({ defaultMessage: "Make your own", description: "Heading of a collapsible section in the app panel" })}>
                          <Rows spacing="2u">
                            <FormField
                              label={intl.formatMessage({ defaultMessage: "Kind", description: "Label of a setting in the app panel" })}
                              control={() => (
                                <Select stretch value={grad.kind} options={kinds(intl)} onChange={(v) => setGrad({ ...grad, kind: v })} />
                              )}
                            />
                            {(grad.kind === "radial" || grad.kind === "conic") && (
                              <Rows spacing="1u">
                                <FormField label={intl.formatMessage({ defaultMessage: "Centre across: {value}%", description: "Label of a setting in the app panel" }, { value: Math.round((grad.center?.x ?? 0.5) * 100) })} control={() => <Slider min={0} max={100} value={Math.round((grad.center?.x ?? 0.5) * 100)} onChange={(v) => setGrad({ ...grad, center: { x: v / 100, y: grad.center?.y ?? 0.5 } })} />} />
                                <FormField label={intl.formatMessage({ defaultMessage: "Centre down: {value}%", description: "Label of a setting in the app panel" }, { value: Math.round((grad.center?.y ?? 0.5) * 100) })} control={() => <Slider min={0} max={100} value={Math.round((grad.center?.y ?? 0.5) * 100)} onChange={(v) => setGrad({ ...grad, center: { x: grad.center?.x ?? 0.5, y: v / 100 } })} />} />
                              </Rows>
                            )}
                            {(grad.kind === "linear" || grad.kind === "conic") && (
                              <FormField label={intl.formatMessage({ defaultMessage: "Angle: {value}°", description: "Label of a setting in the app panel" }, { value: grad.angle })} control={() => <Slider min={0} max={360} step={5} value={grad.angle} onChange={(v) => setGrad({ ...grad, angle: v })} />} />
                            )}
                            {grad.stops.map((s, i) => (
                              <Rows key={i} spacing="1u">
                                <Text size="small">{intl.formatMessage({ defaultMessage: "Colour {number}", description: "Heading for one colour stop of a gradient" }, { number: i + 1 })}</Text>
                                {grad.stops.length > 2 && (
                                  <Button variant="tertiary" onClick={() => setGrad({ ...grad, stops: grad.stops.filter((_, j) => j !== i) })}>
                                    {intl.formatMessage({ defaultMessage: "Remove colour {value}", description: "Text in a Button in the app panel" }, { value: i + 1 })}
                                  </Button>
                                )}
                                <ColorSelector color={s.color} onChange={(c) => setGrad({ ...grad, stops: grad.stops.map((x, j) => (j === i ? { ...x, color: c } : x)) })} />
                                <FormField label={intl.formatMessage({ defaultMessage: "Opacity {value}%", description: "Label of a setting in the app panel" }, { value: Math.round(s.alpha * 100) })} control={() => <Slider min={0} max={100} value={Math.round(s.alpha * 100)} onChange={(v) => setGrad({ ...grad, stops: grad.stops.map((x, j) => (j === i ? { ...x, alpha: v / 100 } : x)) })} />} />
                                <FormField label={intl.formatMessage({ defaultMessage: "Position {value}%", description: "Label of a setting in the app panel" }, { value: Math.round(s.at * 100) })} control={() => <Slider min={0} max={100} value={Math.round(s.at * 100)} onChange={(v) => setGrad({ ...grad, stops: grad.stops.map((x, j) => (j === i ? { ...x, at: v / 100 } : x)) })} />} />
                              </Rows>
                            ))}
                            <Button variant="tertiary" onClick={() => setGrad({ ...grad, stops: [...grad.stops, { color: "#888888", alpha: 1, at: 1 }].map((s, i, a) => ({ ...s, at: a.length > 1 ? i / (a.length - 1) : 0 })) })}>{intl.formatMessage({ defaultMessage: "Add a colour", description: "Button label in the app panel" })}</Button>
                            <FormField
                              label={intl.formatMessage({ defaultMessage: "Blend", description: "Label of a setting in the app panel" })}
                              control={() => (
                                <SegmentedControl
                                  value={grad.easing}
                                  onChange={(v) => setGrad({ ...grad, easing: v as Easing })}
                                  options={[
                                    { value: "linear", label: intl.formatMessage({ defaultMessage: "Even", description: "Option name in the app panel" }) },
                                    { value: "smooth", label: intl.formatMessage({ defaultMessage: "Smooth", description: "Option name in the app panel" }) },
                                    { value: "soft", label: intl.formatMessage({ defaultMessage: "Soft", description: "Option name in the app panel" }) },
                                    { value: "strong", label: intl.formatMessage({ defaultMessage: "Strong", description: "Option name in the app panel" }) },
                                  ]}
                                />
                              )}
                            />
                            <FormField label={intl.formatMessage({ defaultMessage: "Flow: {value}%", description: "Label of a setting in the app panel" }, { value: Math.round((grad.warp ?? 0) * 100) })} description={intl.formatMessage({ defaultMessage: "Bends the colours like silk or smoke.", description: "Help text under a setting in the app panel" })} control={() => <Slider min={0} max={100} value={Math.round((grad.warp ?? 0) * 100)} onChange={(v) => setGrad({ ...grad, warp: v / 100 })} />} />
                            <FormField label={intl.formatMessage({ defaultMessage: "Flow size: {value}", description: "Label of a setting in the app panel" }, { value: (grad.warpScale ?? 1.2).toFixed(1) })} control={() => <Slider min={5} max={30} value={Math.round((grad.warpScale ?? 1.2) * 10)} onChange={(v) => setGrad({ ...grad, warpScale: v / 10 })} />} />
                            <FormField label={intl.formatMessage({ defaultMessage: "Vignette: {value}%", description: "Label of a setting in the app panel" }, { value: Math.round((grad.vignette ?? 0) * 100) })} control={() => <Slider min={0} max={100} value={Math.round((grad.vignette ?? 0) * 100)} onChange={(v) => setGrad({ ...grad, vignette: v / 100 })} />} />
                            <FormField label={intl.formatMessage({ defaultMessage: "Grain: {value}%", description: "Label of a setting in the app panel" }, { value: Math.round(grad.grain * 100) })} control={() => <Slider min={0} max={100} value={Math.round(grad.grain * 100)} onChange={(v) => setGrad({ ...grad, grain: v / 100 })} />} />
                            <FormField
                              label={intl.formatMessage({ defaultMessage: "Grain size", description: "Label of a setting in the app panel" })}
                              control={() => (
                                <SegmentedControl
                                  value={String(grad.grainSize ?? 1)}
                                  onChange={(v) => setGrad({ ...grad, grainSize: Number(v) })}
                                  options={[
                                    { value: "1", label: intl.formatMessage({ defaultMessage: "Fine", description: "Option name in the app panel" }) },
                                    { value: "2", label: intl.formatMessage({ defaultMessage: "Film", description: "Option name in the app panel" }) },
                                    { value: "3", label: intl.formatMessage({ defaultMessage: "Coarse", description: "Option name in the app panel" }) },
                                  ]}
                                />
                              )}
                            />
                            <Checkbox label={intl.formatMessage({ defaultMessage: "Vivid mixing", description: "Label of a checkbox in the app panel" })} description={intl.formatMessage({ defaultMessage: "Keeps colours rich through the middle instead of going grey.", description: "Help text under a setting in the app panel" })} checked={grad.space === "oklch"} onChange={(_, v) => setGrad({ ...grad, space: v ? "oklch" : "oklab" })} />
                          </Rows>
                        </AccordionItem>
                      </Accordion>
                      </Rows>
                    </AccordionItem>
                  </Accordion>
                </Rows>
              </TabPanel>
              <TabPanel id="deck">
                <DeckPanel busy={busy} run={run} flow={flow} plain={plain} />
              </TabPanel>
              <TabPanel id="copy">
                <CopyPanel busy={busy} run={run} flow={flow} plain={plain} />
              </TabPanel>
            </TabPanels>
          </Rows>
        </Tabs></div>
      </Rows>
    </div>
  );
};
