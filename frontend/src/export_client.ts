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
  readonly export_empty_response?: string;
}

const _EXPORT_ERRORS_EN: Readonly<Record<keyof ExportErrorMessages, string>> = {
  export_browser_unavailable: "Browser download API unavailable.",
  export_fetch_unavailable: "Authenticated HTTP fetch unavailable.",
  export_missing_url: "Missing ZIP export URL.",
  export_ws_unavailable: "Home Assistant WebSocket connection unavailable.",
  export_missing_entity: "Missing growbox status entity.",
  export_empty_response: "Empty ZIP export response.",
};

const _EXPORT_ERRORS_DE: Readonly<Record<keyof ExportErrorMessages, string>> = {
  export_browser_unavailable: "Browser-Download-API nicht verfügbar.",
  export_fetch_unavailable: "Authentifizierter HTTP-Abruf nicht verfügbar.",
  export_missing_url: "ZIP-Export-URL fehlt.",
  export_ws_unavailable: "Home-Assistant-WebSocket-Verbindung nicht verfügbar.",
  export_missing_entity: "Growbox-Statusentität fehlt.",
  export_empty_response: "Leere ZIP-Export-Antwort.",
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

function _isoDatePart(now: Date): string {
  const valid = Number.isFinite(now.getTime()) ? now : new Date();
  return valid.toISOString().slice(0, 10);
}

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
  const dateStr = _isoDatePart(now);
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
  const wrapped =
    rawResp !== null && typeof rawResp === "object" ? (rawResp as Record<string, unknown>) : null;
  // HA `call_service` with `return_response: true` wraps payloads under `.response`.
  const inner = wrapped && "response" in wrapped ? wrapped.response : wrapped;
  const data =
    inner !== null && typeof inner === "object" ? (inner as Record<string, unknown>) : {};
  const safeFmt: ReportFormat = format === "json" ? "json" : "markdown";
  const meta = _FORMAT_META[safeFmt];
  const content =
    safeFmt === "markdown"
      ? typeof data.content === "string"
        ? data.content
        : ""
      : `${JSON.stringify(data, null, 2)}\n`;
  return { content, mimeType: meta.mimeType, ext: meta.ext };
}

