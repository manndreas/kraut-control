/**
 * Shared Lit base class and config-normalization helpers for KrautControl
 * WebSocket-backed Lovelace widget cards (ADR-19).
 *
 * Kept out of the eager entry bundle (`index.ts`, `lazy_wrappers.ts`,
 * `meta.ts`, `strategy.ts`) so non-KrautControl dashboards stay Lit-free.
 */

import { LitElement, type PropertyDeclarations } from "lit";

import { WidgetDataController } from "../controllers/widget_data.ts";
import type { HomeAssistant } from "../types.ts";
import { type CardMeta, resolveCardSize, resolveGridOptions } from "./meta.ts";
import { buildStandardWsParams, resolveCardLang } from "./shared.ts";

/** Normalize an untrusted Lovelace card config into a plain key-value record. */
export function asConfigRecord(config: unknown): Record<string, unknown> {
  return config !== null && typeof config === "object" && !Array.isArray(config)
    ? (config as Record<string, unknown>)
    : {};
}

/** Return a trimmed non-empty string config value, or `undefined`. */
export function cleanConfigString(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

/** Return a boolean config value, or `undefined` for missing or non-boolean inputs. */
export function cleanOptionalBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

export interface WidgetCardBaseConfig {
  readonly type?: string;
  readonly growbox?: string;
  readonly entity?: string;
  readonly language?: string;
}

export interface WidgetPayloadWithLanguage {
  readonly language?: string | null;
}

export type ConfigResetAction = "none" | "refetch" | "clear";

export interface KrautWidgetCardOptions<TConfig extends WidgetCardBaseConfig> {
  readonly subscribeType: string;
  readonly fallbackType: string;
  readonly initialConfig: TConfig;
  readonly retryCooldownMs?: number;
}

export abstract class KrautWidgetCard<
  TConfig extends WidgetCardBaseConfig,
  TPayload extends WidgetPayloadWithLanguage,
> extends LitElement {
  protected static _meta: CardMeta<object>;

  static override properties: PropertyDeclarations = {
    _config: { state: true },
  };

  static getStubConfig(): Record<string, unknown> {
    // biome-ignore lint/complexity/noThisInStatic: subclasses override static _meta polymorphically
    return this._meta.stubConfig() as Record<string, unknown>;
  }

  static getConfigForm(): Record<string, unknown> {
    // biome-ignore lint/complexity/noThisInStatic: subclasses override static _meta polymorphically
    return this._meta.configForm();
  }

  declare protected _config: TConfig;

  protected _hass: HomeAssistant | null = null;
  protected readonly _widget: WidgetDataController<TPayload>;
  protected _hasConfig = false;

  constructor(options: KrautWidgetCardOptions<TConfig>) {
    super();
    this._config = options.initialConfig;
    this._widget = new WidgetDataController<TPayload>(this, {
      subscribeType: options.subscribeType,
      fallbackType: options.fallbackType,
      retryCooldownMs: options.retryCooldownMs,
      getParams: () => this._wsParams(),
      getWatchKey: () => this._watchKey(),
      onData: (payload, receivedAtMs) => {
        this._onPayload(payload, receivedAtMs);
      },
      onSubscribedHass: () => {
        this._onSubscribedHass();
      },
      onFallbackHass: (hass) => this._onFallbackHass(hass),
      onWatchChange: () => {
        this._onWatchChange();
      },
    });
  }

  public setConfig(config: TConfig | null | undefined): void {
    const raw = asConfigRecord(config);
    const prevConfig = this._config;
    const hadConfig = this._hasConfig;
    const nextConfig = this._normalizeConfig(raw, config);
    const action = this._configResetAction(prevConfig, nextConfig, hadConfig);
    this._config = nextConfig;
    this._hasConfig = true;
    this._onConfigChanged(prevConfig, nextConfig, hadConfig);
    if (action === "clear") {
      this._widget.resetForConfig(true);
    } else if (action === "refetch") {
      this._widget.resetForConfig(false);
    }
  }

  public set hass(hass: HomeAssistant | null | undefined) {
    const prevHass = this._hass;
    const nextHass = hass ?? null;
    const prevSig = this._hassReactivitySignature(prevHass);
    this._hass = nextHass;
    if (nextHass && this._shouldFeedWidget(nextHass)) {
      this._widget.setHass(nextHass);
    } else if (this._widget.hass !== null) {
      this._widget.setHass(null);
    }
    this._onHassChanged(prevHass, nextHass);
    if (nextHass && this._hassReactivitySignature(nextHass) !== prevSig) {
      this.requestUpdate();
    }
  }

  public get hass(): HomeAssistant | null | undefined {
    return this._hass;
  }

  public getCardSize(): number {
    return resolveCardSize(
      (this.constructor as typeof KrautWidgetCard)._meta,
      this._cardSizeOptions(),
    );
  }

  public getGridOptions(): Record<string, unknown> {
    return resolveGridOptions(
      (this.constructor as typeof KrautWidgetCard)._meta,
      this._cardSizeOptions(),
    );
  }

  protected abstract _normalizeConfig(raw: Record<string, unknown>, rawInput?: unknown): TConfig;

  protected _wsParams(): Record<string, unknown> {
    return buildStandardWsParams(
      resolveCardLang(this._widget.hass ?? this._hass, this._config.language),
      this._config,
    );
  }

  protected _watchKey(): string {
    return "";
  }

  protected _onPayload(_payload: TPayload, _receivedAtMs: number): void {}

  protected _onSubscribedHass(): void {}

  protected _onFallbackHass(_hass: HomeAssistant): boolean {
    return false;
  }

  protected _onWatchChange(): void {}

  protected _shouldFeedWidget(_hass: HomeAssistant): boolean {
    return true;
  }

  protected _cardSizeOptions(): Readonly<Record<string, unknown>> | undefined {
    return undefined;
  }

  protected _configResetAction(
    prevConfig: TConfig,
    nextConfig: TConfig,
    hadConfig: boolean,
  ): ConfigResetAction {
    if (
      hadConfig &&
      ((prevConfig.growbox ?? "") !== (nextConfig.growbox ?? "") ||
        (prevConfig.entity ?? "") !== (nextConfig.entity ?? ""))
    ) {
      return "clear";
    }
    return resolveCardLang(this._hass, prevConfig.language) !==
      resolveCardLang(this._hass, nextConfig.language)
      ? "refetch"
      : "none";
  }

  protected _onConfigChanged(
    _prevConfig: TConfig,
    _nextConfig: TConfig,
    _hadConfig: boolean,
  ): void {}

  protected _hassReactivitySignature(_hass: HomeAssistant | null | undefined): string | null {
    return null;
  }

  protected _onHassChanged(
    _prevHass: HomeAssistant | null | undefined,
    _nextHass: HomeAssistant | null | undefined,
  ): void {}

  protected _lang(): string {
    const configLang = cleanConfigString(this._config.language);
    if (configLang) return configLang;
    const hass = this._hass;
    if (cleanConfigString(hass?.locale?.language) || cleanConfigString(hass?.language)) {
      return resolveCardLang(hass);
    }
    return cleanConfigString(this._widget.data?.language) ?? "en";
  }
}
