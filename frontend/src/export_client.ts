/**
 * Authenticated 1-click Grow Report browser downloads via Home Assistant's
 * existing WebSocket session (`kraut_control.export_run_data` with
 * `return_response: true`) and authenticated streaming ZIP endpoint.
 */

import { isGermanLang } from "./shared/format.ts";
import { unrefTimer } from "./shared/runtime.ts";
import type {
  HomeAssistant,
  ReportFormat,
  ReportRunSelection,
  StatisticsResolution,
} from "./types.ts";

export interface ExportErrorMessages {
  readonly export_browser_unavailable?: string;
  readonly export_fetch_unavailable?: string;
  readonly export_missing_url?: string;
  readonly export_ws_unavailable?: string;
  readonly export_missing_entity?: string;
}

const _EXPORT_ERRORS_EN: Readonly<Record<keyof ExportErrorMessages, string>> = {
  export_browser_unavailable: "Browser download API unavailable.",
  export_fetch_unavailable: "Authenticated HTTP fetch unavailable.",
  export_missing_url: "Missing ZIP export URL.",
  export_ws_unavailable: "Home Assistant WebSocket connection unavailable.",
  export_missing_entity: "Missing growbox status entity.",
};

const _EXPORT_ERRORS_DE: Readonly<Record<keyof ExportErrorMessages, string>> = {
  export_browser_unavailable: "Browser-Download-API nicht verfügbar.",
  export_fetch_unavailable: "Authentifizierter HTTP-Abruf nicht verfügbar.",
  export_missing_url: "ZIP-Export-URL fehlt.",
  export_ws_unavailable: "Home-Assistant-WebSocket-Verbindung nicht verfügbar.",
  export_missing_entity: "Growbox-Statusentität fehlt.",
};

function _exportErrorMessage(
  key: keyof ExportErrorMessages,
  lang?: string | null,
  messages?: ExportErrorMessages,
): string {
  return messages?.[key] || (isGermanLang(lang) ? _EXPORT_ERRORS_DE[key] : _EXPORT_ERRORS_EN[key]);
}

const _FORMAT_META: Readonly<Record<ReportFormat, { ext: string; mimeType: string }>> = {
  markdown: { ext: "md", mimeType: "text/markdown;charset=utf-8" },
  json: { ext: "json", mimeType: "application/json;charset=utf-8" },
};

export function slugifyFilename(value: string): string {
  return (
    String(value || "growbox")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "growbox"
  );
}

export function buildReportFilename(
  growboxName: string,
  runSelection: ReportRunSelection | string = "current",
  format: ReportFormat | string = "markdown",
  now: Date = new Date(),
): string {
  const safeFmt: ReportFormat = format === "json" ? "json" : "markdown";
  const meta = _FORMAT_META[safeFmt];
  const dateStr = now.toISOString().slice(0, 10);
  const boxSlug = slugifyFilename(growboxName);
  const selSlug = slugifyFilename(runSelection);
  return `kraut-control-${boxSlug}-${selSlug}-${dateStr}.${meta.ext}`;
}

export interface SerializedExport {
  content: string;
  mimeType: string;
  ext: string;
}

export function serializeExportResponse(
  rawResp: unknown,
  format: ReportFormat | string = "markdown",
): SerializedExport {
  const wrapped = rawResp as Record<string, unknown> | null | undefined;
  // HA `call_service` with `return_response: true` wraps payloads under `.response`.
  const data = (wrapped?.response ?? wrapped ?? {}) as Record<string, unknown>;
  const safeFmt: ReportFormat = format === "json" ? "json" : "markdown";
  const meta = _FORMAT_META[safeFmt];
  let content = "";
  if (safeFmt === "markdown") {
    content = String(data.content ?? "");
  } else {
    content = `${JSON.stringify(data, null, 2)}\n`;
  }
  return { content, mimeType: meta.mimeType, ext: meta.ext };
}

// Delay revoking object URLs so Safari/Firefox finish reading the blob after `link.click()`;
// multi-MB ZIP archives need a wider window than small Markdown/JSON reports.
const _TEXT_REVOKE_DELAY_MS = 1_000;
const _ZIP_REVOKE_DELAY_MS = 30_000;

function _sanitizeDownloadFilename(raw: string): string | null {
  // Strip control chars, path separators (take basename), and leading dots
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional stripping of ASCII control bytes
  const withoutControl = raw.replace(/[\x00-\x1f\x7f]/g, "");
  const parts = withoutControl.split(/[\\/]+/);
  const base = (parts[parts.length - 1] ?? "").trim().replace(/^\.+/, "");
  return base || null;
}

export function triggerBlobDownload(
  blob: Blob,
  filename: string,
  revokeDelayMs = _TEXT_REVOKE_DELAY_MS,
): void {
  const objectUrl = URL.createObjectURL(blob);
  let link: HTMLAnchorElement | null = null;
  try {
    link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.rel = "noopener";
    link.style.display = "none";
    document.body?.appendChild?.(link);
    link.click();
  } finally {
    link?.remove?.();
    if (typeof setTimeout === "function") {
      const tid = setTimeout(() => URL.revokeObjectURL?.(objectUrl), revokeDelayMs);
      unrefTimer(tid);
    } else {
      URL.revokeObjectURL?.(objectUrl);
    }
  }
}

