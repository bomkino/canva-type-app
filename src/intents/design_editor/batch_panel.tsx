import { verifyTargets, type targetsFor } from "../../engine/preflight";
import { BatchReview, Pager } from "./batch_review";
import { cloneElement, useEffect, useMemo, useRef, useState } from "react";
import { useIntl } from "react-intl";
import {
  Button,
  Checkbox,
  FileInput,
  FormField,
  MultilineInput,
  NumberInput,
  Rows,
  Select,
  Text,
  TextInput,
  Accordion,
  AccordionItem,
  Alert,
} from "@canva/app-ui-kit";
import { selection } from "@canva/design";
import { requestFontSelection, upload, type Font, type ImageRef } from "@canva/asset";
import {
  commitBatch,
  currentSheet,
  defaults,
  fromSelection,
  itemLabel,
  words,
  planBatch,
  readBatchPages,
  type Batch,
  type Settings,
  type Sheet,
  type Tool,
  type Scope,
  type Property,
} from "../../canva/batch";
import type { Report } from "../../canva/actions";

type Props = {
  flagged?: ReturnType<typeof targetsFor>;
  texts: { current: string[] };
  busy: boolean;
  run: (fn: () => Promise<Report>) => Promise<void>;
};
const toggle = <T,>(items: T[], item: T) => (items.includes(item) ? items.filter((x) => x !== item) : [...items, item]);

async function uploadFiles(files: File[]) {
  if (
    new Set(files.map((f) => f.name)).size !== files.length ||
    files.some(
      (f) => !["image/png", "image/jpeg"].includes(f.type) || f.name !== f.name.trim() || /[\r\n]/.test(f.name),
    )
  )
    throw new Error("Use PNG or JPEG files with unique names and no leading or trailing spaces.");
  const refs = new Map<string, ImageRef>();
  for (const f of files) {
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Cannot open " + f.name));
      reader.readAsDataURL(f);
    });
    const image = await upload({
      type: "image",
      name: f.name,
      mimeType: f.type === "image/png" ? "image/png" : "image/jpeg",
      url,
      thumbnailUrl: url,
      aiDisclosure: "none",
    });
    await image.whenUploaded();
    refs.set(f.name, image.ref);
  }
  return refs;
}

