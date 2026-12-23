/**
 * Lit-free static metadata for every KrautControl Lovelace card.
 *
 * Single source of truth shared by the eagerly loaded lazy shells (`lazy_wrappers.ts`, which must
 * stay tiny and cannot pull in card chunks or the 70 KB generated i18n catalog) and by each card
 * class's `getStubConfig()` / `getConfigForm()`, so Card Picker entries, stub configs, Sections
 * grid sizing and config-form labels can no longer drift apart.
 */

import type { CustomCardRegistration, FieldGuideConfig } from "../types.ts";
import type { ActuatorsCardConfig } from "./actuators/helpers.ts";
import type { CameraCardConfig } from "./camera/helpers.ts";
import type { ClimateChartCardConfig } from "./climate_chart/series.ts";
import type { CuringCardConfig } from "./curing/helpers.ts";
import type { IrrigationCardConfig } from "./irrigation/helpers.ts";
import type { JournalCardConfig } from "./journal/formatters.ts";
import type { LightCycleCardConfig } from "./light_cycle/geometry.ts";
import type { NavCardConfig } from "./nav/nav-card.ts";
import type { OverviewCardConfig } from "./overview/helpers.ts";
import type { PhaseTipCardConfig } from "./phase_tip/phase-tip-card.ts";
import type { RunCardConfig } from "./run/helpers.ts";
import type { SettingsCardConfig } from "./settings/helpers.ts";
import type { StatusCardConfig } from "./status/status-card.ts";

const _DASHBOARD_DOC_URL = "https://github.com/manndreas/kraut-control/blob/main/docs/DASHBOARD.md";

/** Detect whether the host document language targets German (`de`, `de-DE`, etc.). */
export function isDocumentGerman(): boolean {
  return (
    typeof document !== "undefined" &&
    String(document.documentElement?.lang || "")
      .toLowerCase()
      .startsWith("de")
  );
}

function _localizedLabel(
  name: string,
  en: Readonly<Record<string, string>>,
  de: Readonly<Record<string, string>>,
): string {
  const table = isDocumentGerman() ? de : en;
  return table[name] ?? name;
}

const _COMMON_LABELS_EN: Readonly<Record<string, string>> = {
  growbox: "Growbox name (optional)",
  name: "Card title (optional)",
  show_header: "Show card header",
  show_camera: "Show camera preview",
  entity: "Growbox entity (optional)",
  journal_path: "Journal navigation path (optional)",
  devices_path: "Devices navigation path (optional)",
  field_guide_path: "Field Guide navigation path (optional)",
  navigation_path: "Navigation path (optional)",
  default_metric: "Default metric",
  default_range: "Default time range",
  initial_tab: "Initial tab",
  scope: "Scope",
};

const _COMMON_LABELS_DE: Readonly<Record<string, string>> = {
  growbox: "Growbox-Name (optional)",
  name: "Kartentitel (optional)",
  show_header: "Kartenkopf anzeigen",
  show_camera: "Kamera-Vorschau anzeigen",
  entity: "Growbox-Entität (optional)",
  journal_path: "Journal-Navigationspfad (optional)",
  devices_path: "Geräte-Navigationspfad (optional)",
  field_guide_path: "Kraut-Guide-Navigationspfad (optional)",
  navigation_path: "Navigationspfad (optional)",
  default_metric: "Standard-Messwert",
  default_range: "Standard-Zeitraum",
  initial_tab: "Start-Reiter",
  scope: "Bereich",
};

interface ConfigFormField {
  name: string;
  selector: Record<string, unknown>;
}

interface StandardConfigFormOptions {
  includeGrowbox?: boolean;
  includeShowHeader?: boolean;
  includeEntity?: boolean;
  beforeEntity?: readonly ConfigFormField[];
  extraLabelsEn?: Readonly<Record<string, string>>;
  extraLabelsDe?: Readonly<Record<string, string>>;
}

