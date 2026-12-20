/**
 * Standalone self-hydrating Live Phase Tip Lovelace Card
 * (`custom:kraut-control-phase-tip-card`).
 *
 * Fetches contextual phase targets, custom-recipe/offset deviations, and
 * substrate guidance via WebSocket (`kraut_control/phase_tip`) and refreshes
 * automatically whenever the growbox's growth phase or user language changes.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import { extractHaErrorMessage } from "../errors.ts";
import { PHASE_TIP_CARD_I18N } from "../generated/card_i18n.ts";
import {
  getPhaseVisualMeta,
  getTargetMetricIcon,
  isSafeExternalUrl,
  parseInlineMarkdown,
  splitAdvanceTip,
  splitTrailingWord,
  stripRecipeFromPhaseTitle,
} from "../phase_tip/helpers.ts";
import { PHASE_TIP_STYLES } from "../phase_tip/styles.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_BUTTON_STYLES, KC_CARD_CHROME_STYLES, KC_TOKENS } from "../styles/tokens.ts";
import type { HomeAssistant, PhaseTipPayload, PhaseTipTarget } from "../types.ts";
import { cardMeta } from "./meta.ts";
import { dispatchMoreInfo, navigateToLovelacePath, resolveCardLang, tCard } from "./shared.ts";

export interface PhaseTipCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  language?: string;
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
  static override styles = [KC_TOKENS, KC_CARD_CHROME_STYLES, KC_BUTTON_STYLES, PHASE_TIP_STYLES];

  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
  };

  static getStubConfig(): PhaseTipCardConfig {
    return cardMeta("kraut-control-phase-tip-card").stubConfig() as unknown as PhaseTipCardConfig;
  }

  private _hass: HomeAssistant | null = null;
  private _lastFetchKey = "";
  private _fetchSeq = 0;
  private _retryAfterMs = 0;

  declare private _config: PhaseTipCardConfig;
  declare private _data: PhaseTipPayload | null;
  declare private _loading: boolean;
  declare private _error: string | null;

  constructor() {
    super();
    this._config = {};
    this._data = null;
    this._loading = false;
    this._error = null;
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._fetchSeq += 1;
    this._loading = false;
  }

  setConfig(config: PhaseTipCardConfig): void {
    this._config = config || {};
    this._lastFetchKey = "";
    this._retryAfterMs = 0;
    if (this._hass) {
      void this._maybeRefresh();
    }
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    if (hass) {
      void this._maybeRefresh();
    } else {
      this._fetchSeq += 1;
      this._loading = false;
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    return 4;
  }

  getGridOptions(): { columns: number | string; rows: string } {
    return { columns: "full", rows: "auto" };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._hass, this._config.language);
  }

  // Watch both `phase_entity_id` and `status_entity_id.attributes.phase` so phase changes refresh
  // even if only one entity exists or updates first, while ignoring unrelated `hass` ticks.
  private _computeWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox || "";
    const cfgEntity = this._config.entity || "";
    const states = this._hass?.states;
    const phaseEid = this._data?.phase_entity_id || cfgEntity;
    const statusEid = this._data?.status_entity_id || "";
    const phaseState = phaseEid && states ? (states[phaseEid]?.state ?? "") : "";
    const statusPhase =
      statusEid && states ? String(states[statusEid]?.attributes?.phase ?? "") : "";
    return `${lang}|${growbox}|${cfgEntity}|${phaseState}|${statusPhase}`;
  }

  private _handleRetry(): void {
    this._retryAfterMs = 0;
    this._lastFetchKey = "";
    void this._maybeRefresh();
  }

  private async _maybeRefresh(): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function") return;
    const nextKey = this._computeWatchKey();
    if (
      nextKey === this._lastFetchKey &&
      (this._data !== null || this._loading || Date.now() < this._retryAfterMs)
    ) {
      return;
    }
    this._lastFetchKey = nextKey;

    const seq = ++this._fetchSeq;
    this._loading = true;
    this._error = null;
    try {
      const wsMsg: Record<string, unknown> = {
        type: "kraut_control/phase_tip",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) {
        wsMsg.growbox = this._config.growbox;
      }
      if (this._config.entity) {
        wsMsg.entity_id = this._config.entity;
      }
      const payload = await this._hass.callWS<PhaseTipPayload>(wsMsg);
      if (seq !== this._fetchSeq) return;
      this._data = payload;
      this._retryAfterMs = 0;
      // Recompute after populating `_data` so newly discovered entity IDs do not trigger an
      // immediate duplicate fetch on the next `hass` tick.
      this._lastFetchKey = this._computeWatchKey();
    } catch (err) {
      if (seq !== this._fetchSeq) return;
      this._error = extractHaErrorMessage(err);
      // 15 s backoff prevents hammering WebSocket on every `hass` tick after an error.
      this._retryAfterMs = Date.now() + 15000;
    } finally {
      if (seq === this._fetchSeq) {
        this._loading = false;
      }
    }
  }

  private _renderTargets(d: PhaseTipPayload): TemplateResult | typeof nothing {
    const targets: PhaseTipTarget[] = Array.isArray(d.targets) ? d.targets : [];
    if (targets.length > 0) {
      const colClass = targets.length === 2 ? "is-cols-2" : targets.length === 3 ? "is-cols-3" : "";
      return html`
        <div class="pt-targets-grid ${colClass}">
          ${targets.map(
            (item) => html`
              <div class="pt-target-tile is-${item.key}">
                <div class="pt-target-head">
                  <ha-icon icon=${getTargetMetricIcon(item.key)} aria-hidden="true"></ha-icon>
                  <span>${item.label}</span>
                </div>
                <div class="pt-target-val">${item.value}</div>
                ${item.detail ? html`<div class="pt-target-detail">${item.detail}</div>` : nothing}
              </div>
            `,
          )}
        </div>
      `;
    }
    if (d.targets_summary) {
      return html`
        <div class="pt-targets-fallback">
          ${d.targets_label ? html`<span class="pt-targets-fallback-lbl">${d.targets_label}:</span>` : nothing}
          <span class="pt-targets-fallback-val">${d.targets_summary}</span>
        </div>
      `;
    }
    return nothing;
  }

  protected override render(): TemplateResult {
    const lang = this._resolvedLang();

    if (this._error) {
      return html`
        <ha-card>
          <div class="kc-error-box" role="alert">
            <span class="kc-error-msg">
              <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
              <span>${this._error}</span>
            </span>
            <button type="button" class="kc-retry-btn" @click=${this._handleRetry}>
              <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
              <span>${tCard(PHASE_TIP_CARD_I18N, lang, "retry")}</span>
            </button>
          </div>
        </ha-card>
      `;
    }

    if (!this._data) {
      if (this._loading) {
        const loadingLabel = tCard(PHASE_TIP_CARD_I18N, lang, "loading");
        return html`
          <ha-card>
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
          <div class="kc-empty-state">
            <ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon>
            <span>${tCard(PHASE_TIP_CARD_I18N, lang, "waiting")}</span>
          </div>
        </ha-card>
      `;
    }

    if (!this._data.found) {
      return html`
        <ha-card>
          <div class="kc-empty-state">
            <ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon>
            <span>
              ${this._data.empty_message || tCard(PHASE_TIP_CARD_I18N, lang, "empty_growbox")}
            </span>
          </div>
        </ha-card>
      `;
    }

    const d = this._data;
    const showHeader = this._config.show_header !== false;
    const phaseMeta = getPhaseVisualMeta(d.phase);
    const recipeName = typeof d.custom_recipe_name === "string" ? d.custom_recipe_name.trim() : "";
    const phaseTitle = stripRecipeFromPhaseTitle(d.phase_title || "", recipeName);
    const phaseEid = typeof d.phase_entity_id === "string" ? d.phase_entity_id.trim() : "";
    const deviations = Array.isArray(d.deviations) ? d.deviations : [];
    const { guidance, advanceTip } = splitAdvanceTip(Array.isArray(d.tips) ? d.tips : []);
    const subTips = Array.isArray(d.substrate_tips) ? d.substrate_tips : [];
    const guidePath = typeof d.field_guide_path === "string" ? d.field_guide_path.trim() : "";
    const hasChapterLink = Boolean(d.chapter_label) && isSafeExternalUrl(d.chapter_url);
    const chapterParts = hasChapterLink ? splitTrailingWord(d.chapter_label || "") : null;
    const showFooter = Boolean(guidePath) || hasChapterLink;
    const displayPhaseTitle =
      phaseTitle || (phaseEid ? tCard(PHASE_TIP_CARD_I18N, lang, "change_phase") : "");

    return html`
      <ha-card>
        ${
          showHeader
            ? html`
              <div class="kc-card-header">
                <div class="kc-card-title">
                  <ha-icon
                    icon="mdi:book-open-page-variant-outline"
                    aria-hidden="true"
                  ></ha-icon>
                  <span>${d.heading}</span>
                </div>
                ${
                  d.growbox
                    ? html`
                      <div class="kc-card-header-badges">
                        <span class="kc-badge">${d.growbox}</span>
                      </div>
                    `
                    : nothing
                }
              </div>
            `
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
                        title=${tCard(PHASE_TIP_CARD_I18N, lang, "open_phase_details")}
                        @click=${() => dispatchMoreInfo(this, phaseEid)}
                      >
                        <ha-icon
                          class="pt-phase-icon is-${phaseMeta.tone}"
                          icon=${phaseMeta.icon}
                          aria-hidden="true"
                        ></ha-icon>
                        <span class="pt-phase-title">${displayPhaseTitle}</span>
                        <ha-icon
                          class="pt-phase-drill"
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
                      <span class="pt-recipe-badge">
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
              <div class="pt-deviations" role="status">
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
              <ul class="pt-tips-list">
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
                        <span class="pt-sub-vwc">VWC ${sub.vwc_band}%</span>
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
              <div class="pt-footer">
                ${
                  guidePath
                    ? html`
                      <button
                        type="button"
                        class="kc-btn-secondary pt-guide-btn"
                        @click=${() => navigateToLovelacePath(guidePath)}
                      >
                        <ha-icon icon="mdi:book-open-variant" aria-hidden="true"></ha-icon>
                        <span>${tCard(PHASE_TIP_CARD_I18N, lang, "open_field_guide")}</span>
                        <ha-icon
                          class="pt-guide-chev"
                          icon="mdi:chevron-right"
                          aria-hidden="true"
                        ></ha-icon>
                      </button>
                    `
                    : nothing
                }
                ${
                  hasChapterLink && chapterParts
                    ? html`
                      <a
                        class="pt-chapter-link"
                        href=${d.chapter_url!}
                        target="_blank"
                        rel="noopener noreferrer"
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

registerCustomCard({
  type: "kraut-control-phase-tip-card",
  name: "KrautControl Phase Tip",
  description:
    "Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",
  preview: true,
});
