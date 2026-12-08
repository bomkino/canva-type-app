// The panel. Six tabs, one big button each, good defaults; the finer
// settings sit behind "More settings" so it never feels like a cockpit.

import {
  Accordion,
  AccordionItem,
  Alert,
  Button,
  Checkbox,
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
import { useEffect, useMemo, useState } from "react";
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

const GRADIENT_PRESETS: { label: string; spec: GradientSpec }[] = [
  { label: "Aurora", spec: { kind: "aurora", angle: 0, easing: "smooth", grain: 0.2, warp: 0.5, stops: [stop("#07080F", 0), stop("#2FBF8F", 0.5), stop("#8E3BC7", 1)] } },
  { label: "Silk", spec: { kind: "linear", angle: 100, easing: "smooth", grain: 0.18, warp: 0.45, space: "oklch", stops: [stop("#F7A3D3", 0), stop("#EF633D", 0.5), stop("#171715", 1)] } },
  { label: "Peach mesh", spec: { kind: "mesh", angle: 0, easing: "smooth", grain: 0.22, warp: 0.2, stops: [stop("#F7A3D3", 0), stop("#EF633D", 0.33), stop("#2A1230", 0.66), stop("#F4F0E7", 1)] } },
  { label: "Plum glow", spec: { kind: "radial", angle: 0, easing: "soft", grain: 0.3, warp: 0.2, vignette: 0.45, center: { x: 0.3, y: 0.35 }, stops: [stop("#8E3B6B", 0), stop("#2A1230", 0.55), stop("#0E0710", 1)] } },
  { label: "Halo", spec: { kind: "conic", angle: 0, easing: "smooth", grain: 0.2, warp: 0.25, vignette: 0.35, space: "oklch", stops: [stop("#D24599", 0), stop("#F2B134", 0.5), stop("#D24599", 1)] } },
  { label: "Night", spec: { kind: "linear", angle: 90, easing: "smooth", grain: 0.25, vignette: 0.3, stops: [stop("#1B1530", 0), stop("#06060A", 1)] } },
  { label: "Paper", spec: { kind: "corner", angle: 0, easing: "soft", grain: 0.45, warp: 0.15, stops: [stop("#F4F0E7", 0), stop("#D7B7A9", 1)] } },
  { label: "Fade to black", spec: { kind: "linear", angle: 90, easing: "soft", grain: 0.15, stops: [stop("#000000", 0, 0), stop("#000000", 1, 0.85)] } },
];

const KINDS: { value: GradientKind; label: string }[] = [
  { value: "linear", label: "Straight" },
  { value: "radial", label: "Glow" },
  { value: "corner", label: "Corner" },
  { value: "conic", label: "Halo (sweep)" },
  { value: "mesh", label: "Mesh (colour pools)" },
  { value: "aurora", label: "Aurora (curtains of light)" },
];

const SIDES: { value: FlowSettings["side"]; label: string }[] = [
  { value: "auto", label: "Widest side (best)" },
  { value: "left", label: "Left of it" },
  { value: "right", label: "Right of it" },
  { value: "both", label: "Both sides (jumps across)" },
  { value: "jump", label: "Skip past it (above and below)" },
  { value: "inside", label: "Inside the shape" },
];

export const App = () => {
  const saved = useMemo(loadSaved, []);
  const [plain, setPlain] = useState<string>("");
  const [count, setCount] = useState(0);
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
  const [scope, setScope] = useState<"page" | "deck">("deck");
  const [cleanups, setCleanups] = useState<Set<CleanupId>>(new Set(saved.cleanups));
  const [names, setNames] = useState(saved.names);
  const [styleIds, setStyleIds] = useState<Set<string>>(new Set(saved.styleIds));
  const [custom, setCustom] = useState({ pattern: "", bold: true, italic: false, color: "" });
  const [so, setSo] = useState<StandOutOptions>(DEFAULT_STAND_OUT);
  const [grad, setGrad] = useState<GradientSpec>(GRADIENT_PRESETS[0].spec);
  const [preview, setPreview] = useState("");
  const [teachName, setTeachName] = useState("");
  const [taught, setTaught] = useState(taughtFontNames());

  useEffect(
    () =>
      selection.registerOnChange({
        scope: "plaintext",
        onChange: async (e) => {
          setCount(e.count);
          if (e.count === 0) return setPlain("");
          const d = await e.read();
          setPlain(d.contents[0]?.text ?? "");
        },
      }),
    [],
  );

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
    try {
      setPreview(gradientDataUrl(grad, 320, 180));
    } catch {
      setPreview("");
    }
  }, [grad]);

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

  const needText = !plain;
  const hint = needText
    ? "Select a text box on the page."
    : count > 1
      ? `${count} boxes selected. Buttons act on the first: “${plain.slice(0, 30).replace(/\s+/g, " ")}…”`
      : `Selected: “${plain.slice(0, 40).replace(/\s+/g, " ")}${plain.length > 40 ? "…" : ""}”`;

  const styleRules: StyleRule[] = [
    ...STYLE_PRESETS.filter((r) => styleIds.has(r.id)),
    ...(custom.pattern
      ? [
          {
            id: "custom",
            label: "Custom",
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
    <div className={styles.scrollContainer}>
      <Rows spacing="2u">
        <Title size="small">Set your type</Title>
        <Text size="small" tone="tertiary">
          {hint}
        </Text>
        {report && (
          <Alert tone={report.ok ? "positive" : "critical"} onDismiss={() => setReport(undefined)}>
            {report.message}
            {report.notes?.length ? " " + report.notes.join(" ") : ""}
          </Alert>
        )}
        <Tabs>
          <Rows spacing="2u">
            <TabList>
              <Tab id="flow">Flow</Tab>
              <Tab id="fit">Fit</Tab>
              <Tab id="look">Look</Tab>
              <Tab id="gradient">Stand out</Tab>
              <Tab id="deck">Deck</Tab>
              <Tab id="copy">Copy</Tab>
            </TabList>
            <TabPanels>
              {/* ---------------- FLOW ---------------- */}
              <TabPanel id="flow">
                <Rows spacing="2u">
                  <Text size="small">
                    Prettier lines, no lonely last words. Put the text over a picture or shape and it flows around it. Cut-outs (background removed) wrap around the person.
                  </Text>
                  <Button variant="primary" stretch loading={busy} disabled={needText} onClick={() => run(() => flowSelected(plain, flow))}>
                    Flow text
                  </Button>
                  <FormField
                    label="Drop cap"
                    control={() => (
                      <SegmentedControl
                        value={capLines}
                        onChange={setCapLines}
                        options={[
                          { value: "2", label: "2 lines" },
                          { value: "3", label: "3 lines" },
                          { value: "4", label: "4 lines" },
                        ]}
                      />
                    )}
                  />
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => addDropCap(plain, Number(capLines), flow))}>
                    Add drop cap
                  </Button>
                  <FormField
                    label="Columns"
                    control={() => (
                      <SegmentedControl
                        value={cols}
                        onChange={setCols}
                        options={[
                          { value: "1", label: "1" },
                          { value: "2", label: "2" },
                          { value: "3", label: "3" },
                        ]}
                      />
                    )}
                  />
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => makeColumns(plain, Number(cols), 40, flow))}>
                    Set columns
                  </Button>
                  <FormField
                    label="Space between paragraphs"
                    control={() => (
                      <SegmentedControl
                        value={paraSpace}
                        onChange={setParaSpace}
                        options={[
                          { value: "0", label: "None" },
                          { value: "0.35", label: "S" },
                          { value: "0.6", label: "M" },
                          { value: "1", label: "L" },
                        ]}
                      />
                    )}
                  />
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => spaceParagraphs(plain, Number(paraSpace), flow))}>
                    Set paragraph space
                  </Button>
                  <Text size="small" tone="tertiary">
                    Edited the words? Press Re-flow. It re-sets everything this app made.
                  </Text>
                  <Button variant="secondary" stretch disabled={busy} onClick={() => run(() => reflowAll(flow, "page"))}>
                    Re-flow this page
                  </Button>
                  <Button variant="tertiary" stretch disabled={busy} onClick={() => run(() => reflowAll(flow, "deck"))}>
                    Re-flow the whole deck
                  </Button>
                  <Button variant="tertiary" stretch disabled={needText || busy} onClick={() => run(() => restoreSelected(plain))}>
                    Back to original text
                  </Button>
                  <Accordion>
                    <AccordionItem title="More settings">
                      <Rows spacing="2u">
                        <FormField
                          label="Lines"
                          control={() => (
                            <SegmentedControl
                              value={flow.mode}
                              onChange={(v) => setFlow({ ...flow, mode: v as FlowSettings["mode"] })}
                              options={[
                                { value: "pretty", label: "Pretty" },
                                { value: "balance", label: "Balanced" },
                                { value: "greedy", label: "Plain" },
                              ]}
                            />
                          )}
                        />
                        <FormField
                          label="Wrap around"
                          control={() => (
                            <SegmentedControl
                              value={flow.shape}
                              onChange={(v) => setFlow({ ...flow, shape: v as FlowSettings["shape"] })}
                              options={[
                                { value: "auto", label: "Auto" },
                                { value: "box", label: "Box" },
                                { value: "circle", label: "Circle" },
                              ]}
                            />
                          )}
                        />
                        <FormField
                          label="Text goes"
                          control={() => <Select stretch value={flow.side} options={SIDES} onChange={(v) => setFlow({ ...flow, side: v })} />}
                        />
                        <Checkbox
                          label="Hang quote marks"
                          description="Opening quotes sit outside the text edge, so the words line up (moves the box slightly left)."
                          checked={flow.hang}
                          onChange={(_, v) => setFlow({ ...flow, hang: v })}
                        />
                        <FormField
                          label={`Gap around pictures: ${flow.gap} px`}
                          control={() => <Slider min={0} max={120} step={2} value={flow.gap} onChange={(v) => setFlow({ ...flow, gap: v })} />}
                        />
                        <FormField
                          label="Line break type"
                          description="Try Soft if your text has paragraph spacing."
                          control={() => (
                            <SegmentedControl
                              value={flow.breakChar === "\n" ? "hard" : "soft"}
                              onChange={(v) => setFlow({ ...flow, breakChar: v === "hard" ? "\n" : "\u2028" })}
                              options={[
                                { value: "hard", label: "Standard" },
                                { value: "soft", label: "Soft" },
                              ]}
                            />
                          )}
                        />
                        <Button variant="tertiary" onClick={() => setFlow(DEFAULT_FLOW)}>
                          Reset to defaults
                        </Button>
                      </Rows>
                    </AccordionItem>
                  </Accordion>
                </Rows>
              </TabPanel>

              {/* ---------------- FIT ---------------- */}
              <TabPanel id="fit">
                <Rows spacing="2u">
                  <Text size="small">Make a headline fill its box exactly, in even lines.</Text>
                  <FormField
                    label="Up to"
                    control={() => (
                      <SegmentedControl
                        value={fitLines}
                        onChange={setFitLines}
                        options={[
                          { value: "1", label: "1 line" },
                          { value: "2", label: "2" },
                          { value: "3", label: "3" },
                          { value: "4", label: "4" },
                        ]}
                      />
                    )}
                  />
                  <Button variant="primary" stretch loading={busy} disabled={needText} onClick={() => run(() => fitSelected(plain, Number(fitLines), flow))}>
                    Fit headline to box
                  </Button>
                  <Title size="xsmall">Moments</Title>
                  <Text size="small">Turn the selected text into a big quote or a big number.</Text>
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => pullQuote(plain, flow))}>
                    Pull quote
                  </Button>
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => bigNumber(plain))}>
                    Big number
                  </Button>
                  <Title size="xsmall">Tidy the page</Title>
                  <Text size="small">One press, like auto layout. Press again after changes.</Text>
                  {(
                    [
                      ["stack", "Stack with even gaps"],
                      ["spread", "Spread evenly"],
                      ["grid", "Snap to grid"],
                      ["cards", "Lay out inside cards"],
                    ] as [TidyKind, string][]
                  ).map(([k, label]) => (
                    <Button key={k} variant={k === "stack" ? "primary" : "secondary"} stretch disabled={busy} onClick={() => run(() => tidyPage(k, tidyGap, tidyAlign))}>
                      {label}
                    </Button>
                  ))}
                  <FormField label={`Gap: ${tidyGap} px`} control={() => <Slider min={0} max={160} step={4} value={tidyGap} onChange={setTidyGap} />} />
                  <FormField
                    label="Inside cards, line up"
                    control={() => (
                      <SegmentedControl
                        value={tidyAlign}
                        onChange={(v) => setTidyAlign(v as "start" | "center" | "end")}
                        options={[
                          { value: "start", label: "Start" },
                          { value: "center", label: "Centre" },
                          { value: "end", label: "End" },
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
                  <FormField
                    label="Where"
                    control={() => (
                      <SegmentedControl
                        value={scope}
                        onChange={(v) => setScope(v as "page" | "deck")}
                        options={[
                          { value: "deck", label: "Whole deck" },
                          { value: "page", label: "This page" },
                        ]}
                      />
                    )}
                  />
                  <Title size="xsmall">Style Sync</Title>
                  <Text size="small">Finds your text styles by size. Change a style once and every matching paragraph follows.</Text>
                  <Button variant="primary" stretch loading={busy} onClick={() => run(async () => {
                    const r = await scanRoles(scope);
                    setRoles(r.roles);
                    setScanned(r.roles);
                    setScanId((n) => n + 1);
                    return { ok: true, message: `Found ${r.roles.length} styles in ${r.count} paragraphs.` };
                  })}>
                    Find my styles
                  </Button>
                  {roles.map((r, i) => (
                    <Rows key={r.id} spacing="1u">
                      <Text>
                        <strong>{r.label}</strong>
                        {r.fontName ? ` · ${r.fontName}` : ""}
                      </Text>
                      <FormField label="Size (px)" control={() => <NumberInput key={`s${scanId}${r.id}`} defaultValue={r.fontSize} min={1} max={800} onChangeComplete={(v) => { if (v !== undefined && Number.isFinite(v)) setRoles((rs) => rs.map((x, j) => (j === i ? { ...x, fontSize: v } : x))); }} />} />
                      <FormField label="Line height" control={() => <NumberInput key={`l${scanId}${r.id}`} defaultValue={r.lineHeight} min={0.5} max={2.5} step={0.05} onChangeComplete={(v) => { if (v !== undefined && Number.isFinite(v)) setRoles((rs) => rs.map((x, j) => (j === i ? { ...x, lineHeight: v } : x))); }} />} />
                      <FormField label="Letter spacing" control={() => <NumberInput key={`t${scanId}${r.id}`} defaultValue={r.letterSpacing} min={-200} max={800} step={5} onChangeComplete={(v) => { if (v !== undefined && Number.isFinite(v)) setRoles((rs) => rs.map((x, j) => (j === i ? { ...x, letterSpacing: v } : x))); }} />} />
                    </Rows>
                  ))}
                  {roles.length > 0 && (
                    <Button variant="primary" stretch disabled={busy} onClick={() => run(() => applyRoles(roles, scanned, scope))}>
                      Apply styles
                    </Button>
                  )}

                  <Title size="xsmall">Rules</Title>
                  <Text size="small">Clean-ups and automatic styling, like GREP but friendly.</Text>
                  {CLEANUPS.map((c) => (
                    <Checkbox
                      key={c.id}
                      label={c.label}
                      description={c.hint}
                      checked={cleanups.has(c.id)}
                      onChange={(_, on) => {
                        const n = new Set(cleanups);
                        if (on) n.add(c.id);
                        else n.delete(c.id);
                        setCleanups(n);
                      }}
                    />
                  ))}
                  <FormField label="Names to keep together (one per line)" control={() => <MultilineInput value={names} onChange={setNames} minRows={2} placeholder={"Ada Lovelace\nNew Line Cinema"} />} />
                  {STYLE_PRESETS.map((r) => (
                    <Checkbox
                      key={r.id}
                      label={r.label}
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
                    <AccordionItem title="Your own rule (advanced)">
                      <Rows spacing="1u">
                        <FormField label="Find (pattern)" description="A regular expression, e.g. \bS\d+\b" control={() => <TextInput value={custom.pattern} onChange={(v) => setCustom({ ...custom, pattern: v })} />} />
                        <Checkbox label="Bold" checked={custom.bold} onChange={(_, v) => setCustom({ ...custom, bold: v })} />
                        <Checkbox label="Italic" checked={custom.italic} onChange={(_, v) => setCustom({ ...custom, italic: v })} />
                        <FormField label="Colour (optional)" control={() => <TextInput value={custom.color} placeholder="#D24599" onChange={(v) => setCustom({ ...custom, color: v })} />} />
                      </Rows>
                    </AccordionItem>
                  </Accordion>
                  <Button variant="primary" stretch loading={busy} onClick={() => run(() => applyRules(cleanups, names.split("\n").map((s) => s.trim()).filter(Boolean), styleRules, scope, flow))}>
                    Apply rules
                  </Button>

                  <Title size="xsmall">Fonts</Title>
                  <Text size="small">
                    Spacing is exact for {bundledFontNames().length + taught.length} fonts. For your own brand fonts, add the font file once.
                  </Text>
                  <FormField label="Font name as it appears in Canva" control={() => <TextInput value={teachName} onChange={setTeachName} placeholder="PD Body" />} />
                  <FileInput
                    accept={[".ttf", ".otf", ".woff", ".woff2"]}
                    stretchButton
                    disabled={!teachName}
                    onDropAcceptedFiles={async (files) => {
                      const f = files[0];
                      if (!f) return;
                      await teachFont(teachName, f);
                      setTaught(taughtFontNames());
                      setReport({ ok: true, message: `Added ${teachName}. Spacing with it is now exact.` });
                    }}
                  />
                  {taught.map((t) => (
                    <FileInputItem key={t} label={t} onDeleteClick={() => { forgetFont(t); setTaught(taughtFontNames()); }} />
                  ))}
                </Rows>
              </TabPanel>

              {/* ---------------- GRADIENT ---------------- */}
              <TabPanel id="gradient">
                <Rows spacing="2u">
                  <Text size="small">Your picture melts into a colour where the text goes. Faces and the subject stay clear, and the text stands out on top.</Text>
                  <Text size="small" tone="tertiary">Select your text first (or nothing, for the biggest picture), then press.</Text>
                  <Button variant="primary" stretch loading={busy} onClick={() => run(() => standOut(plain, so))}>
                    Make text stand out
                  </Button>
                  <FormField
                    label="Melt into"
                    control={() => (
                      <SegmentedControl
                        value={so.colour}
                        onChange={(v) => setSo({ ...so, colour: v as StandOutOptions["colour"] })}
                        options={[
                          { value: "picture", label: "Picture's own" },
                          { value: "page", label: "Page colour" },
                          { value: "custom", label: "Pick" },
                        ]}
                      />
                    )}
                  />
                  {so.colour === "custom" && (
                    <Rows spacing="1u">
                      <ColorSelector color={so.custom} onChange={(c) => setSo({ ...so, custom: c })} />
                      <Checkbox label="Blend into a second colour" checked={!!so.custom2} onChange={(_, v) => setSo({ ...so, custom2: v ? "#2A1230" : undefined })} />
                      {so.custom2 && <ColorSelector color={so.custom2} onChange={(c) => setSo({ ...so, custom2: c })} />}
                    </Rows>
                  )}
                  <FormField
                    label="Colour comes in from"
                    control={() => (
                      <Select
                        stretch
                        value={so.side}
                        onChange={(v) => setSo({ ...so, side: v as StandOutOptions["side"] })}
                        options={[
                          { value: "auto", label: "Where my text is (best)" },
                          { value: "left", label: "Left" },
                          { value: "right", label: "Right" },
                          { value: "top", label: "Top" },
                          { value: "bottom", label: "Bottom" },
                        ]}
                      />
                    )}
                  />
                  <Accordion>
                    <AccordionItem title="Fine-tune">
                      <Rows spacing="2u">
                        <FormField label={`Reach: ${Math.round(so.reach * 100)}%`} description="How far the colour comes into the picture." control={() => <Slider min={10} max={100} value={Math.round(so.reach * 100)} onChange={(v) => setSo({ ...so, reach: v / 100 })} />} />
                        <FormField label={`Softness: ${Math.round(so.softness * 100)}%`} control={() => <Slider min={5} max={100} value={Math.round(so.softness * 100)} onChange={(v) => setSo({ ...so, softness: v / 100 })} />} />
                        <FormField label={`Melt the other edges: ${Math.round(so.edges * 100)}%`} control={() => <Slider min={0} max={100} value={Math.round(so.edges * 100)} onChange={(v) => setSo({ ...so, edges: v / 100 })} />} />
                        <FormField label={`Keep faces clear: ${Math.round(so.protect * 100)}%`} control={() => <Slider min={0} max={100} value={Math.round(so.protect * 100)} onChange={(v) => setSo({ ...so, protect: v / 100 })} />} />
                        <FormField label={`Organic edge: ${Math.round(so.warp * 100)}%`} control={() => <Slider min={0} max={100} value={Math.round(so.warp * 100)} onChange={(v) => setSo({ ...so, warp: v / 100 })} />} />
                        <FormField label={`Grain: ${Math.round(so.grain * 100)}%`} control={() => <Slider min={0} max={100} value={Math.round(so.grain * 100)} onChange={(v) => setSo({ ...so, grain: v / 100 })} />} />
                        <Checkbox label="Match the page background" description="Paints the page the same colour, so the picture sits in it seamlessly." checked={so.matchPage} onChange={(_, v) => setSo({ ...so, matchPage: v })} />
                        <Button variant="tertiary" onClick={() => setSo(DEFAULT_STAND_OUT)}>
                          Reset to defaults
                        </Button>
                      </Rows>
                    </AccordionItem>
                  </Accordion>
                  <Title size="xsmall">Quick shade</Title>
                  <Text size="small">No room to melt the picture? Adds a soft shade right behind the selected text.</Text>
                  <Button variant="secondary" stretch disabled={needText || busy} onClick={() => run(() => addShade(plain))}>
                    Shade behind text
                  </Button>
                  <Accordion>
                    <AccordionItem title="Plain gradient backgrounds (extra)">
                      <Rows spacing="2u">
                      <Text size="small">Soft, organic gradients mixed like light, with fine grain so they never band on a projector.</Text>
                      {preview && <ImageCard thumbnailUrl={preview} alt="Gradient preview" ariaLabel="Gradient preview" borderRadius="standard" thumbnailAspectRatio={16 / 9} onClick={() => setGrad({ ...grad, seed: Math.floor(Math.random() * 9999) + 1 })} />}
                      <Text size="small" tone="tertiary">Click the preview for a new variation.</Text>
                      <FormField
                        label="Start from"
                        control={() => (
                          <Select
                            stretch
                            value={GRADIENT_PRESETS.find((p) => p.spec.kind === grad.kind && p.spec.stops === grad.stops)?.label ?? ""}
                            placeholder="Pick a look"
                            options={GRADIENT_PRESETS.map((p) => ({ value: p.label, label: p.label }))}
                            onChange={(v) => {
                              const p = GRADIENT_PRESETS.find((x) => x.label === v);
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
                      >
                        Use this page's colours
                      </Button>
                      <Button variant="primary" stretch loading={busy} onClick={() => run(() => addGradient(grad, "back"))}>
                        Add behind the page
                      </Button>
                      <Button variant="secondary" stretch disabled={busy} onClick={() => run(() => addGradient(grad, "front"))}>
                        Add as an overlay
                      </Button>
                      <Accordion>
                        <AccordionItem title="Make your own">
                          <Rows spacing="2u">
                            <FormField
                              label="Kind"
                              control={() => (
                                <Select stretch value={grad.kind} options={KINDS} onChange={(v) => setGrad({ ...grad, kind: v })} />
                              )}
                            />
                            {(grad.kind === "radial" || grad.kind === "conic") && (
                              <Rows spacing="1u">
                                <FormField label={`Centre across: ${Math.round((grad.center?.x ?? 0.5) * 100)}%`} control={() => <Slider min={0} max={100} value={Math.round((grad.center?.x ?? 0.5) * 100)} onChange={(v) => setGrad({ ...grad, center: { x: v / 100, y: grad.center?.y ?? 0.5 } })} />} />
                                <FormField label={`Centre down: ${Math.round((grad.center?.y ?? 0.5) * 100)}%`} control={() => <Slider min={0} max={100} value={Math.round((grad.center?.y ?? 0.5) * 100)} onChange={(v) => setGrad({ ...grad, center: { x: grad.center?.x ?? 0.5, y: v / 100 } })} />} />
                              </Rows>
                            )}
                            {(grad.kind === "linear" || grad.kind === "conic") && (
                              <FormField label={`Angle: ${grad.angle}°`} control={() => <Slider min={0} max={360} step={5} value={grad.angle} onChange={(v) => setGrad({ ...grad, angle: v })} />} />
                            )}
                            {grad.stops.map((s, i) => (
                              <Rows key={i} spacing="1u">
                                <Text size="small">Colour {i + 1}</Text>
                                {grad.stops.length > 2 && (
                                  <Button variant="tertiary" onClick={() => setGrad({ ...grad, stops: grad.stops.filter((_, j) => j !== i) })}>
                                    {`Remove colour ${i + 1}`}
                                  </Button>
                                )}
                                <ColorSelector color={s.color} onChange={(c) => setGrad({ ...grad, stops: grad.stops.map((x, j) => (j === i ? { ...x, color: c } : x)) })} />
                                <FormField label={`Opacity ${Math.round(s.alpha * 100)}%`} control={() => <Slider min={0} max={100} value={Math.round(s.alpha * 100)} onChange={(v) => setGrad({ ...grad, stops: grad.stops.map((x, j) => (j === i ? { ...x, alpha: v / 100 } : x)) })} />} />
                                <FormField label={`Position ${Math.round(s.at * 100)}%`} control={() => <Slider min={0} max={100} value={Math.round(s.at * 100)} onChange={(v) => setGrad({ ...grad, stops: grad.stops.map((x, j) => (j === i ? { ...x, at: v / 100 } : x)) })} />} />
                              </Rows>
                            ))}
                            <Button variant="tertiary" onClick={() => setGrad({ ...grad, stops: [...grad.stops, { color: "#888888", alpha: 1, at: 1 }].map((s, i, a) => ({ ...s, at: a.length > 1 ? i / (a.length - 1) : 0 })) })}>
                              Add a colour
                            </Button>
                            <FormField
                              label="Blend"
                              control={() => (
                                <SegmentedControl
                                  value={grad.easing}
                                  onChange={(v) => setGrad({ ...grad, easing: v as Easing })}
                                  options={[
                                    { value: "linear", label: "Even" },
                                    { value: "smooth", label: "Smooth" },
                                    { value: "soft", label: "Soft" },
                                    { value: "strong", label: "Strong" },
                                  ]}
                                />
                              )}
                            />
                            <FormField label={`Flow: ${Math.round((grad.warp ?? 0) * 100)}%`} description="Bends the colours like silk or smoke." control={() => <Slider min={0} max={100} value={Math.round((grad.warp ?? 0) * 100)} onChange={(v) => setGrad({ ...grad, warp: v / 100 })} />} />
                            <FormField label={`Flow size: ${(grad.warpScale ?? 1.2).toFixed(1)}`} control={() => <Slider min={5} max={30} value={Math.round((grad.warpScale ?? 1.2) * 10)} onChange={(v) => setGrad({ ...grad, warpScale: v / 10 })} />} />
                            <FormField label={`Vignette: ${Math.round((grad.vignette ?? 0) * 100)}%`} control={() => <Slider min={0} max={100} value={Math.round((grad.vignette ?? 0) * 100)} onChange={(v) => setGrad({ ...grad, vignette: v / 100 })} />} />
                            <FormField label={`Grain: ${Math.round(grad.grain * 100)}%`} control={() => <Slider min={0} max={100} value={Math.round(grad.grain * 100)} onChange={(v) => setGrad({ ...grad, grain: v / 100 })} />} />
                            <FormField
                              label="Grain size"
                              control={() => (
                                <SegmentedControl
                                  value={String(grad.grainSize ?? 1)}
                                  onChange={(v) => setGrad({ ...grad, grainSize: Number(v) })}
                                  options={[
                                    { value: "1", label: "Fine" },
                                    { value: "2", label: "Film" },
                                    { value: "3", label: "Coarse" },
                                  ]}
                                />
                              )}
                            />
                            <Checkbox label="Vivid mixing" description="Keeps colours rich through the middle instead of going grey." checked={grad.space === "oklch"} onChange={(_, v) => setGrad({ ...grad, space: v ? "oklch" : "oklab" })} />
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
        </Tabs>
      </Rows>
    </div>
  );
};
