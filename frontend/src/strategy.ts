/**
 * KrautControl Lovelace Strategies (`custom:kraut-control`):
 * - Dashboard Strategy (`ll-strategy-dashboard-kraut-control`)
 * - View Strategy      (`ll-strategy-view-kraut-control`)
 * - Section Strategy   (`ll-strategy-section-kraut-control`)
 *
 * All layout generation, multi-tent overview, and capability gating live in
 * Python (`kraut_control/dashboard_config` WebSocket) and are snapshot-tested.
 */

import { isDocumentGerman } from "./cards/meta.ts";
import { defaultErrorFallback, extractHaErrorMessage } from "./errors.ts";
import { defineElementOnce } from "./registry.ts";
import { isGermanLang } from "./shared/format.ts";
import type { HomeAssistant } from "./types.ts";

const _WS_TYPE_DASHBOARD_CONFIG = "kraut_control/dashboard_config";
const _DEFAULT_TITLE = "KrautControl";
const _DASHBOARD_VIEW_PATH = "kraut-control";
const _SETTINGS_VIEW_PATH = "settings";
// Must stay aligned with `_MIN_COLUMN_SPAN` / `_MAX_COLUMN_SPAN` in `frontend/ws_api.py`.
const _MIN_COLUMN_SPAN = 1;
const _MAX_COLUMN_SPAN = 4;
const _MAX_ERROR_TEXT_LEN = 240;

// biome-ignore lint/suspicious/noControlCharactersInRegex: strip ASCII/C1 control chars before rendering in HA markdown card
const _CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]+/g;

