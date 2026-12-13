import { PagePicker } from "./page_scope";
import type { PageScope } from "../../canva/actions";
// The deck-wide tools: global colours, Deck Details, parent slides (Deck tab),
// story view / Copy In, Text Scramble, handover (Copy tab), and tab leaders
// and tables (inside Fit). Every action is a fixed rule: no guessing.

import {
  Accordion,
  AccordionItem,
  Button,
  Checkbox,
  ColorSelector,
  FormField,
  MultilineInput,
  NumberInput,
  Rows,
  SegmentedControl,
  Text,
  TextInput,
  Title,
} from "@canva/app-ui-kit";
import { requestOpenExternalUrl } from "@canva/platform";
import { useIntl } from "react-intl";
import { useEffect, useState } from "react";
import type { FlowSettings, Report } from "../../canva/actions";
import type { DetailSettings, FoundColour, ParentSettings, ScrambleSettings, Snapshot } from "../../canva/deck";
import {
  DEFAULT_DETAILS,
  DEFAULT_PARENT,
  applyDetails,
  detachParent,
  designKey,
  exportCopy,
  exportDeck,
  handoverNotes,
  importCopy,
  loadFor,
  placeTable,
  pushParent,
  replaceColours,
  saveFor,
  scanColours,
  scrambleDeck,
  setTabs,
  switchMode,
} from "../../canva/deck";
import type { Palette, Swatch } from "../../engine/swatches";
import { autoName, stageShades, mergesWith, normHex, suggestDay, switchMap, uniqueNames } from "../../engine/swatches";
import type { Leader } from "../../engine/tabs";

type Run = (fn: () => Promise<Report>) => Promise<void>;
type Props = { busy: boolean; run: Run; flow: FlowSettings; plain: string };

const EMPTY_PALETTE: Palette = { swatches: [], mode: "night" };

/** Per-design storage: each deck keeps its own swatches, details and sends. */
function useDesignKey() {
  const [key, setKey] = useState<string | undefined>();
  useEffect(() => {
    void designKey().then(setKey);
  }, []);
  return key;
}

function usePerDesign<T>(kind: string, key: string | undefined, fallback: T): [T, (v: T) => void, boolean] {
  const [v, setV] = useState<T>(fallback);
  // true once the saved value is in: inputs that only read their first value wait for it
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!key) return;
    setV(loadFor(kind, key, fallback));
    setLoaded(true);
    // fallback is a constant, so only key and kind matter
  }, [key, kind]);
  const set = (next: T) => {
    setV(next);
    if (key) saveFor(kind, key, next);
  };
  return [v, set, loaded];
}

/** Which mode the deck is in, from colours only one mode uses. undefined: can't tell. */
async function deckMode(p: Palette): Promise<"night" | "day" | "mixed" | undefined> {
  const pairs = p.swatches.filter((s) => s.day && normHex(s.day) !== normHex(s.night));
  const nights = new Set(pairs.map((s) => normHex(s.night)));
  const days = new Set(pairs.map((s) => normHex(s.day)));
  const used = new Set((await scanColours("deck")).map((c) => normHex(c.hex)));
  const nightOnly = [...nights].some((h) => !days.has(h) && used.has(h));
  const dayOnly = [...days].some((h) => !nights.has(h) && used.has(h));
  if (nightOnly && dayOnly) return "mixed";
  return nightOnly ? "night" : dayOnly ? "day" : undefined;
}

// ---------------- DECK TAB ----------------

