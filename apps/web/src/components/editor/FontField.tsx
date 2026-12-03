import type { Asset } from "@memegen/shared";
import { Field, SelectField } from "@memegen/ui";

export interface FontFieldProps {
  value: string | null;
  fonts: Asset[];
  onChange: (font: string | null) => void;
  /** Existing top sections without an explicit font render as Arial. */
  fallbackFont?: "arial";
}

/** Select a stored font or an installed system-font option. */
export function FontField({ value, fonts, onChange, fallbackFont }: FontFieldProps) {
  const options = [
    { value: "arial", label: "Arial", asset: false, disabled: false },
    { value: "arial-bold", label: "Arial Bold", asset: false, disabled: false },
    { value: "system", label: "System sans", asset: false, disabled: false },
    ...(!fallbackFont ? [{ value: "", label: "Sans-serif (fallback)", asset: false, disabled: false }] : []),
    ...fonts.filter((font) => !/^kalam(?:\s|$)/i.test(font.name) || font.id === value).map((font) => ({
      value: font.id,
      label: font.name,
      asset: true,
      disabled: /^kalam(?:\s|$)/i.test(font.name),
    })),
  ].sort((a, b) => a.label.localeCompare(b.label));
  return (
    <Field as="div" label="Font">
      <SelectField
        aria-label="Font"
        className="font-select"
        data-testid="layer-font"
        value={value ?? fallbackFont ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} data-testid={option.asset ? "font-option" : undefined} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </SelectField>
    </Field>
  );
}
