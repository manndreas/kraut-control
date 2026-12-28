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
import { CARD_METAS, type CardTagName, isDocumentGerman } from "./meta.ts";

export interface LovelaceCardElement extends HTMLElement {
  hass?: HomeAssistant;
  setConfig(config: Record<string, unknown>): void;
  getCardSize?(): number;
  getGridOptions?(): Record<string, unknown>;
}

export interface LazyCardSpec {
  tagName: string;
  card: CustomCardRegistration;
  stubConfig: () => object;
  configForm?: () => Record<string, unknown>;
  cardSize: number;
  gridOptions: Record<string, unknown>;
  load: () => Promise<CustomElementConstructor>;
}

interface LazyCardConstructor extends CustomElementConstructor {
  getStubConfig(): Record<string, unknown>;
  getConfigForm?: () => Record<string, unknown>;
}

// Backoff after a failed chunk import so frequent `hass` ticks do not spam requests;
// explicit actions (`setConfig`, reconnect, Retry) reset the cooldown and force a load.
const _LAZY_RETRY_COOLDOWN_MS = 15_000;

function _trimNonEmpty(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _isGermanTag(lang: string): boolean {
  return lang.toLowerCase().replaceAll("_", "-").split("-")[0] === "de";
}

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
            if (typeof LoadedCtor !== "function") {
              throw new TypeError(`Loaded module for ${spec.tagName} did not export a card class`);
            }
            // Subclass because Custom Elements forbids registering one constructor under two tags.
            class LazyCardImpl extends LoadedCtor {}
            defineElementOnce(implTag, LazyCardImpl);
          }
          pendingLoad = null;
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

  const LazyClass: LazyCardConstructor = class KrautControlLazyCard extends HTMLElement {
    private _inner: LovelaceCardElement | null = null;
    private _config: Record<string, unknown> | undefined;
    private _hass: HomeAssistant | undefined;
    private _loading = false;
    private _mountGen = 0;
    private _retryAfterMs = 0;

    static getStubConfig(): Record<string, unknown> {
      return spec.stubConfig() as Record<string, unknown>;
    }

    setConfig(config: Record<string, unknown>): void {
      this._config = config;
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
      return typeof this._inner?.getCardSize === "function"
        ? this._inner.getCardSize()
        : spec.cardSize;
    }

    getGridOptions(): Record<string, unknown> {
      return typeof this._inner?.getGridOptions === "function"
        ? this._inner.getGridOptions()
        : { ...spec.gridOptions };
    }

    connectedCallback(): void {
      // Custom elements default to `inline`, which collapses Lovelace grid/masonry sizing.
      this.style.display = "block";
      this._retryAfterMs = 0;
      if (!this._inner) {
        // Reserve an approximate initial footprint while the async ESM chunk downloads to dampen cold-load cascade shifts.
        if (spec.cardSize > 0) {
          this.style.minHeight = `${Math.max(56, Math.round(spec.cardSize * 44))}px`;
        }
        void this._mountInner(true);
      }
    }

    disconnectedCallback(): void {
      // Bump generation so any in-flight chunk load discards its result on completion.
      this._mountGen += 1;
      this._loading = false;
      this.removeAttribute("aria-busy");
    }

    private async _mountInner(force: boolean): Promise<void> {
      if (this._inner || this._loading || !this.isConnected) return;
      if (!force && Date.now() < this._retryAfterMs) return;
      const gen = ++this._mountGen;
      this._loading = true;
      this.setAttribute("aria-busy", "true");
      try {
        const resolvedTag = await ensureImplRegistered();
        if (gen !== this._mountGen || !this.isConnected) return;
        const inner = document.createElement(resolvedTag) as LovelaceCardElement;
        // Preserve Lovelace contract: apply config before `hass` and before DOM attachment.
        if (this._config !== undefined) {
          inner.setConfig(this._config);
        }
        if (this._hass !== undefined) {
          inner.hass = this._hass;
        }
        // Assign `_inner` and clear cold-load chrome before attaching so re-entrant
        // `connectedCallback()` listeners delegate directly to `inner`.
        this._inner = inner;
        this._retryAfterMs = 0;
        this.style.minHeight = "";
        this.removeAttribute("aria-busy");
        this.replaceChildren(inner);
      } catch (err) {
        if (gen !== this._mountGen || !this.isConnected) return;
        this.style.minHeight = "";
        this._retryAfterMs = Date.now() + _LAZY_RETRY_COOLDOWN_MS;
        const rawLang =
          _trimNonEmpty(this._config?.language) ||
          _trimNonEmpty(this._hass?.locale?.language) ||
          _trimNonEmpty(this._hass?.language);
        const isDe = rawLang ? _isGermanTag(rawLang) : isDocumentGerman();
        const rawMsg =
          err instanceof Error ? err.message.trim() : typeof err === "string" ? err.trim() : "";
        const msg = rawMsg || (isDe ? "Unbekannter Fehler" : "Unknown error");
        const cardWrap = document.createElement("ha-card");
        cardWrap.style.cssText =
          "display:block;padding:12px 14px;background:var(--ha-card-background,var(--card-background-color,#fff));color:var(--primary-text-color);";
        const styleEl = document.createElement("style");
        styleEl.textContent =
          '.kc-lazy-retry:hover:not([aria-disabled="true"]){border-color:var(--primary-color,#03a9f4);background:color-mix(in srgb,var(--primary-color,#03a9f4) 7%,transparent);}.kc-lazy-retry:focus-visible{outline:2px solid var(--primary-color,#03a9f4);outline-offset:2px;}.kc-lazy-retry[aria-disabled="true"]{cursor:wait;}';
        const box = document.createElement("div");
        box.className = "kc-lazy-error";
        box.setAttribute("role", "alert");
        box.style.cssText =
          "display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 10px;border-radius:6px;background:color-mix(in srgb,var(--error-color,#e53935) 10%,transparent);border:1px solid color-mix(in srgb,var(--error-color,#e53935) 40%,transparent);border-inline-start:3px solid var(--error-color,#e53935);color:var(--primary-text-color);font-size:13px;line-height:1.4;";
        const text = document.createElement("span");
        text.style.cssText = "min-width:0;flex:1 1 160px;overflow-wrap:anywhere;";
        text.textContent = isDe
          ? `Karte ${spec.tagName} konnte nicht geladen werden: ${msg}`
          : `Failed to load ${spec.tagName}: ${msg}`;
        const retryLabel = isDe ? "Erneut versuchen" : "Retry";
        const cardLabel = spec.card.name.trim() || spec.tagName;
        const retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "kc-lazy-retry";
        retryBtn.textContent = retryLabel;
        retryBtn.setAttribute("aria-label", `${retryLabel}: ${cardLabel}`);
        retryBtn.style.cssText =
          "padding:5px 10px;min-height:32px;border-radius:6px;border:1px solid var(--divider-color,rgba(127,127,127,0.36));background:var(--ha-card-background,var(--card-background-color,#fff));color:var(--primary-text-color);font:inherit;font-size:12px;font-weight:600;cursor:pointer;flex-shrink:0;";
        retryBtn.addEventListener("click", () => {
          this._retryAfterMs = 0;
          // Use `aria-disabled` instead of `disabled` so keyboard focus stays on Retry during in-flight reloads.
          retryBtn.setAttribute("aria-disabled", "true");
          retryBtn.setAttribute("aria-busy", "true");
          void this._mountInner(true);
        });
        box.append(text, retryBtn);
        cardWrap.append(styleEl, box);
        const restoreFocus = this.contains(
          (this.getRootNode() as Document | ShadowRoot).activeElement,
        );
        this.replaceChildren(cardWrap);
        if (restoreFocus) {
          retryBtn.focus();
        }
      } finally {
        if (gen === this._mountGen) {
          this._loading = false;
          this.removeAttribute("aria-busy");
        }
      }
    }
  };
  if (spec.configForm) {
    const buildForm = spec.configForm;
    LazyClass.getConfigForm = () => buildForm();
  }
  return LazyClass;
}

