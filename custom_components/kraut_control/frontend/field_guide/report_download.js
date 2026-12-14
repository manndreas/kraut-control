/**
 * Authenticated 1-click Grow Report browser downloads via Home Assistant's
 * existing WebSocket session (`kraut_control.export_run_data` with
 * `return_response: true`), plus the compact `custom:kraut-control-report-download-card`
 * rendered in the Growbox Run Telemetry section.
 */

const _VERSION_QUERY =
  typeof import.meta !== "undefined" && import.meta.url
    ? new URL(import.meta.url).search
    : "";

const [{ esc }] = await Promise.all([import(`./live.js${_VERSION_QUERY}`)]);

const _REPORT_I18N = {
  en: {
    title: "Download Grow Report",
    scope_label: "Run scope",
    scope_current: "Current run (interim)",
    scope_latest: "Latest finished run",
    scope_all: "All runs (archive + current)",
    btn_markdown: "Markdown",
    btn_json: "JSON",
    btn_csv: "CSV",
    busy: "Preparing report…",
    done: "Downloaded {filename}",
    error: "Download failed:",
  },
  de: {
    title: "Grow-Bericht herunterladen",
    scope_label: "Zeitraum",
    scope_current: "Aktueller Durchgang (Zwischenbericht)",
    scope_latest: "Letzter abgeschlossener Durchgang",
    scope_all: "Alle Durchgänge (Archiv + aktuell)",
    btn_markdown: "Markdown",
    btn_json: "JSON",
    btn_csv: "CSV",
    busy: "Bericht wird erstellt…",
    done: "Heruntergeladen: {filename}",
    error: "Download fehlgeschlagen:",
  },
};

const _FORMAT_META = {
  markdown: { ext: "md", mimeType: "text/markdown;charset=utf-8" },
  json: { ext: "json", mimeType: "application/json;charset=utf-8" },
  csv: { ext: "csv", mimeType: "text/csv;charset=utf-8" },
};

export function reportI18n(lang) {
  const base = String(lang || "en")
    .trim()
    .toLowerCase()
    .replace("_", "-")
    .split("-")[0];
  return _REPORT_I18N[base] || _REPORT_I18N.en;
}

function _slugify(value) {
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
  growboxName,
  runSelection = "current",
  format = "markdown",
  now = new Date(),
) {
  const meta = _FORMAT_META[format] || _FORMAT_META.markdown;
  const dateStr = now.toISOString().slice(0, 10);
  const boxSlug = _slugify(growboxName);
  const selSlug = _slugify(runSelection);
  return `kraut-control-${boxSlug}-${selSlug}-${dateStr}.${meta.ext}`;
}

export function serializeExportResponse(rawResp, format = "markdown") {
  const data = rawResp?.response || rawResp || {};
  const meta = _FORMAT_META[format] || _FORMAT_META.markdown;
  let content = "";
  if (format === "markdown") {
    content = String(data.content ?? data.markdown ?? "");
  } else if (format === "csv") {
    content = String(data.content ?? data.csv ?? "");
  } else {
    content = `${JSON.stringify(data, null, 2)}\n`;
  }
  return { content, mimeType: meta.mimeType, ext: meta.ext };
}

export function triggerBrowserDownload({ content, mimeType, filename }) {
  if (
    typeof Blob === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof document === "undefined"
  ) {
    throw new Error("Browser download API unavailable");
  }
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.rel = "noopener";
    link.style.display = "none";
    document.body?.appendChild?.(link);
    link.click();
    link.remove?.();
  } finally {
    if (typeof setTimeout === "function") {
      setTimeout(() => URL.revokeObjectURL?.(objectUrl), 1000);
    } else {
      URL.revokeObjectURL?.(objectUrl);
    }
  }
}

export async function downloadGrowReport(
  hass,
  {
    entityId,
    growboxName = "Growbox",
    runSelection = "current",
    format = "markdown",
  },
) {
  if (!hass || typeof hass.callWS !== "function") {
    throw new Error("Home Assistant WebSocket connection unavailable");
  }
  if (!entityId) {
    throw new Error("Missing growbox status entity");
  }
  const safeFormat = _FORMAT_META[format] ? format : "markdown";
  const safeSelection = ["current", "latest", "all"].includes(runSelection)
    ? runSelection
    : "current";

  const resp = await hass.callWS({
    type: "call_service",
    domain: "kraut_control",
    service: "export_run_data",
    target: { entity_id: entityId },
    service_data: {
      run_selection: safeSelection,
      format: safeFormat,
      include_statistics: true,
      include_timelapse: true,
      save_to_file: false,
    },
    return_response: true,
  });
  const serialized = serializeExportResponse(resp, safeFormat);
  const filename = buildReportFilename(growboxName, safeSelection, safeFormat);
  triggerBrowserDownload({
    content: serialized.content,
    mimeType: serialized.mimeType,
    filename,
  });
  return { filename, bytes: serialized.content.length };
}

