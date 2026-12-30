/**
 * Lightweight lazy-loading custom-element shells for KrautControl Home Assistant
 * Tile Card features (`window.customCardFeatures`).
 *
 * Registers both Tile Card features eagerly without pulling Lit into the entry
 * bundle, loading each Lit feature chunk on demand when mounted inside a Tile Card.
 */

import { defineElementOnce, registerCustomCardFeature } from "../registry.ts";
import type { CustomCardFeatureContext, HassEntityState, HomeAssistant } from "../types.ts";
import { FEATURE_METAS, type TileFeatureMetaSpec, type TileFeatureTagName } from "./meta.ts";

export interface LovelaceTileFeatureElement extends HTMLElement {
  hass?: HomeAssistant | null;
  context?: CustomCardFeatureContext | null;
  stateObj?: HassEntityState | null;
  setConfig(config: Record<string, unknown>): void;
}

export interface LazyFeatureSpec extends TileFeatureMetaSpec {
  readonly load: () => Promise<CustomElementConstructor>;
}

export interface LazyFeatureConstructor extends CustomElementConstructor {
  getStubConfig(): Record<string, unknown>;
  getConfigForm(): Record<string, unknown>;
}

// Backoff after a failed chunk import so frequent `hass` ticks do not spam requests;
// explicit actions (`setConfig`, reconnect) reset the cooldown and retry immediately.
const _LAZY_RETRY_COOLDOWN_MS = 15_000;

export function createLazyFeatureClass(spec: LazyFeatureSpec): LazyFeatureConstructor {
  let pendingLoad: Promise<string> | null = null;
  const implTag = `${spec.tagName}-impl`;

  const ensureImplRegistered = (): Promise<string> => {
    const registry = globalThis.customElements;
    if (typeof registry?.get === "function" && registry.get(implTag)) {
      return Promise.resolve(implTag);
    }
    if (!pendingLoad) {
      let settled = false;
      const loadPromise = (async () => {
        try {
          const LoadedCtor = await spec.load();
          if (typeof registry?.get !== "function" || !registry.get(implTag)) {
            if (typeof LoadedCtor !== "function") {
              throw new TypeError(
                `Loaded module for ${spec.tagName} did not export a feature class`,
              );
            }
            class LazyFeatureImpl extends LoadedCtor {}
            defineElementOnce(implTag, LazyFeatureImpl);
          }
          return implTag;
        } finally {
          settled = true;
          pendingLoad = null;
        }
      })();
      if (!settled) {
        pendingLoad = loadPromise;
      }
      return loadPromise;
    }
    return pendingLoad;
  };

  return class KrautControlLazyTileFeature extends HTMLElement {
    private _inner: LovelaceTileFeatureElement | null = null;
    private _config: Record<string, unknown> | undefined;
    private _hasConfig = false;
    private _hass: HomeAssistant | null | undefined;
    private _context: CustomCardFeatureContext | null | undefined;
    private _stateObj: HassEntityState | null | undefined;
    private _loading = false;
    private _mountGen = 0;
    private _retryAfterMs = 0;

    static getStubConfig(): Record<string, unknown> {
      return spec.stubConfig();
    }

    static getConfigForm(): Record<string, unknown> {
      return spec.configForm();
    }

    setConfig(config: Record<string, unknown>): void {
      this._config = config;
      this._hasConfig = true;
      this._retryAfterMs = 0;
      if (this._inner) {
        this._inner.setConfig(config);
      } else {
        this._mountInner(true);
      }
    }

    set hass(value: HomeAssistant | null | undefined) {
      this._hass = value;
      if (this._inner) {
        this._inner.hass = value;
      } else if (value) {
        this._mountInner(false);
      }
    }

    get hass(): HomeAssistant | null | undefined {
      return this._inner ? this._inner.hass : this._hass;
    }

    set context(value: CustomCardFeatureContext | null | undefined) {
      this._context = value;
      if (this._inner) {
        this._inner.context = value;
      }
    }

    get context(): CustomCardFeatureContext | null | undefined {
      return this._inner ? this._inner.context : this._context;
    }

    set stateObj(value: HassEntityState | null | undefined) {
      this._stateObj = value;
      if (this._inner) {
        this._inner.stateObj = value;
      }
    }

    get stateObj(): HassEntityState | null | undefined {
      return this._inner ? this._inner.stateObj : this._stateObj;
    }

    connectedCallback(): void {
      if (!this.style.display) {
        this.style.display = "block";
      }
      this._retryAfterMs = 0;
      this._mountInner(true);
    }

    disconnectedCallback(): void {
      this._mountGen += 1;
      this._loading = false;
    }

    private _mountInner(force: boolean): void {
      if (this._inner || this._loading || !this.isConnected) return;
      if (!force && Date.now() < this._retryAfterMs) return;
      void this._loadAndMount();
    }

    private async _loadAndMount(): Promise<void> {
      const gen = ++this._mountGen;
      this._loading = true;
      try {
        const resolvedTag = await ensureImplRegistered();
        if (gen !== this._mountGen || !this.isConnected) return;
        const inner = document.createElement(resolvedTag) as LovelaceTileFeatureElement;
        if (this._hasConfig) {
          inner.setConfig(this._config as Record<string, unknown>);
        }
        if (this._context !== undefined) {
          inner.context = this._context;
        }
        if (this._stateObj !== undefined) {
          inner.stateObj = this._stateObj;
        }
        if (this._hass !== undefined) {
          inner.hass = this._hass;
        }
        this._inner = inner;
        this._retryAfterMs = 0;
        this.replaceChildren(inner);
      } catch {
        // Leave shell empty if chunk fails to load; apply retry cooldown until reconnect or setConfig.
        if (gen !== this._mountGen || !this.isConnected) return;
        this._retryAfterMs = Date.now() + _LAZY_RETRY_COOLDOWN_MS;
      } finally {
        if (gen === this._mountGen) {
          this._loading = false;
        }
      }
    }
  };
}

export function registerLazyFeature(spec: LazyFeatureSpec): void {
  const registry = globalThis.customElements;
  if (typeof registry?.get === "function" && !registry.get(spec.tagName)) {
    defineElementOnce(spec.tagName, createLazyFeatureClass(spec));
  }
  registerCustomCardFeature(spec.feature);
}

export const FEATURE_LOADERS: Readonly<
  Record<TileFeatureTagName, () => Promise<CustomElementConstructor>>
> = {
  "kraut-control-mode-feature": async () =>
    (await import("./mode-feature.ts")).KrautControlModeFeature,
  "kraut-control-climate-feature": async () =>
    (await import("./climate-feature.ts")).KrautControlClimateFeature,
};

export function registerAllTileFeatures(): void {
  for (const meta of FEATURE_METAS) {
    registerLazyFeature({
      ...meta,
      load: FEATURE_LOADERS[meta.tagName],
    });
  }
}