export function triggerBrowserDownload({
  content,
  mimeType,
  filename,
  lang,
  errorMessages,
}: {
  content: string;
  mimeType: string;
  filename: string;
  lang?: string | null;
  errorMessages?: ExportErrorMessages;
}): number {
  if (
    typeof Blob === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof document === "undefined"
  ) {
    throw new Error(_exportErrorMessage("export_browser_unavailable", lang, errorMessages));
  }
  const blob = new Blob([content], { type: mimeType });
  triggerBlobDownload(blob, filename, _TEXT_REVOKE_DELAY_MS);
  return blob.size;
}

/** Extract and sanitize a filename from a `Content-Disposition` header, if present. */
export function parseContentDispositionFilename(header: string | null | undefined): string | null {
  if (!header) return null;
  const star = /filename\*=UTF-8''([^;\r\n]+)/i.exec(header);
  if (star?.[1]) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(star[1].trim());
    } catch {
      decoded = star[1].trim();
    }
    return _sanitizeDownloadFilename(decoded);
  }
  const quoted = /filename="([^"]+)"/i.exec(header);
  if (quoted?.[1]) return _sanitizeDownloadFilename(quoted[1]);
  const bare = /filename=([^;\r\n]+)/i.exec(header);
  if (bare?.[1]) return _sanitizeDownloadFilename(bare[1]);
  return null;
}

/**
 * Download an authenticated streaming ZIP archive (Markdown + JSON + photos + timelapse)
 * via `hass.fetchWithAuth` (no expiring `?authSig=` URLs).
 */
export async function downloadGrowZip(
  hass: HomeAssistant | null | undefined,
  {
    url,
    growboxName = "Growbox",
    runSelection = "current",
    filenameLabel,
    statisticsResolution,
    lang,
    errorMessages,
    now = new Date(),
  }: {
    url: string;
    growboxName?: string;
    runSelection?: string;
    filenameLabel?: string;
    statisticsResolution?: StatisticsResolution;
    lang?: string | null;
    errorMessages?: ExportErrorMessages;
    now?: Date;
  },
): Promise<{ filename: string; bytes: number }> {
  const resolvedLang = lang ?? hass?.locale?.language ?? hass?.language;
  if (!hass || typeof hass.fetchWithAuth !== "function") {
    throw new Error(_exportErrorMessage("export_fetch_unavailable", resolvedLang, errorMessages));
  }
  if (!url) {
    throw new Error(_exportErrorMessage("export_missing_url", resolvedLang, errorMessages));
  }
  if (
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof document === "undefined"
  ) {
    throw new Error(_exportErrorMessage("export_browser_unavailable", resolvedLang, errorMessages));
  }
  // Backend ZIP endpoint defaults to hourly resolution; append ?resolution=day only when opted out.
  const requestUrl =
    statisticsResolution === "day" ? `${url}${url.includes("?") ? "&" : "?"}resolution=day` : url;
  const resp = await hass.fetchWithAuth(requestUrl);
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const body = (await resp.text()).trim();
      if (body && body.length <= 240) detail = body;
    } catch {
      // ignore body read error
    }
    throw new Error(detail);
  }
  const blob = await resp.blob();
  const dateStr = now.toISOString().slice(0, 10);
  const fallback = `kraut-control-${slugifyFilename(growboxName)}-${slugifyFilename(filenameLabel || runSelection)}-${dateStr}.zip`;
  const cdHeader =
    typeof resp.headers?.get === "function" ? resp.headers.get("content-disposition") : null;
  const filename = parseContentDispositionFilename(cdHeader) || fallback;

  triggerBlobDownload(blob, filename, _ZIP_REVOKE_DELAY_MS);
  return { filename, bytes: blob.size };
}

export async function downloadGrowReport(
  hass: HomeAssistant | null | undefined,
  {
    entityId,
    growboxName = "Growbox",
    runSelection = "current",
    filenameLabel,
    format = "markdown",
    statisticsResolution,
    lang,
    errorMessages,
  }: {
    entityId: string;
    growboxName?: string;
    runSelection?: ReportRunSelection | string;
    filenameLabel?: string;
    format?: ReportFormat | string;
    statisticsResolution?: StatisticsResolution;
    lang?: string | null;
    errorMessages?: ExportErrorMessages;
  },
): Promise<{ filename: string; bytes: number }> {
  const resolvedLang = lang ?? hass?.locale?.language ?? hass?.language;
  if (!hass || typeof hass.callWS !== "function") {
    throw new Error(_exportErrorMessage("export_ws_unavailable", resolvedLang, errorMessages));
  }
  if (!entityId) {
    throw new Error(_exportErrorMessage("export_missing_entity", resolvedLang, errorMessages));
  }
  const safeFormat: ReportFormat = format === "json" ? "json" : "markdown";
  const rawSel = String(runSelection || "current").trim();
  const safeSelection: string =
    rawSel === "latest" || rawSel === "all" || /^run-\d+$/i.test(rawSel) ? rawSel : "current";

  const serviceData: Record<string, unknown> = {
    run_selection: safeSelection,
    format: safeFormat,
    include_statistics: true,
    include_timelapse: false,
    save_to_file: false,
  };
  if (statisticsResolution === "day" || statisticsResolution === "hour") {
    serviceData.statistics_resolution = statisticsResolution;
  }

  const resp = await hass.callWS({
    type: "call_service",
    domain: "kraut_control",
    service: "export_run_data",
    target: { entity_id: entityId },
    service_data: serviceData,
    return_response: true,
  });
  const serialized = serializeExportResponse(resp, safeFormat);
  const filename = buildReportFilename(growboxName, filenameLabel || safeSelection, safeFormat);
  const bytes = triggerBrowserDownload({
    content: serialized.content,
    mimeType: serialized.mimeType,
    filename,
    lang: resolvedLang,
    errorMessages,
  });
  return { filename, bytes };
}