function buildStandardConfigForm(opts: StandardConfigFormOptions = {}): Record<string, unknown> {
  const {
    includeGrowbox = true,
    includeShowHeader = true,
    includeEntity = true,
    beforeEntity = [],
    extraLabelsEn,
    extraLabelsDe,
  } = opts;
  const schema: ConfigFormField[] = [];
  if (includeGrowbox) {
    schema.push({ name: "growbox", selector: { text: {} } });
  }
  if (includeShowHeader) {
    schema.push({ name: "show_header", selector: { boolean: {} } });
  }
  for (const field of beforeEntity) {
    schema.push(field);
  }
  if (includeEntity) {
    schema.push({ name: "entity", selector: { entity: { integration: "kraut_control" } } });
  }
  const en = extraLabelsEn ? { ..._COMMON_LABELS_EN, ...extraLabelsEn } : _COMMON_LABELS_EN;
  const de = extraLabelsDe ? { ..._COMMON_LABELS_DE, ...extraLabelsDe } : _COMMON_LABELS_DE;
  return {
    schema,
    computeLabel: (field: { name: string }) => _localizedLabel(field.name, en, de),
  };
}

export interface CardConfigByTag {
  "kraut-control-status-card": StatusCardConfig;
  "kraut-control-nav-card": NavCardConfig;
  "kraut-control-climate-chart-card": ClimateChartCardConfig;
  "kraut-control-field-guide-card": FieldGuideConfig;
  "kraut-control-phase-tip-card": PhaseTipCardConfig;
  "kraut-control-light-cycle-card": LightCycleCardConfig;
  "kraut-control-actuators-card": ActuatorsCardConfig;
  "kraut-control-journal-card": JournalCardConfig;
  "kraut-control-irrigation-card": IrrigationCardConfig;
  "kraut-control-curing-card": CuringCardConfig;
  "kraut-control-run-card": RunCardConfig;
  "kraut-control-overview-card": OverviewCardConfig;
  "kraut-control-camera-card": CameraCardConfig;
  "kraut-control-settings-card": SettingsCardConfig;
}

export type CardTagName = keyof CardConfigByTag;

export interface CardMeta<TConfig extends object = Record<string, unknown>> {
  tagName: CardTagName;
  card: CustomCardRegistration;
  stubConfig: () => TConfig;
  configForm: () => Record<string, unknown>;
  cardSize: number;
  gridOptions: Record<string, unknown>;
}