export const DeckPanel = ({ busy, run, plain }: Props) => {
  const intl = useIntl();
  const key = useDesignKey();
  const [palette, setPalette] = usePerDesign<Palette>("palette", key, EMPTY_PALETTE);
  // new colours not yet applied, by the swatch's place in the list (names can repeat and change)
  const [pending, setPending] = useState<Record<number, string>>({});
  const [details, setDetails, detailsLoaded] = usePerDesign<DetailSettings>("details", key, DEFAULT_DETAILS);
  const [parent, setParent, parentLoaded] = usePerDesign<ParentSettings>("parent", key, DEFAULT_PARENT);
  const [colourScope, setColourScope] = useState<PageScope>("deck");
  const [withDetails, setWithDetails] = useState(true);

  const current = (s: Swatch) => (palette.mode === "day" ? (s.day ?? s.night) : s.night);

  const find = () =>
    run(async () => {
      const found: FoundColour[] = await scanColours("deck");
      // one swatch per colour: when two share a colour (one was changed to match the other) the first stands for both
      const known = new Map<string, Swatch>();
      for (const s of palette.swatches) {
        const h = normHex(current(s)) ?? "";
        if (!known.has(h)) known.set(h, s);
      }
      const swatches = found.map((f, i) => known.get(f.hex) ?? { name: autoName(f.hex, i), night: f.hex });
      // keep swatches the deck no longer uses, at the end, so names aren't lost
      const dropped: string[] = [];
      for (const s of palette.swatches) {
        if (swatches.includes(s)) continue;
        if (known.get(normHex(current(s)) ?? "") === s) swatches.push(s);
        else dropped.push(s.name);
      }
      setPalette({ ...palette, swatches: uniqueNames(swatches) });
      setPending({});
      return {
        ok: true,
        message: found.length ? `Found ${found.length} colours. Name them, then change any of them.` : "No colours found.",
        notes: dropped.length ? [`Dropped ${dropped.join(", ")}: the same colour as another swatch, so the deck can't tell them apart.`] : [],
      };
    });

  const apply = () =>
    run(async () => {
      const map = new Map<string, string>();
      palette.swatches.forEach((s, i) => {
        const from = normHex(current(s));
        const to = normHex(pending[i]);
        if (from && to && from !== to) map.set(from, to);
      });
      // exact matching can't tell two swatches apart once they share a colour: say so
      const merges = mergesWith(palette.swatches.map(current), palette.swatches.map((_s, i) => pending[i]));
      const r = await replaceColours(map, colourScope);
      if (colourScope !== "deck") {
        if (r.ok) setPending({});
        return r;
      }
      if (r.ok) {
        setPalette({
          ...palette,
          swatches: palette.swatches.map((s, i) => {
            const to = normHex(pending[i]);
            if (!to) return s;
            return palette.mode === "day" ? { ...s, day: to } : { ...s, night: to };
          }),
        });
        setPending({});
      }
      if (!r.ok || merges.length === 0) return r;
      return { ...r, notes: [...merges.slice(0, 6).map(([a, b, c]) => `${palette.swatches[a].name} and ${palette.swatches[b].name} are now both ${c}. From here they change together; Undo now if that isn't wanted.`), ...(r.notes ?? [])] };
    });

  const flip = (to: "night" | "day") =>
    run(async () => {
      // the mode is stored in this browser; read the deck itself so another browser can't double-switch it
      const inDeck = await deckMode(palette);
      if (inDeck === "mixed") return { ok: false, message: "This deck uses both night-only and day-only colours, so switching would mix them further. Fix those colours by hand first (Look for colours again shows them)." };
      const now = inDeck ?? palette.mode;
      if (now !== palette.mode) setPalette({ ...palette, mode: now });
      if (to === now) return { ok: true, message: `The deck is already ${to}.` };
      const missing = palette.swatches.filter((s) => !s.day).length;
      if (missing === palette.swatches.length) return { ok: false, message: "Give the swatches day colours first (or press Suggest day colours)." };
      const r = await switchMode(palette, switchMap(palette, to), to);
      if (r.ok) setPalette({ ...palette, mode: to });
      else if (now !== palette.mode) setPalette({ ...palette, mode: now });
      return missing ? { ...r, notes: [...(r.notes ?? []), `${missing} ${missing === 1 ? "swatch has" : "swatches have"} no day colour, so ${missing === 1 ? "it stays" : "they stay"} the same.`] } : r;
    });

  const rename = (i: number, name: string) => setPalette({ ...palette, swatches: palette.swatches.map((s, j) => (j === i ? { ...s, name } : s)) });
  const setDay = (i: number, day: string) => setPalette({ ...palette, swatches: palette.swatches.map((s, j) => (j === i ? { ...s, day } : s)) });
  const dirty = Object.keys(pending).length > 0;

  return (
    <Rows spacing="2u">
      <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Colours", description: "Section heading in the app panel" })}</Title>
      <Text size="small">{intl.formatMessage({ defaultMessage: "Name the deck''s colours. Change a swatch and every use of that exact colour changes, on every page. Pictures keep theirs.", description: "Help text in the app panel" })}</Text>
      <Button variant="secondary" stretch loading={busy} onClick={find}>
        {palette.swatches.length ? intl.formatMessage({ defaultMessage: "Look for colours again", description: "Text in a Button in the app panel" }) : intl.formatMessage({ defaultMessage: "Find this deck''s colours", description: "Text in a Button in the app panel" })}
      </Button>
      {palette.swatches.length > 0 && (
        <>
          <FormField
            label={intl.formatMessage({ defaultMessage: "Deck mode", description: "Label of a setting in the app panel" })}
            description={intl.formatMessage({ defaultMessage: "Each swatch can have a day version. Switching swaps every night colour for its day colour (and back).", description: "Help text under a setting in the app panel" })}
            control={() => (
              <SegmentedControl
                value={palette.mode}
                onChange={(v) => void flip(v as "night" | "day")}
                options={[
                  { value: "night", label: intl.formatMessage({ defaultMessage: "Night", description: "Option name in the app panel" }) },
                  { value: "day", label: intl.formatMessage({ defaultMessage: "Day", description: "Option name in the app panel" }) },
                ]}
              />
            )}
          />
          {palette.swatches.map((s, i) => (
            <Rows spacing="1u" key={`${i}-${s.night}`}>
              <TextInput value={s.name} onChange={(v) => rename(i, v)} />
              <FormField label={palette.mode === "day" ? intl.formatMessage({ defaultMessage: "Day colour (in use)", description: "Label of a setting in the app panel" }) : intl.formatMessage({ defaultMessage: "Colour (in use)", description: "Label of a setting in the app panel" })} control={() => <ColorSelector color={pending[i] ?? current(s)} onChange={(c) => setPending({ ...pending, [i]: c })} />} />
              {palette.mode === "night" && <FormField label={intl.formatMessage({ defaultMessage: "Day version", description: "Label of a setting in the app panel" })} control={() => <ColorSelector color={s.day ?? suggestDay(s.night)} onChange={(c) => setDay(i, c)} />} />}
            </Rows>
          ))}
          {dirty&&<Button variant="tertiary" stretch disabled={busy||Object.keys(pending).length!==1} onClick={()=>run(async()=>{
            const result=stageShades(palette.swatches.map(current),pending);
            setPending(result);
            return {ok:true,message:"Added "+(Object.keys(result).length-1)+" exact shades. Check the swatches before applying."};
          })}>{intl.formatMessage({defaultMessage:"Include tints and shades · 10% steps",description:"Extend one pending swatch to exact sRGB mixtures with white and black"})}</Button>}
          <PagePicker scope={colourScope} onChange={setColourScope}/>
          <Button variant="primary" stretch loading={busy} disabled={!dirty} onClick={apply}>{intl.formatMessage({ defaultMessage: "Apply colour changes", description: "Button label in the app panel" })}</Button>
          <Button variant="tertiary" stretch disabled={busy} onClick={() => setPalette({ ...palette, swatches: palette.swatches.map((s) => ({ ...s, day: s.day ?? suggestDay(s.night) })) })}>{intl.formatMessage({ defaultMessage: "Suggest day colours", description: "Button label in the app panel" })}</Button>
        </>
      )}

      <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Deck details", description: "Section heading in the app panel" })}</Title>
      <Text size="small">{intl.formatMessage({ defaultMessage: "Type '{'title'}', '{'version'}', '{'date'}', '{'footer'}', '{'client'}' or '{'page'}' / '{'pages'}' into any text. Fill them in here once; Update changes them on every page.", description: "Help text in the app panel" })}</Text>
      {(["title", "subtitle", "client", "version", "date", "footer"] as const).map((f) => (
        <FormField key={f} label={f[0].toUpperCase() + f.slice(1)} control={() => <TextInput value={details.values[f] ?? ""} onChange={(v) => setDetails({ ...details, values: { ...details.values, [f]: v } })} />} />
      ))}
      <FormField label={intl.formatMessage({ defaultMessage: "Numbering starts on page", description: "Label of a setting in the app panel" })} description={intl.formatMessage({ defaultMessage: "Pages before it get no number; that page shows 01.", description: "Help text under a setting in the app panel" })} control={() => <NumberInput key={`first-${detailsLoaded}`} defaultValue={details.firstNumbered} min={1} max={500} onChangeComplete={(v) => v !== undefined && setDetails({ ...details, firstNumbered: v })} />} />
      <Checkbox label={intl.formatMessage({ defaultMessage: "Two-digit numbers (07 / 20)", description: "Label of a checkbox in the app panel" })} checked={details.pad} onChange={(_, v) => setDetails({ ...details, pad: v })} />
      <Accordion><AccordionItem title={intl.formatMessage({defaultMessage:"Numbering and custom fields",description:"Deck settings"})}><Rows spacing="1u">
        <Checkbox label={intl.formatMessage({defaultMessage:"Place missing page numbers at bottom right",description:"Deck settings"})} checked={!!details.addNumbers} onChange={(_,v)=>setDetails({...details,addNumbers:v})}/>
        <Checkbox label={intl.formatMessage({defaultMessage:"Roman numerals",description:"Deck settings"})} checked={!!details.roman} onChange={(_,v)=>setDetails({...details,roman:v})}/>
        <FormField label={intl.formatMessage({defaultMessage:"Prefix",description:"Deck settings"})} control={()=><TextInput value={details.prefix??""} onChange={v=>setDetails({...details,prefix:v})}/>}/>
        <FormField label={intl.formatMessage({defaultMessage:"Skip pages, e.g. 2, 5-7",description:"Deck settings"})} control={()=><TextInput value={details.omit??""} onChange={v=>setDetails({...details,omit:v})}/>}/>
        <FormField label={intl.formatMessage({defaultMessage:"Restart chapters · page=prefix",description:"Deck settings"})} control={()=><MultilineInput minRows={2} value={details.chapters??""} onChange={v=>setDetails({...details,chapters:v})}/>}/>
        <FormField label={intl.formatMessage({defaultMessage:"Fields · name=value or @name=page",description:"Deck settings"})} description={intl.formatMessage({defaultMessage:"One per line. Use @intro=3 for a link that follows page 3 on this device. Put '{'intro'}' in the text.",description:"Deck settings"})} control={()=><MultilineInput minRows={3} value={details.custom??""} onChange={v=>setDetails({...details,custom:v})}/>}/>
      </Rows></AccordionItem></Accordion>
      <Button variant="primary" stretch loading={busy} onClick={() => run(() => applyDetails(details))}>{intl.formatMessage({ defaultMessage: "Update details on every page", description: "Button label in the app panel" })}</Button>

      <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Parent page", description: "Section heading in the app panel" })}</Title>
      <Text size="small">{intl.formatMessage({ defaultMessage: "Put the repeating things (logo, footer, page number, frame) on one page, then push them to other pages. Next push replaces the copies. A copy you moved by hand is left alone.", description: "Help text in the app panel" })}</Text>
      <FormField label={intl.formatMessage({ defaultMessage: "Parent page", description: "Label of a setting in the app panel" })} control={() => <NumberInput key={`parent-${parentLoaded}`} defaultValue={parent.parent} min={1} max={500} onChangeComplete={(v) => v !== undefined && setParent({ ...parent, parent: v })} />} />
      <FormField label={intl.formatMessage({ defaultMessage: "Push to pages", description: "Label of a setting in the app panel" })} description={intl.formatMessage({ defaultMessage: "Use 2-20, odd, even or all with exclusions like !5", description: "Help text under a setting in the app panel" })} control={() => <TextInput value={parent.targets} onChange={(v) => setParent({ ...parent, targets: v })} placeholder={intl.formatMessage({ defaultMessage: "2-20", description: "Example text shown in an empty input" })} />} />
      <Checkbox label={intl.formatMessage({ defaultMessage: "Put the copies on top (else at the back)", description: "Label of a checkbox in the app panel" })} checked={parent.onTop} onChange={(_, v) => setParent({ ...parent, onTop: v })} />
      <Checkbox label={intl.formatMessage({ defaultMessage: "Fill deck details in the copies", description: "Label of a checkbox in the app panel" })} checked={withDetails} onChange={(_, v) => setWithDetails(v)} />
      <Button variant="primary" stretch loading={busy} disabled={!parent.targets.trim()} onClick={() => run(() => pushParent(parent, withDetails ? details : undefined))}>{intl.formatMessage({ defaultMessage: "Push parent to pages", description: "Button label in the app panel" })}</Button>
      <Button variant="tertiary" stretch disabled={busy||!plain} onClick={()=>run(()=>detachParent(plain))}>{intl.formatMessage({defaultMessage:"Detach selected text",description:"Parent page action"})}</Button>
    </Rows>
  );
};

