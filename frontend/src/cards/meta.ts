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

function _isGermanTag(lang: string | null | undefined): boolean {
  const base = String(lang || "")
    .trim()
    .toLowerCase()
    .replaceAll("_", "-")
    .split("-")[0];
  return base === "de";
}

/**
 * Detect whether the active host UI language targets German (`de`, `de-DE`, etc.),
 * checking `<home-assistant>.hass.locale.language`, `document.documentElement.lang`,
 * and `navigator.language` in priority order.
 */
export function isDocumentGerman(): boolean {
  if (typeof document !== "undefined") {
    const haEl = document.querySelector("home-assistant") as {
      hass?: { locale?: { language?: string }; language?: string };
    } | null;
    const shellLang = haEl?.hass?.locale?.language || haEl?.hass?.language;
    if (typeof shellLang === "string" && shellLang.trim()) {
      return _isGermanTag(shellLang);
    }
    const docLang = document.documentElement?.lang;
    if (typeof docLang === "string" && docLang.trim()) {
      return _isGermanTag(docLang);
    }
  }
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.language === "string" &&
    navigator.language.trim()
  ) {
    return _isGermanTag(navigator.language);
  }
  return false;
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
  show_camera: "Kameravorschau anzeigen",
  entity: "Growbox-Entität (optional)",
  journal_path: "Tagebuch-Navigationspfad (optional)",
  devices_path: "Geräte-Navigationspfad (optional)",
  field_guide_path: "Kraut-Guide-Navigationspfad (optional)",
  navigation_path: "Navigationspfad (optional)",
  default_metric: "Standard-Messwert",
  default_range: "Standard-Zeitraum",
  initial_tab: "Start-Tab",
  scope: "Bereich",
};

interface ConfigFormField {
  name: string;
  selector: Record<string, unknown>;
}

