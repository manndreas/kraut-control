/**
 * Standalone self-hydrating Live Phase Tip Lovelace Card
 * (`custom:kraut-control-phase-tip-card`).
 *
 * Subscribes to contextual phase targets, custom-recipe/offset deviations, and
 * substrate guidance via WebSocket (`kraut_control/subscribe_phase_tip`, with
 * automatic fallback to `kraut_control/phase_tip`) and refreshes automatically
 * whenever the growbox's growth phase, configuration, or user language changes.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import { WidgetDataController } from "../../controllers/widget_data.ts";
import { PHASE_TIP_CARD_I18N } from "../../generated/i18n/phase_tip_card.ts";
import { isSafeHttpUrl } from "../../markdown.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { formatDashSep, splitTrailingWordForWrap } from "../../shared/format.ts";
import { rememberActiveGrowbox, requestFieldGuideDeepLink } from "../../shared/nav_handoff.ts";
import {
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_KPI_TILE_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import type { HomeAssistant, PhaseTipPayload, PhaseTipTarget } from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  buildStandardWsParams,
  dispatchMoreInfo,
  isGermanLang,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  renderCardHeader,
  resolveCardLang,
  resolveFieldGuidePath,
  tCard,
} from "../shared.ts";
import {
  getPhaseVisualMeta,
  getTargetMetricIcon,
  parseInlineMarkdown,
  splitAdvanceTip,
  stripRecipeFromPhaseTitle,
} from "./helpers.ts";
import { PHASE_TIP_STYLES } from "./styles.ts";

export interface PhaseTipCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  field_guide_path?: string | null;
  language?: string;
}

function extractChapterNum(
  chapterUrl: string | undefined,
  chapterLabel: string | undefined,
): string | undefined {
  const urlMatch = chapterUrl ? /\/(\d{2})-[^/]+(?:\.md)?(?:[#?].*)?$/i.exec(chapterUrl) : null;
  if (urlMatch) return urlMatch[1];
  const labelMatch = chapterLabel ? /\b(\d{2})\b/.exec(chapterLabel) : null;
  return labelMatch ? labelMatch[1] : undefined;
}

function renderInlineMd(raw: string): Array<TemplateResult | string> {
  return parseInlineMarkdown(raw).map((tok) => {
    switch (tok.kind) {
      case "code":
        return html`<code class="pt-code">${tok.text}</code>`;
      case "strong":
        return html`<strong>${tok.text}</strong>`;
      case "em":
        return html`<em>${tok.text}</em>`;
      default:
        return tok.text;
    }
  });
}

export class KrautControlPhaseTipCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_CHIP_STYLES,
    KC_KPI_TILE_STYLES,
    PHASE_TIP_STYLES,
  ];

  static override properties = {
    _config: { state: true },
  };

  static getStubConfig(): PhaseTipCardConfig {
    return cardMeta("kraut-control-phase-tip-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-phase-tip-card");
  }

  private readonly _widget: WidgetDataController<PhaseTipPayload>;

  declare private _config: PhaseTipCardConfig;

  constructor() {
    super();
    this._config = {};
    this._widget = new WidgetDataController<PhaseTipPayload>(this, {
      subscribeType: "kraut_control/subscribe_phase_tip",
      fallbackType: "kraut_control/phase_tip",
      retryCooldownMs: 15_000,
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
      onData: (payload) => {
        if (payload.found && payload.entry_id) {
          rememberActiveGrowbox(payload.entry_id, payload.growbox);
        }
      },
    });
  }

  setConfig(config: PhaseTipCardConfig): void {
    const prev = this._config;
    const next = config || {};
    const targetChanged =
      (prev.growbox || "") !== (next.growbox || "") || (prev.entity || "") !== (next.entity || "");
    const langChanged = (prev.language || "") !== (next.language || "");
    this._config = next;
    this._widget.resetForConfig(targetChanged, false, {
      resync: targetChanged || langChanged,
    });
  }

  set hass(hass: HomeAssistant | null) {
    this._widget.setHass(hass);
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  getCardSize(): number {
    const data = this._widget.data;
    if (this._widget.error && !data?.found) {
      return 2;
    }
    if (!data) {
      return 4;
    }
    if (!data.found) {
      return 2;
    }
    let units = 1;
    if (this._config.show_header !== false) units += 0.6;
    if (Array.isArray(data.deviations) && data.deviations.length > 0) {
      units += 0.8 + Math.min(3, data.deviations.length) * 0.35;
    }
    const targetCount = Array.isArray(data.targets) ? data.targets.length : 0;
    if (targetCount > 0) units += targetCount > 2 ? 1.8 : 1;
    const { guidance, advanceTip } = splitAdvanceTip(Array.isArray(data.tips) ? data.tips : []);
    if (guidance.length > 0) units += Math.min(2.5, guidance.length * 0.65);
    if (advanceTip) units += 0.9;
    if (Array.isArray(data.substrate_tips) && data.substrate_tips.length > 0) {
      units += Math.min(2.5, data.substrate_tips.length * 1.1);
    }
    if (
      this._effectiveGuidePath(data) ||
      (Boolean(data.chapter_label) && isSafeHttpUrl(data.chapter_url))
    ) {
      units += 0.8;
    }
    return Math.max(2, Math.min(9, Math.round(units)));
  }

  private _effectiveGuidePath(d: PhaseTipPayload): string {
    return resolveFieldGuidePath(this._config, d) ?? "";
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-phase-tip-card").gridOptions };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._widget.hass, this._config.language);
  }

  private _wsParams(): Record<string, unknown> {
    return buildStandardWsParams(this._resolvedLang(), this._config);
  }

  // Watch both `phase_entity_id` and `status_entity_id.attributes.phase` so fallback polling
  // refreshes on phase changes while ignoring unrelated `hass` ticks.
  private _computeWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox || "";
    const cfgEntity = this._config.entity || "";
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const phaseEid = data?.phase_entity_id || cfgEntity;
    const statusEid = data?.status_entity_id || "";
    const phaseState = phaseEid && states ? (states[phaseEid]?.state ?? "") : "";
    const statusPhase =
      statusEid && states ? String(states[statusEid]?.attributes?.phase ?? "") : "";
    return `${lang}|${growbox}|${cfgEntity}|${phaseState}|${statusPhase}`;
  }

  private _renderTargets(d: PhaseTipPayload): TemplateResult | typeof nothing {
    const targets: PhaseTipTarget[] = Array.isArray(d.targets) ? d.targets : [];
    if (targets.length === 0) {
      return nothing;
    }
    const colClass = targets.length === 2 ? "is-cols-2" : targets.length === 3 ? "is-cols-3" : "";
    const targetsLabel = typeof d.targets_label === "string" ? d.targets_label.trim() : "";
    return html`
      <div
        class="pt-targets-grid ${colClass}"
        role="list"
        aria-label=${targetsLabel || nothing}
      >
        ${targets.map(
          (item) => html`
            <div class="kc-kpi-tile pt-target-tile is-${item.key}" role="listitem">
              <div class="pt-target-head">
                <ha-icon icon=${getTargetMetricIcon(item.key)} aria-hidden="true"></ha-icon>
                <span>${item.label}</span>
              </div>
              <div class="kc-kpi-val pt-target-val">${item.value}</div>
              ${item.detail ? html`<div class="pt-target-detail">${item.detail}</div>` : nothing}
            </div>
          `,
        )}
      </div>
    `;
  }

  protected override render(): TemplateResult {
    const lang = this._resolvedLang();
    const data = this._widget.data;
    const error = this._widget.error;
    const loading = this._widget.loading;

    if (error && !data?.found) {
      return html`
        <ha-card>
          ${renderCardErrorBox({
            message: error,
            retryLabel: tCard(PHASE_TIP_CARD_I18N, lang, "retry"),
            onRetry: this._widget.retry,
          })}
        </ha-card>
      `;
    }

    if (!data) {
      if (loading) {
        const loadingLabel = tCard(PHASE_TIP_CARD_I18N, lang, "loading");
        const showHeader = this._config.show_header !== false;
        return html`
          <ha-card>
            ${
              showHeader
                ? renderCardHeader({
                    icon: "mdi:book-open-page-variant-outline",
                    title: tCard(PHASE_TIP_CARD_I18N, lang, "heading_fallback"),
                  })
                : nothing
            }
            <div class="kc-skeleton" aria-busy="true" aria-label=${loadingLabel}>
              <div class="kc-skel-row">
                <div class="kc-skel-box" style="width: 44%"></div>
                <div class="kc-skel-box" style="width: 22%"></div>
              </div>
              <div class="pt-skel-grid">
                <div class="kc-skel-box pt-skel-tile"></div>
                <div class="kc-skel-box pt-skel-tile"></div>
                <div class="kc-skel-box pt-skel-tile"></div>
                <div class="kc-skel-box pt-skel-tile"></div>
              </div>
              <div class="kc-skel-box" style="width: 94%"></div>
              <div class="kc-skel-box" style="width: 82%"></div>
              <div class="kc-skel-box" style="width: 68%"></div>
            </div>
          </ha-card>
        `;
      }
      return html`
        <ha-card>
          ${renderCardEmptyState({
            icon: "mdi:sprout-outline",
            message: tCard(PHASE_TIP_CARD_I18N, lang, "waiting"),
          })}
        </ha-card>
      `;
    }

    if (!data.found) {
      return html`
        <ha-card>
          ${renderCardEmptyState({
            icon: "mdi:sprout-outline",
            message: data.empty_message || tCard(PHASE_TIP_CARD_I18N, lang, "empty_growbox"),
          })}
        </ha-card>
      `;
    }

    const d = data;
    const showHeader = this._config.show_header !== false;
    const phaseMeta = getPhaseVisualMeta(d.phase);
    const recipeName = typeof d.custom_recipe_name === "string" ? d.custom_recipe_name.trim() : "";
    const phaseTitle = stripRecipeFromPhaseTitle(d.phase_title || "", recipeName);
    const phaseEid = typeof d.phase_entity_id === "string" ? d.phase_entity_id.trim() : "";
    const deviations = Array.isArray(d.deviations) ? d.deviations : [];
    const { guidance, advanceTip } = splitAdvanceTip(Array.isArray(d.tips) ? d.tips : []);
    const subTips = Array.isArray(d.substrate_tips) ? d.substrate_tips : [];
    const guidePath = this._effectiveGuidePath(d);
    const chapterNum = extractChapterNum(d.chapter_url, d.chapter_label);
    const hasInAppChapter = Boolean(
      guidePath && d.chapter_label && (chapterNum || isSafeHttpUrl(d.chapter_url)),
    );
    const hasExternalChapter =
      !guidePath && Boolean(d.chapter_label) && isSafeHttpUrl(d.chapter_url);
    const hasChapterLink = hasInAppChapter || hasExternalChapter;
    const chapterParts = hasChapterLink ? splitTrailingWordForWrap(d.chapter_label || "") : null;
    const showFooter = Boolean(guidePath) || hasChapterLink;
    const displayPhaseTitle =
      phaseTitle || (phaseEid ? tCard(PHASE_TIP_CARD_I18N, lang, "change_phase") : "");
    const phaseActionLabel = tCard(PHASE_TIP_CARD_I18N, lang, "open_phase_details");
    const headingText =
      (typeof d.heading === "string" && d.heading.trim()) ||
      tCard(PHASE_TIP_CARD_I18N, lang, "heading_fallback");

    return html`
      <ha-card>
        ${
          showHeader
            ? renderCardHeader({
                icon: "mdi:book-open-page-variant-outline",
                title: headingText,
                growboxBadge: d.growbox,
              })
            : nothing
        }

        ${
          error
            ? renderCardErrorBox({
                message: error,
                retryLabel: tCard(PHASE_TIP_CARD_I18N, lang, "retry"),
                onRetry: this._widget.retry,
                extraClass: "pt-refresh-error",
              })
            : nothing
        }

        ${
          displayPhaseTitle || recipeName
            ? html`
              <div class="pt-phase-row">
                ${
                  phaseEid
                    ? html`
                      <button
                        type="button"
                        class="pt-phase-btn"
                        aria-label="${displayPhaseTitle}${formatDashSep(lang)}${phaseActionLabel}"
                        title=${phaseActionLabel}
                        @click=${() => dispatchMoreInfo(this, phaseEid)}
                      >
                        <ha-icon
                          class="pt-phase-icon is-${phaseMeta.tone}"
                          icon=${phaseMeta.icon}
                          aria-hidden="true"
                        ></ha-icon>
                        <span class="pt-phase-title">${displayPhaseTitle}</span>
                        <ha-icon
                          class="kc-drill-icon pt-phase-drill"
                          icon="mdi:open-in-new"
                          aria-hidden="true"
                        ></ha-icon>
                      </button>
                    `
                    : displayPhaseTitle
                      ? html`
                        <div class="pt-phase-identity">
                          <ha-icon
                            class="pt-phase-icon is-${phaseMeta.tone}"
                            icon=${phaseMeta.icon}
                            aria-hidden="true"
                          ></ha-icon>
                          <span class="pt-phase-title">${displayPhaseTitle}</span>
                        </div>
                      `
                      : nothing
                }
                ${
                  recipeName
                    ? html`
                      <span class="kc-chip pt-recipe-badge">
                        <ha-icon icon="mdi:flask-outline" aria-hidden="true"></ha-icon>
                        <span>${recipeName}</span>
                      </span>
                    `
                    : nothing
                }
              </div>
            `
            : nothing
        }

        ${
          deviations.length > 0
            ? html`
              <div
                class="pt-deviations"
                role="note"
                aria-label=${d.deviates_label || nothing}
              >
                <div class="pt-dev-header">
                  <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
                  <span>${d.deviates_label}</span>
                </div>
                <div class="pt-dev-list">
                  ${deviations.map(
                    (dev) => html`
                      <div class="pt-dev-row">
                        <span class="pt-dev-main">
                          <span class="pt-dev-label">${dev.label}</span>
                          <span class="pt-dev-val">${dev.configured}</span>
                        </span>
                        <span class="pt-dev-meta">
                          ${d.rec_short} ${dev.recommended} · ${dev.source}
                        </span>
                      </div>
                    `,
                  )}
                </div>
              </div>
            `
            : nothing
        }

        ${this._renderTargets(d)}

        ${
          guidance.length > 0
            ? html`
              <ul class="pt-tips-list" role="list">
                ${guidance.map(
                  (tip) => html`
                    <li class="pt-tip-item">
                      <span class="pt-tip-bullet" aria-hidden="true"></span>
                      <span class="pt-tip-body">${renderInlineMd(tip)}</span>
                    </li>
                  `,
                )}
              </ul>
            `
            : nothing
        }

        ${
          advanceTip
            ? html`
              <div class="pt-advance">
                <ha-icon icon="mdi:arrow-right-circle-outline" aria-hidden="true"></ha-icon>
                <div class="pt-advance-body">
                  <span class="pt-advance-label">
                    ${tCard(PHASE_TIP_CARD_I18N, lang, "advance_heading")}:
                  </span>
                  ${renderInlineMd(advanceTip)}
                </div>
              </div>
            `
            : nothing
        }

        ${
          subTips.length > 0
            ? html`
              <div class="pt-substrates">
                ${subTips.map(
                  (sub) => html`
                    <div class="pt-sub-item">
                      <div class="pt-sub-head">
                        <ha-icon icon="mdi:water-percent" aria-hidden="true"></ha-icon>
                        <span class="pt-sub-name">${sub.name}</span>
                        <span class="kc-chip is-compact is-info pt-sub-vwc">VWC ${sub.vwc_band}${isGermanLang(lang) ? "\u00a0%" : "%"}</span>
                      </div>
                      <p class="pt-sub-tip">${renderInlineMd(sub.tip)}</p>
                    </div>
                  `,
                )}
              </div>
            `
            : nothing
        }

        ${
          showFooter
            ? html`
              <div class="kc-card-footer pt-footer">
                ${
                  guidePath
                    ? html`
                      <button
                        type="button"
                        class="kc-btn-secondary pt-guide-btn"
                        @click=${() => {
                          requestFieldGuideDeepLink({
                            tab: "targets",
                            ...(d.entry_id ? { entryId: d.entry_id } : {}),
                            ...(d.growbox ? { growbox: d.growbox } : {}),
                          });
                          navigateToLovelacePath(guidePath);
                        }}
                      >
                        <ha-icon icon="mdi:book-open-variant" aria-hidden="true"></ha-icon>
                        <span>${tCard(PHASE_TIP_CARD_I18N, lang, "open_field_guide")}</span>
                        <ha-icon
                          class="kc-drill-icon pt-guide-chev"
                          icon="mdi:chevron-right"
                          aria-hidden="true"
                        ></ha-icon>
                      </button>
                    `
                    : nothing
                }
                ${
                  hasInAppChapter && chapterParts
                    ? html`
                      <button
                        type="button"
                        class="pt-chapter-link"
                        data-action="open-handbook-chapter"
                        @click=${() => {
                          requestFieldGuideDeepLink({
                            tab: "chapters",
                            handbookMode: "chapters",
                            ...(chapterNum ? { chapterNum } : {}),
                            ...(d.entry_id ? { entryId: d.entry_id } : {}),
                            ...(d.growbox ? { growbox: d.growbox } : {}),
                          });
                          navigateToLovelacePath(guidePath);
                        }}
                      >${chapterParts.prefix}<span class="pt-chapter-tail">${chapterParts.tail}<ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></span></button>
                    `
                    : hasExternalChapter && chapterParts
                      ? html`
                        <a
                          class="pt-chapter-link"
                          href=${d.chapter_url!}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="${d.chapter_label} (${tCard(PHASE_TIP_CARD_I18N, lang, "opens_in_new_tab")})"
                        >${chapterParts.prefix}<span class="pt-chapter-tail">${chapterParts.tail}<ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon></span></a>
                      `
                      : nothing
                }
              </div>
            `
            : nothing
        }
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-phase-tip-card", KrautControlPhaseTipCard);

registerCustomCard(cardMeta("kraut-control-phase-tip-card").card);