// ---------------- TABS AND TABLES (inside Fit) ----------------

export const IndexSection = ({ busy, run, plain }: Props) => {
  const intl = useIntl();
  const [leader, setLeader] = useState<Leader>("dots");
  const [decimal,setDecimal]=useState(false);
  const [comma,setComma]=useState(false);
  const [csv, setCsv] = useState("");
  return (
    <Rows spacing="2u">
      <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Index and tables", description: "Section heading in the app panel" })}</Title>
      <Text size="small">{intl.formatMessage({ defaultMessage: "For contents pages: type each line as title, Tab, page number. Line up sets the numbers flush right with dot leaders. Press again after edits.", description: "Help text in the app panel" })}</Text>
      <FormField
        label={intl.formatMessage({ defaultMessage: "Leader", description: "Label of a setting in the app panel" })}
        control={() => (
          <SegmentedControl
            value={leader}
            onChange={(v) => setLeader(v as Leader)}
            options={[
              { value: "dots", label: intl.formatMessage({ defaultMessage: "Dots . . .", description: "Option name in the app panel" }) },
              { value: "none", label: intl.formatMessage({ defaultMessage: "Space", description: "Option name in the app panel" }) },
            ]}
          />
        )}
      />
      <Button variant="primary" stretch loading={busy} disabled={!plain} onClick={() => run(() => setTabs(plain, leader, "index"))}>{intl.formatMessage({ defaultMessage: "Line up index", description: "Button label in the app panel" })}</Button>
      <Checkbox label={intl.formatMessage({defaultMessage:"Align decimal points",description:"Table alignment"})} checked={decimal} onChange={(_,v)=>setDecimal(v)}/>
      {decimal&&<Checkbox label={intl.formatMessage({defaultMessage:"Use decimal commas",description:"Table alignment"})} checked={comma} onChange={(_,v)=>setComma(v)}/>}
      <Button variant="secondary" stretch disabled={!plain || busy} onClick={() => run(() => setTabs(plain, "none", "table", decimal?(comma?",":"."):undefined))}>{intl.formatMessage({ defaultMessage: "Line up as a table", description: "Button label in the app panel" })}</Button>
      <FormField label={intl.formatMessage({ defaultMessage: "Or paste a table (from a spreadsheet, or CSV)", description: "Label of a setting in the app panel" })} control={() => <MultilineInput value={csv} onChange={setCsv} minRows={3} placeholder={intl.formatMessage({ defaultMessage: "Item,Cost\nCrew,120000\nLocations,45000", description: "Example text shown in an empty input" })} />} />
      <Button variant="secondary" stretch disabled={!csv.trim() || busy} onClick={() => run(() => placeTable(csv, "none", decimal?(comma?",":"."):undefined))}>{intl.formatMessage({ defaultMessage: "Place table on this page", description: "Button label in the app panel" })}</Button>
    </Rows>
  );
};

