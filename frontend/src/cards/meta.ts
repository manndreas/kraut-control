/**
 * Lit-free static metadata for every KrautControl Lovelace card.
 *
 * Single source of truth shared by the eagerly loaded lazy shells (`lazy_wrappers.ts`, which must
 * stay tiny and cannot pull in card chunks or the 70 KB generated i18n catalog) and by each card
 * class's `getStubConfig()` / `getConfigForm()`, so Card Picker entries, stub configs, Sections
 * grid sizing and config-form labels can no longer drift apart.
 */

import type { CustomCardRegistration } from "../types.ts";

function _isDocumentGerman(): boolean {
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
  const table = _isDocumentGerman() ? de : en;
  return table[name] ?? name;
}

export interface CardMeta {
  tagName: string;
  card: CustomCardRegistration;
  stubConfig: () => Record<string, unknown>;
  configForm?: () => Record<string, unknown>;
  cardSize: number;
  gridOptions: Record<string, unknown>;
}

export const CARD_METAS: readonly CardMeta[] = [
  {
    tagName: "kraut-control-status-card",
    card: {
      type: "kraut-control-status-card",
      name: "KrautControl Controller Status",
      description:
        "Multi-line growbox controller status card with integrated active problem alerts, live pause/hold timers, P0–P4 priority context, and direct Resume Autopilot action.",
      preview: true,
    },
    stubConfig: () => ({ type: "custom:kraut-control-status-card" }),
    cardSize: 2,
    gridOptions: { columns: "full", rows: "auto" },
  },
  {
    tagName: "kraut-control-nav-card",
    card: {
      type: "kraut-control-nav-card",
      name: "KrautControl Subview Navigation",
      description:
        "Reactive live navigation rows linking to a growbox's Run & Journal and Devices & Control subviews with live photo, note, filter wear, pause, and fault counters.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-nav-card",
      journal_path: "growbox-journal",
      devices_path: "growbox-devices",
    }),
    cardSize: 2,
    gridOptions: { columns: "full", rows: "auto" },
  },
  {
    tagName: "kraut-control-climate-chart-card",
    card: {
      type: "kraut-control-climate-chart-card",
      name: "KrautControl Climate History",
      description:
        "Interactive Leaf VPD, Temperature, and Humidity trend chart with horizontal target bullet-gauge, green target bands, and dark-period shading.",
      preview: true,
      documentationURL: "https://github.com/hahn-andreas/kraut-control/blob/main/docs/DASHBOARD.md",
    },
    stubConfig: () => ({
      type: "custom:kraut-control-climate-chart-card",
      default_metric: "vpd",
      default_range: "24h",
      show_header: true,
    }),
    cardSize: 4,
    gridOptions: { columns: "full", rows: "auto" },
  },
  {
    tagName: "kraut-control-field-guide-card",
    card: {
      type: "kraut-control-field-guide-card",
      name: "KrautControl Field Guide",
      description:
        "Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-field-guide-card",
      initial_tab: "diagnostics",
    }),
    cardSize: 7,
    gridOptions: { columns: "full", rows: "auto", min_columns: 6 },
  },
  {
    tagName: "kraut-control-phase-tip-card",
    card: {
      type: "kraut-control-phase-tip-card",
      name: "KrautControl Phase Tip",
      description:
        "Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-phase-tip-card",
      show_header: true,
    }),
    cardSize: 4,
    gridOptions: { columns: "full", rows: "auto" },
  },
  {
    tagName: "kraut-control-light-cycle-card",
    card: {
      type: "kraut-control-light-cycle-card",
      name: "KrautControl 24h Light Cycle",
      description:
        "Graphical 24-hour photoperiod bar with live halo marker, interactive scrubbing, dedicated purge & quiet-hours sub-tracks, schedule mismatch alerts, and DST-safe next switch countdown.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-light-cycle-card",
      show_header: true,
    }),
    cardSize: 2,
    gridOptions: { columns: "full", rows: "auto" },
  },
  {
    tagName: "kraut-control-actuators-card",
    card: {
      type: "kraut-control-actuators-card",
      name: "KrautControl Regulated Devices",
      description:
        "Live overview of all regulated growbox, irrigation, and Lung-Room actuators with capability-honest actual/target state, reason, P0–P4 priority, role grouping, and 1-click pause/extend controls.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-actuators-card",
      show_header: true,
    }),
    cardSize: 3,
    gridOptions: { columns: "full", rows: "auto" },
  },
  {
    tagName: "kraut-control-journal-card",
    card: {
      type: "kraut-control-journal-card",
      name: "KrautControl Grow Journal & Photo Timeline",
      description:
        "Run switcher, editable run metadata, backdatable grow notes with MDI categories & automatic climate context, sleek phase progress bar & calendar, responsive photo gallery, search/category filter, and MD/JSON/ZIP export.",
      preview: true,
    },
    stubConfig: () => ({ type: "custom:kraut-control-journal-card" }),
    configForm: () => ({
      schema: [
        { name: "growbox", selector: { text: {} } },
        { name: "show_header", selector: { boolean: {} } },
        { name: "entity", selector: { entity: { integration: "kraut_control" } } },
      ],
      computeLabel: (schema: { name: string }) =>
        _localizedLabel(
          schema.name,
          {
            growbox: "Growbox name (optional)",
            show_header: "Show card header",
            entity: "Growbox entity (optional)",
          },
          {
            growbox: "Growbox-Name (optional)",
            show_header: "Kartenkopf anzeigen",
            entity: "Growbox-Entität (optional)",
          },
        ),
    }),
    cardSize: 6,
    gridOptions: { columns: "full", rows: "auto", min_columns: 6 },
  },
  {
    tagName: "kraut-control-irrigation-card",
    card: {
      type: "kraut-control-irrigation-card",
      name: "KrautControl Irrigation & Root-Zone",
      description:
        "Multi-zone irrigation card with substrate-aware VWC target-band gauge, live pulse/soak countdowns, daily budget progress, EC/pH/water-temperature drift chips, and inline-confirmed Water Now & lockout reset.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-irrigation-card",
      show_header: true,
    }),
    configForm: () => ({
      schema: [
        { name: "growbox", selector: { text: {} } },
        { name: "show_header", selector: { boolean: {} } },
        { name: "entity", selector: { entity: { domain: ["sensor"] } } },
      ],
      computeLabel: (schema: { name: string }) =>
        _localizedLabel(
          schema.name,
          {
            growbox: "Growbox name (optional)",
            show_header: "Show card header",
            entity: "Growbox entity (optional)",
          },
          {
            growbox: "Growbox-Name (optional)",
            show_header: "Kartenkopf anzeigen",
            entity: "Growbox-Entität (optional)",
          },
        ),
    }),
    cardSize: 3,
    gridOptions: { columns: "full", rows: "auto" },
  },
  {
    tagName: "kraut-control-curing-card",
    card: {
      type: "kraut-control-curing-card",
      name: "KrautControl Drying & Curing",
      description:
        "Drying 60/60 equilibrium readiness progress, live target-band checks, curing jar 58–62% RH gauges with burp-threshold alerts, and interactive Grow Journal burp logging.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-curing-card",
      show_header: true,
    }),
    configForm: () => ({
      schema: [
        { name: "growbox", selector: { text: {} } },
        { name: "show_header", selector: { boolean: {} } },
        { name: "journal_path", selector: { text: {} } },
        { name: "entity", selector: { entity: { domain: ["sensor"] } } },
      ],
      computeLabel: (schema: { name: string }) =>
        _localizedLabel(
          schema.name,
          {
            growbox: "Growbox name (optional)",
            show_header: "Show card header",
            journal_path: "Journal navigation path (optional)",
            entity: "Growbox entity (optional)",
          },
          {
            growbox: "Growbox-Name (optional)",
            show_header: "Kartenkopf anzeigen",
            journal_path: "Journal-Navigationspfad (optional)",
            entity: "Growbox-Entität (optional)",
          },
        ),
    }),
    cardSize: 3,
    gridOptions: { columns: "full", rows: "auto" },
  },
  {
    tagName: "kraut-control-run-card",
    card: {
      type: "kraut-control-run-card",
      name: "KrautControl Run, Energy & Maintenance",
      description:
        "Consolidated run progress, Current vs. Run Avg climate stability, energy & electricity cost projection, carbon filter wear bar with reset, and guarded lifecycle actions.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-run-card",
      show_header: true,
    }),
    configForm: () => ({
      schema: [
        { name: "growbox", selector: { text: {} } },
        { name: "show_header", selector: { boolean: {} } },
        { name: "entity", selector: { entity: { domain: ["sensor"] } } },
      ],
      computeLabel: (schema: { name: string }) =>
        _localizedLabel(
          schema.name,
          {
            growbox: "Growbox name (optional)",
            show_header: "Show card header",
            entity: "Growbox entity (optional)",
          },
          {
            growbox: "Growbox-Name (optional)",
            show_header: "Kartenkopf anzeigen",
            entity: "Growbox-Entität (optional)",
          },
        ),
    }),
    cardSize: 4,
    gridOptions: { columns: "full", rows: "auto" },
  },
  {
    tagName: "kraut-control-overview-card",
    card: {
      type: "kraut-control-overview-card",
      name: "KrautControl Growbox Overview",
      description:
        "Mission-Control growbox summary with 1-tap navigation, read-only phase & mode context, integrated P0/P1 alerts, target-band colored climate KPIs, light/stability footer, and optional camera preview.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-overview-card",
      show_camera: true,
    }),
    configForm: () => ({
      schema: [
        { name: "growbox", selector: { text: {} } },
        { name: "show_camera", selector: { boolean: {} } },
        { name: "navigation_path", selector: { text: {} } },
        { name: "entity", selector: { entity: { integration: "kraut_control" } } },
      ],
      computeLabel: (schema: { name: string }) =>
        _localizedLabel(
          schema.name,
          {
            growbox: "Growbox name (optional)",
            show_camera: "Show camera preview",
            navigation_path: "Navigation path (optional)",
            entity: "Growbox entity (optional)",
          },
          {
            growbox: "Growbox-Name (optional)",
            show_camera: "Kamera-Vorschau anzeigen",
            navigation_path: "Navigationspfad (optional)",
            entity: "Growbox-Entität (optional)",
          },
        ),
    }),
    cardSize: 5,
    gridOptions: { columns: "full", rows: "auto" },
  },
  {
    tagName: "kraut-control-camera-card",
    card: {
      type: "kraut-control-camera-card",
      name: "KrautControl Tent Camera",
      description:
        "Dedicated tent camera card with flowering dark-period protection, guard-aware snapshot capture with cooldown, multi-camera tabs, recent photo strip with Lightbox & starring, Today vs. 7d compare, and timelapse playback.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-camera-card",
      show_header: true,
    }),
    configForm: () => ({
      schema: [
        { name: "growbox", selector: { text: {} } },
        { name: "show_header", selector: { boolean: {} } },
        { name: "journal_path", selector: { text: {} } },
        { name: "entity", selector: { entity: { integration: "kraut_control" } } },
      ],
      computeLabel: (schema: { name: string }) =>
        _localizedLabel(
          schema.name,
          {
            growbox: "Growbox name (optional)",
            show_header: "Show card header",
            journal_path: "Journal navigation path (optional)",
            entity: "Growbox entity (optional)",
          },
          {
            growbox: "Growbox-Name (optional)",
            show_header: "Kartenkopf anzeigen",
            journal_path: "Journal-Navigationspfad (optional)",
            entity: "Growbox-Entität (optional)",
          },
        ),
    }),
    cardSize: 5,
    gridOptions: { columns: "full", rows: "auto" },
  },
  {
    tagName: "kraut-control-settings-card",
    card: {
      type: "kraut-control-settings-card",
      name: "KrautControl Settings Hub",
      description:
        "Admin-only searchable Settings Hub grouping global, growbox, and sub-entry configuration with inline live-control editing, changed-from-default badges, active-limit hints, and Integration deep links.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-settings-card",
      scope: "all",
      show_header: true,
    }),
    configForm: () => ({
      schema: [
        {
          name: "scope",
          selector: {
            select: {
              mode: "dropdown",
              options: [
                { value: "all", label: "All (Global + Growboxes)" },
                { value: "global", label: "Global only" },
                { value: "growbox", label: "Single Growbox" },
                { value: "sensors_placement", label: "Sensors & Placement" },
                { value: "light_photoperiod", label: "Light & Photoperiod" },
                { value: "exhaust", label: "Exhaust & Carbon Filter" },
                { value: "circulation", label: "Circulation" },
                { value: "climate_vpd", label: "Climate & Leaf VPD" },
                { value: "appliances", label: "Climate Appliances" },
                { value: "quiet_hours", label: "Quiet Hours" },
                { value: "lung_room", label: "Lung Room" },
                { value: "irrigation", label: "Irrigation Zones" },
                { value: "curing", label: "Curing Containers" },
                { value: "device_wiring", label: "Cross-Device Wiring" },
                { value: "auxiliary_safety", label: "Auxiliary Sensors, Energy & Safety" },
                { value: "camera_export", label: "Camera, Timelapse & Export" },
              ],
            },
          },
        },
        { name: "growbox", selector: { text: {} } },
        { name: "show_header", selector: { boolean: {} } },
      ],
      computeLabel: (schema: { name: string }) =>
        _localizedLabel(
          schema.name,
          {
            scope: "Scope",
            growbox: "Growbox name (optional)",
            show_header: "Show card header",
          },
          {
            scope: "Bereich",
            growbox: "Growbox-Name (optional)",
            show_header: "Kartenkopf anzeigen",
          },
        ),
    }),
    cardSize: 6,
    gridOptions: { columns: "full", rows: "auto", min_columns: 6 },
  },
];

const _BY_TAG: ReadonlyMap<string, CardMeta> = new Map(CARD_METAS.map((m) => [m.tagName, m]));

/** Return the metadata for `tagName`; throws on a typo so drift fails loudly in tests. */
export function cardMeta(tagName: string): CardMeta {
  const meta = _BY_TAG.get(tagName);
  if (!meta) throw new Error(`Unknown KrautControl card tag: ${tagName}`);
  return meta;
}

/** Return the config-form factory for `tagName`; throws when the card defines none. */
export function cardConfigForm(tagName: string): Record<string, unknown> {
  const form = cardMeta(tagName).configForm;
  if (!form) throw new Error(`Card ${tagName} has no config form`);
  return form();
}
