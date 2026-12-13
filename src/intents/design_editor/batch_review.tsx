import { useMemo, useState, useId } from "react";
import {
  Button,
  ChevronLeftIcon,
  ChevronRightIcon,
  Checkbox,
  Column,
  Columns,
  NumberInput,
  Rows,
  Text,
} from "@canva/app-ui-kit";
import { useIntl } from "react-intl";
import { changeKey, excludeChanges, itemLabel, words, type Batch } from "../../canva/batch";

type Paging = { offset: number; size: number; total: number; onChange: (offset: number) => void };

export function Pager({ offset, size, total, onChange }: Paging) {
  const intl = useIntl();
  const id = useId();
  if (total <= size) return null;
  const pages = Math.ceil(total / size);
  const current = Math.floor(offset / size) + 1;
  const label = intl.formatMessage(
    { defaultMessage: "Showing {first}–{last} of {total}", description: "Current batch items" },
    { first: offset + 1, last: Math.min(total, offset + size), total },
  );
  return (
    <Rows spacing="0.5u">
      <Text size="small" tone="tertiary">
        {pages > 2 ? <label htmlFor={id}>{label}</label> : label}
      </Text>
      <Columns spacing="1u" alignY="center">
        <Column>
          <Button
            variant="secondary"
            stretch
            disabled={!offset}
            onClick={() => onChange(Math.max(0, offset - size))}
            icon={ChevronLeftIcon}
            ariaLabel={intl.formatMessage({ defaultMessage: "Previous", description: "Previous results" })}
          />
        </Column>
        {pages > 2 && (
          <Column>
            <NumberInput
              key={current}
              id={id}
              defaultValue={current}
              min={1}
              max={pages}
              onChangeComplete={(n) => {
                if (n && Number.isInteger(n) && n !== current && n > 0 && n <= pages) onChange(size * (n - 1));
              }}
            />
          </Column>
        )}
        <Column>
          <Button
            variant="secondary"
            stretch
            disabled={current >= pages}
            onClick={() => onChange(offset + size)}
            icon={ChevronRightIcon}
            ariaLabel={intl.formatMessage({ defaultMessage: "Next", description: "Next results" })}
          />
        </Column>
      </Columns>
    </Rows>
  );
}

type Change = Batch["pages"][number]["changes"][number];

function excerpt(change: Change) {
  const before = words(change.item);
  const edits = change.inserts ?? [];
  const first = edits[edits.length - 1];
  if (!first) return before;
  const from = Math.max(0, first.index - 15),
    end = first.index + first.length;
  const left = (from ? "…" : "") + before.slice(from, first.index);
  const right = before.slice(end, end + 15) + (end + 15 < before.length ? "…" : "");
  return (
    left +
    before.slice(first.index, end) +
    right +
    " → " +
    left +
    first.text +
    right +
    (edits.length > 1 ? "  ×" + edits.length : "")
  );
}

export function BatchReview({ plan, apply, busy }: { plan: Batch; apply: (effective: Batch) => void; busy: boolean }) {
  const intl = useIntl();
  const [offset, setOffset] = useState(0);
  const [excluded, exclude] = useState(new Set<string>());
  const effective = useMemo(() => excludeChanges(plan, excluded), [plan, excluded]);
  const { tool } = plan;
  const verbs: Record<string, string> = {
    layout: intl.formatMessage({ defaultMessage: "Fit", description: "Batch preview verb" }),
    add: intl.formatMessage({ defaultMessage: "Add", description: "Batch preview verb" }),
    delete: intl.formatMessage({ defaultMessage: "Delete", description: "Batch preview verb" }),
    replace: intl.formatMessage({ defaultMessage: "Replace", description: "Batch preview verb" }),
    move: intl.formatMessage({ defaultMessage: "Move", description: "Batch preview verb" }),
    format: intl.formatMessage({ defaultMessage: "Format", description: "Batch preview verb" }),
    media: intl.formatMessage({ defaultMessage: "Replace image", description: "Batch preview verb" }),
    insert: intl.formatMessage({ defaultMessage: "Insert breaks", description: "Batch preview verb" }),
  };
  // Only materialise visible rows, even when a plan has thousands of changes.
  const visible = [];
  let skip = offset;
  for (const { page, changes } of plan.pages) {
    if (skip >= changes.length) {
      skip -= changes.length;
      continue;
    }
    for (const change of changes.slice(skip, skip + 5 - visible.length)) visible.push({ page, change });
    if (visible.length >= 5) break;
    skip = 0;
  }
  return (
    <Rows spacing="1u">
      <div role="status">
        <Text>{effective.summary}</Text>
      </div>
      {tool === "select" && plan.total > 0 && (
        <Text size="small">
          {intl.formatMessage({
            defaultMessage: "Choose a tool above to use these matches. Swap, join and spacing use your picks.",
            description: "Use matched items",
          })}
        </Text>
      )}
      {visible.map(({ page, change: c }, i) => {
        const prefix = page.number ? "p" + page.number + " · " : "";
        const key = changeKey(page, c.index);
        if (c.action === "copy") {
          const label = prefix + "#" + (c.index + 1) + " · " + excerpt(c);
          return tool === "find" ? (
            <Checkbox
              key={key}
              checked={!excluded.has(key)}
              label={label}
              onChange={() => {
                const next = new Set(excluded);
                if (next.has(key)) next.delete(key);
                else next.add(key);
                exclude(next);
              }}
            />
          ) : (
            <Text key={key} size="small">
              {label}
            </Text>
          );
        }
        const size = c.formatting?.fontSize ?? (tool === "fit" ? c.item.size : Math.round(c.item.width));
        const description =
          prefix +
          (tool === "select" ? "" : verbs[c.formatting ? "format" : c.action] + " ") +
          itemLabel(c.item) +
          " · " +
          size +
          " px" +
          (c.formatting?.color ? " · " + c.formatting.color : "");
        return (
          <Text size="small" key={i}>
            {description}
          </Text>
        );
      })}
      <Pager offset={offset} size={5} total={plan.total} onChange={setOffset} />
      {!!excluded.size && (
        <Button variant="tertiary" onClick={() => exclude(new Set())}>
          {intl.formatMessage(
            {
              defaultMessage: "{n, plural, one {Restore excluded box} other {Restore all # excluded boxes}}",
              description: "Restore excluded search targets",
            },
            { n: excluded.size },
          )}
        </Button>
      )}
      {tool !== "select" && (
        <Button variant="primary" stretch disabled={busy || !effective.total} onClick={() => apply(effective)}>
          {intl.formatMessage({ defaultMessage: "Apply", description: "Batch tool control" })}
        </Button>
      )}
    </Rows>
  );
}