// Escape HTML, Markdown syntax, and HA Jinja2 template delimiters (`{{`, `{%`, `{#`)
// so untrusted WS error details render as inert literal text inside HA's markdown card.
const _MD_ESCAPE_MAP: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "{": "&#123;",
  "}": "&#125;",
  "[": "&#91;",
  "]": "&#93;",
  "(": "&#40;",
  ")": "&#41;",
  "`": "&#96;",
  "*": "&#42;",
  _: "&#95;",
  "~": "&#126;",
  "#": "&#35;",
  "!": "&#33;",
  "|": "&#124;",
  "@": "&#64;",
  "\\": "&#92;",
};
const _MD_ESCAPE_RE = /[&<>"'{}[\]()\\`*_~#!|@]/g;

type StrategyKind = "dashboard" | "view" | "section";
type ErrorLanguage = "de" | "en";

const _ERROR_SUBTITLE: Readonly<Record<ErrorLanguage, Readonly<Record<StrategyKind, string>>>> = {
  en: {
    dashboard: "Dashboard could not be loaded.",
    view: "View could not be loaded.",
    section: "Section could not be loaded.",
  },
  de: {
    dashboard: "Dashboard konnte nicht geladen werden.",
    view: "Ansicht konnte nicht geladen werden.",
    section: "Abschnitt konnte nicht geladen werden.",
  },
};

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyStr(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function validColumnSpan(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= _MIN_COLUMN_SPAN &&
    value <= _MAX_COLUMN_SPAN
    ? value
    : undefined;
}

function resolveStrategyLanguage(
  config: Record<string, unknown> | undefined,
  hass: HomeAssistant | null | undefined,
): string | undefined {
  const hassRecord = isRecord(hass) ? hass : undefined;
  const locale = isRecord(hassRecord?.locale) ? hassRecord.locale : undefined;
  return (
    nonEmptyStr(config?.language) ??
    nonEmptyStr(locale?.language) ??
    nonEmptyStr(hassRecord?.language)
  );
}

function resolveErrorLanguage(lang: string | undefined): ErrorLanguage {
  const isDe = lang !== undefined ? isGermanLang(lang) : isDocumentGerman();
  return isDe ? "de" : "en";
}

function invalidConfigDetail(lang: ErrorLanguage): string {
  return lang === "de"
    ? "Ungültige Konfiguration von KrautControl erhalten."
    : "Received an invalid configuration from KrautControl.";
}

function sanitizeMarkdownErrorText(raw: string, fallback: string): string {
  // Collapse control chars and newlines so error text stays single-line (no block injection).
  const singleLine = raw.replace(_CONTROL_CHAR_RE, " ").replace(/\s+/g, " ").trim();
  const bounded =
    singleLine.length > _MAX_ERROR_TEXT_LEN
      ? `${singleLine.slice(0, _MAX_ERROR_TEXT_LEN).trimEnd()}…`
      : singleLine;
  const text = bounded || fallback;
  return text
    .replace(_MD_ESCAPE_RE, (ch) => _MD_ESCAPE_MAP[ch])
    .replace(/:\/\//g, "&#58;//")
    .replace(/\b(www)\./gi, "$1&#46;");
}

function buildErrorMarkdown(kind: StrategyKind, detail: string, lang: ErrorLanguage): string {
  const safeDetail = sanitizeMarkdownErrorText(detail, defaultErrorFallback(lang));
  const subtitle = _ERROR_SUBTITLE[lang][kind];
  const detailLabel = lang === "de" ? "Fehler" : "Error";
  const hint =
    lang === "de"
      ? "Seite neu laden oder unter **Einstellungen → Geräte & Dienste** prüfen, ob die KrautControl-Integration aktiv ist."
      : "Reload the page or verify that the KrautControl integration is running in **Settings → Devices & services**.";
  // Prefixing with a bold label keeps untrusted detail off column 0 (blocks list/HR syntax).
  return `## ${_DEFAULT_TITLE}\n\n**${subtitle}**\n\n**${detailLabel}:** ${safeDetail}\n\n${hint}`;
}

function buildErrorSection(
  kind: StrategyKind,
  detail: string,
  lang: ErrorLanguage,
  columnSpan?: number,
): Record<string, unknown> {
  return {
    type: "grid",
    ...(columnSpan !== undefined ? { column_span: columnSpan } : {}),
    cards: [
      {
        type: "markdown",
        content: buildErrorMarkdown(kind, detail, lang),
        grid_options: { columns: "full", rows: "auto" },
      },
    ],
  };
}

function buildErrorDashboard(
  title: string,
  detail: string,
  lang: ErrorLanguage,
): Record<string, unknown> {
  return {
    title,
    views: [
      {
        type: "sections",
        title,
        path: _DASHBOARD_VIEW_PATH,
        icon: "mdi:alert-circle-outline",
        max_columns: 2,
        sections: [buildErrorSection("dashboard", detail, lang)],
      },
    ],
  };
}

interface ViewOverrides {
  readonly title?: string;
  readonly icon?: string;
  readonly path?: string;
}

function buildErrorView(
  overrides: ViewOverrides,
  detail: string,
  lang: ErrorLanguage,
): Record<string, unknown> {
  return {
    type: "sections",
    title: overrides.title ?? _DEFAULT_TITLE,
    icon: overrides.icon ?? "mdi:alert-circle-outline",
    ...(overrides.path ? { path: overrides.path } : {}),
    max_columns: 2,
    sections: [buildErrorSection("view", detail, lang)],
  };
}

function isSettingsView(view: Record<string, unknown>): boolean {
  const viewPath = nonEmptyStr(view.path);
  return (
    viewPath !== undefined && viewPath.replace(/^\/+/, "").toLowerCase() === _SETTINGS_VIEW_PATH
  );
}

type DashboardConfigFetchResult =
  | { readonly ok: true; readonly data: Record<string, unknown>; readonly hass: HomeAssistant }
  | { readonly ok: false; readonly detail: string };

async function fetchDashboardConfig(
  hass: HomeAssistant | null | undefined,
  wsMsg: Record<string, unknown>,
  errorLang: ErrorLanguage,
): Promise<DashboardConfigFetchResult> {
  if (!isRecord(hass) || typeof hass.callWS !== "function") {
    return {
      ok: false,
      detail:
        errorLang === "de"
          ? "Home Assistant WebSocket-API ist nicht verfügbar."
          : "Home Assistant WebSocket API is unavailable.",
    };
  }
  try {
    const response = await hass.callWS<unknown>(wsMsg);
    if (!isRecord(response)) {
      return { ok: false, detail: invalidConfigDetail(errorLang) };
    }
    return { ok: true, data: response, hass };
  } catch (err: unknown) {
    return { ok: false, detail: extractHaErrorMessage(err, undefined, errorLang) };
  }
}

export class KrautControlDashboardStrategy extends HTMLElement {
  static async generate(
    config: DashboardStrategyConfig | null | undefined,
    hass: HomeAssistant | null | undefined,
  ): Promise<Record<string, unknown>> {
    const cfg = isRecord(config) ? config : undefined;
    const titleOverride = nonEmptyStr(cfg?.title);
    const lang = resolveStrategyLanguage(cfg, hass);
    const errorLang = resolveErrorLanguage(lang);
    const wsMsg: Record<string, unknown> = {
      type: _WS_TYPE_DASHBOARD_CONFIG,
    };
    if (lang) wsMsg.language = lang;

    const fetched = await fetchDashboardConfig(hass, wsMsg, errorLang);
    if (!fetched.ok) {
      return buildErrorDashboard(titleOverride ?? _DEFAULT_TITLE, fetched.detail, errorLang);
    }

    const dashboard = fetched.data;
    const fallbackTitle = titleOverride ?? nonEmptyStr(dashboard.title) ?? _DEFAULT_TITLE;
    if (!Array.isArray(dashboard.views)) {
      return buildErrorDashboard(fallbackTitle, invalidConfigDetail(errorLang), errorLang);
    }

    const isNonAdmin = isRecord(fetched.hass.user) && fetched.hass.user.is_admin === false;
    const validViews = dashboard.views.filter(
      (view): view is Record<string, unknown> =>
        isRecord(view) && (!isNonAdmin || !isSettingsView(view)),
    );
    if (validViews.length === 0) {
      return buildErrorDashboard(fallbackTitle, invalidConfigDetail(errorLang), errorLang);
    }

    return {
      ...dashboard,
      title: fallbackTitle,
      views: validViews,
    };
  }
}

export class KrautControlViewStrategy extends HTMLElement {
  static async generate(
    config: ViewStrategyConfig | null | undefined,
    hass: HomeAssistant | null | undefined,
  ): Promise<Record<string, unknown>> {
    const cfg = isRecord(config) ? config : undefined;
    const titleOverride = nonEmptyStr(cfg?.title);
    const iconOverride = nonEmptyStr(cfg?.icon);
    const pathOverride = nonEmptyStr(cfg?.path);
    const growbox = nonEmptyStr(cfg?.growbox);
    const lang = resolveStrategyLanguage(cfg, hass);
    const errorLang = resolveErrorLanguage(lang);

    const wsMsg: Record<string, unknown> = {
      type: _WS_TYPE_DASHBOARD_CONFIG,
      view: nonEmptyStr(cfg?.view) ?? "growbox",
    };
    if (growbox) wsMsg.growbox = growbox;
    if (lang) wsMsg.language = lang;

    const overrides: ViewOverrides = {
      title: titleOverride,
      icon: iconOverride,
      path: pathOverride,
    };

    const fetched = await fetchDashboardConfig(hass, wsMsg, errorLang);
    if (!fetched.ok) {
      return buildErrorView(overrides, fetched.detail, errorLang);
    }

    const viewConfig = fetched.data;
    if (!Array.isArray(viewConfig.sections) && !Array.isArray(viewConfig.cards)) {
      return buildErrorView(
        { ...overrides, title: titleOverride ?? nonEmptyStr(viewConfig.title) },
        invalidConfigDetail(errorLang),
        errorLang,
      );
    }

    return {
      ...viewConfig,
      ...(titleOverride ? { title: titleOverride } : {}),
      ...(iconOverride ? { icon: iconOverride } : {}),
      ...(pathOverride ? { path: pathOverride } : {}),
    };
  }
}

export class KrautControlSectionStrategy extends HTMLElement {
  static async generate(
    config: SectionStrategyConfig | null | undefined,
    hass: HomeAssistant | null | undefined,
  ): Promise<Record<string, unknown>> {
    const cfg = isRecord(config) ? config : undefined;
    const growbox = nonEmptyStr(cfg?.growbox);
    const room = nonEmptyStr(cfg?.room);
    const validSpan = validColumnSpan(cfg?.column_span);
    const lang = resolveStrategyLanguage(cfg, hass);
    const errorLang = resolveErrorLanguage(lang);

    const wsMsg: Record<string, unknown> = {
      type: _WS_TYPE_DASHBOARD_CONFIG,
      section: nonEmptyStr(cfg?.section) ?? "cockpit",
    };
    if (growbox) wsMsg.growbox = growbox;
    if (room) wsMsg.room = room;
    if (validSpan !== undefined) wsMsg.column_span = validSpan;
    if (lang) wsMsg.language = lang;

    const fetched = await fetchDashboardConfig(hass, wsMsg, errorLang);
    if (!fetched.ok) {
      return buildErrorSection("section", fetched.detail, errorLang, validSpan);
    }

    const sectionConfig = fetched.data;
    if (!Array.isArray(sectionConfig.cards)) {
      return buildErrorSection("section", invalidConfigDetail(errorLang), errorLang, validSpan);
    }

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
