/**
 * Shared UI primitives and helpers for the KrautControl Field Guide card.
 */

import { html, nothing, type SVGTemplateResult, svg, type TemplateResult } from "lit";
import { isSafeHttpUrl } from "../../markdown.ts";

// Forbid ASCII/C1 control chars (incl. NUL, TAB, CR, LF) and non-space Unicode whitespace
// before trimming so raw unsafe hrefs never slip into rendered `<a href>` attributes.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly forbid ASCII/C1 control chars including NUL in hrefs
const UNSAFE_HREF_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]|[^\S ]/;
// Root-relative path only: single leading `/` not followed by `/` or `\` (blocks protocol-relative URLs).
const SAFE_RELATIVE_HREF_RE = /^\/(?:[^/\\\s<>"'`][^\s\\<>"'`]*)?$/;

const SAFE_HEX_COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const SAFE_FUNC_COLOR_RE = /^(?:rgba?|hsla?)\([0-9.,%/ +-]+\)$/i;
const SAFE_NAMED_COLOR_RE = /^[a-z]{3,20}$/i;
const SAFE_CSS_VAR_NAME_RE = /^--[a-z0-9-]+$/i;
const DEFAULT_SWATCH_COLOR = "var(--secondary-text-color, #888)";

const SAFE_BADGE_CLASS_RE = /^badge-[a-z0-9-]+$/i;

function _normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

function _formatSvgCoord(value: number): string {
  const fixed = value.toFixed(1);
  return fixed === "-0.0" ? "0.0" : fixed;
}

function _cleanNonEmpty(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _joinClasses(...parts: ReadonlyArray<string | false | null | undefined>): string {
  const out: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    const trimmed = part.trim();
    if (trimmed) out.push(trimmed);
  }
  return out.join(" ");
}

function _normalizeMatchText(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function _splitLinkLabel(label: string): { trimmed: string; head: string; tail: string } {
  const trimmed = _cleanNonEmpty(label);
  // Split only on ASCII space so intentional NBSP sequences like German `Kap.\u00a003` stay glued.
  const splitIdx = trimmed.lastIndexOf(" ");
  return {
    trimmed,
    head: splitIdx > 0 ? `${trimmed.slice(0, splitIdx)} ` : "",
    tail: splitIdx > 0 ? trimmed.slice(splitIdx + 1) : trimmed,
  };
}

/**
 * Resolve an `aria-label` that preserves the visible text (WCAG 2.5.3 Label in Name),
 * avoids redundant `aria-label` identical to the visible label, and appends an optional
 * non-duplicate external-link suffix.
 */
function _resolveAccessibleLabel(
  visibleLabel: string,
  ariaLabel?: string,
  externalSuffix?: string,
): string | typeof nothing {
  const visible = _cleanNonEmpty(visibleLabel);
  const custom = _cleanNonEmpty(ariaLabel);
  const suffix = _cleanNonEmpty(externalSuffix);

  let base: string;
  if (custom) {
    base =
      visible && !_normalizeMatchText(custom).includes(_normalizeMatchText(visible))
        ? `${visible} — ${custom}`
        : custom;
  } else {
    base = visible;
  }

  if (!base) {
    return suffix || nothing;
  }

  const withSuffix =
    suffix && !_normalizeMatchText(base).includes(_normalizeMatchText(suffix))
      ? `${base} (${suffix})`
      : base;

  return visible && _normalizeMatchText(withSuffix) === _normalizeMatchText(visible)
    ? nothing
    : withSuffix;
}

/**
 * Validate and trim a link href fail-closed: allow only safe `http:`/`https:` URLs
 * or safe root-relative `/` paths (blocking `javascript:`, `data:`, `vbscript:`,
 * protocol-relative `//`, backslashes, and control characters).
 */
export function sanitizeSafeHref(href: string | null | undefined): string | null {
  if (typeof href !== "string" || UNSAFE_HREF_CHAR_RE.test(href)) {
    return null;
  }
  const trimmed = href.trim();
  if (!trimmed) return null;
  if (isSafeHttpUrl(trimmed)) return trimmed;
  return SAFE_RELATIVE_HREF_RE.test(trimmed) ? trimmed : null;
}

/**
 * Clamp `val` into `[min(lo, hi), max(lo, hi)]`.
 * Guards non-finite inputs (`NaN`, `±Infinity`), inverted bounds (`lo > hi`),
 * and normalizes `-0` to `0`. Always returns a finite number.
 */
export function clamp(val: number, lo: number, hi: number): number {
  const loFinite = Number.isFinite(lo);
  const hiFinite = Number.isFinite(hi);
  if (loFinite && hiFinite) {
    const min = Math.min(lo, hi);
    const max = Math.max(lo, hi);
    if (!Number.isFinite(val)) {
      return _normalizeZero(val === Number.POSITIVE_INFINITY ? max : min);
    }
    if (val <= min) return _normalizeZero(min);
    if (val >= max) return _normalizeZero(max);
    return _normalizeZero(val);
  }
  if (!loFinite && !hiFinite) {
    return Number.isFinite(val) ? _normalizeZero(val) : 0;
  }
  const bound = loFinite ? lo : hi;
  if (!Number.isFinite(val)) {
    return _normalizeZero(bound);
  }
  const other = loFinite ? hi : lo;
  if (other === Number.POSITIVE_INFINITY) {
    return _normalizeZero(Math.max(bound, val));
  }
  if (other === Number.NEGATIVE_INFINITY) {
    return _normalizeZero(Math.min(bound, val));
  }
  return _normalizeZero(bound);
}

export interface TentIdentity {
  entry_id?: string | null;
  status_entity_id?: string | null;
  entities?: { readonly status?: string | null } | null;
  name?: string | null;
  growbox?: string | null;
}

function _normalizedEntryId(identity: TentIdentity): string {
  return _cleanNonEmpty(identity.entry_id);
}

function _normalizedStatusEntityId(identity: TentIdentity): string {
  const raw =
    _cleanNonEmpty(identity.status_entity_id) || _cleanNonEmpty(identity.entities?.status);
  return raw.toLowerCase();
}

function _normalizedTentName(identity: TentIdentity): string {
  const raw = _cleanNonEmpty(identity.name) || _cleanNonEmpty(identity.growbox);
  return raw.toLowerCase();
}

/**
 * Match a tent-scoped entry/report against a target tent in priority order:
 * `entry_id` first when both carry one, then `status_entity_id` (or `entities.status`),
 * falling back to non-empty case-insensitive `name`/`growbox` equality.
 */
export function matchesTent(
  candidate: TentIdentity | null | undefined,
  target: TentIdentity | null | undefined,
): boolean {
  if (!candidate || !target) return false;
  const candId = _normalizedEntryId(candidate);
  const targetId = _normalizedEntryId(target);
  if (candId && targetId) return candId === targetId;

  const candStatus = _normalizedStatusEntityId(candidate);
  const targetStatus = _normalizedStatusEntityId(target);
  if (candStatus && targetStatus) return candStatus === targetStatus;

  const targetName = _normalizedTentName(target);
  const candName = _normalizedTentName(candidate);
  if (!targetName || !candName) return false;
  return candName === targetName;
}

/**
 * Find the best matching tent item from `candidates` for `target`:
 * exact `entry_id` first, then `status_entity_id` (or `entities.status`),
 * then case-insensitive `name`/`growbox` fallback (excluding conflicting IDs
 * and preferring items without IDs when `target` has none).
 */
export function findMatchingTent<T extends TentIdentity>(
  candidates: readonly T[],
  target: TentIdentity | null | undefined,
): T | undefined {
  if (!target || !Array.isArray(candidates) || candidates.length === 0) return undefined;

  const targetId = _normalizedEntryId(target);
  if (targetId) {
    const byId = candidates.find((c) => Boolean(c) && _normalizedEntryId(c) === targetId);
    if (byId) return byId;
  }

  const hasConflictingId = (c: T): boolean => Boolean(targetId && _normalizedEntryId(c));

  const targetStatus = _normalizedStatusEntityId(target);
  if (targetStatus) {
    const byStatus = candidates.find(
      (c) => Boolean(c) && !hasConflictingId(c) && _normalizedStatusEntityId(c) === targetStatus,
    );
    if (byStatus) return byStatus;
  }

  const hasConflictingStatus = (c: T): boolean =>
    Boolean(targetStatus && _normalizedStatusEntityId(c));

  const targetName = _normalizedTentName(target);
  if (!targetName) return undefined;

  const isEligibleNameMatch = (c: T): boolean =>
    Boolean(c) &&
    !hasConflictingId(c) &&
    !hasConflictingStatus(c) &&
    _normalizedTentName(c) === targetName;

  return (
    candidates.find(
      (c) => isEligibleNameMatch(c) && !_normalizedEntryId(c) && !_normalizedStatusEntityId(c),
    ) ?? candidates.find(isEligibleNameMatch)
  );
}

/** Render a dashed dual-ring live-telemetry SVG marker with optional tooltip `<title>`. */
export function svgLiveRing(
  cx: number,
  cy: number,
  r: number,
  title: string,
): SVGTemplateResult | typeof nothing {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r <= 0) {
    return nothing;
  }
  const x = _formatSvgCoord(cx);
  const y = _formatSvgCoord(cy);
  const cleanTitle = _cleanNonEmpty(title);
  return svg`
    <g>
      ${cleanTitle ? svg`<title>${cleanTitle}</title>` : nothing}
      <circle
        cx=${x}
        cy=${y}
        r=${r}
        fill="none"
        stroke="var(--ha-card-background, var(--card-background-color, #fff))"
        stroke-width="3.6"
      />
      <circle
        cx=${x}
        cy=${y}
        r=${r}
        fill="none"
        stroke="var(--primary-text-color, #222)"
        stroke-width="1.9"
        stroke-dasharray="2 1.5"
      />
    </g>
  `;
}

export interface SvgValueTagOptions {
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
}

/** Render an opaque card-background pill `<rect>` + centered `<text>` SVG value tag. */
export function svgValueTag(opts: SvgValueTagOptions): SVGTemplateResult | typeof nothing {
  if (
    !Number.isFinite(opts.x) ||
    !Number.isFinite(opts.y) ||
    !Number.isFinite(opts.width) ||
    !Number.isFinite(opts.height) ||
    !Number.isFinite(opts.textY) ||
    opts.width <= 0 ||
    opts.height <= 0
  ) {
    return nothing;
  }
  const textX = opts.x + opts.width / 2;
  if (!Number.isFinite(textX)) {
    return nothing;
  }
  const maxRx = Math.min(opts.width, opts.height) / 2;
  const rawRx = typeof opts.rx === "number" && Number.isFinite(opts.rx) ? opts.rx : 3.5;
  const rx = clamp(rawRx, 0, maxRx);
  const fontSize =
    typeof opts.fontSize === "number" && Number.isFinite(opts.fontSize) && opts.fontSize > 0
      ? opts.fontSize
      : 10;
  const rawOpacity =
    typeof opts.fillOpacity === "number" && Number.isFinite(opts.fillOpacity)
      ? opts.fillOpacity
      : 0.93;
  const fillOpacity = clamp(rawOpacity, 0, 1);
  return svg`
    <rect
      x=${_formatSvgCoord(opts.x)}
      y=${_formatSvgCoord(opts.y)}
      width=${_formatSvgCoord(opts.width)}
      height=${opts.height}
      rx=${rx}
      fill="var(--ha-card-background, var(--card-background-color, #fff))"
      fill-opacity=${fillOpacity}
      stroke=${opts.stroke ? "var(--divider-color, rgba(127,127,127,0.4))" : nothing}
      stroke-width=${opts.stroke ? "0.9" : nothing}
    />
    <text
      x=${_formatSvgCoord(textX)}
      y=${_formatSvgCoord(opts.textY)}
      text-anchor="middle"
      font-size=${fontSize}
      font-weight="700"
      fill="var(--primary-text-color, #222)"
    >${opts.label}</text>
  `;
}

/** Return true when the user prefers reduced motion in the current browser environment. */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)")?.matches === true;
  } catch {
    return false;
  }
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
 * Fails closed to `nothing` for unsafe URLs, enforces `rel="noopener noreferrer"`,
 * and preserves the visible label in `aria-label` (WCAG 2.5.3).
 */
