/**
 * Self-explanatory `P0`–`P4` priority badge with a compact 5-tier stack tooltip
 * and offline Field Guide Chapter 10 navigation link.
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { isGermanLang, navigateToLovelacePath, tCard } from "../cards/shared.ts";
import { STATUS_CARD_I18N, type StatusCardI18nKey } from "../generated/i18n/status_card.ts";
import { defineElementOnce } from "../registry.ts";
import { requestFieldGuideDeepLink } from "../shared/field_guide_links.ts";
import { formatDashSep } from "../shared/format.ts";
import { formatPriorityBadge } from "../shared/status.ts";
import { KC_TOKENS } from "../styles/tokens.ts";
import type { KrautControlTooltip } from "./tooltip.ts";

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

const _EXTERNAL_CHAPTER_URLS = Object.freeze({
  en: "https://github.com/manndreas/kraut-control/blob/main/docs/guide/en/10-physics-formulas-and-control-theory.md",
  de: "https://github.com/manndreas/kraut-control/blob/main/docs/guide/de/10-physik-formeln-und-regelungstechnik.md",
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
        --kc-prio-p0: var(--error-color, #e53935);
        --kc-prio-p1: color-mix(in srgb, #f4511e 78%, var(--primary-text-color, #212121));
        --kc-prio-p2: var(--kc-warn-accent);
        --kc-prio-p3: color-mix(in srgb, #10b981 66%, var(--primary-text-color, #212121));
        /* Mix P4 indigo toward primary text so active-row dots clear >= 3:1 in Dark mode too. */
        --kc-prio-p4: color-mix(in srgb, #5c6bc0 80%, var(--primary-text-color, #212121));
      }

      .kc-prio {
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        min-width: 0;
        max-width: 100%;
        min-height: 22px;
        margin: 0;
        padding: 3px 8px 1px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        line-height: 1.2;
        letter-spacing: 0.02em;
        font-variant-numeric: tabular-nums;
        vertical-align: middle;
        color: var(--primary-text-color);
        background: var(--kc-surface-recessed);
        border: 1px solid var(--kc-divider);
        white-space: nowrap;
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
        transform: translateY(-1px);
        background: var(--kc-prio-accent, var(--secondary-text-color));
      }

      .kc-prio.prio-p0 {
        --kc-prio-accent: var(--kc-prio-p0);
        font-weight: 700;
        background: color-mix(in srgb, var(--kc-prio-accent) 12%, transparent);
        border-color: color-mix(in srgb, var(--kc-prio-accent) 42%, transparent);
      }

      .kc-prio.prio-p1 {
        --kc-prio-accent: var(--kc-prio-p1);
        font-weight: 700;
        background: color-mix(in srgb, var(--kc-prio-accent) 12%, transparent);
        border-color: color-mix(in srgb, var(--kc-prio-accent) 42%, transparent);
      }

      .kc-prio.prio-p2 {
        --kc-prio-accent: var(--kc-prio-p2);
        background: color-mix(in srgb, var(--kc-prio-accent) 11%, transparent);
        border-color: color-mix(in srgb, var(--kc-prio-accent) 38%, transparent);
      }

      .kc-prio.prio-p3 {
        --kc-prio-accent: var(--kc-prio-p3);
      }

      .kc-prio.prio-p4 {
        --kc-prio-accent: var(--kc-prio-p4);
      }

      .kc-prio.prio-none {
        --kc-prio-accent: var(--secondary-text-color, #727272);
      }

      .kc-prio kc-tooltip {
        --kc-tip-size: 14px;
        --kc-tip-font-size: 9.5px;
        --kc-tip-gap: 2px;
        --kc-tip-offset-y: -1px;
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
        color: var(--primary-text-color);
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

      .kc-prio-stack-row {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        padding: 3px 6px 1px;
        border-radius: 5px;
        font-size: var(--kc-font-xs);
        line-height: 1.2;
        color: var(--kc-text-muted);
      }

      .kc-prio-stack-row.is-active {
        font-weight: 700;
        color: var(--primary-text-color);
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, transparent);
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
        transform: translateY(-1px);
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

      .kc-prio-tip-detail {
        font-size: var(--kc-font-xs);
        line-height: 1.35;
        color: var(--kc-text-muted);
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
        color: var(--kc-primary-text);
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
        --mdc-icon-size: 13px;
        flex-shrink: 0;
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
  };

  declare priority: string;
  declare lang: string;
  declare position: "top" | "bottom";
  declare detail: string;
  declare fieldGuidePath: string | null | undefined;
  declare entryId: string | undefined;

  constructor() {
    super();
    this.priority = "";
    this.lang = "en";
    this.position = "top";
    this.detail = "";
    this.fieldGuidePath = undefined;
    this.entryId = undefined;
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._closeTooltip();
  }

  private _effectiveLang(): string {
    return typeof this.lang === "string" && this.lang.trim() ? this.lang : "en";
  }

  private _t(key: StatusCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(STATUS_CARD_I18N, this._effectiveLang(), key, params);
  }

  private _detailText(tier: PriorityTierSpec): string {
    const custom = typeof this.detail === "string" ? this.detail.trim() : "";
    return custom || this._t(tier.detailKey);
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
    this._tooltipEl()?.close();
  }

  private _onTipContentFocusOut(ev: FocusEvent): void {
    const next = ev.relatedTarget;
    if (!(next instanceof Node)) return;
    const tip = this._tooltipEl();
    if (tip?.contains(next) || tip?.shadowRoot?.contains(next)) return;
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
      chapterNum: "10",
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
    const badgeCls = activeTier ? activeTier.cls : "prio-none";

    return html`
      <span class="kc-prio ${badgeCls}">
        <span class="kc-prio-dot" aria-hidden="true"></span>
        <span class="kc-prio-label">${code}</span>
        ${
          activeTier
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
                  <ol class="kc-prio-stack">
                    ${_PRIORITY_TIERS.map(
                      (tier) => html`
                        <li
                          class="kc-prio-stack-row ${tier.cls} ${tier.code === code ? "is-active" : ""}"
                          aria-current=${tier.code === code ? "true" : nothing}
                        >
                          <span class="kc-prio-stack-dot" aria-hidden="true"></span>
                          <span class="kc-prio-stack-code">${tier.code}</span>
                          <span>${this._t(tier.shortKey)}</span>
                        </li>
                      `,
                    )}
                  </ol>
                  <div class="kc-prio-tip-detail">${this._detailText(activeTier)}</div>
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
