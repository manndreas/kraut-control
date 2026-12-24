/**
 * Shared TypeScript interfaces for KrautControl's Lit frontend, Lovelace
 * strategies, and Home Assistant WebSocket payloads.
 */

export interface HassEntityState {
  state: string;
  attributes?: Record<string, unknown>;
  last_updated?: string;
  last_changed?: string;
}

export interface HassConnection {
  subscribeMessage?<T = unknown>(
    callback: (event: T) => void,
    subscribeMessage: Record<string, unknown>,
  ): Promise<() => void>;
}

export interface HassUser {
  id?: string;
  name?: string;
  is_admin?: boolean;
  is_owner?: boolean;
}

export interface HomeAssistant {
  language?: string;
  locale?: {
    language?: string;
  };
  user?: HassUser;
  states?: Record<string, HassEntityState | undefined>;
  connection?: HassConnection;
  callWS<T = unknown>(msg: Record<string, unknown>): Promise<T>;
  fetchWithAuth?(path: string, init?: RequestInit): Promise<Response>;
  callService?(
    domain: string,
    service: string,
    serviceData?: Record<string, unknown>,
    target?: Record<string, unknown>,
  ): Promise<unknown>;
  formatEntityState?(stateObj: HassEntityState, state?: string): string;
}

export interface CustomCardRegistration {
  type: string;
  name: string;
  description: string;
  preview?: boolean;
  documentationURL?: string;
}

declare global {
  const __KC_BUILD_VERSION__: string | undefined;
  interface Window {
    customCards?: CustomCardRegistration[];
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
