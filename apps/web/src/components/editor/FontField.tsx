import { useEffect, useState } from "react";
import { loadFont } from "@memegen/render";
import { FALLBACK_FONT_FAMILY, fontFamilyFor, SYSTEM_FONT_FAMILIES, type Asset } from "@memegen/shared";
import { Button, Dropdown, Field } from "@memegen/ui";
import { assetUrl } from "../../api.ts";
import { ErrorView } from "../common.tsx";

export interface FontFieldProps {
  value: string | null;
  fonts: Asset[];
  onChange: (font: string | null) => void;
  /** Existing top sections without an explicit font render as Arial. */
  fallbackFont?: "arial";
}

const SYSTEM_OPTIONS = [
  { value: "arial", label: "Arial" },
  { value: "arial-bold", label: "Arial Bold" },
  { value: "comic-sans", label: "Comic Sans" },
  { value: "system", label: "System sans" },
] as const;

/** Select a stored font or an installed system-font option. */
export function FontField({ value, fonts, onChange, fallbackFont }: FontFieldProps) {
  const [fontError, setFontError] = useState<unknown>(null);
  const options = [
    ...SYSTEM_OPTIONS.map((option) => ({
      ...option,
      asset: false,
      disabled: false,
      style: { fontFamily: SYSTEM_FONT_FAMILIES[option.value], fontWeight: option.value === "arial-bold" ? 700 : 400 },
    })),
    ...(!fallbackFont ? [{
      value: "",
      label: "Sans-serif (fallback)",
      asset: false,
      disabled: false,
      style: { fontFamily: FALLBACK_FONT_FAMILY, fontWeight: 400 },
    }] : []),
    ...fonts.filter((font) => !/^kalam(?:\s|$)/i.test(font.name) || font.id === value).map((font) => ({
      value: font.id,
      label: font.name,
      asset: true,
      disabled: /^kalam(?:\s|$)/i.test(font.name),
      style: { fontFamily: `"${fontFamilyFor(font.id)}"`, fontWeight: 400 },
    })),
  ].sort((a, b) => a.label.localeCompare(b.label));
  const fontKey = options.filter((option) => option.asset).map((option) => option.value).join(",");
  useEffect(() => {
    let cancelled = false;
    setFontError(null);
    if (fontKey) {
      void Promise.all(fontKey.split(",").map((id) => loadFont(id, assetUrl(id)))).catch((error: unknown) => {
        if (!cancelled) setFontError(error);
      });
    }
    return () => { cancelled = true; };
  }, [fontKey]);
  const selectedValue = value ?? fallbackFont ?? "";
  const selected = options.find((option) => option.value === selectedValue);
  return (
    <Field as="div" label="Font">
      <Dropdown
        className="font-select"
        label={selected?.label ?? selectedValue}
        buttonProps={{
          "aria-label": "Font",
          "data-testid": "layer-font",
          "data-value": selectedValue,
          className: "font-select-trigger",
          style: selected?.style,
        }}
      >
        {options.map((option) => (
          <Button
            key={option.value}
            variant="quiet"
            className="font-select-option"
            data-testid={`font-option-${option.value || "fallback"}`}
            disabled={option.disabled}
            pressed={option.value === selectedValue}
            style={option.style}
            onClick={() => onChange(option.value || null)}
          >
            {option.label}
          </Button>
        ))}
      </Dropdown>
      {fontError !== null && <ErrorView error={fontError} testId="font-load-error" />}
    </Field>
  );
}
