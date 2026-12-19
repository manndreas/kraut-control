/**
 * Lightweight lazy-loading custom-element shells for KrautControl Lovelace cards.
 *
 * Registers every card in Home Assistant's Card Picker (`window.customCards`)
 * and defines tiny zero-dependency `HTMLElement` wrappers eagerly so non-KrautControl
 * dashboards pay only a few kilobytes of JS parse overhead. Heavy card chunks
 * (`field-guide-card`, `journal-card`, `climate-chart-card`, etc.) are fetched
 * on demand from immutable, content-hashed ESM chunks under `/kraut_control_static/chunks/`.
 */

import { defineElementOnce, registerCustomCard } from "../registry.ts";
import type { CustomCardRegistration, HomeAssistant } from "../types.ts";

export interface LovelaceCardElement extends HTMLElement {
  hass?: HomeAssistant;
  setConfig(config: Record<string, unknown>): void;
  getCardSize?(): number;
  getGridOptions?(): Record<string, unknown>;
}

export interface LazyCardSpec {
  tagName: string;
  card: CustomCardRegistration;
  stubConfig: () => Record<string, unknown>;
  configForm?: () => Record<string, unknown>;
  cardSize: number;
  gridOptions: Record<string, unknown>;
  load: () => Promise<CustomElementConstructor>;
}

// Backoff after a failed chunk import so frequent `hass` ticks do not spam requests;
// explicit actions (`setConfig`, reconnect, Retry) reset the cooldown and force a load.
const _LAZY_RETRY_COOLDOWN_MS = 15_000;

