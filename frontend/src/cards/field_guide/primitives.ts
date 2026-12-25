/**
 * Shared UI primitives and helpers for the KrautControl Field Guide card.
 */

import { html, nothing, type TemplateResult } from "lit";
import { escapeHtml } from "../../markdown.ts";

/** Clamp `val` into `[lo, hi]`. */
export function clamp(val: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, val));
}

export interface TentIdentity {
  entry_id?: string | null;
  name?: string | null;
  growbox?: string | null;
}

/**
 * Match a tent-scoped entry/report against a target tent (`entry_id` first when
 * both carry an ID, falling back to case-insensitive name/growbox equality).
 */
export function matchesTent(candidate: TentIdentity, target: TentIdentity | null): boolean {
  if (!target) return false;
  const candId = candidate.entry_id?.trim();
  const targetId = target.entry_id?.trim();
  if (candId && targetId) return candId === targetId;
  const targetName = String(target.name ?? target.growbox ?? "")
    .trim()
    .toLowerCase();
  if (!targetName) return false;
  return (
    String(candidate.name ?? candidate.growbox ?? "")
      .trim()
      .toLowerCase() === targetName
  );
}

/**
 * Find the best matching tent item from `candidates` for `target`:
 * exact `entry_id` match first, then case-insensitive name/growbox fallback
 * (preferring items without a conflicting `entry_id`).
 */
export function findMatchingTent<T extends TentIdentity>(
  candidates: readonly T[],
  target: TentIdentity | null,
): T | undefined {
  if (!target) return undefined;
  const targetId = target.entry_id?.trim();
  if (targetId) {
    const byId = candidates.find((c) => c.entry_id?.trim() === targetId);
    if (byId) return byId;
  }
  const targetName = String(target.name ?? target.growbox ?? "")
    .trim()
    .toLowerCase();
  if (!targetName) return undefined;
  const nameMatches = (c: T): boolean =>
    String(c.name ?? c.growbox ?? "")
      .trim()
      .toLowerCase() === targetName;
  return (
    candidates.find((c) => !c.entry_id?.trim() && nameMatches(c)) ?? candidates.find(nameMatches)
  );
}

/** Render a dashed dual-ring live-telemetry SVG marker with tooltip `<title>`. */
export function svgLiveRing(cx: number, cy: number, r: number, title: string): string {
  const x = cx.toFixed(1);
  const y = cy.toFixed(1);
  return `
      <g>
        <title>${escapeHtml(title)}</title>
        <circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="3.6" />
        <circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.9" stroke-dasharray="2 1.5" />
      </g>
    `;
}

/** Render an opaque card-background pill `<rect>` + centered `<text>` SVG value tag. */
export function svgValueTag(opts: {
  x: number;
  y: number;
  width: number;
  height: number;
  textY: number;
  label: string;
  rx?: number;
  fontSize?: number;
  fillOpacity?: number;
  stroke?: boolean;
}): string {
  const rx = opts.rx ?? 3.5;
  const fontSize = opts.fontSize ?? 10;
  const fillOpacity = opts.fillOpacity ?? 0.93;
  const strokeAttr = opts.stroke
    ? ' stroke="var(--divider-color, rgba(127,127,127,0.4))" stroke-width="0.9"'
    : "";
  return `
    <rect x="${opts.x.toFixed(1)}" y="${opts.y.toFixed(1)}" width="${opts.width.toFixed(1)}" height="${opts.height}" rx="${rx}" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="${fillOpacity}"${strokeAttr} />
    <text x="${(opts.x + opts.width / 2).toFixed(1)}" y="${opts.textY.toFixed(1)}" text-anchor="middle" font-size="${fontSize}" font-weight="700" fill="var(--primary-text-color, #222)">${escapeHtml(opts.label)}</text>
  `;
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
  lang?: string;
  externalSuffix?: string;
}

/**
 * Wrap-safe external link binding the final word and `mdi:open-in-new` icon
 * together so 2-line wraps on narrow screens never orphan the trailing icon.
 * Appends localized `external_link_suffix` to `aria-label` so assistive tech
 * clearly distinguishes external browser links from HA `more-info` dialogs.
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
  const baseAria = (options.ariaLabel || trimmed).trim();
  const suffix = options.externalSuffix?.trim() ?? "";
  const fullAriaLabel =
    suffix && !baseAria.toLowerCase().includes(suffix.toLowerCase())
      ? `${baseAria} (${suffix})`
      : baseAria;
  return html`
    <a
      class=${cls}
      href=${href}
      target="_blank"
      rel="noopener noreferrer"
      title=${options.title || nothing}
      aria-label=${fullAriaLabel || nothing}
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

/**
 * Extract the leading 2-digit Handbook chapter number (`"00"`..`"12"`) from a
 * chapter filename or URL path, or `null` when absent.
 */
export function extractHandbookChapterNum(fileOrUrl: string | null | undefined): string | null {
  if (!fileOrUrl) return null;
  const match = /(?:^|\/)(\d{2})-[^/]+(?:\.md)?(?:[#?].*)?$/i.exec(fileOrUrl.trim());
  return match ? match[1] : null;
}

/**
 * Wrap-safe internal link button that switches to the in-app Field Guide
 * Handbook tab and scrolls to `chapterNum`.
 */
export function renderInternalChapterLink(
  chapterNum: string,
  label: string,
  onOpenChapter: (chapterNum: string) => void,
  options: ExternalLinkOptions = {},
): TemplateResult {
  const trimmed = label.trim();
  const splitIdx = trimmed.lastIndexOf(" ");
  const head = splitIdx > 0 ? `${trimmed.slice(0, splitIdx)} ` : "";
  const tail = splitIdx > 0 ? trimmed.slice(splitIdx + 1) : trimmed;
  const cls = options.className
    ? `fg-ext-link fg-internal-link ${options.className}`
    : "fg-ext-link fg-internal-link";
  const tailCls = options.tailClass ? `fg-link-tail ${options.tailClass}` : "fg-link-tail";
  return html`
    <button
      type="button"
      class=${cls}
      data-open-chapter=${chapterNum}
      title=${options.title || nothing}
      aria-label=${options.ariaLabel || nothing}
      @click=${() => onOpenChapter(chapterNum)}
    >
      ${
        options.leadingIcon
          ? html`<ha-icon class="fg-link-icon" icon=${options.leadingIcon} aria-hidden="true"></ha-icon>`
          : nothing
      }${head}<span class=${tailCls}>${tail}<ha-icon
        class="fg-ext-icon"
        icon="mdi:chevron-right"
        aria-hidden="true"
      ></ha-icon></span>
    </button>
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

function normalizeLiveTone(cls: string): LiveChipTone {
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

/** Render a unified HTML legend bar for inline SVG charts (all labels escaped via `escapeHtml()`). */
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
      return `<span class="chart-legend-item"><span class="${swatchCls}" style="--swatch: ${item.color};"></span>${escapeHtml(item.label)}</span>`;
    })
    .join("");
  return `<div class="chart-legend">${body}</div>`;
}