const _CARD_META_BY_TAG: { [K in CardTagName]: CardMeta<CardConfigByTag[K]> } = {
  "kraut-control-status-card": {
    tagName: "kraut-control-status-card",
    card: {
      type: "kraut-control-status-card",
      name: "KrautControl Controller Status",
      description:
        "Multi-line growbox controller status card with integrated active problem alerts, live pause/hold timers, P0–P4 priority context, and direct Resume Autopilot action.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({ type: "custom:kraut-control-status-card" }),
    configForm: () =>
      buildStandardConfigForm({
        includeGrowbox: true,
        includeShowHeader: false,
        includeEntity: true,
        beforeEntity: [{ name: "name", selector: { text: {} } }],
      }),
    cardSize: 2,
    gridOptions: { columns: "full", rows: "auto" },
  },
  "kraut-control-nav-card": {
    tagName: "kraut-control-nav-card",
    card: {
      type: "kraut-control-nav-card",
      name: "KrautControl Subview Navigation",
      description:
        "Reactive live navigation rows linking to a growbox's Run & Journal and Devices & Control subviews with live photo, note, filter wear, pause, and fault counters.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-nav-card",
    }),
    configForm: () =>
      buildStandardConfigForm({
        includeShowHeader: false,
        beforeEntity: [
          { name: "journal_path", selector: { text: {} } },
          { name: "devices_path", selector: { text: {} } },
          { name: "show_journal", selector: { boolean: {} } },
          { name: "show_devices", selector: { boolean: {} } },
        ],
        extraLabelsEn: {
          show_journal: "Show Run & Journal row",
          show_devices: "Show Devices & Control row",
        },
        extraLabelsDe: {
          show_journal: "Durchgang-&-Tagebuch-Zeile anzeigen",
          show_devices: "Geräte-&-Regelung-Zeile anzeigen",
        },
      }),
    cardSize: 2,
    gridOptions: { columns: "full", rows: "auto" },
  },
  "kraut-control-climate-chart-card": {
    tagName: "kraut-control-climate-chart-card",
    card: {
      type: "kraut-control-climate-chart-card",
      name: "KrautControl Climate History",
      description:
        "Interactive Leaf VPD, Temperature, and Humidity trend chart with horizontal target bullet-gauge, green target bands, and dark-period shading.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-climate-chart-card",
      default_metric: "vpd",
      default_range: "24h",
      show_header: true,
    }),
    configForm: () => {
      const de = isDocumentGerman();
      return buildStandardConfigForm({
        beforeEntity: [
          {
            name: "default_metric",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  { value: "vpd", label: de ? "Blatt-VPD" : "Leaf VPD" },
                  { value: "temp", label: de ? "Temperatur" : "Temperature" },
                  { value: "rh", label: de ? "Luftfeuchte" : "Humidity" },
                ],
              },
            },
          },
          {
            name: "default_range",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  { value: "6h", label: de ? "6 Std." : "6 h" },
                  { value: "24h", label: de ? "24 Std." : "24 h" },
                  { value: "7d", label: de ? "7 Tage" : "7 d" },
                ],
              },
            },
          },
        ],
      });
    },
    cardSize: 7,
    gridOptions: { columns: "full", rows: "auto" },
  },
  "kraut-control-field-guide-card": {
    tagName: "kraut-control-field-guide-card",
    card: {
      type: "kraut-control-field-guide-card",
      name: "KrautControl Field Guide",
      description:
        "Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-field-guide-card",
      initial_tab: "diagnostics",
    }),
    configForm: () => {
      const de = isDocumentGerman();
      return buildStandardConfigForm({
        includeShowHeader: false,
        includeEntity: false,
        beforeEntity: [
          {
            name: "initial_tab",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  { value: "diagnostics", label: de ? "Diagnose" : "Diagnostics" },
                  { value: "ai_check", label: de ? "KI-Check" : "AI Grow Check" },
                  { value: "calculators", label: de ? "Rechner" : "Calculators" },
                  {
                    value: "targets",
                    label: de ? "Zielwerte & Substrate" : "Targets & Substrates",
                  },
                  { value: "chapters", label: de ? "Handbuch & Glossar" : "Handbook & Glossary" },
                  { value: "setup", label: de ? "Mein Setup" : "My Setup" },
                ],
              },
            },
          },
        ],
      });
    },
    cardSize: 7,
    gridOptions: { columns: "full", rows: "auto", min_columns: 6 },
  },
  "kraut-control-phase-tip-card": {
    tagName: "kraut-control-phase-tip-card",
    card: {
      type: "kraut-control-phase-tip-card",
      name: "KrautControl Phase Tip",
      description:
        "Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-phase-tip-card",
      show_header: true,
    }),
    configForm: () =>
      buildStandardConfigForm({
        beforeEntity: [{ name: "field_guide_path", selector: { text: {} } }],
      }),
    cardSize: 4,
    gridOptions: { columns: "full", rows: "auto" },
  },
  "kraut-control-light-cycle-card": {
    tagName: "kraut-control-light-cycle-card",
    card: {
      type: "kraut-control-light-cycle-card",
      name: "KrautControl 24h Light Cycle",
      description:
        "Graphical 24-hour photoperiod bar with live halo marker, interactive scrubbing, dedicated purge & quiet-hours sub-tracks, schedule mismatch alerts, and DST-safe next switch countdown.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-light-cycle-card",
      show_header: true,
    }),
    configForm: () => buildStandardConfigForm(),
    cardSize: 6,
    gridOptions: { columns: "full", rows: "auto" },
  },
  "kraut-control-actuators-card": {
    tagName: "kraut-control-actuators-card",
    card: {
      type: "kraut-control-actuators-card",
      name: "KrautControl Regulated Devices",
      description:
        "Live overview of all regulated growbox, irrigation, and Lung-Room actuators with capability-honest actual/target state, reason, P0–P4 priority, role grouping, and 1-click pause/extend controls.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-actuators-card",
      show_header: true,
    }),
    configForm: () =>
      buildStandardConfigForm({
        beforeEntity: [
          {
            name: "scope",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  { value: "all", label: isDocumentGerman() ? "Alle" : "All" },
                  { value: "tent", label: "Growbox" },
                  { value: "lung_room", label: "Lung Room" },
                ],
              },
            },
          },
        ],
      }),
    cardSize: 3,
    gridOptions: { columns: "full", rows: "auto" },
  },
  "kraut-control-journal-card": {
    tagName: "kraut-control-journal-card",
    card: {
      type: "kraut-control-journal-card",
      name: "KrautControl Grow Journal & Photo Timeline",
      description:
        "Run switcher, editable run metadata, backdatable grow notes with MDI categories & automatic climate context, sleek phase progress bar & calendar, responsive photo gallery, search/category filter, and MD/JSON/ZIP export.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({ type: "custom:kraut-control-journal-card" }),
    configForm: () => buildStandardConfigForm(),
    cardSize: 6,
    gridOptions: { columns: "full", rows: "auto", min_columns: 6 },
  },
  "kraut-control-irrigation-card": {
    tagName: "kraut-control-irrigation-card",
    card: {
      type: "kraut-control-irrigation-card",
      name: "KrautControl Irrigation & Root-Zone",
      description:
        "Multi-zone irrigation card with substrate-aware VWC target-band gauge, live pulse/soak countdowns, daily budget progress, EC/pH/water-temperature drift chips, and inline-confirmed Water Now & lockout reset.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-irrigation-card",
      show_header: true,
    }),
    configForm: () => buildStandardConfigForm(),
    cardSize: 3,
    gridOptions: { columns: "full", rows: "auto" },
  },
  "kraut-control-curing-card": {
    tagName: "kraut-control-curing-card",
    card: {
      type: "kraut-control-curing-card",
      name: "KrautControl Drying & Curing",
      description:
        "Drying 60/60 equilibrium readiness progress, live target-band checks, curing jar 58–62% RH gauges with burp-threshold alerts, and interactive Grow Journal burp logging.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-curing-card",
      show_header: true,
    }),
    configForm: () =>
      buildStandardConfigForm({
        beforeEntity: [{ name: "journal_path", selector: { text: {} } }],
      }),
    cardSize: 3,
    gridOptions: { columns: "full", rows: "auto" },
  },
  "kraut-control-run-card": {
    tagName: "kraut-control-run-card",
    card: {
      type: "kraut-control-run-card",
      name: "KrautControl Run, Energy & Maintenance",
      description:
        "Tabbed run, harvest, energy & maintenance workspace with top-first alerts, Current vs. Run Avg stability, compact Harvest/Energy summaries, proportional phase plan, advisory trichome & 60/60 harvest readiness, paired energy/cost forecast & role breakdown, carbon filter wear bar, and guarded lifecycle actions.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-run-card",
      show_header: true,
    }),
    configForm: () => {
      const de = isDocumentGerman();
      return buildStandardConfigForm({
        beforeEntity: [
          {
            name: "initial_tab",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  { value: "overview", label: de ? "Übersicht" : "Overview" },
                  { value: "plan", label: de ? "Plan & Ernte" : "Plan & Harvest" },
                  { value: "energy", label: de ? "Energie" : "Energy" },
                ],
              },
            },
          },
        ],
      });
    },
    cardSize: 4,
    gridOptions: { columns: "full", rows: "auto" },
  },
  "kraut-control-overview-card": {
    tagName: "kraut-control-overview-card",
    card: {
      type: "kraut-control-overview-card",
      name: "KrautControl Growbox Overview",
      description:
        "Mission-Control growbox summary with 1-tap navigation, read-only phase & mode context, integrated P0/P1 alerts, target-band colored climate KPIs, light/stability footer, and optional camera preview.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-overview-card",
      show_camera: true,
    }),
    configForm: () =>
      buildStandardConfigForm({
        includeShowHeader: false,
        beforeEntity: [
          { name: "show_camera", selector: { boolean: {} } },
          { name: "navigation_path", selector: { text: {} } },
        ],
      }),
    cardSize: 5,
    gridOptions: { columns: "full", rows: "auto" },
  },
  "kraut-control-camera-card": {
    tagName: "kraut-control-camera-card",
    card: {
      type: "kraut-control-camera-card",
      name: "KrautControl Tent Camera",
      description:
        "Dedicated tent camera card with flowering dark-period protection, guard-aware snapshot capture with cooldown, multi-camera tabs, recent photo strip with Lightbox & starring, Today vs. 7d compare, and timelapse playback.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-camera-card",
      show_header: true,
    }),
    configForm: () =>
      buildStandardConfigForm({
        beforeEntity: [{ name: "journal_path", selector: { text: {} } }],
      }),
    cardSize: 5,
    gridOptions: { columns: "full", rows: "auto" },
  },
  "kraut-control-settings-card": {
    tagName: "kraut-control-settings-card",
    card: {
      type: "kraut-control-settings-card",
      name: "KrautControl Settings Hub",
      description:
        "Admin-only searchable Settings Hub grouping global, growbox, and sub-entry configuration with inline live-control editing, changed-from-default badges, active-limit hints, and Integration deep links.",
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-settings-card",
      scope: "all",
      show_header: true,
    }),
    configForm: () => {
      const de = isDocumentGerman();
      return buildStandardConfigForm({
        includeGrowbox: false,
        includeShowHeader: false,
        includeEntity: false,
        beforeEntity: [
          {
            name: "scope",
            selector: {
              select: {
                mode: "dropdown",
                options: [
                  {
                    value: "all",
                    label: de ? "Alle (Global + Growboxen)" : "All (Global + Growboxes)",
                  },
                  { value: "global", label: de ? "Nur Global" : "Global only" },
                  { value: "growbox", label: de ? "Einzelne Growbox" : "Single Growbox" },
                  {
                    value: "sensors_placement",
                    label: de ? "Sensoren & Platzierung" : "Sensors & Placement",
                  },
                  {
                    value: "light_photoperiod",
                    label: de ? "Licht & Photoperiode" : "Light & Photoperiod",
                  },
                  {
                    value: "exhaust",
                    label: de ? "Abluft & Aktivkohlefilter" : "Exhaust & Carbon Filter",
                  },
                  { value: "circulation", label: de ? "Umluft" : "Circulation" },
                  { value: "climate_vpd", label: de ? "Klima & Blatt-VPD" : "Climate & Leaf VPD" },
                  { value: "appliances", label: de ? "Klimageräte" : "Climate Appliances" },
                  { value: "quiet_hours", label: de ? "Nachtruhe" : "Quiet Hours" },
                  { value: "lung_room", label: "Lung Room" },
                  { value: "irrigation", label: de ? "Bewässerungszonen" : "Irrigation Zones" },
                  { value: "curing", label: de ? "Curing-Behälter" : "Curing Containers" },
                  {
                    value: "device_wiring",
                    label: de ? "Geräte-Verknüpfung" : "Cross-Device Wiring",
                  },
                  {
                    value: "auxiliary_safety",
                    label: de
                      ? "Zusatzsensoren, Energie & Sicherheit"
                      : "Auxiliary Sensors, Energy & Safety",
                  },
                  {
                    value: "camera_export",
                    label: de ? "Kamera, Zeitraffer & Export" : "Camera, Timelapse & Export",
                  },
                ],
              },
            },
          },
          { name: "growbox", selector: { text: {} } },
          { name: "show_header", selector: { boolean: {} } },
        ],
      });
    },
    cardSize: 6,
    gridOptions: { columns: "full", rows: "auto", min_columns: 6 },
  },
};

export const CARD_METAS: readonly CardMeta<object>[] = Object.values(_CARD_META_BY_TAG);

/** Return typed metadata for `tagName`; throws on a typo so drift fails loudly in tests. */
export function cardMeta<K extends CardTagName>(tagName: K): CardMeta<CardConfigByTag[K]>;
export function cardMeta(tagName: string): CardMeta<Record<string, unknown>>;
export function cardMeta(tagName: string): CardMeta<object> {
  const meta = (_CARD_META_BY_TAG as Record<string, CardMeta<object> | undefined>)[tagName];
  if (!meta) throw new Error(`Unknown KrautControl card tag: ${tagName}`);
  return meta;
}

/** Return the config-form factory for `tagName`. */
export function cardConfigForm(tagName: CardTagName): Record<string, unknown> {
  return cardMeta(tagName).configForm();
}