export function createLazyCardClass(spec: LazyCardSpec): CustomElementConstructor {
  let pendingLoad: Promise<string> | null = null;
  // Mount the real card under a `-impl` tag because `spec.tagName` is bound to this shell.
  const implTag = `${spec.tagName}-impl`;

  const ensureImplRegistered = (): Promise<string> => {
    if (customElements.get(implTag)) {
      return Promise.resolve(implTag);
    }
    if (!pendingLoad) {
      pendingLoad = spec
        .load()
        .then((LoadedCtor) => {
          if (!customElements.get(implTag)) {
            // Subclass because Custom Elements forbids registering one constructor under two tags.
            class LazyCardImpl extends LoadedCtor {}
            defineElementOnce(implTag, LazyCardImpl);
          }
          return implTag;
        })
        .catch((err: unknown) => {
          // Clear cached rejection so subsequent retries can re-attempt the dynamic import.
          pendingLoad = null;
          throw err;
        });
    }
    return pendingLoad;
  };

  const LazyClass = class KrautControlLazyCard extends HTMLElement {
    private _inner: LovelaceCardElement | null = null;
    private _config: Record<string, unknown> | undefined;
    private _hasConfig = false;
    private _hass: HomeAssistant | undefined;
    private _loading = false;
    private _mountGen = 0;
    private _retryAfterMs = 0;

    static getStubConfig(): Record<string, unknown> {
      return spec.stubConfig();
    }

    setConfig(config: Record<string, unknown>): void {
      this._config = config;
      this._hasConfig = true;
      this._retryAfterMs = 0;
      if (this._inner) {
        this._inner.setConfig(config);
      } else {
        void this._mountInner(true);
      }
    }

    set hass(value: HomeAssistant | undefined) {
      this._hass = value;
      if (this._inner) {
        this._inner.hass = value;
      } else if (value) {
        void this._mountInner(false);
      }
    }

    get hass(): HomeAssistant | undefined {
      return this._inner ? this._inner.hass : this._hass;
    }

    getCardSize(): number {
      return this._inner?.getCardSize ? this._inner.getCardSize() : spec.cardSize;
    }

    getGridOptions(): Record<string, unknown> {
      return this._inner?.getGridOptions ? this._inner.getGridOptions() : { ...spec.gridOptions };
    }

    connectedCallback(): void {
      // Custom elements default to `inline`, which collapses Lovelace grid/masonry sizing.
      this.style.display = "block";
      this._retryAfterMs = 0;
      if (!this._inner) {
        void this._mountInner(true);
      }
    }

    disconnectedCallback(): void {
      // Bump generation so any in-flight chunk load discards its result on completion.
      this._mountGen += 1;
      this._loading = false;
    }

    private async _mountInner(force = false): Promise<void> {
      if (this._inner || this._loading) return;
      if (!force && Date.now() < this._retryAfterMs) return;
      const gen = ++this._mountGen;
      this._loading = true;
      try {
        const resolvedTag = await ensureImplRegistered();
        if (this._inner || gen !== this._mountGen || !this.isConnected) return;
        const inner = document.createElement(resolvedTag) as LovelaceCardElement;
        // Preserve Lovelace contract: apply config before `hass` and before DOM attachment.
        if (this._hasConfig && this._config !== undefined) {
          inner.setConfig(this._config);
        }
        if (this._hass !== undefined) {
          inner.hass = this._hass;
        }
        this.replaceChildren(inner);
        this._inner = inner;
        this._retryAfterMs = 0;
      } catch (err) {
        if (gen !== this._mountGen || !this.isConnected) return;
        this._retryAfterMs = Date.now() + _LAZY_RETRY_COOLDOWN_MS;
        const msg = err instanceof Error ? err.message : String(err);
        const cardWrap = document.createElement("ha-card");
        cardWrap.style.cssText =
          "display:block;padding:12px 14px;background:var(--ha-card-background,var(--card-background-color,#fff));color:var(--primary-text-color);";
        const box = document.createElement("div");
        box.className = "kc-lazy-error";
        box.setAttribute("role", "alert");
        box.style.cssText =
          "display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 10px;border-radius:6px;background:color-mix(in srgb,var(--error-color,#e53935) 10%,transparent);border:1px solid color-mix(in srgb,var(--error-color,#e53935) 40%,transparent);border-left:3px solid var(--error-color,#e53935);color:var(--primary-text-color);font-size:13px;line-height:1.4;";
        const text = document.createElement("span");
        text.textContent = `Failed to load ${spec.tagName}: ${msg}`;
        const retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "kc-lazy-retry";
        retryBtn.textContent = "Retry";
        retryBtn.style.cssText =
          "padding:5px 10px;min-height:30px;border-radius:6px;border:1px solid var(--divider-color,rgba(127,127,127,0.36));background:var(--ha-card-background,var(--card-background-color,#fff));color:var(--primary-text-color);font:inherit;font-size:12px;font-weight:600;cursor:pointer;";
        retryBtn.addEventListener("click", () => {
          this._retryAfterMs = 0;
          void this._mountInner(true);
        });
        box.append(text, retryBtn);
        cardWrap.append(box);
        this.replaceChildren(cardWrap);
      } finally {
        if (gen === this._mountGen) {
          this._loading = false;
        }
      }
    }
  };
  if (spec.configForm) {
    const buildForm = spec.configForm;
    (LazyClass as unknown as { getConfigForm: () => Record<string, unknown> }).getConfigForm = () =>
      buildForm();
  }
  return LazyClass;
}

export function registerLazyCard(spec: LazyCardSpec): void {
  defineElementOnce(spec.tagName, createLazyCardClass(spec));
  registerCustomCard(spec.card);
}

