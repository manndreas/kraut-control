/**
 * Authenticated 1-click Grow Report browser downloads via Home Assistant's
 * existing WebSocket session (`kraut_control.export_run_data` with
 * `return_response: true`), plus the Lit `<kraut-control-report-download-card>`
 * component.
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { extractHaErrorMessage } from "./errors.ts";
import { defineElementOnce, registerCustomCard } from "./registry.ts";
import { KC_ALERT_STYLES, KC_SELECT_STYLES, KC_TOKENS } from "./styles/tokens.ts";
import { showToast } from "./toast.ts";
import type { HomeAssistant, PhaseTipPayload, ReportFormat, ReportRunSelection } from "./types.ts";

export interface ReportLocaleStrings {
  title: string;
  scope_label: string;
  scope_current: string;
  scope_latest: string;
  scope_all: string;
  btn_markdown: string;
  btn_json: string;
  busy: string;
  done: string;
  error: string;
  dismiss: string;
}

const _REPORT_I18N: Readonly<Record<string, ReportLocaleStrings>> = {
  en: {
    title: "Download Grow Report",
    scope_label: "Run scope",
    scope_current: "Current run (interim)",
    scope_latest: "Latest finished run",
    scope_all: "All runs (archive + current)",
    btn_markdown: "Markdown",
    btn_json: "JSON",
    busy: "Preparing report…",
    done: "Downloaded {filename}",
    error: "Download failed:",
    dismiss: "Dismiss",
  },
  de: {
    title: "Grow-Bericht herunterladen",
    scope_label: "Zeitraum",
    scope_current: "Aktueller Durchgang (Zwischenbericht)",
    scope_latest: "Letzter abgeschlossener Durchgang",
    scope_all: "Alle Durchgänge (Archiv + aktuell)",
    btn_markdown: "Markdown",
    btn_json: "JSON",
    busy: "Bericht wird erstellt…",
    done: "Heruntergeladen: {filename}",
    error: "Download fehlgeschlagen:",
    dismiss: "Schließen",
  },
};

const _FORMAT_META: Readonly<Record<ReportFormat, { ext: string; mimeType: string }>> = {
  markdown: { ext: "md", mimeType: "text/markdown;charset=utf-8" },
  json: { ext: "json", mimeType: "application/json;charset=utf-8" },
};

export function reportI18n(lang: string | null | undefined): ReportLocaleStrings {
  const base = String(lang || "en")
    .trim()
    .toLowerCase()
    .replace("_", "-")
    .split("-")[0];
  return _REPORT_I18N[base] || _REPORT_I18N.en;
}

function _slugify(value: string): string {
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
  const boxSlug = _slugify(growboxName);
  const selSlug = _slugify(runSelection);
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
  const data = (wrapped?.response ?? wrapped ?? {}) as Record<string, unknown>;
  const safeFmt: ReportFormat = format === "json" ? "json" : "markdown";
  const meta = _FORMAT_META[safeFmt];
  let content = "";
  if (safeFmt === "markdown") {
    content = String(data.content ?? data.markdown ?? "");
  } else {
    content = `${JSON.stringify(data, null, 2)}\n`;
  }
  return { content, mimeType: meta.mimeType, ext: meta.ext };
}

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

function _triggerBlobDownload(blob: Blob, filename: string, revokeDelayMs: number): void {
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
      (tid as unknown as { unref?: () => void })?.unref?.();
    } else {
      URL.revokeObjectURL?.(objectUrl);
    }
  }
}

export function triggerBrowserDownload({
  content,
  mimeType,
  filename,
}: {
  content: string;
  mimeType: string;
  filename: string;
}): number {
  if (
    typeof Blob === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof document === "undefined"
  ) {
    throw new Error("Browser download API unavailable");
  }
  const blob = new Blob([content], { type: mimeType });
  _triggerBlobDownload(blob, filename, _TEXT_REVOKE_DELAY_MS);
  return blob.size;
}

/** Extract and sanitize a filename from a ``Content-Disposition`` header, if present. */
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
 * via ``hass.fetchWithAuth`` (no expiring ``?authSig=`` URLs).
 */
export async function downloadGrowZip(
  hass: HomeAssistant | null | undefined,
  {
    url,
    growboxName = "Growbox",
    runSelection = "current",
    now = new Date(),
  }: {
    url: string;
    growboxName?: string;
    runSelection?: string;
    now?: Date;
  },
): Promise<{ filename: string; bytes: number }> {
  if (!hass || typeof hass.fetchWithAuth !== "function") {
    throw new Error("Authenticated HTTP fetch unavailable");
  }
  if (!url) {
    throw new Error("Missing ZIP export URL");
  }
  if (
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof document === "undefined"
  ) {
    throw new Error("Browser download API unavailable");
  }
  const resp = await hass.fetchWithAuth(url);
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
  const fallback = `kraut-control-${_slugify(growboxName)}-${_slugify(runSelection)}-${dateStr}.zip`;
  const cdHeader =
    typeof resp.headers?.get === "function" ? resp.headers.get("content-disposition") : null;
  const filename = parseContentDispositionFilename(cdHeader) || fallback;

  _triggerBlobDownload(blob, filename, _ZIP_REVOKE_DELAY_MS);
  return { filename, bytes: blob.size };
}

