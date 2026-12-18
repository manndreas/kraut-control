/**
 * Authenticated 1-click Grow Report browser downloads via Home Assistant's
 * existing WebSocket session (`kraut_control.export_run_data` with
 * `return_response: true`), plus the Lit `<kraut-control-report-download-card>`
 * component.
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { resolveCardLabels } from "./cards/shared.ts";
import { extractHaErrorMessage } from "./errors.ts";
import { REPORT_DOWNLOAD_I18N, type ReportDownloadI18nKey } from "./generated/card_i18n.ts";
import { defineElementOnce, registerCustomCard } from "./registry.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "./styles/tokens.ts";
import { showToast } from "./toast.ts";
import type { HomeAssistant, PhaseTipPayload, ReportFormat, ReportRunSelection } from "./types.ts";

export type ReportLocaleStrings = Readonly<Record<ReportDownloadI18nKey, string>>;

const _FORMAT_META: Readonly<Record<ReportFormat, { ext: string; mimeType: string }>> = {
  markdown: { ext: "md", mimeType: "text/markdown;charset=utf-8" },
  json: { ext: "json", mimeType: "application/json;charset=utf-8" },
};

export function reportI18n(lang: string | null | undefined): ReportLocaleStrings {
  return resolveCardLabels(REPORT_DOWNLOAD_I18N, lang);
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
  // HA `call_service` with `return_response: true` wraps payloads under `.response`.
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
  entry_id?: string;
  growbox?: string;
  name?: string;
  language?: string;
  show_header?: boolean;
}

export type ReportDownloadFormat = ReportFormat | "zip";

const _API_EXPORT_ZIP_BASE = "/api/kraut_control/export_zip";

export class KrautControlReportDownloadCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_SELECT_STYLES,
    KC_ALERT_STYLES,
    css`
      ha-card {
        display: block;
        container-type: inline-size;
        container-name: dl-card;
        position: relative;
        overflow: visible;
        padding: 14px 16px 13px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }

      .dl-controls {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      .dl-select {
        width: 100%;
        min-width: 0;
      }

      .dl-btn-group {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
      }

      .dl-btn {
        flex: 1 1 auto;
        min-width: 0;
        min-height: 40px;
        padding: 6px 12px;
        font-size: var(--kc-font-s);
        white-space: nowrap;
        --mdc-icon-size: 17px;
      }

      .dl-btn-primary {
        flex: 1.28 1 auto;
      }

      .dl-controls.is-busy .dl-btn:disabled,
      .dl-controls.is-busy .kc-select:disabled {
        cursor: wait;
      }

      .dl-btn-spin {
        animation: dl-spin 0.9s linear infinite;
      }

      @keyframes dl-spin {
        to {
          transform: rotate(360deg);
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .dl-btn-spin {
          animation: none;
        }
      }

      .dl-alert-body {
        display: flex;
        align-items: flex-start;
        gap: 7px;
        min-width: 0;
      }

      .dl-alert-body ha-icon {
        --mdc-icon-size: 18px;
        color: var(--error-color, #e53935);
        flex-shrink: 0;
        margin-top: 1px;
      }

      .dl-skel-select {
        height: 40px;
        width: 100%;
        border-radius: var(--kc-radius-m, 10px);
      }

      .dl-skel-btns {
        display: flex;
        gap: 8px;
      }

      .dl-skel-btn {
        height: 40px;
        flex: 1 1 0;
        border-radius: var(--kc-radius-pill);
      }

      .dl-sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
      }

      @container dl-card (min-width: 520px) {
        .dl-controls:not(.has-zip) {
          flex-direction: row;
          align-items: center;
        }

        .dl-controls:not(.has-zip) .dl-select {
          flex: 1 1 240px;
          width: auto;
        }

        .dl-controls:not(.has-zip) .dl-btn-group {
          flex: 0 0 auto;
          width: auto;
        }

        .dl-controls:not(.has-zip) .dl-btn {
          flex: 0 0 auto;
          padding: 6px 14px;
        }
      }

      @container dl-card (min-width: 600px) {
        .dl-controls.has-zip {
          flex-direction: row;
          align-items: center;
        }

        .dl-controls.has-zip .dl-select {
          flex: 1 1 250px;
          width: auto;
        }

        .dl-controls.has-zip .dl-btn-group {
          flex: 0 0 auto;
          width: auto;
        }

        .dl-controls.has-zip .dl-btn {
          flex: 0 0 auto;
          padding: 6px 14px;
        }
      }
    `,
  ];

  static override properties = {
    _config: { state: true },
    _scope: { state: true },
    _busy: { state: true },
    _busyFormat: { state: true },
    _statusText: { state: true },
    _statusKind: { state: true },
    _resolvedEntity: { state: true },
    _resolvedEntryId: { state: true },
    _resolvedName: { state: true },
    _hydrating: { state: true },
    _hydrateNotFound: { state: true },
    _emptyMessage: { state: true },
    _hydrateError: { state: true },
    _langKey: { state: true },
  };

  static getStubConfig(): ReportDownloadCardConfig {
    return { type: "custom:kraut-control-report-download-card" };
  }

  private _hass: HomeAssistant | null = null;
  // Monotonic token to discard stale `_hydrateEntity` responses after unmount or `setConfig`.
  private _hydrateSeq = 0;
  private _hydrateAttemptedKey = "";
  private _hydrateRetryAfterMs = 0;

  declare private _config: ReportDownloadCardConfig;
  declare private _scope: ReportRunSelection;
  declare private _busy: boolean;
  declare private _busyFormat: ReportDownloadFormat | null;
  declare private _statusText: string;
  declare private _statusKind: "" | "is-ok" | "is-error";
  declare private _resolvedEntity: string | null;
  declare private _resolvedEntryId: string | null;
  declare private _resolvedName: string | null;
  declare private _hydrating: boolean;
  declare private _hydrateNotFound: boolean;
  declare private _emptyMessage: string;
  declare private _hydrateError: string;
  declare private _langKey: string;

  constructor() {
    super();
    this._config = {};
    this._scope = "current";
    this._busy = false;
    this._busyFormat = null;
    this._statusText = "";
    this._statusKind = "";
    this._resolvedEntity = null;
    this._resolvedEntryId = null;
    this._resolvedName = null;
    this._hydrating = false;
    this._hydrateNotFound = false;
    this._emptyMessage = "";
    this._hydrateError = "";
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
    this._resolvedEntryId = this._config.entry_id || null;
    this._resolvedName = this._config.name || this._config.growbox || null;
    this._langKey = this._resolvedLang();
    this._hydrateSeq += 1;
    this._hydrating = false;
    this._hydrateNotFound = false;
    this._emptyMessage = "";
    this._hydrateError = "";
    this._statusText = "";
    this._statusKind = "";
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
    // `hass` updates on every HA state tick; gate retries by key and 15s backoff.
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

  getGridOptions(): { columns: string; rows: string } {
    return { columns: "full", rows: "auto" };
  }

  private _resolvedLang(): string {
    return this._config.language || this._hass?.locale?.language || this._hass?.language || "en";
  }

  // Reuse `phase_tip` to auto-discover `status_entity_id` and `entry_id` when no explicit `entity` is configured.
  private async _hydrateEntity(): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function" || this._hydrating) {
      return;
    }
    const seq = ++this._hydrateSeq;
    this._hydrating = true;
    this._hydrateError = "";
    this._hydrateNotFound = false;
    this._emptyMessage = "";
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
        if (!this._resolvedEntryId && res.entry_id) {
          this._resolvedEntryId = res.entry_id;
        }
        if (!this._resolvedName && res.growbox) {
          this._resolvedName = res.growbox;
        }
      } else {
        this._hydrateNotFound = true;
        this._emptyMessage = res?.empty_message || "";
        this._hydrateRetryAfterMs = Date.now() + 15000;
      }
    } catch (err) {
      if (seq !== this._hydrateSeq) return;
      this._hydrateError = extractHaErrorMessage(err);
      this._hydrateRetryAfterMs = Date.now() + 15000;
    } finally {
      if (seq === this._hydrateSeq) {
        this._hydrating = false;
      }
    }
  }

  private _onRetryHydrate(): void {
    this._hydrateRetryAfterMs = 0;
    this._hydrateAttemptedKey = "";
    void this._hydrateEntity();
  }

  private _dismissError(): void {
    this._statusText = "";
    this._statusKind = "";
  }

  private async _handleDownload(format: ReportDownloadFormat): Promise<void> {
    const entityId = this._config.entity || this._resolvedEntity;
    const entryId = this._config.entry_id || this._resolvedEntryId;
    if (this._busy || !this._hass) return;
    if (format === "zip") {
      if (!entryId) return;
    } else if (!entityId) {
      return;
    }
    const t = reportI18n(this._resolvedLang());
    const growboxName = this._config.name || this._resolvedName || "Growbox";
    this._busy = true;
    this._busyFormat = format;
    this._statusText = "";
    this._statusKind = "";
    try {
      const res =
        format === "zip"
          ? await downloadGrowZip(this._hass, {
              url: `${_API_EXPORT_ZIP_BASE}/${encodeURIComponent(entryId as string)}/${encodeURIComponent(this._scope)}`,
              growboxName,
              runSelection: this._scope,
            })
          : await downloadGrowReport(this._hass, {
              entityId: entityId as string,
              growboxName,
              runSelection: this._scope,
              format,
            });
      const doneMsg = t.done.replace("{filename}", res.filename);
      showToast(doneMsg, { host: this, kind: "success" });
    } catch (err) {
      const message = extractHaErrorMessage(err);
      this._statusText = `${t.error} ${message}`;
      this._statusKind = "is-error";
    } finally {
      this._busy = false;
      this._busyFormat = null;
    }
  }

  private _onScopeChange(ev: Event): void {
    const sel = ev.target as HTMLSelectElement | null;
    const val = sel?.value;
    if (val === "current" || val === "latest" || val === "all") {
      this._scope = val;
    }
  }

  private _renderHeader(t: ReportLocaleStrings): TemplateResult | typeof nothing {
    if (this._config.show_header === false) return nothing;
    const growboxName = this._config.name || this._resolvedName;
    return html`
      <div class="kc-card-header">
        <div class="kc-card-title">
          <ha-icon icon="mdi:file-download-outline" aria-hidden="true"></ha-icon>
          <span>${t.title}</span>
        </div>
        ${
          growboxName
            ? html`<div class="kc-card-header-badges">
              <span class="kc-badge">${growboxName}</span>
            </div>`
            : nothing
        }
      </div>
    `;
  }

  private _renderFormatButton(
    format: ReportDownloadFormat,
    icon: string,
    label: string,
    extraClass: string,
    title?: string,
  ): TemplateResult {
    const isThisBusy = this._busy && this._busyFormat === format;
    return html`
      <button
        type="button"
        class="dl-btn ${extraClass}"
        data-report-format=${format}
        title=${title || nothing}
        ?disabled=${this._busy}
        aria-busy=${isThisBusy ? "true" : "false"}
        @click=${() => this._handleDownload(format)}
      >
        <ha-icon
          icon=${isThisBusy ? "mdi:loading" : icon}
          class=${isThisBusy ? "dl-btn-spin" : ""}
          aria-hidden="true"
        ></ha-icon>
        <span>${label}</span>
      </button>
    `;
  }

  protected override render(): TemplateResult {
    const t = reportI18n(this._langKey);
    const hasEntity = Boolean(this._config.entity || this._resolvedEntity);
    const entryId = this._config.entry_id || this._resolvedEntryId;
    const canZip = Boolean(entryId && typeof this._hass?.fetchWithAuth === "function");

    if (!hasEntity) {
      let body: TemplateResult;
      if (this._hydrating) {
        body = html`
          <div class="kc-skeleton" aria-busy="true" aria-label=${t.loading}>
            <div class="kc-skel-box dl-skel-select"></div>
            <div class="dl-skel-btns">
              <div class="kc-skel-box dl-skel-btn"></div>
              <div class="kc-skel-box dl-skel-btn"></div>
              <div class="kc-skel-box dl-skel-btn"></div>
            </div>
          </div>
        `;
      } else if (this._hydrateError) {
        body = html`
          <div class="kc-error-box" role="alert">
            <div class="kc-error-msg">
              <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
              <span>${t.hydrate_error} ${this._hydrateError}</span>
            </div>
            <button type="button" class="kc-retry-btn" @click=${this._onRetryHydrate}>
              <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
              <span>${t.retry}</span>
            </button>
          </div>
        `;
      } else {
        const emptyText = this._hydrateNotFound ? this._emptyMessage || t.empty_growbox : t.waiting;
        body = html`
          <div class="kc-empty-state" role="status">
            <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
            <span>${emptyText}</span>
          </div>
        `;
      }
      return html`<ha-card>${this._renderHeader(t)}${body}</ha-card>`;
    }

    return html`
      <ha-card>
        ${this._renderHeader(t)}
        <div class="dl-controls ${canZip ? "has-zip" : ""} ${this._busy ? "is-busy" : ""}">
          <select
            id="sel-report-scope"
            class="dl-select kc-select"
            aria-label=${t.scope_label}
            ?disabled=${this._busy}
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
            ${this._renderFormatButton(
              "markdown",
              "mdi:language-markdown-outline",
              t.btn_markdown,
              "dl-btn-primary kc-btn-tonal",
            )}
            ${this._renderFormatButton("json", "mdi:code-json", t.btn_json, "kc-btn-secondary")}
            ${
              canZip
                ? this._renderFormatButton(
                    "zip",
                    "mdi:folder-zip-outline",
                    t.btn_zip,
                    "kc-btn-secondary",
                    t.zip_tooltip,
                  )
                : nothing
            }
          </div>
        </div>
        ${
          this._busy
            ? html`<span class="dl-sr-only dl-status" role="status" aria-live="polite"
              >${t.busy}</span
            >`
            : nothing
        }
        ${
          this._statusText && this._statusKind === "is-error"
            ? html`<div class="kc-alert is-error" role="alert">
              <div class="dl-alert-body">
                <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
                <span>${this._statusText}</span>
              </div>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label=${t.dismiss}
                @click=${this._dismissError}
              >
                <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
              </button>
            </div>`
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
    "Authenticated 1-click browser downloads for interim and finished grow reports (Markdown, JSON, ZIP).",
  preview: true,
});