const _CARD_STYLES = `
:host {
  display: block;
}
ha-card {
  padding: 12px 14px;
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
  font-size: 0.92rem;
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
  flex: 1 1 180px;
  min-height: 36px;
  padding: 6px 10px;
  border-radius: 10px;
  border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
  background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
  color: var(--primary-text-color);
  font-size: 0.82rem;
  font-weight: 500;
}
.dl-btn-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.dl-btn {
  border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
  background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
  color: var(--primary-text-color);
  border-radius: 999px;
  padding: 6px 12px;
  min-height: 36px;
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
}
.dl-btn:hover:not(:disabled) {
  border-color: var(--primary-color, #03a9f4);
  color: var(--primary-color, #03a9f4);
}
.dl-btn:disabled {
  opacity: 0.55;
  cursor: wait;
}
.dl-btn:focus-visible, .dl-select:focus-visible {
  outline: 2px solid var(--primary-color, #03a9f4);
  outline-offset: 2px;
}
.dl-status {
  margin-top: 8px;
  font-size: 0.78rem;
  color: var(--secondary-text-color);
}
.dl-status.is-error {
  color: var(--error-color, #d9534f);
}
.dl-status.is-ok {
  color: var(--success-color, #2e7d32);
}
`;

const _BaseElement = typeof HTMLElement !== "undefined" ? HTMLElement : class {};

export class KrautControlReportDownloadCard extends _BaseElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._hass = null;
    this._scope = "current";
    this._busy = false;
    this._statusText = "";
    this._statusKind = "";
    this._initShell();
    this._bindEvents();
  }

  _initShell() {
    if (!this.shadowRoot) return;
    this.shadowRoot.innerHTML = `<style>${_CARD_STYLES}</style><div id="root"></div>`;
    this._root = this.shadowRoot.getElementById("root");
  }

  setConfig(config) {
    this._config = config || {};
    this._render();
  }

  set hass(hass) {
    const prevLang = this._resolvedLang();
    this._hass = hass;
    if (this._resolvedLang() !== prevLang) {
      this._render();
    }
  }

  getCardSize() {
    return 2;
  }

  getGridOptions() {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  _resolvedLang() {
    return (
      this._hass?.locale?.language ||
      this._hass?.language ||
      this._config.language ||
      "en"
    );
  }

  async _handleDownload(format) {
    if (this._busy || !this._hass || !this._config.entity) return;
    const t = reportI18n(this._resolvedLang());
    this._busy = true;
    this._statusText = t.busy;
    this._statusKind = "";
    this._render();
    try {
      const res = await downloadGrowReport(this._hass, {
        entityId: this._config.entity,
        growboxName: this._config.name || "Growbox",
        runSelection: this._scope,
        format,
      });
      this._statusText = t.done.replace("{filename}", res.filename);
      this._statusKind = "is-ok";
    } catch (err) {
      this._statusText = `${t.error} ${err?.message || String(err)}`;
      this._statusKind = "is-error";
    } finally {
      this._busy = false;
      this._render();
    }
  }

  _bindEvents() {
    if (!this.shadowRoot) return;
    this.shadowRoot.addEventListener("change", (ev) => {
      if (ev.target?.id === "sel-report-scope") {
        this._scope = ev.target.value;
      }
    });
    this.shadowRoot.addEventListener("click", (ev) => {
      const btn = ev.target?.closest?.("[data-report-format]");
      if (!btn) return;
      const fmt = btn.getAttribute("data-report-format");
      if (fmt) {
        this._handleDownload(fmt);
      }
    });
  }

  _render() {
    if (!this._root) return;
    const t = reportI18n(this._resolvedLang());
    const disabled = this._busy ? "disabled" : "";
    this._root.innerHTML = `
      <ha-card>
        <div class="dl-head">
          <div class="dl-title">⬇ ${esc(t.title)}</div>
        </div>
        <div class="dl-controls">
          <select id="sel-report-scope" class="dl-select" aria-label="${esc(t.scope_label)}" ${disabled}>
            <option value="current" ${this._scope === "current" ? "selected" : ""}>${esc(t.scope_current)}</option>
            <option value="latest" ${this._scope === "latest" ? "selected" : ""}>${esc(t.scope_latest)}</option>
            <option value="all" ${this._scope === "all" ? "selected" : ""}>${esc(t.scope_all)}</option>
          </select>
          <div class="dl-btn-group">
            <button type="button" class="dl-btn" data-report-format="markdown" ${disabled}>⬇ ${esc(t.btn_markdown)}</button>
            <button type="button" class="dl-btn" data-report-format="json" ${disabled}>⬇ ${esc(t.btn_json)}</button>
            <button type="button" class="dl-btn" data-report-format="csv" ${disabled}>⬇ ${esc(t.btn_csv)}</button>
          </div>
        </div>
        ${this._statusText ? `<div class="dl-status ${this._statusKind}" role="status">${esc(this._statusText)}</div>` : ""}
      </ha-card>
    `;
  }
}

if (
  typeof customElements !== "undefined" &&
  typeof HTMLElement !== "undefined" &&
  !customElements.get("kraut-control-report-download-card")
) {
  customElements.define(
    "kraut-control-report-download-card",
    KrautControlReportDownloadCard,
  );
}