export async function downloadGrowReport(
  hass: HomeAssistant | null | undefined,
  {
    entityId,
    growboxName = "Growbox",
    runSelection = "current",
    format = "markdown",
  }: {
    entityId: string;
    growboxName?: string;
    runSelection?: ReportRunSelection | string;
    format?: ReportFormat | string;
  },
): Promise<{ filename: string; bytes: number }> {
  if (!hass || typeof hass.callWS !== "function") {
    throw new Error("Home Assistant WebSocket connection unavailable");
  }
  if (!entityId) {
    throw new Error("Missing growbox status entity");
  }
  const safeFormat: ReportFormat = format === "json" ? "json" : "markdown";
  const rawSel = String(runSelection || "current").trim();
  const safeSelection: string =
    rawSel === "latest" || rawSel === "all" || /^run-\d+$/i.test(rawSel) ? rawSel : "current";

  const resp = await hass.callWS({
    type: "call_service",
    domain: "kraut_control",
    service: "export_run_data",
    target: { entity_id: entityId },
    service_data: {
      run_selection: safeSelection,
      format: safeFormat,
      include_statistics: true,
      include_timelapse: false,
      save_to_file: false,
    },
    return_response: true,
  });
  const serialized = serializeExportResponse(resp, safeFormat);
  const filename = buildReportFilename(growboxName, safeSelection, safeFormat);
  const bytes = triggerBrowserDownload({
    content: serialized.content,
    mimeType: serialized.mimeType,
    filename,
  });
  return { filename, bytes };
}

export interface ReportDownloadCardConfig {
  type?: string;
  entity?: string;
  growbox?: string;
  name?: string;
  language?: string;
}

