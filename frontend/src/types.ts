/**
 * Shared TypeScript interfaces for KrautControl's Lit frontend, Lovelace
 * strategies, and Home Assistant WebSocket payloads.
 */

export interface HassEntityState {
  readonly entity_id?: string;
  readonly state: string;
  readonly attributes?: Readonly<Record<string, unknown>>;
  readonly last_updated?: string;
  readonly last_changed?: string;
}

export type HassConnectionEvent = "ready" | "disconnected" | "reconnect-error";

// HA's `subscribeMessage` resolves to an async `() => Promise<void>` teardown handle,
// while unit test mocks frequently return a synchronous `() => void`.
export type HassUnsubscribeFunc = () => void | Promise<void>;

export interface HassConnection {
  subscribeMessage?<T = unknown>(
    callback: (event: T) => void,
    subscribeMessage: Record<string, unknown>,
    options?: { readonly resubscribe?: boolean },
  ): Promise<HassUnsubscribeFunc>;
  addEventListener?(eventType: HassConnectionEvent, callback: () => void): void;
  removeEventListener?(eventType: HassConnectionEvent, callback: () => void): void;
}

export interface HassUser {
  readonly id?: string;
  readonly name?: string;
  readonly is_admin?: boolean;
  readonly is_owner?: boolean;
}

export interface HassEntityRegistryDisplayEntry {
  readonly entity_id?: string;
  readonly platform?: string;
  readonly device_id?: string | null;
  readonly translation_key?: string | null;
  readonly area_id?: string | null;
}

export interface HomeAssistant {
  language?: string;
  locale?: {
    readonly language?: string;
  };
  user?: HassUser;
  states?: Readonly<Record<string, HassEntityState | undefined>>;
  entities?: Readonly<Record<string, HassEntityRegistryDisplayEntry | undefined>>;
  connection?: HassConnection;
  callWS<T = unknown>(msg: Record<string, unknown>): Promise<T>;
  fetchWithAuth?(path: string, init?: RequestInit): Promise<Response>;
  callService?(
    domain: string,
    service: string,
    serviceData?: Record<string, unknown>,
    target?: Record<string, unknown>,
    notifyOnError?: boolean,
    returnResponse?: boolean,
  ): Promise<unknown>;
  formatEntityState?(stateObj: HassEntityState, state?: string): string;
}

export interface CustomCardRegistration {
  readonly type: string;
  readonly name: string;
  readonly description: string;
  readonly preview?: boolean;
  readonly documentationURL?: string;
}

export interface CustomCardFeatureContext {
  readonly entity_id?: string;
  readonly area_id?: string;
}

export interface CustomCardFeatureRegistration {
  readonly type: string;
  readonly name: string;
  readonly isSupported?: (hass: HomeAssistant, context: CustomCardFeatureContext) => boolean;
  readonly configurable?: boolean;
}

declare global {
  const __KC_BUILD_VERSION__: string | undefined;
  var __kcBundleVersionQuery: string | undefined;
  interface Window {
    customCards?: CustomCardRegistration[];
    customCardFeatures?: CustomCardFeatureRegistration[];
  }
}

export type * from "./generated/ws_types.ts";

export type ReportFormat = "markdown" | "json";
export type StatisticsResolution = "day" | "hour";
export type ReportRunSelection = "current" | "latest" | "all";
export type ClimateChartMetric = "vpd" | "temp" | "rh";
export type ClimateChartRange = "6h" | "24h" | "7d";

export interface ClimateTimeInterval {
  startMs: number;
  endMs: number;
}

export interface ClimateChartPoint {
  t: number;
  v: number;
  min?: number;
  max?: number;
}
