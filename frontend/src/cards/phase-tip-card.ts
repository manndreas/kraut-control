/**
 * Standalone self-hydrating Live Phase Tip Lovelace Card
 * (`custom:kraut-control-phase-tip-card`).
 *
 * Fetches contextual phase targets, custom-recipe/offset deviations, and
 * substrate guidance via WebSocket (`kraut_control/phase_tip`) and refreshes
 * automatically whenever the growbox's growth phase or user language changes.
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { extractHaErrorMessage } from "../errors.ts";
import { PHASE_TIP_CARD_I18N } from "../generated/card_i18n.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_TOKENS } from "../styles/tokens.ts";
import type { HomeAssistant, PhaseTipPayload } from "../types.ts";
import { resolveCardLang, tCard } from "./shared.ts";

export interface PhaseTipCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  language?: string;
}

export class KrautControlPhaseTipCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    css`
      ha-card {
        padding: 14px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }
      .pt-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--kc-divider);
      }
      .pt-heading {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .pt-tent-badge {
        display: inline-block;
        padding: 3px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        border: 1px solid var(--kc-divider);
      }
      .pt-summary {
        font-size: var(--kc-font-m);
        line-height: var(--kc-lh-normal);
        margin-bottom: 8px;
      }
      .pt-targets {
        display: inline-block;
        padding: 2px 7px;
        border-radius: var(--kc-radius-s);
        font-family: var(--code-font-family, monospace);
        font-size: var(--kc-font-s);
        background: var(--kc-surface-subtle);
      }
      .pt-deviations {
        margin: 8px 0 10px;
        padding: 8px 10px;
        border-radius: var(--kc-radius-s);
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 8%,
          transparent
        );
        font-size: var(--kc-font-s);
        line-height: var(--kc-lh-normal);
      }
      .pt-list {
        margin: 6px 0 10px;
        padding-left: 18px;
        font-size: var(--kc-font-m);
        line-height: var(--kc-lh-normal);
      }
      .pt-list li {
        margin-bottom: 4px;
      }
      .pt-footer {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        padding-top: 8px;
        border-top: 1px solid var(--kc-divider);
        font-size: var(--kc-font-s);
      }
      .pt-link {
        color: var(--primary-color, #03a9f4);
        font-weight: 600;
        text-decoration: none;
      }
      .pt-link:hover {
        text-decoration: underline;
      }
      .pt-hint {
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }
      .pt-error {
        font-size: var(--kc-font-m);
        color: var(--error-color, #d9534f);
      }
    `,
  ];

  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
  };

  static getStubConfig(): PhaseTipCardConfig {
    return {
      type: "custom:kraut-control-phase-tip-card",
      show_header: true,
    };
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
    return { columns: 12, rows: "auto" };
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

  protected override render(): TemplateResult {
    const lang = this._resolvedLang();
    if (this._error) {
      return html`
        <ha-card>
          <div class="pt-error" role="alert">${this._error}</div>
        </ha-card>
      `;
    }
    if (!this._data) {
      return html`
        <ha-card>
          <div class="pt-hint">
            ${tCard(PHASE_TIP_CARD_I18N, lang, this._loading ? "loading" : "waiting")}
          </div>
        </ha-card>
      `;
    }
    if (!this._data.found) {
      return html`
        <ha-card>
          <div class="pt-hint">
            ${this._data.empty_message || tCard(PHASE_TIP_CARD_I18N, lang, "empty_growbox")}
          </div>
        </ha-card>
      `;
    }

    const d = this._data;
    const showHeader = this._config.show_header !== false;
    const deviations = Array.isArray(d.deviations) ? d.deviations : [];
    const tips = Array.isArray(d.tips) ? d.tips : [];
    const subTips = Array.isArray(d.substrate_tips) ? d.substrate_tips : [];

    return html`
      <ha-card>
        ${
          showHeader
            ? html`
              <div class="pt-header">
                <div class="pt-heading">📖 ${d.heading}</div>
                ${d.growbox ? html`<span class="pt-tent-badge">${d.growbox}</span>` : nothing}
              </div>
            `
            : nothing
        }

        <div class="pt-summary">
          <strong>${d.phase_title}</strong>
          ${
            d.targets_summary
              ? html` · ${d.targets_label}:
                <span class="pt-targets">${d.targets_summary}</span>`
              : nothing
          }
        </div>

        ${
          deviations.length > 0
            ? html`
              <div class="pt-deviations">
                <em>${d.deviates_label}:</em>
                ${deviations.map(
                  (dev, idx) => html`
                    ${idx > 0 ? " · " : " "}
                    ${dev.label} <code>${dev.configured}</code>
                    (${d.rec_short} <code>${dev.recommended}</code>,
                    ${dev.source})
                  `,
                )}
              </div>
            `
            : nothing
        }

        ${
          tips.length > 0 || subTips.length > 0
            ? html`
              <ul class="pt-list">
                ${tips.map((tip) => html`<li>${tip}</li>`)}
                ${subTips.map(
                  (sub) => html`
                    <li>
                      <strong>
                        ${sub.label} (${sub.name}, VWC <code>${sub.vwc_band}%</code>):
                      </strong>
                      ${sub.tip}
                    </li>
                  `,
                )}
              </ul>
            `
            : nothing
        }

        ${
          d.chapter_url && d.chapter_label && /^https?:\/\//i.test(d.chapter_url)
            ? html`
              <div class="pt-footer">
                <a
                  class="pt-link"
                  href=${d.chapter_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  ${d.chapter_label} ↗
                </a>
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
