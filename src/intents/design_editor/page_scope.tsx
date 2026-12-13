import { FormField, Rows, SegmentedControl, TextInput } from "@canva/app-ui-kit";
import { useIntl } from "react-intl";
import type { PageScope } from "../../canva/actions";

export function PagePicker({ scope, onChange }: { scope: PageScope; onChange: (value: PageScope) => void }) {
  const intl = useIntl();
  return (
    <Rows spacing="1u">
      <SegmentedControl
        value={typeof scope === "string" ? scope : "range"}
        onChange={(v) => onChange(v === "page" || v === "deck" ? v : { pages: "" })}
        options={[
          { value: "page", label: intl.formatMessage({ defaultMessage: "This page", description: "Page scope" }) },
          { value: "range", label: intl.formatMessage({ defaultMessage: "Range", description: "Page scope" }) },
          { value: "deck", label: intl.formatMessage({ defaultMessage: "Deck", description: "Page scope" }) },
        ]}
      />
      {typeof scope === "object" && (
        <FormField
          label={intl.formatMessage({ defaultMessage: "Pages · 2-12, 17 or odd, !3", description: "Page scope" })}
          control={() => <TextInput value={scope.pages} onChange={(pages) => onChange({ pages })} />}
        />
      )}
    </Rows>
  );
}
