import { useMemo, useState } from "react";
import {
  Accordion,
  AccordionItem,
  Alert,
  Button,
  Checkbox,
  Column,
  Columns,
  FormField,
  MultilineInput,
  NumberInput,
  Rows,
  Select,
  Text,
  TextInput,
} from "@canva/app-ui-kit";
import { useIntl } from "react-intl";
import { applyRepairs, changeId, scanDeck } from "../../canva/preflight";
import {
  defaults,
  inspect,
  repairPlan,
  reportText,
  targetsFor,
  type ruleNames,
  type Page,
  type Fix,
  type Rules,
} from "../../engine/preflight";
import type { Report } from "../../canva/actions";
import { Pager } from "./batch_review";

type Props = {
  batch: (targets: ReturnType<typeof targetsFor>) => void;
  pages: Page[];
  onRead: (pages: Page[]) => void;
  busy: boolean;
  run: (task: () => Promise<Report>) => Promise<void>;
};

export function CheckPanel({ batch, pages, onRead, busy, run }: Props) {
  const intl = useIntl();
  const names: typeof ruleNames = {
    placeholder: intl.formatMessage({ defaultMessage: "Unfilled field", description: "Deck check filter" }),
    draft: intl.formatMessage({ defaultMessage: "Draft marker", description: "Deck check filter" }),
    watched: intl.formatMessage({ defaultMessage: "Watch list", description: "Deck check filter" }),
    repeated: intl.formatMessage({ defaultMessage: "Repeated word", description: "Deck check filter" }),
    spaces: intl.formatMessage({ defaultMessage: "Double space", description: "Deck check filter" }),
    glyph: intl.formatMessage({ defaultMessage: "Replacement character", description: "Deck check filter" }),
    link: intl.formatMessage({ defaultMessage: "Check link", description: "Deck check filter" }),
    small: intl.formatMessage({ defaultMessage: "Small type", description: "Deck check filter" }),
    covered: intl.formatMessage({ defaultMessage: "Layer above text", description: "Deck check filter" }),
    edge: intl.formatMessage({ defaultMessage: "Outside page", description: "Deck check filter" }),
    inset: intl.formatMessage({ defaultMessage: "Inside margin", description: "Deck check filter" }),
    stacked: intl.formatMessage({ defaultMessage: "Stacked copies", description: "Deck check filter" }),
    overlap: intl.formatMessage({ defaultMessage: "Text boxes intersect", description: "Deck check filter" }),
    colour: intl.formatMessage({ defaultMessage: "Outside palette", description: "Deck check filter" }),
    contrast: intl.formatMessage({ defaultMessage: "Low colour contrast", description: "Deck check filter" }),
    duplicate: intl.formatMessage({ defaultMessage: "Repeated page text", description: "Deck check filter" }),
    noText: intl.formatMessage({ defaultMessage: "No readable text", description: "Deck check filter" }),
    hidden: intl.formatMessage({ defaultMessage: "Hidden slide", description: "Deck check filter" }),
    notes: intl.formatMessage({ defaultMessage: "Speaker notes", description: "Deck check filter" }),
    comments: intl.formatMessage({ defaultMessage: "Comments", description: "Deck check filter" }),
    skipped: intl.formatMessage({ defaultMessage: "Incomplete check", description: "Deck check filter" }),
  };
  const [range, setRange] = useState("all");
  const [loaded, setLoaded] = useState("all");
  const [rules, setRules] = useState(defaults);
  const [offset, jump] = useState(0);
  const [filter, choose] = useState("");
  const [fix, review] = useState<Fix>();
  const [excluded, omit] = useState(new Set<string>());
  const [showReport, toggle] = useState(false);
  const reset = () => {
    jump(0);
    choose("");
    review(undefined);
    omit(new Set());
    toggle(false);
  };
  const update = (patch: Partial<Rules>) => {
    reset();
    setRules((prev) => ({ ...prev, ...patch }));
  };
  const result = useMemo(() => {
    try {
      return { items: inspect(pages, rules) };
    } catch (e) {
      return { items: [], error: (e as Error).message };
    }
  }, [pages, rules]);
  const { items } = result;
  const counts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of items) counts.set(f.rule, (counts.get(f.rule) ?? 0) + 1);
    return counts;
  }, [items]);
  const filtered = useMemo(() => (filter ? items.filter((f) => f.rule === filter) : items), [items, filter]);
  const targets = useMemo(() => targetsFor(pages, filtered), [pages, filtered]);
  const changes = useMemo(
    () => (fix && !result.error ? repairPlan(pages, rules, fix) : []),
    [pages, rules, fix, result.error],
  );
  const waiting = loaded !== range || !pages.length;
  const refresh = () =>
    run(async () => {
      const next = await scanDeck(range);
      reset();
      onRead(next);
      setLoaded(range);
      return {
        ok: true,
        message: intl.formatMessage({ defaultMessage: "Scan updated.", description: "Refreshed inspection" }),
      };
    });
  const number = (key: "minimum" | "margin" | "contrast", label: string, max: number) => (
    <FormField
      label={label}
      control={({ id }) => (
        <NumberInput
          id={id}
          min={0}
          max={max}
          defaultValue={rules[key]}
          onChangeComplete={(n) => {
            if (n !== rules[key]) update({ [key]: n ?? 0 });
          }}
        />
      )}
    />
  );
  const button = (kind: Fix, label: string) => (
    <Button
      stretch
      variant="secondary"
      onClick={() => {
        reset();
        review(kind);
      }}
    >
      {label}
    </Button>
  );
  const options = [
    {
      value: "all",
      label: intl.formatMessage(
        { defaultMessage: "All findings ({count})", description: "Reset check filter" },
        { count: items.length },
      ),
    },
    ...[...counts].map(([key, n]) => ({
      value: key,
      label: intl.formatMessage(
        { defaultMessage: "{name} ({n})", description: "Issue count" },
        { name: names[key as keyof typeof names], n },
      ),
    })),
  ];
  const affected = useMemo(() => new Set(items.map((f) => f.page)).size, [items]);
  const unchecked = useMemo(
    () => pages.reduce((n, p) => n + p.boxes.filter((b) => !b.background || !b.colours?.length).length, 0),
    [pages],
  );
  return (
    <div inert={busy ? true : undefined}>
      <Rows spacing="1.5u">
        {!fix && (
          <Accordion>
            <AccordionItem
              title={intl.formatMessage({ defaultMessage: "Checks and page range", description: "Inspect settings" })}
            >
              <Rows spacing="1u">
                <FormField
                  label={intl.formatMessage({
                    defaultMessage: "Pages · all, 2-12 or odd, !3",
                    description: "Check range",
                  })}
                  control={({ id }) => <TextInput id={id} value={range} onChange={setRange} />}
                />
                {number(
                  "minimum",
                  intl.formatMessage({ defaultMessage: "Minimum type size (px)", description: "Text check" }),
                  1000,
                )}
                {number(
                  "margin",
                  intl.formatMessage({ defaultMessage: "Text margin (px)", description: "Margin check" }),
                  10000,
                )}
                {number(
                  "contrast",
                  intl.formatMessage({ defaultMessage: "Minimum colour ratio", description: "Contrast check" }),
                  21,
                )}
                <FormField
                  label={intl.formatMessage({
                    defaultMessage: "Watch list · one phrase per line",
                    description: "Check for literal text",
                  })}
                  control={({ id }) => (
                    <MultilineInput id={id} minRows={2} value={rules.watch} onChange={(watch) => update({ watch })} />
                  )}
                />
                <FormField
                  label={intl.formatMessage({
                    defaultMessage: "Allowed text colours · hex codes",
                    description: "Colour check",
                  })}
                  control={({ id }) => (
                    <TextInput id={id} value={rules.palette} onChange={(palette) => update({ palette })} />
                  )}
                />
              </Rows>
            </AccordionItem>
          </Accordion>
        )}
        {result.error && <Alert tone="critical">{result.error}</Alert>}
        {!waiting && !result.error && !fix && (
          <>
            <div role="status">
              <Text>
                {intl.formatMessage(
                  {
                    defaultMessage: "{affected} of {total} pages flagged",
                    description: "Number of pages with findings",
                  },
                  { affected, total: pages.length },
                )}
              </Text>
            </div>
            {!!counts.get("skipped") && (
              <Alert tone="warn">
                {intl.formatMessage({
                  defaultMessage: "Some checks incomplete. Filter by Incomplete check for details.",
                  description: "Missing coverage",
                })}
              </Alert>
            )}
            {items.length > 0 && (
              <>
                <Select
                  stretch
                  value={filter || "all"}
                  options={options}
                  onChange={(key) => {
                    reset();
                    choose(key === "all" ? "" : key);
                  }}
                />
                {filtered.slice(offset, offset + 5).map((f, i) => (
                  <Rows key={i} spacing="0.5u">
                    <Text size="small">
                      <strong>
                        {intl.formatMessage(
                          { defaultMessage: "p{page} · {issue}", description: "Deck finding" },
                          {
                            page: f.page,
                            issue: [
                              f.key,
                              names[f.rule],
                              f.locked
                                ? intl.formatMessage({ defaultMessage: "Locked", description: "Read only finding" })
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" · "),
                          },
                        )}
                      </strong>
                    </Text>
                    <Text size="small" tone="tertiary">
                      {[f.detail, f.quote].filter(Boolean).join(" · ")}
                    </Text>
                  </Rows>
                ))}
                <Pager offset={offset} size={5} total={filtered.length} onChange={jump} />
                {(!filter || filter === "spaces") &&
                  counts.has("spaces") &&
                  button(
                    "spaces",
                    intl.formatMessage({
                      defaultMessage: "Review double spaces",
                      description: "Check double space edits",
                    }),
                  )}
                {(!filter || filter === "edge" || filter === "inset") &&
                  (counts.has("edge") || counts.has("inset")) &&
                  button(
                    "margin",
                    intl.formatMessage({
                      defaultMessage: "Review edge and margin moves",
                      description: "Check inward movement",
                    }),
                  )}
                {!!targets.ids.size && (
                  <Button variant="secondary" stretch onClick={() => batch(targets)}>
                    {intl.formatMessage(
                      {
                        defaultMessage:
                          "{n, plural, one {Use # page in Batch tools} other {Use # pages in Batch tools}}",
                        description: "Take inspected pages to batch tools",
                      },
                      { n: targets.ids.size },
                    )}
                  </Button>
                )}
                <Button variant="tertiary" stretch onClick={() => toggle(!showReport)}>
                  {showReport
                    ? intl.formatMessage({ defaultMessage: "Hide report", description: "Close inspection report" })
                    : intl.formatMessage({
                        defaultMessage: "Show report for copying",
                        description: "Open filtered report",
                      })}
                </Button>
                {showReport && (
                  <MultilineInput minRows={5} maxRows={12} value={reportText(filtered)} onChange={() => undefined} />
                )}
              </>
            )}
            <Text size="small" tone="tertiary">
              {intl.formatMessage(
                {
                  defaultMessage:
                    "Intersections use box edges. Colour ratios use solid page colours only. {count} boxes without a ratio. Check artwork and exports separately.",
                  description: "Inspection limits",
                },
                { count: unchecked },
              )}
            </Text>
          </>
        )}
        {fix && (
          <>
            <Text>
              {fix === "margin"
                ? intl.formatMessage({
                    defaultMessage: "Move text inside the margin. Positions shown in px.",
                    description: "Review margin repairs",
                  })
                : intl.formatMessage({
                    defaultMessage: "Keep one space between words. Dots show spaces.",
                    description: "Review spacing repairs",
                  })}
            </Text>
            <Text size="small">
              {intl.formatMessage({
                defaultMessage: "Only unlocked, plain text outside groups. Changes include every results page.",
                description: "Apply scope",
              })}
            </Text>
            {changes.slice(offset, offset + 5).map((c) => {
              const id = changeId(c);
              return (
                <Checkbox
                  key={id}
                  label={intl.formatMessage(
                    { defaultMessage: "p{page} · {key} · {from} → {to}", description: "Proposed deck edit" },
                    { page: c.page, key: c.key, from: c.from, to: c.to },
                  )}
                  checked={!excluded.has(id)}
                  onChange={() => {
                    const next = new Set(excluded);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    omit(next);
                  }}
                />
              );
            })}
            <Pager offset={offset} size={5} total={changes.length} onChange={jump} />
            {!changes.length ? (
              <Alert tone="info">
                {intl.formatMessage({
                  defaultMessage:
                    "No eligible boxes. Check manually for protected text, oversized boxes or collisions with text or artwork.",
                  description: "No eligible repairs",
                })}
              </Alert>
            ) : (
              <>
                <Columns spacing="1u">
                  <Column>
                    <Button stretch variant="tertiary" onClick={() => omit(new Set())}>
                      {intl.formatMessage({ defaultMessage: "Select all", description: "Pick all fixes" })}
                    </Button>
                  </Column>
                  <Column>
                    <Button stretch variant="tertiary" onClick={() => omit(new Set(changes.map(changeId)))}>
                      {intl.formatMessage({ defaultMessage: "Clear", description: "Clear fixes" })}
                    </Button>
                  </Column>
                </Columns>
                <Button
                  stretch
                  variant="primary"
                  disabled={changes.length === excluded.size}
                  onClick={() =>
                    run(async () => {
                      const n = await applyRepairs(
                        pages,
                        rules,
                        fix,
                        new Set(changes.map(changeId).filter((id) => !excluded.has(id))),
                      );
                      onRead([]);
                      reset();
                      try {
                        onRead(await scanDeck(loaded));
                      } catch {
                        return {
                          ok: false,
                          message: intl.formatMessage({
                            defaultMessage: "Saved changes. Scan again to refresh the results.",
                            description: "Scan failed after write",
                          }),
                        };
                      }
                      return {
                        ok: true,
                        message: intl.formatMessage(
                          {
                            defaultMessage: "{n, plural, one {# box updated} other {# boxes updated}}. Scanned again.",
                            description: "Applied fixes",
                          },
                          { n },
                        ),
                      };
                    })
                  }
                >
                  {intl.formatMessage(
                    {
                      defaultMessage: "Apply to {n, plural, one {# box} other {# boxes}}",
                      description: "Confirm repairs",
                    },
                    { n: changes.length - excluded.size },
                  )}
                </Button>
              </>
            )}
            <Button variant="secondary" stretch onClick={reset}>
              {intl.formatMessage({ defaultMessage: "Back to findings", description: "Close repair review" })}
            </Button>
          </>
        )}
        {!fix && (
          <Button stretch variant={waiting ? "primary" : "secondary"} disabled={busy} onClick={refresh}>
            {intl.formatMessage({ defaultMessage: "Scan again", description: "Refresh deck" })}
          </Button>
        )}
      </Rows>
    </div>
  );
}