export function BatchPanel({ busy, run, texts, flagged }: Props) {
  const intl = useIntl();
  const tools: Record<Tool, string> = {
    find: intl.formatMessage({ defaultMessage: "Find and replace text", description: "Batch command" }),
    serial: intl.formatMessage({ defaultMessage: "Number boxes", description: "Batch command" }),
    style: intl.formatMessage({ defaultMessage: "Find and replace style", description: "Batch tool control" }),
    fit: intl.formatMessage({ defaultMessage: "Fit headlines", description: "Batch tool control" }),
    select: intl.formatMessage({ defaultMessage: "Select same", description: "Batch tool control" }),
    properties: intl.formatMessage({ defaultMessage: "Paste properties", description: "Batch tool control" }),
    cells: intl.formatMessage({ defaultMessage: "Paste into boxes", description: "Batch tool control" }),
    split: intl.formatMessage({ defaultMessage: "Split paragraphs", description: "Batch tool control" }),
    join: intl.formatMessage({ defaultMessage: "Join text", description: "Batch tool control" }),
    gap: intl.formatMessage({ defaultMessage: "Copy spacing", description: "Batch tool control" }),
    repeat: intl.formatMessage({ defaultMessage: "Step and repeat", description: "Batch tool control" }),
    resize: intl.formatMessage({ defaultMessage: "Resize from anchor", description: "Batch tool control" }),
    baseline: intl.formatMessage({ defaultMessage: "Align first baselines", description: "Batch tool control" }),
    duplicates: intl.formatMessage({ defaultMessage: "Remove exact duplicates", description: "Batch tool control" }),
    paste: intl.formatMessage({ defaultMessage: "Paste everywhere", description: "Batch tool control" }),
    swap: intl.formatMessage({ defaultMessage: "Swap", description: "Batch tool control" }),
    width: intl.formatMessage({ defaultMessage: "Match width", description: "Batch tool control" }),
    move: intl.formatMessage({ defaultMessage: "Move by", description: "Batch tool control" }),
    font: intl.formatMessage({ defaultMessage: "Replace font", description: "Batch tool control" }),
    image: intl.formatMessage({ defaultMessage: "Replace images", description: "Batch tool control" }),
    widows: intl.formatMessage({ defaultMessage: "Keep last words together", description: "Batch tool control" }),
    justify: intl.formatMessage({ defaultMessage: "Justify", description: "Batch tool control" }),
    hyphenate: intl.formatMessage({ defaultMessage: "Set hyphenation points", description: "Batch tool control" }),
  };
  const [s, set] = useState<Settings>(() =>
    flagged ? { ...defaults, scope: "range", pages: flagged.range } : defaults,
  );
  const [base, read] = useState<Sheet>();
  const [ids, pick] = useState<number[]>([]);
  const [plan, review] = useState<Batch>();
  const [notice, say] = useState("");
  const [font, setFont] = useState<Font>();
  const [images, setImages] = useState<Map<string, ImageRef>>();
  const [last, setLast] = useState<Settings>();
  const [pickOffset, setPickOffset] = useState(0);
  const [snapshot, cache] = useState<{ source: Sheet; range: string; pages: Sheet[] }>();
  const range = s.scope === "range" ? s.pages : s.scope === "deck" ? "all" : "";
  const cached = base && snapshot?.source === base && range === snapshot.range ? snapshot.pages : undefined;
  const findAll = s.tool === "find" && s.scope !== "picked" && !ids.length;
  const [query, search] = useState("");
  const [rev, refresh] = useState(0);
  const imageSelection = useRef<string[]>([]);
  useEffect(() => {
    let ticket = 0;
    const clear = selection.registerOnChange({
      scope: "image",
      onChange: async (event) => {
        const current = ++ticket;
        imageSelection.current = [];
        if (!event.count) return;
        try {
          const data = await event.read();
          if (ticket === current) imageSelection.current = data.contents.map((c) => c.ref);
        } catch {
          if (ticket === current) say("Selection changed. Select the image again.");
        }
      },
    });
    return () => {
      ticket++;
      clear();
    };
  }, []);
  const update = (patch: Partial<Settings>) => {
    review(undefined);
    say("");
    set((prev) => ({ ...prev, ...patch }));
  };
  const { tool, scope } = s;
  const local = scope === "page" || scope === "picked";
  const pickedOnly = ["swap", "join", "gap"].includes(tool);
  useEffect(() => {
    review(undefined);
    say("");
    if (!base || (!ids.length && !findAll) || (!local && !cached)) return;
    if (tool === "find" && !s.input) return;
    let alive = true;
    const timer = setTimeout(() => {
      void planBatch(base, ids, s, local ? [base] : (cached ?? []), { font, images }).then(
        (value) => {
          if (alive) review(value);
        },
        (error) => {
          if (alive) say(error.message);
        },
      );
    }, 120);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [base, ids, s, font, images, local, cached, findAll, tool]);
  const load = (useSelection: boolean) =>
    run(async () => {
      cache(undefined);
      const sheet = await currentSheet();
      setPickOffset(0);
      read(sheet);
      pick([]);
      review(undefined);
      search("");
      if (useSelection) {
        const picked = fromSelection(sheet, texts.current, imageSelection.current);
        if (!picked.length) throw new Error("Select text or a picture first, or pick items below.");
        pick(picked);
      }
      return {
        ok: true,
        message: intl.formatMessage(
          {
            defaultMessage: "{count, plural, one {# supported item} other {# supported items}}. {skipped} skipped.",
            description: "Read active page",
          },
          { count: sheet.items.length, skipped: sheet.ignored },
        ),
      };
    });
  const options = (pairs: Record<string, string>) => Object.entries(pairs).map(([value, label]) => ({ value, label }));
  const field = (label: string, node: React.ReactElement<{ id?: string }>) => (
    <FormField label={label} control={({ id }) => cloneElement(node, { id })} />
  );
  const num = (key: "x" | "y" | "count", label: string, min = -10000, max = 10000) =>
    field(
      label,
      <NumberInput
        key={tool + key + rev + s.mode}
        defaultValue={s[key]}
        min={min}
        max={max}
        onChangeComplete={(v) => {
          if (!Object.is(s[key], v)) update({ [key]: v ?? NaN });
        }}
      />,
    );
  const modes: Record<string, string> = {
    whole: intl.formatMessage({ defaultMessage: "Whole words", description: "Exact find" }),
    literal: intl.formatMessage({ defaultMessage: "Anywhere", description: "Exact find" }),
    position: intl.formatMessage({ defaultMessage: "Position", description: "Batch tool option" }),
    content: intl.formatMessage({ defaultMessage: "Content", description: "Batch tool option" }),
    style: intl.formatMessage({ defaultMessage: "Style", description: "Batch tool option" }),
    dimensions: intl.formatMessage({ defaultMessage: "Dimensions", description: "Batch tool option" }),
    vertical: intl.formatMessage({ defaultMessage: "Vertical", description: "Batch tool option" }),
    horizontal: intl.formatMessage({ defaultMessage: "Horizontal", description: "Batch tool option" }),
    "vertical exact": intl.formatMessage({ defaultMessage: "Vertical · enter gap", description: "Batch tool option" }),
    "horizontal exact": intl.formatMessage({
      defaultMessage: "Horizontal · enter gap",
      description: "Batch tool option",
    }),
    first: intl.formatMessage({ defaultMessage: "First", description: "Batch tool option" }),
    widest: intl.formatMessage({ defaultMessage: "Widest", description: "Batch tool option" }),
    narrowest: intl.formatMessage({ defaultMessage: "Narrowest", description: "Batch tool option" }),
    exact: intl.formatMessage({ defaultMessage: "Exact", description: "Batch tool option" }),
    "top left": intl.formatMessage({ defaultMessage: "Top left", description: "Batch tool option" }),
    top: intl.formatMessage({ defaultMessage: "Top", description: "Batch tool option" }),
    "top right": intl.formatMessage({ defaultMessage: "Top right", description: "Batch tool option" }),
    left: intl.formatMessage({ defaultMessage: "Left", description: "Batch tool option" }),
    centre: intl.formatMessage({ defaultMessage: "Centre", description: "Batch tool option" }),
    right: intl.formatMessage({ defaultMessage: "Right", description: "Batch tool option" }),
    "bottom left": intl.formatMessage({ defaultMessage: "Bottom left", description: "Batch tool option" }),
    bottom: intl.formatMessage({ defaultMessage: "Bottom", description: "Batch tool option" }),
    "bottom right": intl.formatMessage({ defaultMessage: "Bottom right", description: "Batch tool option" }),
    "up to": intl.formatMessage({ defaultMessage: "Up to", description: "Batch tool option" }),
    "one cell per box": intl.formatMessage({ defaultMessage: "One cell per box", description: "Batch tool option" }),
    continuous: intl.formatMessage({ defaultMessage: "Continuous story", description: "Batch tool option" }),
  };
  const choices = (key: "mode" | "anchor", label: string, values: string[]) =>
    field(
      label,
      <Select
        stretch
        value={s[key] || values[0]}
        options={values.map((value) => ({ value, label: modes[value] }))}
        onChange={(v) => update({ [key]: v })}
      />,
    );
  const propertyNames: Record<string, string> = {
    kind: intl.formatMessage({ defaultMessage: "Element type", description: "Batch tool control" }),
    font: intl.formatMessage({ defaultMessage: "Font family", description: "Batch tool control" }),
    size: intl.formatMessage({ defaultMessage: "Font size", description: "Batch tool control" }),
    weight: intl.formatMessage({ defaultMessage: "Weight", description: "Batch tool control" }),
    color: intl.formatMessage({ defaultMessage: "Colour", description: "Batch tool control" }),
    width: intl.formatMessage({ defaultMessage: "Width", description: "Batch tool control" }),
    height: intl.formatMessage({ defaultMessage: "Height", description: "Batch tool control" }),
    top: intl.formatMessage({ defaultMessage: "Top", description: "Batch tool control" }),
    left: intl.formatMessage({ defaultMessage: "Left", description: "Batch tool control" }),
    rotation: intl.formatMessage({ defaultMessage: "Rotation", description: "Batch tool control" }),
    transparency: intl.formatMessage({ defaultMessage: "Opacity", description: "Batch tool control" }),
    image: intl.formatMessage({ defaultMessage: "Image asset", description: "Batch tool control" }),
    fontRef: intl.formatMessage({ defaultMessage: "Font family", description: "Batch tool control" }),
    fontWeight: intl.formatMessage({ defaultMessage: "Weight", description: "Batch tool control" }),
    letterSpacingEm: intl.formatMessage({ defaultMessage: "Letter spacing", description: "Batch tool control" }),
    lineHeightEm: intl.formatMessage({ defaultMessage: "Line height", description: "Batch tool control" }),
    textAlign: intl.formatMessage({ defaultMessage: "Alignment", description: "Batch tool control" }),
  };
  const setTool = (v: Tool) => {
    const preset = {
      ...defaults,
      tool: v,
      input: v === "serial" ? "{n}" : "",
      y: v === "serial" ? 1 : 0,
      scope: (v === "paste"
        ? "range"
        : v === "find" || v === "select" || v === "style" || v === "font" || v === "image" || v === "duplicates"
          ? "page"
          : "picked") as Scope,
      match: (v === "style"
        ? ["kind", "font", "size"]
        : v === "font"
          ? ["font"]
          : v === "image"
            ? ["image"]
            : ["kind"]) as Property[],
      count: v === "serial" ? 2 : v === "widows" || v === "fit" ? 2 : 1,
      x: v === "serial" ? 1 : v === "fit" ? 8 : v === "repeat" ? 32 : v === "resize" ? 320 : 0,
    };
    if (plan?.tool === "select" && !["swap", "gap", "join", "image", "paste", "style"].includes(v)) {
      preset.scope = s.scope;
      preset.pages = s.pages;
      preset.match = s.match;
    }
    if (flagged && s.scope === "range" && s.pages === flagged.range && !["swap", "gap", "join"].includes(v)) {
      preset.scope = "range";
      preset.pages = flagged.range;
    }
    update(preset);
    refresh((k) => k + 1);
  };
  const scopes: Record<Scope, string> = {
    picked: intl.formatMessage({ defaultMessage: "Picked items", description: "Batch tool control" }),
    page: intl.formatMessage({ defaultMessage: "Match on page", description: "Batch tool control" }),
    range: intl.formatMessage({ defaultMessage: "Page range", description: "Batch tool control" }),
    deck: intl.formatMessage({ defaultMessage: "Whole deck", description: "Batch tool control" }),
  };
  const restoreSettings = (saved: Settings) => {
    update(saved);
    refresh((k) => k + 1);
  };
  // Format only the visible rows until the user asks for a text search.
  const filtered = useMemo(() => {
    const items = base?.items ?? [];
    const term = query.trim().toLowerCase();
    if (!term) return items;
    if (/^#\d+$/.test(term)) {
      const index = Number(term.slice(1)) - 1;
      return items.filter((item) => item.index === index);
    }
    return items.filter(
      (item) => words(item).toLowerCase().includes(term) || itemLabel(item).toLowerCase().includes(term),
    );
  }, [base, query]);
  const visibleItems = useMemo(
    () => filtered.slice(pickOffset, pickOffset + 20).map((item) => ({ item, label: itemLabel(item) })),
    [filtered, pickOffset],
  );
  const pickedSet = useMemo(() => new Set(ids), [ids]);
  const pickedText =
    ids.length > 6
      ? intl.formatMessage(
          { defaultMessage: "{n} picked · first #{first}", description: "Large selection" },
          { n: ids.length, first: ids[0] + 1 },
        )
      : ids.length
        ? intl.formatMessage(
            { defaultMessage: "Picked in order · {items}", description: "Batch tool control" },
            { items: ids.map((n) => "#" + (n + 1)).join(", ") },
          )
        : intl.formatMessage({
            defaultMessage: "Pick a source first. Numbers follow layer order.",
            description: "Batch tool control",
          });
  const matchTitle = intl.formatMessage(
    { defaultMessage: "Match · {list}", description: "Batch tool control" },
    { list: s.match.map((k) => propertyNames[k]).join(", ") },
  );
  const group = (label: string, keys: Tool[]) => ({
    label,
    options: keys.map((value) => ({ value, label: tools[value] })),
  });
  const groups = [
    group(intl.formatMessage({ defaultMessage: "Find and reuse", description: "Batch group" }), [
      "select",
      "find",
      "style",
      "properties",
      "font",
      "image",
      "duplicates",
    ]),
    group(intl.formatMessage({ defaultMessage: "Fill and copy", description: "Batch group" }), [
      "cells",
      "serial",
      "paste",
      "split",
      "join",
    ]),
    group(intl.formatMessage({ defaultMessage: "Arrange", description: "Batch group" }), [
      "move",
      "swap",
      "gap",
      "width",
      "resize",
      "repeat",
      "baseline",
    ]),
    group(intl.formatMessage({ defaultMessage: "Typeset", description: "Batch group" }), [
      "fit",
      "widows",
      "justify",
      "hyphenate",
    ]),
  ];
  return (
    <div inert={busy ? true : undefined}>
      <Rows spacing="2u">
        {flagged && s.scope === "range" && s.pages === flagged.range && (
          <Alert tone="info">
            {intl.formatMessage(
              {
                defaultMessage:
                  "{n, plural, one {# flagged page} other {# flagged pages}}. Review all matching items on these pages.",
                description: "Page range imported from checker",
              },
              { n: flagged.ids.size },
            )}
          </Alert>
        )}
        {field(
          intl.formatMessage({ defaultMessage: "Tool", description: "Batch tool control" }),
          <Select searchable stretch value={tool} options={groups} onChange={(v) => setTool(v as Tool)} />,
        )}
        {last && (
          <Button
            stretch
            variant="tertiary"
            disabled={busy}
            onClick={() => {
              restoreSettings(last);
              void load(true);
            }}
          >
            {intl.formatMessage({ defaultMessage: "Repeat on new selection", description: "Batch tool control" })}
          </Button>
        )}
        {findAll ? (
          <Button stretch variant="secondary" disabled={busy} onClick={() => load(false)}>
            {base
              ? intl.formatMessage({ defaultMessage: "Read page again", description: "Refresh active page" })
              : intl.formatMessage({ defaultMessage: "Read page", description: "Search without selecting text" })}
          </Button>
        ) : (
          <>
            <Button stretch variant="secondary" disabled={busy} onClick={() => load(true)}>
              {intl.formatMessage({ defaultMessage: "Use Canva selection", description: "Batch tool control" })}
            </Button>
            <Button stretch variant="tertiary" disabled={busy} onClick={() => load(false)}>
              {intl.formatMessage({
                defaultMessage: "Read page and pick by number",
                description: "Batch tool control",
              })}
            </Button>
          </>
        )}
        {base && !findAll && (
          <>
            <Text size="small">{pickedText}</Text>
            <Accordion>
              <AccordionItem
                title={intl.formatMessage({ defaultMessage: "Pick items", description: "Batch tool control" })}
              >
                <Rows spacing="1u">
                  <TextInput
                    value={query}
                    onChange={(v) => {
                      search(v);
                      setPickOffset(0);
                    }}
                    placeholder={intl.formatMessage({
                      defaultMessage: "Filter by words or number",
                      description: "Batch tool control",
                    })}
                  />
                  <Button
                    variant="tertiary"
                    disabled={busy}
                    onClick={() => pick(filtered.filter((item) => !item.locked).map((item) => item.index))}
                  >
                    {intl.formatMessage({
                      defaultMessage: "Pick all matching items",
                      description: "Batch tool control",
                    })}
                  </Button>
                  <Button variant="tertiary" onClick={() => pick([])}>
                    {intl.formatMessage({ defaultMessage: "Clear", description: "Batch tool control" })}
                  </Button>
                  <Pager size={20} total={filtered.length} offset={pickOffset} onChange={setPickOffset} />
                  {!filtered.length && (
                    <Text size="small">
                      {intl.formatMessage({ defaultMessage: "No matching items.", description: "Empty filter" })}
                    </Text>
                  )}
                  {visibleItems.map(({ item: t, label }) => (
                    <Checkbox
                      key={t.index}
                      label={label}
                      checked={pickedSet.has(t.index)}
                      disabled={t.locked || busy}
                      onChange={() => pick(toggle(ids, t.index))}
                    />
                  ))}
                </Rows>
              </AccordionItem>
            </Accordion>
          </>
        )}
        {!pickedOnly &&
          field(
            intl.formatMessage({ defaultMessage: "Apply to", description: "Batch tool control" }),
            <Select
              stretch
              options={options(scopes).filter((o) =>
                tool === "paste"
                  ? ["range", "deck"].includes(o.value)
                  : (tool !== "select" && tool !== "style") || o.value !== "picked",
              )}
              value={scope}
              onChange={(v) => update({ scope: v as Scope })}
            />,
          )}
        {scope === "range" &&
          field(
            intl.formatMessage({ defaultMessage: "Pages · 2-12, 17 or odd, !3", description: "Batch tool control" }),
            <TextInput value={s.pages} onChange={(v) => update({ pages: v })} />,
          )}
        {scope !== "picked" && !findAll && tool !== "paste" && tool !== "image" && (
          <Accordion>
            <AccordionItem title={matchTitle}>
              {(
                [
                  "kind",
                  "font",
                  "size",
                  "weight",
                  "color",
                  "image",
                  "width",
                  "height",
                  "left",
                  "top",
                  "rotation",
                  "transparency",
                ] as Property[]
              ).map((k) => (
                <Checkbox
                  key={k}
                  label={propertyNames[k]}
                  checked={s.match.includes(k)}
                  onChange={() => update({ match: toggle(s.match, k) })}
                />
              ))}
            </AccordionItem>
          </Accordion>
        )}
        {tool === "find" && (
          <>
            {field(
              intl.formatMessage({ defaultMessage: "Find · case-sensitive", description: "Exact words to match" }),
              <TextInput value={s.input} onChange={(input) => update({ input })} />,
            )}
            {field(
              intl.formatMessage({ defaultMessage: "Replace with", description: "Replacement words" }),
              <TextInput value={s.replacement ?? ""} onChange={(replacement) => update({ replacement })} />,
            )}
            {choices("mode", intl.formatMessage({ defaultMessage: "Match text", description: "Exact search mode" }), [
              "literal",
              "whole",
            ])}
            {!!s.input && !s.replacement && (
              <Text size="small">
                {intl.formatMessage({
                  defaultMessage: "Blank replacement removes the matched text.",
                  description: "Warn about deleting matches",
                })}
              </Text>
            )}
          </>
        )}
        {tool === "serial" && (
          <>
            {field(
              intl.formatMessage({
                defaultMessage: "Format · use '{'n'}' for the number",
                description: "Sequence template",
              }),
              <TextInput value={s.input} onChange={(input) => update({ input })} />,
            )}
            {num("x", intl.formatMessage({ defaultMessage: "Start", description: "First number" }))}
            {num("y", intl.formatMessage({ defaultMessage: "Step", description: "Number increment" }))}
            {num(
              "count",
              intl.formatMessage({ defaultMessage: "Minimum digits", description: "Pad with zeros" }),
              1,
              12,
            )}
            <Text size="small">
              {intl.formatMessage({
                defaultMessage: "Replaces text in page order, then top to bottom and left to right.",
                description: "Serial numbers",
              })}
            </Text>
          </>
        )}
        {(tool === "properties" || tool === "style") && (
          <Rows spacing="1u">
            <Text size="small">
              {tool === "style"
                ? intl.formatMessage({
                    defaultMessage:
                      "Pick the old style first. Pick the new style second. Choose what to replace below.",
                    description: "Style sample order",
                  })
                : intl.formatMessage({ defaultMessage: "Copy from the first pick", description: "Batch tool control" })}
            </Text>
            {[
              "size",
              "color",
              "fontRef",
              "fontWeight",
              "letterSpacingEm",
              "lineHeightEm",
              "textAlign",
              "left",
              "top",
              "width",
              "height",
              "rotation",
              "transparency",
            ].map((k) => (
              <Checkbox
                key={k}
                label={propertyNames[k]}
                checked={s.properties.includes(k)}
                onChange={() => update({ properties: toggle(s.properties, k) })}
              />
            ))}
          </Rows>
        )}
        {tool === "swap" &&
          choices("mode", intl.formatMessage({ defaultMessage: "Swap only", description: "Batch tool control" }), [
            "position",
            "content",
            "style",
            "dimensions",
          ])}
        {tool === "gap" && (
          <>
            {choices(
              "mode",
              intl.formatMessage({
                defaultMessage: "Repeat first gap or enter pixels",
                description: "Batch tool control",
              }),
              ["vertical", "horizontal", "vertical exact", "horizontal exact"],
            )}
            {s.mode.includes("exact") &&
              num("x", intl.formatMessage({ defaultMessage: "Gap in px", description: "Batch tool control" }))}
          </>
        )}
        {tool === "width" && (
          <>
            {choices("mode", intl.formatMessage({ defaultMessage: "Match", description: "Batch tool control" }), [
              "first",
              "widest",
              "narrowest",
              "exact",
            ])}
            {s.mode === "exact" &&
              num("x", intl.formatMessage({ defaultMessage: "Width in px", description: "Batch tool control" }), 1)}
          </>
        )}
        {tool === "resize" && (
          <>
            {num("x", intl.formatMessage({ defaultMessage: "Width in px", description: "Batch tool control" }), 1)}
            {num(
              "y",
              intl.formatMessage({
                defaultMessage: "Height in px · 0 keeps original",
                description: "Batch tool control",
              }),
              0,
            )}
          </>
        )}
        {["resize", "width"].includes(tool) &&
          choices("anchor", intl.formatMessage({ defaultMessage: "Fixed point", description: "Batch tool control" }), [
            "top left",
            "top",
            "top right",
            "left",
            "centre",
            "right",
            "bottom left",
            "bottom",
            "bottom right",
          ])}
        {tool === "split" &&
          num("x", intl.formatMessage({ defaultMessage: "Paragraph gap in px", description: "Batch tool control" }))}
        {tool === "repeat" &&
          num("count", intl.formatMessage({ defaultMessage: "Copies", description: "Batch tool control" }), 1, 1000)}
        {["repeat", "move"].includes(tool) && (
          <>
            {num("x", intl.formatMessage({ defaultMessage: "Horizontal offset", description: "Batch tool control" }))}
            {num("y", intl.formatMessage({ defaultMessage: "Vertical offset", description: "Batch tool control" }))}
          </>
        )}
        {tool === "fit" && (
          <>
            {choices("mode", intl.formatMessage({ defaultMessage: "Line limit", description: "Batch fit" }), [
              "up to",
              "exact",
            ])}
            {num("count", intl.formatMessage({ defaultMessage: "Lines", description: "Batch fit" }), 1, 12)}
            {num(
              "x",
              intl.formatMessage({ defaultMessage: "Minimum type size in px", description: "Batch fit" }),
              6,
              800,
            )}
            {num(
              "y",
              intl.formatMessage({ defaultMessage: "Maximum line width · 0 uses box width", description: "Batch fit" }),
              0,
            )}
          </>
        )}
        {tool === "widows" && (
          <>
            {num(
              "count",
              intl.formatMessage({ defaultMessage: "Minimum words", description: "Batch tool control" }),
              2,
              50,
            )}
            {num(
              "x",
              intl.formatMessage({ defaultMessage: "Minimum width in percent", description: "Batch tool control" }),
              0,
              100,
            )}
          </>
        )}
        {tool === "font" && (
          <Button
            stretch
            variant="secondary"
            onClick={() =>
              run(async () => {
                const result = await requestFontSelection({});
                if (result.type === "completed") {
                  review(undefined);
                  setFont(result.font);
                }
                return { ok: true, message: result.type === "completed" ? result.font.name : "Cancelled." };
              })
            }
          >
            {font?.name ??
              intl.formatMessage({ defaultMessage: "Choose replacement font", description: "Batch tool control" })}
          </Button>
        )}
        {tool === "image" && (
          <>
            <Text size="small">
              {intl.formatMessage({
                defaultMessage:
                  "Upload replacement files to Canva. List one filename per picked source, in order. Frames and flips stay. Check crops afterwards.",
                description: "Batch tool control",
              })}
            </Text>
            <FileInput
              accept={["image/png", "image/jpeg"]}
              multiple
              stretchButton
              disabled={busy}
              onDropAcceptedFiles={(files) =>
                run(async () => {
                  const refs = await uploadFiles(files);
                  setImages(refs);
                  review(undefined);
                  update({ input: [...refs.keys()].join("\n") });
                  return { ok: true, message: "Uploaded " + refs.size + " files." };
                })
              }
            />
          </>
        )}
        {tool === "cells" && (
          <>
            {choices("mode", intl.formatMessage({ defaultMessage: "How to fill", description: "Paste into boxes" }), [
              "one cell per box",
              "continuous",
            ])}
            {s.mode === "continuous" &&
              num(
                "count",
                intl.formatMessage({ defaultMessage: "Lines per box", description: "Continue across selected boxes" }),
                1,
                500,
              )}
          </>
        )}
        {["font", "cells", "hyphenate", "image"].includes(tool) &&
          field(
            tool === "font"
              ? intl.formatMessage({
                  defaultMessage: "Weight map · optional, normal=medium",
                  description: "Batch tool control",
                })
              : tool === "image"
                ? intl.formatMessage({ defaultMessage: "Replacement filenames", description: "Batch tool control" })
                : tool === "cells" && s.mode === "continuous"
                  ? intl.formatMessage({
                      defaultMessage: "Story · continues in page and reading order",
                      description: "Paste a story",
                    })
                  : tool === "cells"
                    ? intl.formatMessage({
                        defaultMessage: "Paste cells · top to bottom, left to right",
                        description: "Batch tool control",
                      })
                    : intl.formatMessage({
                        defaultMessage: "Exact words · ty-pog-ra-phy",
                        description: "Batch tool control",
                      }),
            <MultilineInput minRows={3} value={s.input} onChange={(input) => update({ input })} />,
          )}
        {!local && (
          <Button
            variant="secondary"
            stretch
            disabled={busy || !base || (!ids.length && !findAll)}
            onClick={() =>
              run(async () => {
                if (!base) throw new Error("Read the source page.");
                cache(undefined);
                review(undefined);
                const pages = await readBatchPages(base, s);
                if (flagged && s.scope === "range" && s.pages === flagged.range) verifyTargets(flagged, pages);
                cache({ source: base, range, pages });
                return {
                  ok: true,
                  message: intl.formatMessage(
                    {
                      defaultMessage:
                        "{count, plural, one {# page} other {# pages}} read. Apply checks the targets again.",
                      description: "Page refresh",
                    },
                    { count: pages.length },
                  ),
                };
              })
            }
          >
            {cached
              ? intl.formatMessage({ defaultMessage: "Refresh pages", description: "Read a fresh range" })
              : intl.formatMessage({ defaultMessage: "Preview pages", description: "Batch tool control" })}
          </Button>
        )}
        {notice && <Alert tone="critical">{notice}</Alert>}
        {plan && (
          <BatchReview
            plan={plan}
            busy={busy}
            apply={(effective) =>
              run(async () => {
                if (!base) throw new Error("Read the source page.");
                const result = await commitBatch(effective, base);
                setLast(s);
                read(undefined);
                pick([]);
                review(undefined);
                cache(undefined);
                return result;
              })
            }
          />
        )}
        <Accordion>
          <AccordionItem
            title={intl.formatMessage({ defaultMessage: "Preset for this tool", description: "Batch tool control" })}
          >
            <Rows spacing="1u">
              <Text size="small">
                {intl.formatMessage({
                  defaultMessage: "Saved on this device. Excludes copy, files and picked items.",
                  description: "Batch tool control",
                })}
              </Text>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    localStorage.setItem(
                      "cta-tool-1-" + tool,
                      JSON.stringify({ ...s, input: tool === "serial" ? "{n}" : "", replacement: "" }),
                    );
                    return { ok: true, message: "Settings saved." };
                  })
                }
              >
                {intl.formatMessage({ defaultMessage: "Save settings", description: "Batch tool control" })}
              </Button>
              <Button
                variant="tertiary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const data = localStorage.getItem("cta-tool-1-" + tool);
                    if (!data) throw new Error("No saved settings for this tool.");
                    restoreSettings(JSON.parse(data));
                    return { ok: true, message: "Settings loaded." };
                  })
                }
              >
                {intl.formatMessage({ defaultMessage: "Load settings", description: "Batch tool control" })}
              </Button>
            </Rows>
          </AccordionItem>
        </Accordion>
      </Rows>
    </div>
  );
}