// Keep `card`, `stubConfig`, `cardSize`, and `gridOptions` in sync with each card module's
// static definitions so Lovelace's Card Picker and Sections grid work before chunks load.
export function registerAllLazyCards(): void {
  registerLazyCard({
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
    load: async () => (await import("./status-card.ts")).KrautControlStatusCard,
  });

  registerLazyCard({
    tagName: "kraut-control-nav-card",
    card: {
      type: "kraut-control-nav-card",
      name: "KrautControl Subview Navigation",
      description:
        "Reactive live navigation rows linking to a growbox's Journal & History and Devices & Control subviews with live photo, note, pause, and fault counters.",
      preview: true,
    },
    stubConfig: () => ({
      type: "custom:kraut-control-nav-card",
      journal_path: "growbox-journal",
      devices_path: "growbox-devices",
    }),
    cardSize: 2,
    gridOptions: { columns: "full", rows: "auto" },
    load: async () => (await import("./nav-card.ts")).KrautControlNavCard,
  });

  registerLazyCard({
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
    load: async () => (await import("./climate-chart-card.ts")).KrautControlClimateChartCard,
  });

  registerLazyCard({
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
    load: async () => (await import("./field-guide-card.ts")).KrautControlFieldGuideCard,
  });

  registerLazyCard({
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
    load: async () => (await import("./phase-tip-card.ts")).KrautControlPhaseTipCard,
  });

  registerLazyCard({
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
    load: async () => (await import("./light-cycle-card.ts")).KrautControlLightCycleCard,
  });

  registerLazyCard({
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
    load: async () => (await import("./actuators-card.ts")).KrautControlActuatorsCard,
  });

  registerLazyCard({
    tagName: "kraut-control-journal-card",
    card: {
      type: "kraut-control-journal-card",
      name: "KrautControl Grow Journal & Photo Timeline",
      description:
        "Run switcher, editable run metadata, backdatable grow notes with MDI categories & automatic climate context, sleek phase progress bar & calendar, responsive photo gallery, search/category filter, and MD/JSON/ZIP export.",
      preview: true,
    },
    stubConfig: () => ({ type: "custom:kraut-control-journal-card" }),
    cardSize: 6,
    gridOptions: { columns: "full", rows: "auto", min_columns: 6 },
    load: async () => (await import("./journal-card.ts")).KrautControlJournalCard,
  });

  registerLazyCard({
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
      computeLabel: (schema: { name: string }) => {
        const labels: Readonly<Record<string, string>> = {
          growbox: "Growbox name (optional)",
          show_header: "Show card header",
          entity: "Growbox entity (optional)",
        };
        return labels[schema.name] ?? schema.name;
      },
    }),
    cardSize: 3,
    gridOptions: { columns: "full", rows: "auto" },
    load: async () => (await import("./irrigation-card.ts")).KrautControlIrrigationCard,
  });

  registerLazyCard({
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
      computeLabel: (schema: { name: string }) => {
        const labels: Readonly<Record<string, string>> = {
          growbox: "Growbox name (optional)",
          show_header: "Show card header",
          journal_path: "Journal navigation path (optional)",
          entity: "Growbox entity (optional)",
        };
        return labels[schema.name] ?? schema.name;
      },
    }),
    cardSize: 3,
    gridOptions: { columns: "full", rows: "auto" },
    load: async () => (await import("./curing-card.ts")).KrautControlCuringCard,
  });

  registerLazyCard({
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
      computeLabel: (schema: { name: string }) => {
        const labels: Readonly<Record<string, string>> = {
          growbox: "Growbox name (optional)",
          show_header: "Show card header",
          entity: "Growbox entity (optional)",
        };
        return labels[schema.name] ?? schema.name;
      },
    }),
    cardSize: 4,
    gridOptions: { columns: "full", rows: "auto" },
    load: async () => (await import("./run-card.ts")).KrautControlRunCard,
  });

  registerLazyCard({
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
      computeLabel: (schema: { name: string }) => {
        const isDe =
          typeof document !== "undefined" &&
          String(document.documentElement?.lang || "")
            .toLowerCase()
            .startsWith("de");
        const labels: Readonly<Record<string, string>> = isDe
          ? {
              growbox: "Growbox-Name (optional)",
              show_camera: "Kamera-Vorschau anzeigen",
              navigation_path: "Navigationspfad (optional)",
              entity: "Growbox-Entität (optional)",
            }
          : {
              growbox: "Growbox name (optional)",
              show_camera: "Show camera preview",
              navigation_path: "Navigation path (optional)",
              entity: "Growbox entity (optional)",
            };
        return labels[schema.name] ?? schema.name;
      },
    }),
    cardSize: 5,
    gridOptions: { columns: "full", rows: "auto" },
    load: async () => (await import("./overview-card.ts")).KrautControlOverviewCard,
  });
}
