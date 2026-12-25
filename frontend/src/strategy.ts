/**
 * KrautControl Lovelace Strategies (`custom:kraut-control`):
 * - Dashboard Strategy (`ll-strategy-dashboard-kraut-control`)
 * - View Strategy      (`ll-strategy-view-kraut-control`)
 * - Section Strategy   (`ll-strategy-section-kraut-control`)
 *
 * All layout generation, multi-tent overview, and capability gating live in
 * Python (`kraut_control/dashboard_config` WebSocket) and are snapshot-tested.
 */

import { defineElementOnce } from "./registry.ts";
import type { HomeAssistant } from "./types.ts";

export interface DashboardStrategyConfig {
  type?: string;
  title?: string;
  language?: string;
}

export interface ViewStrategyConfig {
  type?: string;
  view?: string;
  growbox?: string;
  title?: string;
  icon?: string;
  path?: string;
  language?: string;
}

export interface SectionStrategyConfig {
  type?: string;
  section?: string;
  growbox?: string;
  room?: string;
  column_span?: number;
  language?: string;
}

function resolveStrategyLanguage(
  config: { language?: string } | undefined,
  hass: HomeAssistant | undefined,
): string | undefined {
  const raw = config?.language || hass?.locale?.language || hass?.language;
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

export class KrautControlDashboardStrategy extends HTMLElement {
  static async generate(
    config: DashboardStrategyConfig | undefined,
    hass: HomeAssistant,
  ): Promise<Record<string, unknown>> {
    const wsMsg: Record<string, unknown> = {
      type: "kraut_control/dashboard_config",
    };
    const lang = resolveStrategyLanguage(config, hass);
    if (lang) wsMsg.language = lang;
    const dashboard = await hass.callWS<Record<string, unknown>>(wsMsg);
    let result: Record<string, unknown> = dashboard;
    if (hass?.user?.is_admin === false && Array.isArray(dashboard.views)) {
      const filteredViews = dashboard.views.filter(
        (view) =>
          !(
            view &&
            typeof view === "object" &&
            (view as Record<string, unknown>).path === "settings"
          ),
      );
      result = { ...result, views: filteredViews };
    }
    if (config?.title) {
      return { ...result, title: config.title };
    }
    return result;
  }
}

export class KrautControlViewStrategy extends HTMLElement {
  static async generate(
    config: ViewStrategyConfig | undefined,
    hass: HomeAssistant,
  ): Promise<Record<string, unknown>> {
    const wsMsg: Record<string, unknown> = {
      type: "kraut_control/dashboard_config",
      view: config?.view || "growbox",
    };
    if (config?.growbox) wsMsg.growbox = config.growbox;
    const lang = resolveStrategyLanguage(config, hass);
    if (lang) wsMsg.language = lang;
    const viewConfig = await hass.callWS<Record<string, unknown>>(wsMsg);
    return {
      ...viewConfig,
      ...(config?.title ? { title: config.title } : {}),
      ...(config?.icon ? { icon: config.icon } : {}),
      ...(config?.path ? { path: config.path } : {}),
    };
  }
}

export class KrautControlSectionStrategy extends HTMLElement {
  static async generate(
    config: SectionStrategyConfig | undefined,
    hass: HomeAssistant,
  ): Promise<Record<string, unknown>> {
    const wsMsg: Record<string, unknown> = {
      type: "kraut_control/dashboard_config",
      section: config?.section || "cockpit",
    };
    if (config?.growbox) wsMsg.growbox = config.growbox;
    if (config?.room) wsMsg.room = config.room;
    const validSpan =
      typeof config?.column_span === "number" &&
      Number.isInteger(config.column_span) &&
      config.column_span > 0
        ? config.column_span
        : undefined;
    if (validSpan !== undefined) wsMsg.column_span = validSpan;
    const lang = resolveStrategyLanguage(config, hass);
    if (lang) wsMsg.language = lang;
    const sectionConfig = await hass.callWS<Record<string, unknown>>(wsMsg);
    if (validSpan !== undefined) {
      return { ...sectionConfig, column_span: validSpan };
    }
    return sectionConfig;
  }
}

// HA discovers custom strategies via `ll-strategy-<kind>-<name>` custom element tags.
defineElementOnce("ll-strategy-dashboard-kraut-control", KrautControlDashboardStrategy);
defineElementOnce("ll-strategy-view-kraut-control", KrautControlViewStrategy);
defineElementOnce("ll-strategy-section-kraut-control", KrautControlSectionStrategy);
