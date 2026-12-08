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
import { useEffect, useState } from "react";
import type { FlowSettings, Report } from "../../canva/actions";
import type { DetailSettings, FoundColour, ParentSettings, ScrambleSettings, Snapshot } from "../../canva/deck";
import {
  DEFAULT_DETAILS,
  DEFAULT_PARENT,
  applyDetails,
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
import { autoName, normHex, suggestDay, switchMap } from "../../engine/swatches";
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

function usePerDesign<T>(kind: string, key: string | undefined, fallback: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(fallback);
  useEffect(() => {
    if (key) setV(loadFor(kind, key, fallback));
    // fallback is a constant, so only key and kind matter
  }, [key, kind]);
  const set = (next: T) => {
    setV(next);
    if (key) saveFor(kind, key, next);
  };
  return [v, set];
}

// ---------------- DECK TAB ----------------

export const DeckPanel = ({ busy, run }: Props) => {
  const key = useDesignKey();
  const [palette, setPalette] = usePerDesign<Palette>("palette", key, EMPTY_PALETTE);
  const [pending, setPending] = useState<Record<string, string>>({});
  const [details, setDetails] = usePerDesign<DetailSettings>("details", key, DEFAULT_DETAILS);
  const [parent, setParent] = usePerDesign<ParentSettings>("parent", key, DEFAULT_PARENT);
  const [withDetails, setWithDetails] = useState(true);

  const current = (s: Swatch) => (palette.mode === "day" ? (s.day ?? s.night) : s.night);

  const find = () =>
    run(async () => {
      const found: FoundColour[] = await scanColours("deck");
      const known = new Map<string, Swatch>();
      for (const s of palette.swatches) known.set(normHex(current(s)) ?? "", s);
      const swatches = found.map((f, i) => known.get(f.hex) ?? { name: autoName(f.hex, i), night: f.hex });
      // keep swatches the deck no longer uses, at the end, so names aren't lost
      for (const s of palette.swatches) if (!swatches.includes(s)) swatches.push(s);
      setPalette({ ...palette, swatches });
      setPending({});
      return { ok: true, message: found.length ? `Found ${found.length} colours. Name them, then change any of them.` : "No colours found." };
    });

  const apply = () =>
    run(async () => {
      const map = new Map<string, string>();
      for (const s of palette.swatches) {
        const from = normHex(current(s));
        const to = normHex(pending[s.name]);
        if (from && to && from !== to) map.set(from, to);
      }
      const r = await replaceColours(map, "deck");
      if (r.ok) {
        setPalette({
          ...palette,
          swatches: palette.swatches.map((s) => {
            const to = normHex(pending[s.name]);
            if (!to) return s;
            return palette.mode === "day" ? { ...s, day: to } : { ...s, night: to };
          }),
        });
        setPending({});
      }
      return r;
    });

  const flip = (to: "night" | "day") =>
    run(async () => {
      if (to === palette.mode) return { ok: true, message: `Already ${to}.` };
      const missing = palette.swatches.filter((s) => !s.day).length;
      if (missing === palette.swatches.length) return { ok: false, message: "Give the swatches day colours first (or press Suggest day colours)." };
      const r = await switchMode(palette, switchMap(palette, to), to);
      if (r.ok) setPalette({ ...palette, mode: to });
      return missing ? { ...r, notes: [...(r.notes ?? []), `${missing} ${missing === 1 ? "swatch has" : "swatches have"} no day colour, so ${missing === 1 ? "it stays" : "they stay"} the same.`] } : r;
    });

  const rename = (i: number, name: string) => setPalette({ ...palette, swatches: palette.swatches.map((s, j) => (j === i ? { ...s, name } : s)) });
  const setDay = (i: number, day: string) => setPalette({ ...palette, swatches: palette.swatches.map((s, j) => (j === i ? { ...s, day } : s)) });
  const dirty = Object.keys(pending).length > 0;

  return (
    <Rows spacing="2u">
      <Title size="xsmall">Colours</Title>
      <Text size="small">Name the deck's colours. Change a swatch and every use of that exact colour changes, on every page. Pictures keep theirs.</Text>
      <Button variant="secondary" stretch loading={busy} onClick={find}>
        {palette.swatches.length ? "Look for colours again" : "Find this deck's colours"}
      </Button>
      {palette.swatches.length > 0 && (
        <>
          <FormField
            label="Deck mode"
            description="Each swatch can have a day version. Switching swaps every night colour for its day colour (and back)."
            control={() => (
              <SegmentedControl
                value={palette.mode}
                onChange={(v) => void flip(v as "night" | "day")}
                options={[
                  { value: "night", label: "Night" },
                  { value: "day", label: "Day" },
                ]}
              />
            )}
          />
          {palette.swatches.map((s, i) => (
            <Rows spacing="1u" key={`${i}-${s.night}`}>
              <TextInput value={s.name} onChange={(v) => rename(i, v)} />
              <FormField label={palette.mode === "day" ? "Day colour (in use)" : "Colour (in use)"} control={() => <ColorSelector color={pending[s.name] ?? current(s)} onChange={(c) => setPending({ ...pending, [s.name]: c })} />} />
              {palette.mode === "night" && <FormField label="Day version" control={() => <ColorSelector color={s.day ?? suggestDay(s.night)} onChange={(c) => setDay(i, c)} />} />}
            </Rows>
          ))}
          <Button variant="primary" stretch loading={busy} disabled={!dirty} onClick={apply}>
            Apply colour changes
          </Button>
          <Button variant="tertiary" stretch disabled={busy} onClick={() => setPalette({ ...palette, swatches: palette.swatches.map((s) => ({ ...s, day: s.day ?? suggestDay(s.night) })) })}>
            Suggest day colours
          </Button>
        </>
      )}

      <Title size="xsmall">Deck details</Title>
      <Text size="small">Type {"{title}"}, {"{version}"}, {"{date}"}, {"{footer}"}, {"{client}"} or {"{page} / {pages}"} into any text. Fill them in here once; Update changes them on every page.</Text>
      {(["title", "subtitle", "client", "version", "date", "footer"] as const).map((f) => (
        <FormField key={f} label={f[0].toUpperCase() + f.slice(1)} control={() => <TextInput value={details.values[f] ?? ""} onChange={(v) => setDetails({ ...details, values: { ...details.values, [f]: v } })} />} />
      ))}
      <FormField label="Numbering starts on page" description="Pages before it get no number; that page shows 01." control={() => <NumberInput defaultValue={details.firstNumbered} min={1} max={500} onChangeComplete={(v) => v !== undefined && setDetails({ ...details, firstNumbered: v })} />} />
      <Checkbox label="Two-digit numbers (07 / 20)" checked={details.pad} onChange={(_, v) => setDetails({ ...details, pad: v })} />
      <Button variant="primary" stretch loading={busy} onClick={() => run(() => applyDetails(details))}>
        Update details on every page
      </Button>

      <Title size="xsmall">Parent page</Title>
      <Text size="small">Put the repeating things (logo, footer, page number, frame) on one page, then push them to other pages. Next push replaces the copies. A copy you moved by hand is left alone.</Text>
      <FormField label="Parent page" control={() => <NumberInput defaultValue={parent.parent} min={1} max={500} onChangeComplete={(v) => v !== undefined && setParent({ ...parent, parent: v })} />} />
      <FormField label="Push to pages" description="Like 2-20, or 3, 5, 9-12" control={() => <TextInput value={parent.targets} onChange={(v) => setParent({ ...parent, targets: v })} placeholder="2-20" />} />
      <Checkbox label="Put the copies on top (else at the back)" checked={parent.onTop} onChange={(_, v) => setParent({ ...parent, onTop: v })} />
      <Checkbox label="Fill deck details in the copies" checked={withDetails} onChange={(_, v) => setWithDetails(v)} />
      <Button variant="primary" stretch loading={busy} disabled={!parent.targets.trim()} onClick={() => run(() => pushParent(parent, withDetails ? details : undefined))}>
        Push parent to pages
      </Button>
    </Rows>
  );
};

// ---------------- TABS AND TABLES (inside Fit) ----------------

export const IndexSection = ({ busy, run, plain }: Props) => {
  const [leader, setLeader] = useState<Leader>("dots");
  const [csv, setCsv] = useState("");
  return (
    <Rows spacing="2u">
      <Title size="xsmall">Index and tables</Title>
      <Text size="small">For contents pages: type each line as title, Tab, page number. Line up sets the numbers flush right with dot leaders. Press again after edits.</Text>
      <FormField
        label="Leader"
        control={() => (
          <SegmentedControl
            value={leader}
            onChange={(v) => setLeader(v as Leader)}
            options={[
              { value: "dots", label: "Dots . . ." },
              { value: "none", label: "Space" },
            ]}
          />
        )}
      />
      <Button variant="primary" stretch loading={busy} disabled={!plain} onClick={() => run(() => setTabs(plain, leader, "index"))}>
        Line up index
      </Button>
      <Button variant="secondary" stretch disabled={!plain || busy} onClick={() => run(() => setTabs(plain, "none", "table"))}>
        Line up as a table
      </Button>
      <FormField label="Or paste a table (from a spreadsheet, or CSV)" control={() => <MultilineInput value={csv} onChange={setCsv} minRows={3} placeholder={"Item,Cost\nCrew,120000\nLocations,45000"} />} />
      <Button variant="secondary" stretch disabled={!csv.trim() || busy} onClick={() => run(() => placeTable(csv, "none"))}>
        Place table on this page
      </Button>
    </Rows>
  );
};

// ---------------- COPY TAB ----------------

export const CopyPanel = ({ busy, run, flow }: Props) => {
  const key = useDesignKey();
  const [story, setStory] = useState("");
  const [scr, setScr] = useState<ScrambleSettings>({ seed: "", keep: "", numbers: false });
  const [onCopy, setOnCopy] = useState(false);
  const [scope, setScope] = useState<"page" | "deck">("deck");
  const [palette] = usePerDesign<Palette>("palette", key, EMPTY_PALETTE);
  const [last, setLast] = usePerDesign<Snapshot | undefined>("sent", key, undefined);
  const [notes, setNotes] = useState<{ text: string; copy: string } | undefined>();
  const [urls, setUrls] = useState<string[]>([]);

  return (
    <Rows spacing="2u">
      <Title size="xsmall">Story view</Title>
      <Text size="small">All the deck's words in one place, slide by slide. Edit here (or in a doc), paste back, press Copy In. It checks every line first and changes nothing unless the whole thing matches the deck.</Text>
      <Button variant="secondary" stretch loading={busy} onClick={() => run(async () => {
        const r = await exportCopy();
        setStory(r.text);
        return { ok: true, message: `${r.boxes} text boxes, in reading order.` };
      })}>
        Get the deck's copy
      </Button>
      <MultilineInput value={story} onChange={setStory} minRows={8} maxRows={20} placeholder={"=== Slide 01 ===\nTITLE: The title\nBODY: First line\n  continues here"} />
      <Button variant="primary" stretch loading={busy} disabled={!story.trim()} onClick={() => run(() => importCopy(story, flow))}>
        Copy In
      </Button>
      <Accordion>
        <AccordionItem title="The format">
          <Text size="small">Each slide starts with === Slide 04 ===. Each box is a line LABEL: text, where the label is DISPLAY, TITLE, HEADING, BODY or SMALL (BODY 2 for the second body box). A new paragraph in the same box goes on its own line, indented two spaces. Copy In never adds or removes boxes; it only changes words.</Text>
        </AccordionItem>
      </Accordion>

      <Title size="xsmall">Text Scramble</Title>
      <Text size="small">Swap every word for an invented word of the same length and shape, keeping all styling. For sharing a layout without its words. Use it on a copy of the deck.</Text>
      <Checkbox label="I'm working on a copy of the deck" checked={onCopy} onChange={(_, v) => setOnCopy(v)} />
      <FormField label="Words to keep (one per line)" control={() => <MultilineInput value={scr.keep} onChange={(v) => setScr({ ...scr, keep: v })} minRows={2} placeholder={"Logline\nEpisode"} />} />
      <Checkbox label="Scramble numbers too" checked={scr.numbers} onChange={(_, v) => setScr({ ...scr, numbers: v })} />
      <FormField label="Seed (same seed, same words)" control={() => <TextInput value={scr.seed} onChange={(v) => setScr({ ...scr, seed: v })} placeholder="any word" />} />
      <SegmentedControl
        value={scope}
        onChange={(v) => setScope(v as "page" | "deck")}
        options={[
          { value: "page", label: "This page" },
          { value: "deck", label: "Whole deck" },
        ]}
      />
      <Button variant="primary" stretch loading={busy} disabled={!onCopy} onClick={() => run(() => scrambleDeck(scope, scr, flow))}>
        Scramble
      </Button>

      <Title size="xsmall">Handover</Title>
      <Text size="small">A sheet for whoever gets the deck: fonts, colours, all the copy, and what changed since you last marked it sent.</Text>
      <Button variant="secondary" stretch loading={busy} onClick={() => run(async () => {
        const n = await handoverNotes(palette.swatches.length ? palette : undefined, last);
        setNotes(n);
        return { ok: true, message: "Handover notes ready below. Select all and copy." };
      })}>
        Make handover notes
      </Button>
      {notes && <MultilineInput value={notes.text} onChange={() => undefined} minRows={8} maxRows={20} />}
      {notes && (
        <Button variant="tertiary" stretch disabled={busy} onClick={() => {
          setLast({ at: new Date().toISOString().slice(0, 16).replace("T", " "), copy: notes.copy });
          void run(async () => ({ ok: true, message: "Marked as sent. Next time, the notes list what changed since now." }));
        }}>
          Mark this version as sent
        </Button>
      )}
      <Button variant="secondary" stretch loading={busy} onClick={() => run(async () => {
        const r = await exportDeck();
        setUrls(r.urls);
        return { ok: r.ok, message: r.message };
      })}>
        Export PDF and PowerPoint
      </Button>
      {urls.map((u, i) => (
        <Button key={u} variant="tertiary" stretch onClick={() => void requestOpenExternalUrl({ url: u })}>
          {`Download file ${i + 1}`}
        </Button>
      ))}
      <Text size="small" tone="tertiary">Old-style (lowercase) numbers come from font copies, not the app: see the fonts folder in the project.</Text>
    </Rows>
  );
};
