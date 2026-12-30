/**
 * Self-explanatory hybrid `P0`–`P4` priority badge (`<kc-priority-badge>`).
 *
 * - Calm tiers (`P3`/`P4`): borderless neutral tonal dot chip (`--kc-surface-tonal`)
 * - Escalated tiers (`P0`/`P1`/`P2`): borderless semantic `--kc-tint-*` + bold label + `>= 3:1` dot
 * - Interactive 5-tier popover preview: all `P0`–`P4` rows are focusable buttons
 *   with `ArrowUp`/`ArrowDown`/`Home`/`End` roving navigation and hover/focus/click
 *   preview inside a height-stabilized `aria-live="polite"` explanation panel
 * - Section-anchor deep-link directly to Chapter 15's P0–P4 Priority Stack section
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import {
  isGermanLang,
  navigateToLovelacePath,
  resolveNextTabIndex,
  tCard,
} from "../cards/shared.ts";
import { STATUS_CARD_I18N, type StatusCardI18nKey } from "../generated/i18n/status_card.ts";
import { defineElementOnce } from "../registry.ts";
import { requestFieldGuideDeepLink } from "../shared/field_guide_links.ts";
import { formatDashSep } from "../shared/format.ts";
import { formatPriorityBadge } from "../shared/status.ts";
import { KC_TOKENS } from "../styles/tokens.ts";
import type { KrautControlTooltip, TooltipPosition } from "./tooltip.ts";

import "./tooltip.ts";

interface PriorityTierSpec {
  readonly code: "P0" | "P1" | "P2" | "P3" | "P4";
  readonly rank: number;
  readonly cls: string;
  readonly shortKey: StatusCardI18nKey;
  readonly detailKey: StatusCardI18nKey;
}

const _PRIORITY_TIERS: readonly PriorityTierSpec[] = Object.freeze([
  Object.freeze({
    code: "P0",
    rank: 1,
    cls: "prio-p0",
    shortKey: "prio_p0_short",
    detailKey: "prio_p0",
  }),
  Object.freeze({
    code: "P1",
    rank: 2,
    cls: "prio-p1",
    shortKey: "prio_p1_short",
    detailKey: "prio_p1",
  }),
  Object.freeze({
    code: "P2",
    rank: 3,
    cls: "prio-p2",
    shortKey: "prio_p2_short",
    detailKey: "prio_p2",
  }),
  Object.freeze({
    code: "P3",
    rank: 4,
    cls: "prio-p3",
    shortKey: "prio_p3_short",
    detailKey: "prio_p3",
  }),
  Object.freeze({
    code: "P4",
    rank: 5,
    cls: "prio-p4",
    shortKey: "prio_p4_short",
    detailKey: "prio_p4",
  }),
]);

// Map lookup guarantees O(1) resolution and is immune to Object.prototype keys.
const _PRIORITY_TIER_BY_CODE: ReadonlyMap<string, PriorityTierSpec> = new Map(
  _PRIORITY_TIERS.map((tier) => [tier.code, tier]),
);

const _PRIORITY_SECTION_ANCHORS = Object.freeze({
  en: "deterministic-p0p4-priority-stack--lung-room-arbitration",
  de: "deterministische-p0p4-hierarchie--lung-room-arbitrierung",
});

const _EXTERNAL_CHAPTER_URLS = Object.freeze({
  en: `https://github.com/manndreas/kraut-control/blob/main/docs/guide/en/15-physics-formulas-and-control-theory.md#${_PRIORITY_SECTION_ANCHORS.en}`,
  de: `https://github.com/manndreas/kraut-control/blob/main/docs/guide/de/15-physik-formeln-und-regelungstechnik.md#${_PRIORITY_SECTION_ANCHORS.de}`,
});

function _normalizePriorityCode(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return formatPriorityBadge(trimmed) ?? trimmed.toUpperCase();
}

export class KrautControlPriorityBadge extends LitElement {
  static override styles = [
    KC_TOKENS,
    css`
      :host {
        display: inline-flex;
        align-items: center;
        vertical-align: middle;
        max-width: 100%;
        --kc-prio-p0: var(--kc-error-accent);
        --kc-prio-p1: color-mix(in srgb, #f4511e 78%, var(--primary-text-color, #212121));
        --kc-prio-p2: var(--kc-warn-accent);
        --kc-prio-p3: color-mix(in srgb, #10b981 66%, var(--primary-text-color, #212121));
        /* Mix P4 indigo toward primary text so active-row dots clear >= 3:1 in Dark mode too. */
        --kc-prio-p4: color-mix(in srgb, #5c6bc0 80%, var(--primary-text-color, #212121));
      }

      /* Hybrid priority chip: calm neutral tonal dot chip for P3/P4, borderless semantic tint + bold for P0/P1/P2. */
      .kc-prio {
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        min-width: 0;
        max-width: 100%;
        min-height: 24px;
        margin: 0;
        padding: 3px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        line-height: 1.2;
        letter-spacing: 0.02em;
        font-variant-numeric: tabular-nums;
        vertical-align: middle;
        color: var(--primary-text-color, #212121);
        background: var(--kc-surface-tonal);
        border: none;
        white-space: nowrap;
      }

      .kc-prio.has-tip {
        gap: 3px;
        padding-block: 1px;
        padding-inline: 8px 3px;
      }

      .kc-prio:has(kc-tooltip[data-open]) {
        position: relative;
        z-index: 50;
      }

      .kc-prio-label {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .kc-prio-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        flex-shrink: 0;
        background: var(--kc-prio-accent, var(--kc-subtle-muted));
      }

      .kc-prio.prio-p0 {
        --kc-prio-accent: var(--kc-prio-p0);
        font-weight: 700;
        background: var(--kc-tint-error);
      }

      .kc-prio.prio-p1 {
        --kc-prio-accent: var(--kc-prio-p1);
        font-weight: 700;
        background: color-mix(in srgb, #f4511e 14%, var(--kc-surface-card));
      }

      .kc-prio.prio-p2 {
        --kc-prio-accent: var(--kc-prio-p2);
        font-weight: 700;
        background: var(--kc-tint-warn);
      }

      .kc-prio.prio-p3 {
        --kc-prio-accent: var(--kc-prio-p3);
      }

      .kc-prio.prio-p4 {
        --kc-prio-accent: var(--kc-prio-p4);
      }

      .kc-prio.prio-none {
        --kc-prio-accent: var(--kc-subtle-muted);
      }

      .kc-prio kc-tooltip {
        --kc-tip-size: 16px;
        --kc-tip-hit-size: 24px;
        --kc-tip-font-size: 10px;
        --kc-tip-gap: 0px;
        --kc-tip-offset-y: 0px;
      }

      .kc-prio-tip-wrap {
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: min(210px, 100%);
        max-width: 100%;
      }

      .kc-prio-tip-head {
        font-size: var(--kc-font-xs);
        font-weight: 700;
        color: var(--primary-text-color, #212121);
        line-height: 1.3;
      }

      .kc-prio-stack {
        display: flex;
        flex-direction: column;
        gap: 2px;
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .kc-prio-stack-item {
        display: flex;
        min-width: 0;
      }

      .kc-prio-stack-row {
        appearance: none;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        gap: 6px;
        width: 100%;
        min-width: 0;
        min-height: 24px;
        margin: 0;
        padding: 3px 7px;
        border: none;
        border-radius: var(--kc-radius-s);
        background: transparent;
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 500;
        line-height: 1.25;
        text-align: start;
        color: var(--kc-subtle-muted);
        cursor: pointer;
        transition:
          background-color var(--kc-dur-fast, 120ms)
            var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
          color var(--kc-dur-fast, 120ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
      }

      .kc-prio-stack-row:hover {
        color: var(--primary-text-color, #212121);
        background: var(--kc-surface-tonal);
      }

      .kc-prio-stack-row:focus-visible {
        outline: var(--kc-focus-ring);
        outline-offset: -2px;
      }

      .kc-prio-stack-row.is-active {
        font-weight: 700;
        color: var(--primary-text-color, #212121);
        background: var(--kc-active-fill);
      }

      .kc-prio-stack-row.is-preview:not(.is-active) {
        color: var(--primary-text-color, #212121);
        background: var(--kc-surface-tonal-hover);
        box-shadow: inset 0 0 0 1px var(--kc-control-border);
      }

      .kc-prio-stack-code {
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        min-width: 20px;
      }

      .kc-prio-stack-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        flex-shrink: 0;
        background: currentColor;
      }

      .kc-prio-stack-row.prio-p0 .kc-prio-stack-dot {
        background: var(--kc-prio-p0);
      }
      .kc-prio-stack-row.prio-p1 .kc-prio-stack-dot {
        background: var(--kc-prio-p1);
      }
      .kc-prio-stack-row.prio-p2 .kc-prio-stack-dot {
        background: var(--kc-prio-p2);
      }
      .kc-prio-stack-row.prio-p3 .kc-prio-stack-dot {
        background: var(--kc-prio-p3);
      }
      .kc-prio-stack-row.prio-p4 .kc-prio-stack-dot {
        background: var(--kc-prio-p4);
      }

      /* Stabilize height across P0-P4 interactive previews to prevent popover jitter. */
      .kc-prio-tip-detail {
        min-height: 3.9em;
        font-size: var(--kc-font-xs);
        line-height: 1.35;
        color: var(--kc-subtle-muted);
        padding-top: 5px;
        border-top: 1px solid var(--kc-divider);
      }

      .kc-prio-tip-link {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        align-self: flex-start;
        max-width: 100%;
        min-height: 24px;
        margin: 0;
        padding: 2px 0;
        border: none;
        background: none;
        /* WCAG 2.1 AA >= 4.5:1 link contrast on both Light (#fff) and Dark (#1c1c1c) tooltips. */
        color: var(--kc-primary-ink);
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        text-align: start;
        cursor: pointer;
        text-decoration: none;
      }

      .kc-prio-tip-link:hover {
        text-decoration: underline;
      }

      .kc-prio-tip-link:focus-visible {
        outline: var(--kc-focus-ring);
        outline-offset: 2px;
        border-radius: 4px;
      }

      .kc-prio-tip-link ha-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 13px;
        height: 13px;
        --mdc-icon-size: 13px;
        line-height: 1;
        flex-shrink: 0;
      }

      @supports (text-box: trim-both cap alphabetic) {
        :where(.kc-prio-stack-row, .kc-prio-tip-link)
          > span:where(:not(.kc-sr-only):not(.kc-prio-stack-dot)) {
          text-box: trim-both cap alphabetic;
        }
      }

      @media (forced-colors: active) {
        .kc-prio {
          border: 1px solid CanvasText;
        }

        .kc-prio-dot,
        .kc-prio-stack-dot {
          forced-color-adjust: none;
          border: 1px solid CanvasText;
        }

        .kc-prio-stack-row.is-active {
          background: Highlight;
          color: HighlightText;
          border: 1px solid Highlight;
        }

        .kc-prio-stack-row.is-preview:not(.is-active) {
          border: 1px solid CanvasText;
        }

        .kc-prio-tip-link {
          color: LinkText;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .kc-prio-stack-row {
          transition: none;
        }
      }
    `,
  ];

  static override properties = {
    priority: { type: String },
    lang: { type: String },
    position: { type: String },
    detail: { type: String },
    fieldGuidePath: { attribute: false },
    entryId: { type: String },
    _previewTier: { state: true },
  };

  declare priority: string;
  declare lang: string;
  declare position: TooltipPosition;
  declare detail: string;
  declare fieldGuidePath: string | null | undefined;
  declare entryId: string | undefined;
  declare private _previewTier: PriorityTierSpec["code"] | null;

  constructor() {
    super();
    this.priority = "";
    this.lang = "en";
    this.position = "top";
    this.detail = "";
    this.fieldGuidePath = undefined;
    this.entryId = undefined;
    this._previewTier = null;
  }

  protected override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("priority") && this._previewTier !== null) {
      this._previewTier = null;
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._previewTier = null;
    this._closeTooltip();
  }

  private _effectiveLang(): string {
    return typeof this.lang === "string" && this.lang.trim() ? this.lang : "en";
  }

  private _t(key: StatusCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(STATUS_CARD_I18N, this._effectiveLang(), key, params);
  }

  private _detailText(tier: PriorityTierSpec, isActiveTier: boolean): string {
    if (isActiveTier) {
      const custom = typeof this.detail === "string" ? this.detail.trim() : "";
      if (custom) return custom;
    }
    return this._t(tier.detailKey);
  }

  private _sectionAnchor(): string {
    return isGermanLang(this._effectiveLang())
      ? _PRIORITY_SECTION_ANCHORS.de
      : _PRIORITY_SECTION_ANCHORS.en;
  }

  private _externalChapterUrl(): string {
    return isGermanLang(this._effectiveLang())
      ? _EXTERNAL_CHAPTER_URLS.de
      : _EXTERNAL_CHAPTER_URLS.en;
  }

  private _tooltipEl(): KrautControlTooltip | null | undefined {
    return this.shadowRoot?.querySelector<KrautControlTooltip>("kc-tooltip");
  }

  private _closeTooltip(): void {
    this._previewTier = null;
    this._tooltipEl()?.close();
  }

  private _setPreviewTier(code: PriorityTierSpec["code"]): void {
    if (this._previewTier !== code) {
      this._previewTier = code;
    }
  }

  private _onStackMouseLeave(): void {
    const active = this.shadowRoot?.activeElement;
    if (active instanceof HTMLButtonElement && active.classList.contains("kc-prio-stack-row")) {
      return;
    }
    this._previewTier = null;
  }

  private _onTierRowClick(ev: Event, code: PriorityTierSpec["code"]): void {
    ev.stopPropagation();
    this._setPreviewTier(code);
  }

  private _onTierRowKeyDown(ev: KeyboardEvent, idx: number): void {
    if (ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.key === "Enter" || ev.key === " ") {
      ev.stopPropagation();
      this._setPreviewTier(_PRIORITY_TIERS[idx].code);
      return;
    }
    const nextIdx = resolveNextTabIndex(ev.key, idx, _PRIORITY_TIERS.length, "vertical");
    if (nextIdx === null) return;
    ev.preventDefault();
    ev.stopPropagation();
    const nextTier = _PRIORITY_TIERS[nextIdx];
    this._setPreviewTier(nextTier.code);
    const btn = this.shadowRoot?.querySelector<HTMLButtonElement>(
      `.kc-prio-stack-row[data-tier="${nextTier.code}"]`,
    );
    btn?.focus();
  }

  private _onTipContentFocusOut(ev: FocusEvent): void {
    const next = ev.relatedTarget;
    if (!(next instanceof Node)) return;
    const tip = this._tooltipEl();
    if (tip?.contains(next) || tip?.shadowRoot?.contains(next)) {
      if (!(next instanceof HTMLButtonElement && next.classList.contains("kc-prio-stack-row"))) {
        this._previewTier = null;
      }
      return;
    }
    // Close even click-pinned rich popovers once keyboard focus leaves to an external element.
    this._closeTooltip();
  }

  private _onGuideLinkKeyDown(ev: KeyboardEvent): void {
    if (ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.key === "Enter" || ev.key === " ") {
      // Stop keyboard activation from bubbling to enclosing interactive rows or `<summary>` headers.
      ev.stopPropagation();
    }
  }

  private _onLearnMoreClick(ev: Event): void {
    ev.stopPropagation();
    this._closeTooltip();
    const cleanEntryId = typeof this.entryId === "string" ? this.entryId.trim() : "";
    requestFieldGuideDeepLink({
      tab: "chapters",
      handbookMode: "chapters",
      chapterNum: "15",
      sectionAnchor: this._sectionAnchor(),
      ...(cleanEntryId ? { entryId: cleanEntryId } : {}),
    });
    const explicitPath = typeof this.fieldGuidePath === "string" ? this.fieldGuidePath.trim() : "";
    navigateToLovelacePath(explicitPath || "/kraut-control/field-guide");
  }

  private _onExternalGuideClick(ev: Event): void {
    ev.stopPropagation();
    this._closeTooltip();
  }

  protected override render(): TemplateResult | typeof nothing {
    const code = _normalizePriorityCode(this.priority);
    if (!code) return nothing;
    const lang = this._effectiveLang();
    const activeTier = _PRIORITY_TIER_BY_CODE.get(code);
    const badgeCls = activeTier ? `${activeTier.cls} has-tip` : "prio-none";
    const displayedTier =
      (this._previewTier ? _PRIORITY_TIER_BY_CODE.get(this._previewTier) : undefined) ?? activeTier;

    return html`
      <span class="kc-prio ${badgeCls}">
        <span class="kc-prio-dot" aria-hidden="true"></span>
        <span class="kc-prio-label">${code}</span>
        ${
          activeTier && displayedTier
            ? html`
              <kc-tooltip
                rich
                label=${`${code}${formatDashSep(lang)}${this._t(activeTier.shortKey)}`}
                position=${this.position === "bottom" ? "bottom" : "top"}
              >
                <div
                  slot="content"
                  class="kc-prio-tip-wrap"
                  @focusout=${this._onTipContentFocusOut}
                >
                  <div class="kc-prio-tip-head">
                    ${this._t("prio_stack_header", { rank: activeTier.rank })}
                  </div>
                  <ol class="kc-prio-stack" @mouseleave=${this._onStackMouseLeave}>
                    ${_PRIORITY_TIERS.map((tier, idx) => {
                      const isActive = tier.code === code;
                      const isDisplayed = tier.code === displayedTier.code;
                      const isPreview = !isActive && isDisplayed;
                      return html`
                        <li class="kc-prio-stack-item">
                          <button
                            type="button"
                            class="kc-prio-stack-row ${tier.cls} ${isActive ? "is-active" : ""} ${isPreview ? "is-preview" : ""}"
                            data-tier=${tier.code}
                            aria-current=${isActive ? "true" : nothing}
                            aria-pressed=${isDisplayed ? "true" : "false"}
                            @mouseenter=${() => this._setPreviewTier(tier.code)}
                            @focus=${() => this._setPreviewTier(tier.code)}
                            @click=${(ev: Event) => this._onTierRowClick(ev, tier.code)}
                            @keydown=${(ev: KeyboardEvent) => this._onTierRowKeyDown(ev, idx)}
                          >
                            <span class="kc-prio-stack-dot" aria-hidden="true"></span>
                            <span class="kc-prio-stack-code">${tier.code}</span>
                            <span>${this._t(tier.shortKey)}</span>
                          </button>
                        </li>
                      `;
                    })}
                  </ol>
                  <div class="kc-prio-tip-detail" aria-live="polite" aria-atomic="true">
                    ${this._detailText(displayedTier, displayedTier.code === activeTier.code)}
                  </div>
                  ${
                    this.fieldGuidePath === null
                      ? html`
                        <a
                          class="kc-prio-tip-link"
                          href=${this._externalChapterUrl()}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-action="open-priority-guide"
                          @keydown=${this._onGuideLinkKeyDown}
                          @click=${this._onExternalGuideClick}
                        >
                          <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
                          <span>${this._t("prio_learn_more")}</span>
                        </a>
                      `
                      : html`
                        <button
                          type="button"
                          class="kc-prio-tip-link"
                          data-action="open-priority-guide"
                          @keydown=${this._onGuideLinkKeyDown}
                          @click=${this._onLearnMoreClick}
                        >
                          <ha-icon icon="mdi:book-open-page-variant-outline" aria-hidden="true"></ha-icon>
                          <span>${this._t("prio_learn_more")}</span>
                        </button>
                      `
                  }
                </div>
              </kc-tooltip>
            `
            : nothing
        }
      </span>
    `;
  }
}

defineElementOnce("kc-priority-badge", KrautControlPriorityBadge);