export function renderExternalLink(
  href: string,
  label: string,
  options: ExternalLinkOptions = {},
): TemplateResult | typeof nothing {
  const safeHref = sanitizeSafeHref(href);
  if (!safeHref) return nothing;

  const { trimmed, head, tail } = _splitLinkLabel(label);
  const cls = _joinClasses("fg-ext-link", options.className);
  const tailCls = _joinClasses("fg-link-tail", options.tailClass);
  const leadingIcon = _cleanNonEmpty(options.leadingIcon);
  const titleAttr = _cleanNonEmpty(options.title) || nothing;
  const langAttr = _cleanNonEmpty(options.lang) || nothing;
  const fullAriaLabel = _resolveAccessibleLabel(trimmed, options.ariaLabel, options.externalSuffix);

  return html`
    <a
      class=${cls}
      href=${safeHref}
      target="_blank"
      rel="noopener noreferrer"
      lang=${langAttr}
      title=${titleAttr}
      aria-label=${fullAriaLabel}
    >
      ${
        leadingIcon
          ? html`<ha-icon class="fg-link-icon" icon=${leadingIcon} aria-hidden="true"></ha-icon>`
          : nothing
      }<span>${head}<span class=${tailCls}><span>${tail}</span><ha-icon
        class="kc-ext-link-icon"
        icon="mdi:open-in-new"
        aria-hidden="true"
      ></ha-icon></span></span>
    </a>
  `;
}