function registerLazyCard(spec: LazyCardSpec): void {
  defineElementOnce(spec.tagName, createLazyCardClass(spec));
  registerCustomCard(spec.card);
}

// Heavy card chunks are loaded on demand; metadata lives in `meta.ts`.
const _LOADERS: Readonly<Record<CardTagName, () => Promise<CustomElementConstructor>>> = {
  "kraut-control-status-card": async () =>
    (await import("./status/status-card.ts")).KrautControlStatusCard,
  "kraut-control-nav-card": async () => (await import("./nav/nav-card.ts")).KrautControlNavCard,
  "kraut-control-climate-chart-card": async () =>
    (await import("./climate_chart/climate-chart-card.ts")).KrautControlClimateChartCard,
  "kraut-control-field-guide-card": async () =>
    (await import("./field_guide/field-guide-card.ts")).KrautControlFieldGuideCard,
  "kraut-control-phase-tip-card": async () =>
    (await import("./phase_tip/phase-tip-card.ts")).KrautControlPhaseTipCard,
  "kraut-control-light-cycle-card": async () =>
    (await import("./light_cycle/light-cycle-card.ts")).KrautControlLightCycleCard,
  "kraut-control-actuators-card": async () =>
    (await import("./actuators/actuators-card.ts")).KrautControlActuatorsCard,
  "kraut-control-journal-card": async () =>
    (await import("./journal/journal-card.ts")).KrautControlJournalCard,
  "kraut-control-irrigation-card": async () =>
    (await import("./irrigation/irrigation-card.ts")).KrautControlIrrigationCard,
  "kraut-control-curing-card": async () =>
    (await import("./curing/curing-card.ts")).KrautControlCuringCard,
  "kraut-control-run-card": async () => (await import("./run/run-card.ts")).KrautControlRunCard,
  "kraut-control-overview-card": async () =>
    (await import("./overview/overview-card.ts")).KrautControlOverviewCard,
  "kraut-control-camera-card": async () =>
    (await import("./camera/camera-card.ts")).KrautControlCameraCard,
  "kraut-control-settings-card": async () =>
    (await import("./settings/settings-card.ts")).KrautControlSettingsCard,
};

export function registerAllLazyCards(): void {
  for (const meta of CARD_METAS) {
    registerLazyCard({
      ...meta,
      load: _LOADERS[meta.tagName],
    });
  }
}