// ---------------- COPY TAB ----------------

export const CopyPanel = ({ busy, run, flow }: Props) => {
  const intl = useIntl();
  const key = useDesignKey();
  const [story, setStory] = useState("");
  const [scr, setScr] = useState<ScrambleSettings>({ seed: "", keep: "", numbers: false });
  const [onCopy, setOnCopy] = useState(false);
  const [scope, setScope] = useState<PageScope>("deck");
  const [palette] = usePerDesign<Palette>("palette", key, EMPTY_PALETTE);
  const [last, setLast] = usePerDesign<Snapshot | undefined>("sent", key, undefined);
  const [notes, setNotes] = useState<{ text: string; copy: string } | undefined>();
  const [urls, setUrls] = useState<string[]>([]);

  return (
    <Rows spacing="2u">
      <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Story view", description: "Section heading in the app panel" })}</Title>
      <Text size="small">{intl.formatMessage({ defaultMessage: "Edit words here or in a document. Keep the bracketed slide keys. Reordered slides follow their keys. Columns, drop caps and parent copies stay in Canva.", description: "Help text in the app panel" })}</Text>
      <Button variant="secondary" stretch loading={busy} onClick={() => run(async () => {
        const r = await exportCopy();
        setStory(r.text);
        return { ok: true, message: `${r.boxes} text boxes, in reading order.` };
      })}>{intl.formatMessage({ defaultMessage: "Get the deck''s copy", description: "Button label in the app panel" })}</Button>
      <MultilineInput value={story} onChange={setStory} minRows={8} maxRows={20} placeholder={intl.formatMessage({ defaultMessage: "=== Slide 01 [key] ===\nTITLE: The title\nBODY: First line\n  continues here", description: "Example text shown in an empty input" })} />
      <Button variant="primary" stretch loading={busy} disabled={!story.trim()} onClick={() => run(() => importCopy(story, flow))}>{intl.formatMessage({ defaultMessage: "Copy In", description: "Button label in the app panel" })}</Button>
      <Accordion>
        <AccordionItem title={intl.formatMessage({ defaultMessage: "The format", description: "Heading of a collapsible section in the app panel" })}>
          <Text size="small">{intl.formatMessage({ defaultMessage: "Keep the full slide header including its key. Each box is a line LABEL: text, where the label is DISPLAY, TITLE, HEADING, BODY or SMALL (BODY 2 for the second body box). A new paragraph in the same box goes on its own line, indented two spaces. Copy In never adds or removes boxes; it only changes words.", description: "Help text in the app panel" })}</Text>
        </AccordionItem>
      </Accordion>

      <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Text Scramble", description: "Section heading in the app panel" })}</Title>
      <Text size="small">{intl.formatMessage({ defaultMessage: "Swap every word for an invented word of the same length and shape, keeping all styling. For sharing a layout without its words. Use it on a copy of the deck.", description: "Help text in the app panel" })}</Text>
      <Checkbox label={intl.formatMessage({ defaultMessage: "I''m working on a copy of the deck", description: "Label of a checkbox in the app panel" })} checked={onCopy} onChange={(_, v) => setOnCopy(v)} />
      <FormField label={intl.formatMessage({ defaultMessage: "Words to keep (one per line)", description: "Label of a setting in the app panel" })} control={() => <MultilineInput value={scr.keep} onChange={(v) => setScr({ ...scr, keep: v })} minRows={2} placeholder={intl.formatMessage({ defaultMessage: "Logline\nEpisode", description: "Example text shown in an empty input" })} />} />
      <FormField label={intl.formatMessage({defaultMessage:"Exact phrases to keep · one per line",description:"Text Scramble"})} control={()=><MultilineInput minRows={2} value={scr.phrases??""} onChange={v=>setScr({...scr,phrases:v})}/>}/>
      <Checkbox label={intl.formatMessage({ defaultMessage: "Scramble numbers too", description: "Label of a checkbox in the app panel" })} checked={scr.numbers} onChange={(_, v) => setScr({ ...scr, numbers: v })} />
      <FormField label={intl.formatMessage({ defaultMessage: "Seed (same seed, same words)", description: "Label of a setting in the app panel" })} control={() => <TextInput value={scr.seed} onChange={(v) => setScr({ ...scr, seed: v })} placeholder={intl.formatMessage({ defaultMessage: "any word", description: "Example text shown in an empty input" })} />} />
      <PagePicker scope={scope} onChange={setScope}/>
      <Button variant="primary" stretch loading={busy} disabled={!onCopy} onClick={() => run(() => scrambleDeck(scope, scr, flow))}>{intl.formatMessage({ defaultMessage: "Scramble", description: "Button label in the app panel" })}</Button>

      <Title size="xsmall">{intl.formatMessage({ defaultMessage: "Handover", description: "Section heading in the app panel" })}</Title>
      <Text size="small">{intl.formatMessage({ defaultMessage: "A sheet for whoever gets the deck: fonts, colours, all the copy, and what changed since you last marked it sent.", description: "Help text in the app panel" })}</Text>
      <Button variant="secondary" stretch loading={busy} onClick={() => run(async () => {
        const n = await handoverNotes(palette.swatches.length ? palette : undefined, last);
        setNotes(n);
        return { ok: true, message: "Handover notes ready below. Select all and copy." };
      })}>{intl.formatMessage({ defaultMessage: "Make handover notes", description: "Button label in the app panel" })}</Button>
      {notes && <MultilineInput value={notes.text} onChange={() => undefined} minRows={8} maxRows={20} />}
      {notes && (
        <Button variant="tertiary" stretch disabled={busy} onClick={() => {
          setLast({ at: new Date().toISOString().slice(0, 16).replace("T", " "), copy: notes.copy });
          void run(async () => ({ ok: true, message: "Marked as sent. Next time, the notes list what changed since now." }));
        }}>{intl.formatMessage({ defaultMessage: "Mark this version as sent", description: "Button label in the app panel" })}</Button>
      )}
      <Button variant="secondary" stretch loading={busy} onClick={() => run(async () => {
        const r = await exportDeck();
        setUrls(r.urls);
        return { ok: r.ok, message: r.message };
      })}>{intl.formatMessage({ defaultMessage: "Export PDF and PowerPoint", description: "Button label in the app panel" })}</Button>
      {urls.map((u, i) => (
        <Button key={u} variant="tertiary" stretch onClick={() => void requestOpenExternalUrl({ url: u })}>
          {intl.formatMessage({ defaultMessage: "Download file {value}", description: "Text in a Button in the app panel" }, { value: i + 1 })}
        </Button>
      ))}
      <Text size="small" tone="tertiary">{intl.formatMessage({ defaultMessage: "Old-style (lowercase) numbers come from font copies, not the app: see the fonts folder in the project.", description: "Help text in the app panel" })}</Text>
    </Rows>
  );
};