function selectField(
  name: string,
  options: readonly { value: string; label: string }[],
): ConfigFormField {
  return { name, selector: { select: { mode: "dropdown", options } } };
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

interface CardMetaSpec<TConfig extends object> {
  name: string;
  description: string;
  stubDefaults?: Partial<TConfig>;
  configForm?: () => Record<string, unknown>;
  cardSize: number;
  minColumns?: number;
}

function defineCardMeta<K extends CardTagName>(
  tagName: K,
  spec: CardMetaSpec<CardConfigByTag[K]>,
): CardMeta<CardConfigByTag[K]> {
  return {
    tagName,
    card: {
      type: tagName,
      name: spec.name,
      description: spec.description,
      preview: true,
      documentationURL: _DASHBOARD_DOC_URL,
    },
    stubConfig: () =>
      ({
        type: `custom:${tagName}`,
        ...spec.stubDefaults,
      }) as CardConfigByTag[K],
    configForm: spec.configForm ?? (() => buildStandardConfigForm()),
    cardSize: spec.cardSize,
    gridOptions:
      spec.minColumns !== undefined
        ? { columns: "full", rows: "auto", min_columns: spec.minColumns }
        : { columns: "full", rows: "auto" },
  };
}

const _CARD_META_BY_TAG: { [K in CardTagName]: CardMeta<CardConfigByTag[K]> } = {
  "kraut-control-status-card": defineCardMeta("kraut-control-status-card", {
    name: "KrautControl Controller Status",
    description:
      "Multi-line growbox controller status card with integrated active problem alerts, live pause/hold timers, P0–P4 priority context, optional live telemetry & climate actuators, and direct Resume Autopilot action.",
    configForm: () =>
      buildStandardConfigForm({
        includeShowHeader: false,
        beforeEntity: [
          { name: "name", selector: { text: {} } },
          { name: "show_telemetry", selector: { boolean: {} } },
          { name: "lung_room_path", selector: { text: {} } },
        ],
        extraLabelsEn: {
          show_telemetry: "Show live telemetry & active control",
          lung_room_path: "Lung Room navigation path (optional)",
        },
        extraLabelsDe: {
          show_telemetry: "Live-Telemetrie & aktive Regelung anzeigen",
          lung_room_path: "Lung-Room-Navigationspfad (optional)",
        },
      }),
    cardSize: 2,
  }),
  "kraut-control-nav-card": defineCardMeta("kraut-control-nav-card", {
    name: "KrautControl Subview Navigation",
    description:
      "Reactive live navigation rows linking to a growbox's Run & Journal and Devices & Control subviews with live photo, note, filter wear, pause, and fault counters.",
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
          show_journal: "Zeile „Durchgang & Tagebuch“ anzeigen",
          show_devices: "Zeile „Geräte & Regelung“ anzeigen",
        },
      }),
    cardSize: 2,
  }),
  "kraut-control-climate-chart-card": defineCardMeta("kraut-control-climate-chart-card", {
    name: "KrautControl Climate History",
    description:
      "Interactive Leaf VPD, temperature, and humidity trend chart with horizontal target bullet gauge, green target bands, and dark-period shading.",
    stubDefaults: { default_metric: "vpd", default_range: "24h", show_header: true },
    configForm: () => {
      const de = isDocumentGerman();
      return buildStandardConfigForm({
        beforeEntity: [
          selectField("default_metric", [
            { value: "vpd", label: de ? "Blatt-VPD" : "Leaf VPD" },
            { value: "temp", label: de ? "Temperatur" : "Temperature" },
            { value: "rh", label: de ? "Luftfeuchte" : "Humidity" },
          ]),
          selectField("default_range", [
            { value: "6h", label: de ? "6\u00a0Std." : "6 h" },
            { value: "24h", label: de ? "24\u00a0Std." : "24 h" },
            { value: "7d", label: de ? "7\u00a0Tage" : "7 d" },
          ]),
        ],
      });
    },
    cardSize: 7,
  }),
  "kraut-control-field-guide-card": defineCardMeta("kraut-control-field-guide-card", {
    name: "KrautControl Field Guide",
    description:
      "Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",
    stubDefaults: { initial_tab: "diagnostics" },
    configForm: () => {
      const de = isDocumentGerman();
      return buildStandardConfigForm({
        includeShowHeader: false,
        includeEntity: false,
        beforeEntity: [
          selectField("initial_tab", [
            { value: "diagnostics", label: de ? "Diagnose" : "Diagnostics" },
            { value: "ai_check", label: de ? "KI-Check" : "AI Check" },
            { value: "calculators", label: de ? "Rechner" : "Calculators" },
            { value: "targets", label: de ? "Zielwerte & Substrate" : "Targets & Substrates" },
            { value: "chapters", label: de ? "Handbuch & Glossar" : "Handbook & Glossary" },
            { value: "setup", label: de ? "Mein Setup" : "My Setup" },
          ]),
        ],
      });
    },
    cardSize: 7,
    minColumns: 6,
  }),
  "kraut-control-phase-tip-card": defineCardMeta("kraut-control-phase-tip-card", {
    name: "KrautControl Phase Tip",
    description:
      "Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",
    stubDefaults: { show_header: true },
    configForm: () =>
      buildStandardConfigForm({
        beforeEntity: [{ name: "field_guide_path", selector: { text: {} } }],
      }),
    cardSize: 4,
  }),
  "kraut-control-light-cycle-card": defineCardMeta("kraut-control-light-cycle-card", {
    name: "KrautControl 24h Light Cycle",
    description:
      "Graphical 24-hour photoperiod bar with live halo marker, interactive scrubbing, dedicated purge & quiet-hours sub-tracks, schedule mismatch alerts, and DST-safe next switch countdown.",
    stubDefaults: { show_header: true },
    cardSize: 6,
  }),
  "kraut-control-actuators-card": defineCardMeta("kraut-control-actuators-card", {
    name: "KrautControl Regulated Devices",
    description:
      "Live overview of all regulated growbox, irrigation, and Lung-Room actuators with capability-honest actual/target state, reason, P0–P4 priority, role grouping, and 1-click pause/extend controls.",
    stubDefaults: { show_header: true },
    configForm: () =>
      buildStandardConfigForm({
        beforeEntity: [
          selectField("scope", [
            { value: "all", label: isDocumentGerman() ? "Alle" : "All" },
            { value: "tent", label: "Growbox" },
            { value: "lung_room", label: "Lung Room" },
          ]),
        ],
      }),
    cardSize: 3,
  }),
  "kraut-control-journal-card": defineCardMeta("kraut-control-journal-card", {
    name: "KrautControl Grow Journal & Photo Timeline",
    description:
      "Run switcher, editable run metadata, backdatable grow notes with icon categories & automatic climate context, phase progress bar & calendar, responsive photo gallery, search/category filter, and MD/JSON/ZIP export.",
    cardSize: 6,
    minColumns: 6,
  }),
  "kraut-control-irrigation-card": defineCardMeta("kraut-control-irrigation-card", {
    name: "KrautControl Irrigation & Root Zone",
    description:
      "Multi-zone irrigation card with substrate-aware VWC target-band gauge, live pulse/soak countdowns, daily budget progress, EC/pH/water-temperature drift chips, and inline-confirmed Water Now & lockout reset.",
    stubDefaults: { show_header: true },
    cardSize: 3,
  }),
  "kraut-control-curing-card": defineCardMeta("kraut-control-curing-card", {
    name: "KrautControl Drying & Curing",
    description:
      "Drying 60/60 equilibrium readiness progress, live target-band checks, curing jar 58–62% RH gauges with burp-threshold alerts, and interactive Grow Journal burp logging.",
    stubDefaults: { show_header: true },
    configForm: () =>
      buildStandardConfigForm({
        beforeEntity: [{ name: "journal_path", selector: { text: {} } }],
      }),
    cardSize: 3,
  }),
  "kraut-control-run-card": defineCardMeta("kraut-control-run-card", {
    name: "KrautControl Run, Energy & Maintenance",
    description:
      "Tabbed run, harvest, energy & maintenance workspace (with optional compact read-only summary mode) featuring top-first alerts, stability, proportional phase plan, advisory trichome & 60/60 harvest readiness, paired energy/cost forecast & role breakdown, carbon filter wear bar, and guarded lifecycle actions.",
    stubDefaults: { show_header: true },
    configForm: () => {
      const de = isDocumentGerman();
      return buildStandardConfigForm({
        beforeEntity: [
          { name: "compact", selector: { boolean: {} } },
          { name: "navigation_path", selector: { text: {} } },
          selectField("initial_tab", [
            { value: "overview", label: de ? "Übersicht" : "Overview" },
            { value: "plan", label: de ? "Plan & Ernte" : "Plan & Harvest" },
            { value: "energy", label: de ? "Energie" : "Energy" },
          ]),
        ],
        extraLabelsEn: {
          compact: "Compact summary mode (read-only)",
          navigation_path: "Navigation path in compact mode (optional)",
        },
        extraLabelsDe: {
          compact: "Kompaktmodus (nur Übersicht)",
          navigation_path: "Navigationspfad im Kompaktmodus (optional)",
        },
      });
    },
    cardSize: 4,
  }),
  "kraut-control-overview-card": defineCardMeta("kraut-control-overview-card", {
    name: "KrautControl Growbox Overview",
    description:
      "Compact growbox summary with 1-tap navigation, read-only phase & mode context, integrated P0/P1 alerts, target-band colored climate KPIs, light/stability footer, and optional camera preview.",
    stubDefaults: { show_camera: true },
    configForm: () =>
      buildStandardConfigForm({
        includeShowHeader: false,
        beforeEntity: [
          { name: "show_camera", selector: { boolean: {} } },
          { name: "navigation_path", selector: { text: {} } },
        ],
      }),
    cardSize: 5,
  }),
  "kraut-control-camera-card": defineCardMeta("kraut-control-camera-card", {
    name: "KrautControl Tent Camera",
    description:
      "Dedicated tent camera card with flowering dark-period protection, guard-aware snapshot capture with cooldown, multi-camera tabs, recent photo strip with Lightbox & starring, Today vs. 7-day comparison, and timelapse playback.",
    stubDefaults: { show_header: true },
    configForm: () =>
      buildStandardConfigForm({
        beforeEntity: [{ name: "journal_path", selector: { text: {} } }],
      }),
    cardSize: 5,
  }),
  "kraut-control-settings-card": defineCardMeta("kraut-control-settings-card", {
    name: "KrautControl Settings Hub",
    description:
      "Admin-only searchable Settings Hub grouping global, growbox, and sub-entry configuration with inline live-control editing, changed-from-default badges, active-limit hints, and integration deep links.",
    stubDefaults: { scope: "all", show_header: true },
    configForm: () => {
      const de = isDocumentGerman();
      return buildStandardConfigForm({
        includeGrowbox: false,
        includeShowHeader: false,
        includeEntity: false,
        beforeEntity: [
          selectField("scope", [
            {
              value: "all",
              label: de ? "Alle (Global + Growboxen)" : "All (Global + Growboxes)",
            },
            { value: "global", label: de ? "Nur global" : "Global only" },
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
            { value: "device_wiring", label: de ? "Geräte-Verknüpfung" : "Device Wiring" },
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
          ]),
          { name: "growbox", selector: { text: {} } },
          { name: "show_header", selector: { boolean: {} } },
        ],
      });
    },
    cardSize: 6,
    minColumns: 6,
  }),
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
