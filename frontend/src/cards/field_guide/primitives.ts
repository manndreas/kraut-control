/**
 * Shared UI primitives and helpers for the KrautControl Field Guide card.
 */

import { html, nothing, type TemplateResult } from "lit";

export function esc(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Return true when the user prefers reduced motion in the current browser environment. */
export function prefersReducedMotion(): boolean {
  return Boolean(
    typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
  );
}

export interface ExternalLinkOptions {
  leadingIcon?: string | null;
  className?: string;
  tailClass?: string;
  title?: string;
  ariaLabel?: string;
}

/**
 * Wrap-safe external link binding the final word and `mdi:open-in-new` icon
 * together so 2-line wraps on narrow screens never orphan the trailing icon.
 */
export function renderExternalLink(
  href: string,
  label: string,
  options: ExternalLinkOptions = {},
): TemplateResult {
  const trimmed = label.trim();
  const splitIdx = trimmed.lastIndexOf(" ");
  const head = splitIdx > 0 ? `${trimmed.slice(0, splitIdx)} ` : "";
  const tail = splitIdx > 0 ? trimmed.slice(splitIdx + 1) : trimmed;
  const cls = options.className ? `fg-ext-link ${options.className}` : "fg-ext-link";
  const tailCls = options.tailClass ? `fg-link-tail ${options.tailClass}` : "fg-link-tail";
  return html`
    <a
      class=${cls}
      href=${href}
      target="_blank"
      rel="noopener noreferrer"
      title=${options.title || nothing}
      aria-label=${options.ariaLabel || nothing}
    >
      ${
        options.leadingIcon
          ? html`<ha-icon class="fg-link-icon" icon=${options.leadingIcon} aria-hidden="true"></ha-icon>`
          : nothing
      }${head}<span class=${tailCls}>${tail}<ha-icon
        class="fg-ext-icon"
        icon="mdi:open-in-new"
        aria-hidden="true"
      ></ha-icon></span>
    </a>
  `;
}

export interface SearchBoxOptions {
  id: string;
  value: string;
  placeholder: string;
  clearLabel: string;
  onInput: (value: string) => void;
  onClear: () => void;
  countText?: string;
  rowClass?: string;
  inputClass?: string;
  inputDataAttr?: "diag";
  clearDataAttr?: "search" | "where" | "diag";
  countDataAttr?: "search" | "where";
}

/** Render the unified Field Guide search box with magnifier icon, clear button, and optional count pill. */
export function renderSearchBox(opts: SearchBoxOptions): TemplateResult {
  const hasValue = opts.value.length > 0;
  const rowCls = opts.rowClass ? `fg-search-row ${opts.rowClass}` : "fg-search-row";
  const inputCls = [
    "kc-input",
    "fg-search-input",
    opts.inputClass || "",
    hasValue ? "has-clear" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return html`
    <div class=${rowCls}>
      <div class="fg-search-wrap">
        <ha-icon class="fg-search-icon" icon="mdi:magnify" aria-hidden="true"></ha-icon>
        <input
          id=${opts.id}
          type="search"
          class=${inputCls}
          ?data-diag-search=${opts.inputDataAttr === "diag"}
          placeholder=${opts.placeholder}
          aria-label=${opts.placeholder}
          .value=${opts.value}
          @input=${(ev: Event) => {
            const input = ev.target as HTMLInputElement | null;
            if (input) opts.onInput(input.value);
          }}
        />
        ${
          hasValue
            ? html`
              <button
                type="button"
                class="fg-search-clear"
                ?data-search-clear=${opts.clearDataAttr === "search"}
                ?data-where-clear=${opts.clearDataAttr === "where"}
                ?data-diag-search-clear=${opts.clearDataAttr === "diag"}
                aria-label=${opts.clearLabel}
                title=${opts.clearLabel}
                @click=${() => opts.onClear()}
              >
                <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
              </button>
            `
            : nothing
        }
      </div>
      ${
        opts.countText
          ? html`
            <span
              class="fg-search-count"
              ?data-search-count=${opts.countDataAttr === "search"}
              ?data-where-count=${opts.countDataAttr === "where"}
              aria-live="polite"
            >
              ${opts.countText}
            </span>
          `
          : nothing
      }
    </div>
  `;
}

export type LiveChipTone = "is-ok" | "is-warn" | "is-danger" | "is-soft";

export function normalizeLiveTone(cls: string): LiveChipTone {
  if (cls === "badge-ok" || cls === "is-ok") return "is-ok";
  if (cls === "badge-warn" || cls === "is-warn") return "is-warn";
  if (cls === "badge-danger" || cls === "is-danger") return "is-danger";
  return "is-soft";
}

export interface LiveChipOptions {
  label?: string;
  value: string;
  badgeCls: string;
  title?: string;
  entityId?: string | null;
  openDetailsLabel: string;
  onOpenEntity?: (entityId: string) => void;
  okIcon?: string;
  compact?: boolean;
  className?: string;
}

/** Render a unified live telemetry chip (clickable HA more-info button or read-only pill). */
export function renderLiveChip(opts: LiveChipOptions): TemplateResult {
  const tone = normalizeLiveTone(opts.badgeCls);
  const indicator =
    tone === "is-danger"
      ? html`<ha-icon class="fg-live-status-icon" icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>`
      : tone === "is-warn"
        ? html`<ha-icon class="fg-live-status-icon" icon="mdi:alert-outline" aria-hidden="true"></ha-icon>`
        : tone === "is-ok" && opts.okIcon
          ? html`<ha-icon class="fg-live-status-icon" icon=${opts.okIcon} aria-hidden="true"></ha-icon>`
          : html`<span class="fg-live-dot" aria-hidden="true"></span>`;

  const classes = [
    "fg-live-chip",
    opts.compact ? "fg-live-chip-compact" : "",
    opts.className || "",
    tone,
    opts.badgeCls.startsWith("badge-") ? opts.badgeCls : "",
  ]
    .filter(Boolean)
    .join(" ");

  const content = opts.label
    ? html`
        ${indicator}
        <span class="fg-live-label">${opts.label}</span>
        <span class="fg-live-val">${opts.value}</span>
      `
    : html`
        ${indicator}
        <span>${opts.value}</span>
      `;

  const entityId = opts.entityId || null;
  if (entityId && opts.onOpenEntity) {
    const tooltip = opts.title ? `${opts.title} · ${opts.openDetailsLabel}` : opts.openDetailsLabel;
    return html`
      <button
        type="button"
        class="${classes} is-clickable"
        data-entity-id=${entityId}
        data-tone=${tone}
        title=${tooltip}
        @click=${() => opts.onOpenEntity?.(entityId)}
      >
        ${content}
        <ha-icon class="fg-live-ext" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
      </button>
    `;
  }

  return html`
    <span class=${classes} data-tone=${tone} title=${opts.title || nothing}>
      ${content}
    </span>
  `;
}

export interface ChartLegendItem {
  color: string;
  label: string;
  dot?: boolean;
  dashed?: boolean;
  ring?: boolean;
  outline?: boolean;
}

/** Render a unified HTML legend bar for inline SVG charts (all labels escaped via `esc()`). */
export function renderChartLegendHtml(items: readonly ChartLegendItem[]): string {
  if (items.length === 0) return "";
  const body = items
    .map((item) => {
      const swatchCls = item.ring
        ? "chart-swatch chart-swatch-ring"
        : item.outline
          ? "chart-swatch chart-swatch-outline"
          : item.dashed
            ? "chart-swatch chart-swatch-dashed"
            : item.dot
              ? "chart-swatch chart-swatch-dot"
              : "chart-swatch";
      return `<span class="chart-legend-item"><span class="${swatchCls}" style="--swatch: ${item.color};"></span>${esc(item.label)}</span>`;
    })
    .join("");
  return `<div class="chart-legend">${body}</div>`;
}