export class KrautControlReportDownloadCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_SELECT_STYLES,
    KC_ALERT_STYLES,
    css`
      ha-card {
        padding: 14px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }
      .dl-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 10px;
      }
      .dl-title {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        color: var(--primary-text-color);
      }
      .dl-controls {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .dl-select {
        flex: 1 1 190px;
      }
      .dl-btn-group {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .dl-btn {
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-subtle);
        color: var(--primary-text-color);
        border-radius: var(--kc-radius-pill);
        padding: 7px 14px;
        min-height: 40px;
        font-family: inherit;
        font-size: var(--kc-font-s);
        font-weight: 600;
        cursor: pointer;
        transition: border-color 0.15s ease, color 0.15s ease;
      }
      .dl-btn:hover:not(:disabled) {
        border-color: var(--primary-color, #03a9f4);
        color: var(--primary-color, #03a9f4);
      }
      .dl-btn:disabled {
        opacity: 0.55;
        cursor: wait;
      }
      .dl-status {
        margin-top: 8px;
        font-size: var(--kc-font-s);
        color: var(--secondary-text-color);
      }
    `,
  ];

  static override properties = {
    _config: { state: true },
    _scope: { state: true },
    _busy: { state: true },
    _statusText: { state: true },
    _statusKind: { state: true },
    _resolvedEntity: { state: true },
    _resolvedName: { state: true },
    _langKey: { state: true },
  };

  static getStubConfig(): ReportDownloadCardConfig {
    return { type: "custom:kraut-control-report-download-card" };
  }

  private _hass: HomeAssistant | null = null;
  private _hydrating = false;
  private _hydrateSeq = 0;
  private _hydrateAttemptedKey = "";
  private _hydrateRetryAfterMs = 0;

  declare private _config: ReportDownloadCardConfig;
  declare private _scope: ReportRunSelection;
  declare private _busy: boolean;
  declare private _statusText: string;
  declare private _statusKind: "" | "is-ok" | "is-error";
  declare private _resolvedEntity: string | null;
  declare private _resolvedName: string | null;
  declare private _langKey: string;

  constructor() {
    super();
    this._config = {};
    this._scope = "current";
    this._busy = false;
    this._statusText = "";
    this._statusKind = "";
    this._resolvedEntity = null;
    this._resolvedName = null;
    this._langKey = "en";
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._hydrateSeq += 1;
    this._hydrating = false;
  }

  setConfig(config: ReportDownloadCardConfig): void {
    this._config = config || {};
    this._resolvedEntity = this._config.entity || null;
    this._resolvedName = this._config.name || this._config.growbox || null;
    this._langKey = this._resolvedLang();
    this._hydrateSeq += 1;
    this._hydrating = false;
    this._hydrateAttemptedKey = "";
    this._hydrateRetryAfterMs = 0;
    if (!this._resolvedEntity && this._hass) {
      void this._hydrateEntity();
    }
  }

  set hass(hass: HomeAssistant | null) {
    const prevLang = this._langKey;
    this._hass = hass;
    const nextLang = this._resolvedLang();
    if (nextLang !== prevLang) {
      this._langKey = nextLang;
    }
    if (!this._resolvedEntity && hass && !this._hydrating) {
      const attemptKey = `${this._config.growbox || ""}|${this._resolvedLang()}`;
      if (attemptKey !== this._hydrateAttemptedKey || Date.now() >= this._hydrateRetryAfterMs) {
        void this._hydrateEntity();
      }
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    return 2;
  }

  getGridOptions(): { columns: string; rows: string; min_columns: number } {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  private _resolvedLang(): string {
    return this._config.language || this._hass?.locale?.language || this._hass?.language || "en";
  }

  private async _hydrateEntity(): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function" || this._hydrating) {
      return;
    }
    const seq = ++this._hydrateSeq;
    this._hydrating = true;
    this._hydrateAttemptedKey = `${this._config.growbox || ""}|${this._resolvedLang()}`;
    try {
      const msg: Record<string, unknown> = {
        type: "kraut_control/phase_tip",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) {
        msg.growbox = this._config.growbox;
      }
      const res = await this._hass.callWS<PhaseTipPayload>(msg);
      if (seq !== this._hydrateSeq) return;
      if (res?.found && res.status_entity_id) {
        this._resolvedEntity = res.status_entity_id;
        this._hydrateRetryAfterMs = 0;
        if (!this._resolvedName && res.growbox) {
          this._resolvedName = res.growbox;
        }
      } else {
        this._hydrateRetryAfterMs = Date.now() + 15000;
      }
    } catch {
      if (seq !== this._hydrateSeq) return;
      // Leave card idle when integration is not loaded yet; back off before retrying.
      this._hydrateRetryAfterMs = Date.now() + 15000;
    } finally {
      if (seq === this._hydrateSeq) {
        this._hydrating = false;
      }
    }
  }

  private async _handleDownload(format: ReportFormat): Promise<void> {
    const entityId = this._config.entity || this._resolvedEntity;
    if (this._busy || !this._hass || !entityId) return;
    const t = reportI18n(this._resolvedLang());
    this._busy = true;
    this._statusText = t.busy;
    this._statusKind = "";
    try {
      const res = await downloadGrowReport(this._hass, {
        entityId,
        growboxName: this._config.name || this._resolvedName || "Growbox",
        runSelection: this._scope,
        format,
      });
      const doneMsg = t.done.replace("{filename}", res.filename);
      this._statusText = "";
      this._statusKind = "";
      showToast(doneMsg, { host: this, kind: "success" });
    } catch (err) {
      const message = extractHaErrorMessage(err);
      this._statusText = `${t.error} ${message}`;
      this._statusKind = "is-error";
    } finally {
      this._busy = false;
    }
  }

  private _onScopeChange(ev: Event): void {
    const sel = ev.target as HTMLSelectElement | null;
    const val = sel?.value;
    if (val === "current" || val === "latest" || val === "all") {
      this._scope = val;
    }
  }

  protected override render(): TemplateResult {
    const t = reportI18n(this._langKey);
    const hasEntity = Boolean(this._config.entity || this._resolvedEntity);
    const disabled = this._busy || !hasEntity;
    return html`
      <ha-card>
        <div class="dl-head">
          <div class="dl-title">⬇ ${t.title}</div>
        </div>
        <div class="dl-controls">
          <select
            id="sel-report-scope"
            class="dl-select kc-select"
            aria-label=${t.scope_label}
            ?disabled=${disabled}
            .value=${this._scope}
            @change=${this._onScopeChange}
          >
            <option value="current" ?selected=${this._scope === "current"}>
              ${t.scope_current}
            </option>
            <option value="latest" ?selected=${this._scope === "latest"}>
              ${t.scope_latest}
            </option>
            <option value="all" ?selected=${this._scope === "all"}>
              ${t.scope_all}
            </option>
          </select>
          <div class="dl-btn-group">
            <button
              type="button"
              class="dl-btn"
              data-report-format="markdown"
              ?disabled=${disabled}
              @click=${() => this._handleDownload("markdown")}
            >
              ⬇ ${t.btn_markdown}
            </button>
            <button
              type="button"
              class="dl-btn"
              data-report-format="json"
              ?disabled=${disabled}
              @click=${() => this._handleDownload("json")}
            >
              ⬇ ${t.btn_json}
            </button>
          </div>
        </div>
        ${
          this._statusText && this._statusKind === "is-error"
            ? html`<div class="kc-alert is-error" role="alert">
              <span>${this._statusText}</span>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label=${t.dismiss}
                @click=${() => {
                  this._statusText = "";
                  this._statusKind = "";
                }}
              >
                ✕
              </button>
            </div>`
            : this._statusText
              ? html`<div class="dl-status" role="status">${this._statusText}</div>`
              : nothing
        }
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-report-download-card", KrautControlReportDownloadCard);

registerCustomCard({
  type: "kraut-control-report-download-card",
  name: "KrautControl Grow Report Download",
  description:
    "Authenticated 1-click browser downloads for interim and finished grow reports (Markdown, JSON).",
  preview: true,
});