/**
 * Extract the leading 2-digit Handbook chapter number (`"00"`..`"12"`) from a
 * chapter filename or URL path, or `null` when absent.
 */
export function extractHandbookChapterNum(fileOrUrl: string | null | undefined): string | null {
  if (typeof fileOrUrl !== "string") return null;
  const trimmed = fileOrUrl.trim();
  if (!trimmed) return null;
  // Strip query/fragment first so `/04-foo` inside `?next=` or `#hash` never spoofs a chapter path.
  const pathPart = trimmed.split(/[?#]/, 1)[0].replace(/\/+$/, "");
  const lastSegment = pathPart.slice(pathPart.lastIndexOf("/") + 1);
  const stem = lastSegment.replace(/\.md$/i, "");
  const match = /^(\d{2})-[^\\]+$/.exec(stem);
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
): TemplateResult | typeof nothing {
  const cleanChapterNum = _cleanNonEmpty(chapterNum);
  if (!cleanChapterNum) return nothing;

  const { trimmed, head, tail } = _splitLinkLabel(label);
  const cls = _joinClasses("fg-ext-link", "fg-internal-link", options.className);
  const tailCls = _joinClasses("fg-link-tail", options.tailClass);
  const leadingIcon = _cleanNonEmpty(options.leadingIcon);
  const titleAttr = _cleanNonEmpty(options.title) || nothing;
  const langAttr = _cleanNonEmpty(options.lang) || nothing;
  const ariaLabelAttr = _resolveAccessibleLabel(trimmed, options.ariaLabel);

  return html`
    <button
      type="button"
      class=${cls}
      data-open-chapter=${cleanChapterNum}
      lang=${langAttr}
      title=${titleAttr}
      aria-label=${ariaLabelAttr}
      @click=${() => onOpenChapter(cleanChapterNum)}
    >
      ${
        leadingIcon
          ? html`<ha-icon class="fg-link-icon" icon=${leadingIcon} aria-hidden="true"></ha-icon>`
          : nothing
      }<span>${head}<span class=${tailCls}><span>${tail}</span><ha-icon
        class="kc-ext-link-icon"
        icon="mdi:chevron-right"
        aria-hidden="true"
      ></ha-icon></span></span>
    </button>
  `;
}

export interface SearchBoxOptions {
  id: string;
  value: string;
  placeholder: string;
  clearLabel: string;
  ariaLabel?: string;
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
  const rowCls = _joinClasses("fg-search-row", opts.rowClass);
  const inputCls = _joinClasses(
    "kc-input",
    "fg-search-input",
    opts.inputClass,
    hasValue && "has-clear",
  );
  const inputAriaLabel = _cleanNonEmpty(opts.ariaLabel) || _cleanNonEmpty(opts.placeholder);
  const clearLabel = _cleanNonEmpty(opts.clearLabel);
  const countText = _cleanNonEmpty(opts.countText);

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
          aria-label=${inputAriaLabel || nothing}
          .value=${opts.value}
          @input=${(ev: Event) => {
            opts.onInput((ev.currentTarget as HTMLInputElement).value);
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
                aria-label=${clearLabel || nothing}
                title=${clearLabel || nothing}
                @click=${() => opts.onClear()}
              >
                <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
              </button>
            `
            : nothing
        }
      </div>
      ${
        countText
          ? html`
            <span
              class="fg-search-count"
              ?data-search-count=${opts.countDataAttr === "search"}
              ?data-where-count=${opts.countDataAttr === "where"}
              aria-live="polite"
              aria-atomic="true"
            >
              ${countText}
            </span>
          `
          : nothing
      }
    </div>
  `;
}

export type LiveChipTone = "is-ok" | "is-warn" | "is-danger" | "is-soft";

const LIVE_TONE_MAP: Readonly<Record<string, LiveChipTone>> = {
  "badge-ok": "is-ok",
  "is-ok": "is-ok",
  "badge-warn": "is-warn",
  "is-warn": "is-warn",
  "badge-danger": "is-danger",
  "is-danger": "is-danger",
};

function normalizeLiveTone(cls: string): LiveChipTone {
  const key = _cleanNonEmpty(cls);
  return Object.hasOwn(LIVE_TONE_MAP, key) ? LIVE_TONE_MAP[key] : "is-soft";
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
  const cleanBadgeCls = _cleanNonEmpty(opts.badgeCls);
  const tone = normalizeLiveTone(cleanBadgeCls);
  const okIcon = _cleanNonEmpty(opts.okIcon);
  const indicator =
    tone === "is-danger"
      ? html`<ha-icon class="fg-live-status-icon" icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>`
      : tone === "is-warn"
        ? html`<ha-icon class="fg-live-status-icon" icon="mdi:alert-outline" aria-hidden="true"></ha-icon>`
        : tone === "is-ok" && okIcon
          ? html`<ha-icon class="fg-live-status-icon" icon=${okIcon} aria-hidden="true"></ha-icon>`
          : html`<span class="fg-live-dot" aria-hidden="true"></span>`;

  const classes = _joinClasses(
    "fg-live-chip",
    opts.compact && "fg-live-chip-compact",
    opts.className,
    tone,
    SAFE_BADGE_CLASS_RE.test(cleanBadgeCls) && cleanBadgeCls,
  );

  const label = _cleanNonEmpty(opts.label);
  const content = label
    ? html`
        ${indicator}
        <span class="fg-live-label">${label}</span>
        <span class="fg-live-val">${opts.value}</span>
      `
    : html`
        ${indicator}
        <span>${opts.value}</span>
      `;

  const title = _cleanNonEmpty(opts.title);
  const entityId = _cleanNonEmpty(opts.entityId);
  const onOpenEntity = opts.onOpenEntity;
  if (entityId && onOpenEntity) {
    const openDetailsLabel = _cleanNonEmpty(opts.openDetailsLabel);
    const tooltip =
      title && openDetailsLabel
        ? `${title} · ${openDetailsLabel}`
        : title || openDetailsLabel || nothing;
    return html`
      <button
        type="button"
        class="${classes} is-clickable"
        data-entity-id=${entityId}
        data-tone=${tone}
        title=${tooltip}
        @click=${() => onOpenEntity(entityId)}
      >
        ${content}
        <ha-icon class="fg-live-ext" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
      </button>
    `;
  }

  return html`
    <span class=${classes} data-tone=${tone} title=${title || nothing}>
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

function _isSafeSwatchColor(color: string, depth = 0): boolean {
  if (
    SAFE_HEX_COLOR_RE.test(color) ||
    SAFE_FUNC_COLOR_RE.test(color) ||
    SAFE_NAMED_COLOR_RE.test(color)
  ) {
    return true;
  }
  if (depth >= 2 || !/^var\(/i.test(color) || !color.endsWith(")")) {
    return false;
  }
  const inner = color.slice(4, -1).trim();
  const commaIdx = inner.indexOf(",");
  if (commaIdx === -1) {
    return SAFE_CSS_VAR_NAME_RE.test(inner);
  }
  const prop = inner.slice(0, commaIdx).trim();
  const fallback = inner.slice(commaIdx + 1).trim();
  return SAFE_CSS_VAR_NAME_RE.test(prop) && _isSafeSwatchColor(fallback, depth + 1);
}

function _sanitizeSwatchColor(raw: string): string {
  if (typeof raw !== "string" || UNSAFE_HREF_CHAR_RE.test(raw)) {
    return DEFAULT_SWATCH_COLOR;
  }
  const trimmed = raw.trim();
  return trimmed && _isSafeSwatchColor(trimmed) ? trimmed : DEFAULT_SWATCH_COLOR;
}

/** Render a unified Lit legend bar for inline SVG charts (all colors sanitized). */
export function renderChartLegend(
  items: readonly ChartLegendItem[],
): TemplateResult | typeof nothing {
  if (!Array.isArray(items) || items.length === 0) return nothing;
  return html`
    <div class="chart-legend">
      ${items.map((item) => {
        const swatchCls = item.ring
          ? "chart-swatch chart-swatch-ring"
          : item.outline
            ? "chart-swatch chart-swatch-outline"
            : item.dashed
              ? "chart-swatch chart-swatch-dashed"
              : item.dot
                ? "chart-swatch chart-swatch-dot"
                : "chart-swatch";
        const safeColor = _sanitizeSwatchColor(item.color);
        return html`<span class="chart-legend-item"><span class=${swatchCls} style=${`--swatch: ${safeColor};`} aria-hidden="true"></span>${item.label}</span>`;
      })}
    </div>
  `;
}