// Delay revoking object URLs so Safari/Firefox finish reading the blob after `link.click()`;
// multi-MB ZIP archives need a wider window than small Markdown/JSON reports.
const _TEXT_REVOKE_DELAY_MS = 1_000;
const _ZIP_REVOKE_DELAY_MS = 30_000;
const _SIGNED_ZIP_TTL_SECONDS = 120;
const _MAX_HTTP_ERROR_CHARS = 240;
const _MAX_DOWNLOAD_FILENAME_LEN = 255;
const _LOCAL_ORIGIN = "http://kraut.local";
// Windows reserves DOS device names even with extensions or trailing spaces before a dot.
const _WINDOWS_RESERVED_FILENAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\s*\.|$)/i;
// Strip C0/DEL/C1 control bytes and Unicode bidi override characters (RTLO spoofing).
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional stripping of control bytes
const _UNSAFE_FILENAME_CONTROL_RE = /[\x00-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

function _assertBrowserDownloadAvailable(
  lang?: string | null,
  errorMessages?: ExportErrorMessages,
  requireBlob = false,
): void {
  if (
    (requireBlob && typeof Blob === "undefined") ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof document === "undefined"
  ) {
    throw new Error(_exportErrorMessage("export_browser_unavailable", lang, errorMessages));
  }
}

function _sanitizeDownloadFilename(raw: string): string | null {
  const withoutControl = raw.replace(_UNSAFE_FILENAME_CONTROL_RE, "");
  const parts = withoutControl.split(/[\\/]+/);
  // Strip Windows-illegal filename chars and leading/trailing whitespace or dots.
  const base = parts[parts.length - 1].replace(/[<>:"|?*]/g, "").replace(/^[\s.]+|[\s.]+$/g, "");
  if (
    !base ||
    base.length > _MAX_DOWNLOAD_FILENAME_LEN ||
    _WINDOWS_RESERVED_FILENAME_RE.test(base)
  ) {
    return null;
  }
  return base;
}

export function triggerBlobDownload(
  blob: Blob,
  filename: string,
  revokeDelayMs = _TEXT_REVOKE_DELAY_MS,
): void {
  _assertBrowserDownloadAvailable();
  const safeFilename = _sanitizeDownloadFilename(filename) ?? "download";
  const safeDelayMs =
    Number.isFinite(revokeDelayMs) && revokeDelayMs >= 0 ? revokeDelayMs : _TEXT_REVOKE_DELAY_MS;
  const objectUrl = URL.createObjectURL(blob);
  let link: HTMLAnchorElement | null = null;
  let clicked = false;
  try {
    link = document.createElement("a");
    link.href = objectUrl;
    link.download = safeFilename;
    link.rel = "noopener";
    link.style.display = "none";
    const container = document.body ?? document.documentElement;
    container?.appendChild?.(link);
    link.click();
    clicked = true;
  } finally {
    try {
      link?.remove?.();
    } finally {
      // Only defer revocation once the download click succeeded; free failed blobs immediately.
      if (clicked && typeof setTimeout === "function") {
        const tid = setTimeout(() => {
          URL.revokeObjectURL?.(objectUrl);
        }, safeDelayMs);
        unrefTimer(tid);
      } else {
        URL.revokeObjectURL?.(objectUrl);
      }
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
  _assertBrowserDownloadAvailable(lang, errorMessages, true);
  const blob = new Blob([content], { type: mimeType });
  triggerBlobDownload(blob, filename, _TEXT_REVOKE_DELAY_MS);
  return blob.size;
}

/** Extract and sanitize a filename from a `Content-Disposition` header, if present. */
export function parseContentDispositionFilename(header: string | null | undefined): string | null {
  if (!header) return null;
  // Prefer RFC 5987 / RFC 6266 `filename*` (UTF-8, optional language tag) over legacy `filename`.
  const star = /(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;\r\n]+)/i.exec(header);
  if (star) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(star[1].trim());
    } catch {
      decoded = star[1].trim();
    }
    const sanitized = _sanitizeDownloadFilename(decoded);
    if (sanitized) return sanitized;
  }
  // Match RFC 6266 quoted-string with disjoint escape/literal branches; unescape only `\"`
  // so Windows-style backslashes remain intact as path separators for basename extraction.
  const quoted = /(?:^|;)\s*filename\s*=\s*"((?:\\[^\r\n]|[^"\\\r\n])*)"/i.exec(header);
  if (quoted) {
    return _sanitizeDownloadFilename(quoted[1].replace(/\\"/g, '"'));
  }
  const bare = /(?:^|;)\s*filename\s*=\s*([^";\r\n]+)/i.exec(header);
  if (bare) {
    return _sanitizeDownloadFilename(bare[1]);
  }
  return null;
}

function _parseSafeLocalUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("/")) return null;
  try {
    const parsed = new URL(trimmed, _LOCAL_ORIGIN);
    // Reject protocol-relative (`//host`) and backslash-host (`/\host`) URLs so HA auth never leaves origin.
    if (parsed.origin !== _LOCAL_ORIGIN) return null;
    return parsed;
  } catch {
    return null;
  }
}

function _buildZipRequestUrl(
  rawUrl: string,
  statisticsResolution?: StatisticsResolution,
): string | null {
  const parsed = _parseSafeLocalUrl(rawUrl);
  if (!parsed) return null;
  // Backend ZIP endpoint defaults to hourly resolution; append ?resolution=day only when opted out.
  if (statisticsResolution === "day") {
    parsed.searchParams.set("resolution", "day");
  } else if (statisticsResolution === "hour") {
    parsed.searchParams.delete("resolution");
  }
  return `${parsed.pathname}${parsed.search}`;
}

function _extractJsonErrorMessage(parsed: unknown): string | null {
  if (typeof parsed === "string") {
    return parsed.trim() || null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  for (const key of ["message", "error", "detail"] as const) {
    const val = obj[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const nested = (val as Record<string, unknown>).message;
      if (typeof nested === "string" && nested.trim()) {
        return nested.trim();
      }
    }
  }
  return null;
}

async function _extractHttpErrorDetail(resp: Response): Promise<string> {
  const fallback = `HTTP ${resp.status}`;
  let body = "";
  try {
    body = (await resp.text()).trim();
  } catch {
    return fallback;
  }
  if (!body) return fallback;

  const contentType =
    typeof resp.headers?.get === "function" ? (resp.headers.get("content-type") ?? "") : "";
  if (/\btext\/html\b/i.test(contentType) || /^(?:<!doctype\s+html\b|<html\b)/i.test(body)) {
    return fallback;
  }

  if (/\bjson\b/i.test(contentType) || body.startsWith("{") || body.startsWith("[")) {
    try {
      const extracted = _extractJsonErrorMessage(JSON.parse(body));
      if (extracted && extracted.length <= _MAX_HTTP_ERROR_CHARS) {
        return extracted;
      }
      return fallback;
    } catch {
      // Malformed JSON or plain text starting with `{`/`[` — fall through to plaintext handling.
    }
  }

  return body.length <= _MAX_HTTP_ERROR_CHARS ? body : fallback;
}

/**
 * Download an authenticated streaming ZIP archive (Markdown + JSON + photos + timelapse),
 * preferring `hass.fetchWithAuth` (no expiring `?authSig=` URLs) and falling back to
 * `auth/sign_path` + `fetch` when `fetchWithAuth` is unavailable.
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
  if (!hass) {
    throw new Error(_exportErrorMessage("export_fetch_unavailable", resolvedLang, errorMessages));
  }
  const fetchWithAuth = typeof hass.fetchWithAuth === "function" ? hass.fetchWithAuth : null;
  const hasSignedFetch = typeof hass.callWS === "function" && typeof fetch === "function";
  if (!fetchWithAuth && !hasSignedFetch) {
    throw new Error(_exportErrorMessage("export_fetch_unavailable", resolvedLang, errorMessages));
  }
  const requestUrl = _buildZipRequestUrl(url, statisticsResolution);
  if (!requestUrl) {
    throw new Error(_exportErrorMessage("export_missing_url", resolvedLang, errorMessages));
  }
  _assertBrowserDownloadAvailable(resolvedLang, errorMessages);

  let resp: Response;
  if (fetchWithAuth) {
    resp = await fetchWithAuth.call(hass, requestUrl);
  } else {
    const signed = await hass.callWS<{ path?: unknown }>({
      type: "auth/sign_path",
      path: requestUrl,
      expires: _SIGNED_ZIP_TTL_SECONDS,
    });
    const signedUrl = typeof signed?.path === "string" ? _parseSafeLocalUrl(signed.path) : null;
    if (!signedUrl) {
      throw new Error(_exportErrorMessage("export_fetch_unavailable", resolvedLang, errorMessages));
    }
    resp = await fetch(`${signedUrl.pathname}${signedUrl.search}`, {
      credentials: "same-origin",
    });
  }

  if (!resp.ok) {
    throw new Error(await _extractHttpErrorDetail(resp));
  }
  const blob = await resp.blob();
  if (blob.size === 0) {
    throw new Error(_exportErrorMessage("export_empty_response", resolvedLang, errorMessages));
  }
  const dateStr = _isoDatePart(now);
  const fallback = `kraut-control-${slugifyFilename(growboxName)}-${slugifyFilename(filenameLabel?.trim() || runSelection)}-${dateStr}.zip`;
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
    now = new Date(),
  }: {
    entityId: string;
    growboxName?: string;
    runSelection?: ReportRunSelection | string;
    filenameLabel?: string;
    format?: ReportFormat | string;
    statisticsResolution?: StatisticsResolution;
    lang?: string | null;
    errorMessages?: ExportErrorMessages;
    now?: Date;
  },
): Promise<{ filename: string; bytes: number }> {
  const resolvedLang = lang ?? hass?.locale?.language ?? hass?.language;
  if (!hass || typeof hass.callWS !== "function") {
    throw new Error(_exportErrorMessage("export_ws_unavailable", resolvedLang, errorMessages));
  }
  const trimmedEntityId = entityId.trim();
  if (!trimmedEntityId) {
    throw new Error(_exportErrorMessage("export_missing_entity", resolvedLang, errorMessages));
  }
  _assertBrowserDownloadAvailable(resolvedLang, errorMessages, true);
  const safeFormat: ReportFormat = format === "json" ? "json" : "markdown";
  const rawSel = String(runSelection || "current")
    .trim()
    .toLowerCase();
  const safeSelection: string =
    rawSel === "latest" || rawSel === "all" || /^run-\d+$/.test(rawSel) ? rawSel : "current";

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
    target: { entity_id: trimmedEntityId },
    service_data: serviceData,
    return_response: true,
  });
  const serialized = serializeExportResponse(resp, safeFormat);
  const filename = buildReportFilename(
    growboxName,
    filenameLabel?.trim() || safeSelection,
    safeFormat,
    now,
  );
  const bytes = triggerBrowserDownload({
    content: serialized.content,
    mimeType: serialized.mimeType,
    filename,
    lang: resolvedLang,
    errorMessages,
  });
  return { filename, bytes };
}
