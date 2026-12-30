/**
 * Lit-free static metadata, stub configs, and bilingual visual config forms
 * for KrautControl's native Home Assistant Tile Card features.
 */

import { isDocumentGerman } from "../cards/meta.ts";
import type { CustomCardFeatureRegistration } from "../types.ts";
import { isKrautControlFeatureSupported } from "./support.ts";

export type TileFeatureTagName = "kraut-control-mode-feature" | "kraut-control-climate-feature";

export interface ModeFeatureConfig {
  type?: string;
  show_modes?: boolean;
  show_actions?: boolean;
}

export interface ClimateFeatureConfig {
  type?: string;
  show_vpd?: boolean;
  show_phase?: boolean;
  show_stability?: boolean;
}

export interface TileFeatureMetaSpec {
  readonly tagName: TileFeatureTagName;
  readonly feature: Readonly<CustomCardFeatureRegistration>;
  readonly stubConfig: () => Record<string, unknown>;
  readonly configForm: () => Record<string, unknown>;
}

const _MODE_LABELS_EN: Readonly<Record<string, string>> = Object.freeze({
  show_modes: "Show operating modes",
  show_actions: "Show tending actions (pause / inspection light)",
});

const _MODE_LABELS_DE: Readonly<Record<string, string>> = Object.freeze({
  show_modes: "Betriebsmodi anzeigen",
  show_actions: "Pflege-Aktionen anzeigen (Pause / Inspektionslicht)",
});

const _CLIMATE_LABELS_EN: Readonly<Record<string, string>> = Object.freeze({
  show_vpd: "Show Leaf VPD",
  show_phase: "Show growth phase",
  show_stability: "Show climate stability",
});

const _CLIMATE_LABELS_DE: Readonly<Record<string, string>> = Object.freeze({
  show_vpd: "Blatt-VPD anzeigen",
  show_phase: "Wachstumsphase anzeigen",
  show_stability: "Klimastabilität anzeigen",
});

function _buildBooleanForm(
  fields: readonly string[],
  en: Readonly<Record<string, string>>,
  de: Readonly<Record<string, string>>,
): Record<string, unknown> {
  return {
    schema: fields.map((name) => ({ name, selector: { boolean: {} } })),
    computeLabel: (schema: { name: string }): string => {
      const table = isDocumentGerman() ? de : en;
      return Object.hasOwn(table, schema.name) ? table[schema.name] : schema.name;
    },
  };
}

function _bilingualFeature(
  type: TileFeatureTagName,
  enName: string,
  deName: string,
): Readonly<CustomCardFeatureRegistration> {
  const reg: Record<string, unknown> = {
    type,
    isSupported: isKrautControlFeatureSupported,
    configurable: true,
  };
  Object.defineProperty(reg, "name", {
    enumerable: true,
    configurable: true,
    get: () => (isDocumentGerman() ? deName : enName),
  });
  return Object.freeze(reg as unknown as CustomCardFeatureRegistration);
}

export const MODE_FEATURE_STUB_CONFIG = (): Record<string, unknown> => ({
  type: "custom:kraut-control-mode-feature",
  show_modes: true,
  show_actions: true,
});

export const CLIMATE_FEATURE_STUB_CONFIG = (): Record<string, unknown> => ({
  type: "custom:kraut-control-climate-feature",
  show_vpd: true,
  show_phase: true,
  show_stability: false,
});

export const MODE_FEATURE_CONFIG_FORM = (): Record<string, unknown> =>
  _buildBooleanForm(["show_modes", "show_actions"], _MODE_LABELS_EN, _MODE_LABELS_DE);

export const CLIMATE_FEATURE_CONFIG_FORM = (): Record<string, unknown> =>
  _buildBooleanForm(
    ["show_vpd", "show_phase", "show_stability"],
    _CLIMATE_LABELS_EN,
    _CLIMATE_LABELS_DE,
  );

export const FEATURE_METAS: readonly TileFeatureMetaSpec[] = Object.freeze([
  Object.freeze({
    tagName: "kraut-control-mode-feature",
    feature: _bilingualFeature(
      "kraut-control-mode-feature",
      "KrautControl: Mode & Tending",
      "KrautControl: Modus & Pflege",
    ),
    stubConfig: MODE_FEATURE_STUB_CONFIG,
    configForm: MODE_FEATURE_CONFIG_FORM,
  }),
  Object.freeze({
    tagName: "kraut-control-climate-feature",
    feature: _bilingualFeature(
      "kraut-control-climate-feature",
      "KrautControl: Live Climate",
      "KrautControl: Live-Klima",
    ),
    stubConfig: CLIMATE_FEATURE_STUB_CONFIG,
    configForm: CLIMATE_FEATURE_CONFIG_FORM,
  }),
]);

export function featureMeta(tagName: TileFeatureTagName): TileFeatureMetaSpec {
  const found = FEATURE_METAS.find((entry) => entry.tagName === tagName);
  if (!found) {
    throw new Error(`Unknown KrautControl Tile Card feature: ${tagName}`);
  }
  return found;
}
