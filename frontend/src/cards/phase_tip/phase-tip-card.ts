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
import {
  PHASE_TIP_CARD_I18N,
  type PhaseTipCardLabels,
} from "../../generated/i18n/phase_tip_card.ts";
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
import type {
  HassEntityState,
  HomeAssistant,
  PhaseTipPayload,
  PhaseTipTarget,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  buildStandardWsParams,
  dispatchMoreInfo,
  isGermanLang,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  renderCardHeader,
  resolveCardLabels,
  resolveCardLang,
  resolveFieldGuidePath,
} from "../shared.ts";
import {
  getPhaseVisualMeta,
  getTargetMetricIcon,
  type PhaseVisualMeta,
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

interface NormalizedTarget {
  readonly key: PhaseTipTarget["key"] | undefined;
  readonly label: string;
  readonly value: string;
  readonly detail: string;
}

interface NormalizedDeviation {
  readonly label: string;
  readonly configured: string;
  readonly recommended: string;
  readonly source: string;
}

interface NormalizedSubstrateTip {
  readonly name: string;
  readonly vwcBand: string;
  readonly tip: string;
}

interface ResolvedFooterMeta {
  readonly guidePath: string;
  readonly chapterLabel: string;
  readonly chapterNum: string | undefined;
  readonly safeChapterUrl: string;
  readonly hasInAppChapter: boolean;
  readonly hasExternalChapter: boolean;
  readonly showFooter: boolean;
}

const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const _CHAPTER_SEGMENT_NUM_RE = /^(\d{2})-.+$/;
const _CHAPTER_LABEL_NUM_RE = /\b(\d{2})\b/;
const _VALID_TARGET_KEYS: ReadonlySet<string> = new Set<PhaseTipTarget["key"]>([
  "temp",
  "rh",
  "vpd",
  "dli",
]);

function _isRecord(raw: unknown): raw is Readonly<Record<string, unknown>> {
  return Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);
}

function _optTrimmedString(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

function _ownTrimmedString(
  rec: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  if (!Object.hasOwn(rec, key)) return undefined;
  const val = _optTrimmedString(rec[key]);
  return val || undefined;
}

function _ownBoolean(rec: Readonly<Record<string, unknown>>, key: string): boolean | undefined {
  if (!Object.hasOwn(rec, key)) return undefined;
  return typeof rec[key] === "boolean" ? rec[key] : undefined;
}

function _hasUnsafeNavigationChars(value: string): boolean {
  if (/\s/.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    // Reject C0/DEL/C1 control chars and backslashes (`/\` protocol-relative open redirect).
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x5c) {
      return true;
    }
  }
  return false;
}

/**
 * Validate and trim an in-app Lovelace Field Guide path, returning `""` for unsafe or blank inputs.
 * Mirrors `navigateToLovelacePath` guards so unsafe paths fail closed before rendering buttons or
 * queueing `sessionStorage` deep-link handoffs.
 */
export function sanitizeGuidePath(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    _URI_SCHEME_RE.test(trimmed) ||
    _hasUnsafeNavigationChars(trimmed)
  ) {
    return "";
  }
  return trimmed;
}

function _sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== "string" || !isSafeHttpUrl(raw)) {
    return "";
  }
  return raw.trim();
}

/**
 * Extract a two-digit Field Guide chapter number from a verified HTTP(S) chapter URL's
 * filename segment (preferred) or localized chapter label.
 */
export function extractChapterNum(
  chapterUrl: string | null | undefined,
  chapterLabel: string | null | undefined,
): string | undefined {
  const safeUrl = _sanitizeHttpUrl(chapterUrl);
  if (safeUrl) {
    const pathname = new URL(safeUrl).pathname;
    const segment = pathname.slice(pathname.lastIndexOf("/") + 1);
    const urlMatch = _CHAPTER_SEGMENT_NUM_RE.exec(segment);
    if (urlMatch) return urlMatch[1];
  }
  if (typeof chapterLabel === "string") {
    const labelMatch = _CHAPTER_LABEL_NUM_RE.exec(chapterLabel);
    if (labelMatch) return labelMatch[1];
  }
  return undefined;
}

function _normalizePhaseTipConfig(raw: unknown): PhaseTipCardConfig {
  if (!_isRecord(raw)) {
    return {};
  }
  const normalized: PhaseTipCardConfig = {};
  const type = _ownTrimmedString(raw, "type");
  if (type !== undefined) normalized.type = type;
  const growbox = _ownTrimmedString(raw, "growbox");
  if (growbox !== undefined) normalized.growbox = growbox;
  const entity = _ownTrimmedString(raw, "entity");
  if (entity !== undefined) normalized.entity = entity;
  const language = _ownTrimmedString(raw, "language");
  if (language !== undefined) normalized.language = language;
  const showHeader = _ownBoolean(raw, "show_header");
  if (showHeader !== undefined) normalized.show_header = showHeader;
  // Preserve explicit `null` / blank overrides so card config can suppress in-app Field Guide links.
  if (Object.hasOwn(raw, "field_guide_path") && raw.field_guide_path !== undefined) {
    normalized.field_guide_path =
      typeof raw.field_guide_path === "string" ? raw.field_guide_path.trim() || null : null;
  }
  return normalized;
}

function _lookupOwnState(
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  entityId: string,
): HassEntityState | undefined {
  return entityId && states && Object.hasOwn(states, entityId) ? states[entityId] : undefined;
}

function _ownAttrString(attrs: Readonly<Record<string, unknown>> | undefined, key: string): string {
  if (!_isRecord(attrs) || !Object.hasOwn(attrs, key)) return "";
  const val = attrs[key];
  if (typeof val === "string") return val;
  if (typeof val === "number") return Number.isFinite(val) ? String(val) : "";
  if (typeof val === "boolean") return String(val);
  return "";
}

function _normalizeTargets(raw: unknown): NormalizedTarget[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedTarget[] = [];
  for (const item of raw) {
    if (!_isRecord(item)) continue;
    const label = _ownTrimmedString(item, "label") ?? "";
    const value = _ownTrimmedString(item, "value") ?? "";
    if (!label && !value) continue;
    const rawKey = Object.hasOwn(item, "key") ? item.key : undefined;
    const key =
      typeof rawKey === "string" && _VALID_TARGET_KEYS.has(rawKey)
        ? (rawKey as PhaseTipTarget["key"])
        : undefined;
    out.push({
      key,
      label,
      value,
      detail: _ownTrimmedString(item, "detail") ?? "",
    });
  }
  return out;
}

function _normalizeDeviations(raw: unknown): NormalizedDeviation[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedDeviation[] = [];
  for (const item of raw) {
    if (!_isRecord(item)) continue;
    const label = _ownTrimmedString(item, "label") ?? "";
    const configured = _ownTrimmedString(item, "configured") ?? "";
    const recommended = _ownTrimmedString(item, "recommended") ?? "";
    const source = _ownTrimmedString(item, "source") ?? "";
    if (!label && !configured && !recommended && !source) continue;
    out.push({ label, configured, recommended, source });
  }
  return out;
}

function _normalizeSubstrateTips(raw: unknown): NormalizedSubstrateTip[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedSubstrateTip[] = [];
  for (const item of raw) {
    if (!_isRecord(item)) continue;
    const name = _ownTrimmedString(item, "name") ?? "";
    const vwcBand = (_ownTrimmedString(item, "vwc_band") ?? "").replace(/\s*%+$/, "");
    const tip = _ownTrimmedString(item, "tip") ?? "";
    if (!name && !vwcBand && !tip) continue;
    out.push({ name, vwcBand, tip });
  }
  return out;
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
  private _restoreFocusAfterRetry = false;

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
        if (_isRecord(payload) && payload.found) {
          const entryId = _ownTrimmedString(payload, "entry_id");
          if (entryId) {
            rememberActiveGrowbox(entryId, _ownTrimmedString(payload, "growbox"));
          }
        }
      },
    });
  }

  private readonly _handleRetry = (): void => {
    this._restoreFocusAfterRetry = true;
    this._widget.retry();
  };

  protected override updated(): void {
    if (!this._restoreFocusAfterRetry || this._widget.loading || this._widget.isInFlight) {
      return;
    }
    this._restoreFocusAfterRetry = false;
    const doc = this.ownerDocument;
    const activeDocEl = doc.activeElement;
    if (activeDocEl && activeDocEl !== doc.body && activeDocEl !== this) {
      return;
    }
    const root = this.shadowRoot;
    if (!root || root.activeElement) {
      return;
    }
    const selectors = this._resolvedError()
      ? [".kc-retry-btn"]
      : [".pt-phase-btn", ".pt-guide-btn", ".pt-chapter-link"];
    for (const selector of selectors) {
      const el = root.querySelector<HTMLElement>(selector);
      if (el) {
        el.focus();
        return;
      }
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._restoreFocusAfterRetry = false;
  }

  setConfig(config: PhaseTipCardConfig): void {
    const prevGrowbox = this._config.growbox;
    const prevEntity = this._config.entity;
    const prevLang = this._config.language;
    const next = _normalizePhaseTipConfig(config);
    const targetChanged = next.growbox !== prevGrowbox || next.entity !== prevEntity;
    const langChanged = next.language !== prevLang;
    this._config = next;
    if (targetChanged) {
      this._restoreFocusAfterRetry = false;
    }
    this._widget.resetForConfig(targetChanged, false, {
      resync: targetChanged || langChanged,
    });
  }

  set hass(hass: HomeAssistant | null) {
    if (!hass) {
      this._restoreFocusAfterRetry = false;
    }
    this._widget.setHass(hass);
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  private _validData(): PhaseTipPayload | null {
    const raw = this._widget.data;
    return _isRecord(raw) ? raw : null;
  }

  private _resolvedError(): string | null {
    return _optTrimmedString(this._widget.error) || null;
  }

  getCardSize(): number {
    const data = this._validData();
    const error = this._resolvedError();
    if (error && !data?.found) {
      return 2;
    }
    if (!data) {
      return cardMeta("kraut-control-phase-tip-card").cardSize;
    }
    if (!data.found) {
      return 2;
    }
    let units = 1;
    if (this._config.show_header !== false) units += 0.6;
    if (error) units += 1;
    const deviations = _normalizeDeviations(data.deviations);
    if (deviations.length > 0) {
      units += 0.8 + Math.min(3, deviations.length) * 0.35;
    }
    const targets = _normalizeTargets(data.targets);
    if (targets.length > 0) units += targets.length > 2 ? 1.8 : 1;
    const { guidance, advanceTip } = splitAdvanceTip(data.tips);
    if (guidance.length > 0) units += Math.min(2.5, guidance.length * 0.65);
    if (advanceTip) units += 0.9;
    const subTips = _normalizeSubstrateTips(data.substrate_tips);
    if (subTips.length > 0) {
      units += Math.min(2.5, subTips.length * 1.1);
    }
    if (this._resolveFooterMeta(data).showFooter) {
      units += 0.8;
    }
    return Math.max(2, Math.min(9, Math.round(units)));
  }

  private _effectiveGuidePath(d: PhaseTipPayload): string {
    return sanitizeGuidePath(resolveFieldGuidePath(this._config, d));
  }

  private _resolveFooterMeta(d: PhaseTipPayload): ResolvedFooterMeta {
    const guidePath = this._effectiveGuidePath(d);
    const chapterLabel = _optTrimmedString(d.chapter_label);
    const safeChapterUrl = _sanitizeHttpUrl(d.chapter_url);
    const chapterNum = extractChapterNum(safeChapterUrl, chapterLabel);
    const hasInAppChapter = Boolean(guidePath && chapterLabel && (chapterNum || safeChapterUrl));
    const hasExternalChapter = !guidePath && Boolean(chapterLabel && safeChapterUrl);
    return {
      guidePath,
      chapterLabel,
      chapterNum,
      safeChapterUrl,
      hasInAppChapter,
      hasExternalChapter,
      showFooter: Boolean(guidePath) || hasInAppChapter || hasExternalChapter,
    };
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
    const growbox = this._config.growbox ?? "";
    const cfgEntity = this._config.entity ?? "";
    const states = this._widget.hass?.states;
    const data = this._validData();
    const phaseEid = _optTrimmedString(data?.phase_entity_id) || cfgEntity;
    const statusEid = _optTrimmedString(data?.status_entity_id);
    const phaseObj = _lookupOwnState(states, phaseEid);
    const phaseState = typeof phaseObj?.state === "string" ? phaseObj.state : "";
    const statusPhase = _ownAttrString(_lookupOwnState(states, statusEid)?.attributes, "phase");
    return `${lang}\0${growbox}\0${cfgEntity}\0${phaseState}\0${statusPhase}`;
  }

  private _openFieldGuideLink(
    guidePath: string,
    d: PhaseTipPayload,
    tab: "targets" | "chapters",
    chapterNum?: string,
  ): void {
    const entryId = _optTrimmedString(d.entry_id);
    const growbox = _optTrimmedString(d.growbox);
    if (entryId) {
      rememberActiveGrowbox(entryId, growbox || undefined);
    }
    requestFieldGuideDeepLink({
      tab,
      ...(tab === "chapters" ? { handbookMode: "chapters" as const } : {}),
      ...(chapterNum ? { chapterNum } : {}),
      ...(entryId ? { entryId } : {}),
      ...(growbox ? { growbox } : {}),
    });
    navigateToLovelacePath(guidePath);
  }

  private _renderPhaseRow(
    phaseMeta: PhaseVisualMeta,
    displayPhaseTitle: string,
    recipeName: string,
    phaseEid: string,
    lang: string,
    labels: PhaseTipCardLabels,
  ): TemplateResult | typeof nothing {
    if (!displayPhaseTitle && !recipeName) {
      return nothing;
    }
    const phaseActionLabel = labels.open_phase_details;
    return html`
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
    `;
  }

  private _renderDeviations(
    deviations: readonly NormalizedDeviation[],
    deviatesLabel: string,
    recShort: string,
  ): TemplateResult | typeof nothing {
    if (deviations.length === 0) {
      return nothing;
    }
    return html`
      <div
        class="pt-deviations"
        role="note"
        aria-label=${deviatesLabel || nothing}
      >
        ${
          deviatesLabel
            ? html`
              <div class="pt-dev-header">
                <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
                <span>${deviatesLabel}</span>
              </div>
            `
            : nothing
        }
        <div class="pt-dev-list">
          ${deviations.map((dev) => {
            const recText = dev.recommended
              ? recShort
                ? `${recShort} ${dev.recommended}`
                : dev.recommended
              : "";
            const metaText = [recText, dev.source].filter(Boolean).join(" · ");
            return html`
              <div class="pt-dev-row">
                ${
                  dev.label || dev.configured
                    ? html`
                      <span class="pt-dev-main">
                        ${dev.label ? html`<span class="pt-dev-label">${dev.label}</span>` : nothing}
                        ${dev.configured ? html`<span class="pt-dev-val">${dev.configured}</span>` : nothing}
                      </span>
                    `
                    : nothing
                }
                ${metaText ? html`<span class="pt-dev-meta">${metaText}</span>` : nothing}
              </div>
            `;
          })}
        </div>
      </div>
    `;
  }

  private _renderTargets(
    targets: readonly NormalizedTarget[],
    targetsLabel: string,
  ): TemplateResult | typeof nothing {
    if (targets.length === 0) {
      return nothing;
    }
    const colClass = targets.length === 2 ? "is-cols-2" : targets.length === 3 ? "is-cols-3" : "";
    return html`
      <div
        class=${colClass ? `pt-targets-grid ${colClass}` : "pt-targets-grid"}
        role="list"
        aria-label=${targetsLabel || nothing}
      >
        ${targets.map(
          (item) => html`
            <div
              class=${item.key ? `kc-kpi-tile pt-target-tile is-${item.key}` : "kc-kpi-tile pt-target-tile"}
              role="listitem"
            >
              <div class="pt-target-head">
                <ha-icon icon=${getTargetMetricIcon(item.key)} aria-hidden="true"></ha-icon>
                ${item.label ? html`<span>${item.label}</span>` : nothing}
              </div>
              ${item.value ? html`<div class="kc-kpi-val pt-target-val">${item.value}</div>` : nothing}
              ${item.detail ? html`<div class="pt-target-detail">${item.detail}</div>` : nothing}
            </div>
          `,
        )}
      </div>
    `;
  }

  private _renderTipsAndAdvance(
    guidance: readonly string[],
    advanceTip: string | null,
    labels: PhaseTipCardLabels,
  ): TemplateResult {
    return html`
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
                <span class="pt-advance-label">${labels.advance_heading}:</span>
                ${renderInlineMd(advanceTip)}
              </div>
            </div>
          `
          : nothing
      }
    `;
  }

  private _renderSubstrates(
    subTips: readonly NormalizedSubstrateTip[],
    lang: string,
  ): TemplateResult | typeof nothing {
    if (subTips.length === 0) {
      return nothing;
    }
    const pctSuffix = isGermanLang(lang) ? "\u00a0%" : "%";
    return html`
      <div class="pt-substrates">
        ${subTips.map((sub) => {
          const vwcText = sub.vwcBand ? `VWC ${sub.vwcBand}${pctSuffix}` : "";
          return html`
            <div class="pt-sub-item">
              ${
                sub.name || vwcText
                  ? html`
                    <div class="pt-sub-head">
                      <ha-icon icon="mdi:water-percent" aria-hidden="true"></ha-icon>
                      ${sub.name ? html`<span class="pt-sub-name">${sub.name}</span>` : nothing}
                      ${
                        vwcText
                          ? html`<span class="kc-chip is-compact is-info pt-sub-vwc">${vwcText}</span>`
                          : nothing
                      }
                    </div>
                  `
                  : nothing
              }
              ${sub.tip ? html`<p class="pt-sub-tip">${renderInlineMd(sub.tip)}</p>` : nothing}
            </div>
          `;
        })}
      </div>
    `;
  }

  private _renderChapterLink(
    d: PhaseTipPayload,
    footer: ResolvedFooterMeta,
    labels: PhaseTipCardLabels,
  ): TemplateResult | typeof nothing {
    if (!footer.hasInAppChapter && !footer.hasExternalChapter) {
      return nothing;
    }
    const chapterParts = splitTrailingWordForWrap(footer.chapterLabel);
    if (footer.hasInAppChapter) {
      return html`
        <button
          type="button"
          class="pt-chapter-link"
          data-action="open-handbook-chapter"
          @click=${() =>
            this._openFieldGuideLink(footer.guidePath, d, "chapters", footer.chapterNum)}
        >${chapterParts.prefix}<span class="pt-chapter-tail">${chapterParts.tail}<ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon></span></button>
      `;
    }
    return html`
      <a
        class="pt-chapter-link"
        href=${footer.safeChapterUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="${footer.chapterLabel} (${labels.opens_in_new_tab})"
      >${chapterParts.prefix}<span class="pt-chapter-tail">${chapterParts.tail}<ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon></span></a>
    `;
  }

  private _renderFooter(
    d: PhaseTipPayload,
    footer: ResolvedFooterMeta,
    labels: PhaseTipCardLabels,
  ): TemplateResult | typeof nothing {
    if (!footer.showFooter) {
      return nothing;
    }
    return html`
      <div class="kc-card-footer pt-footer">
        ${
          footer.guidePath
            ? html`
              <button
                type="button"
                class="kc-btn-secondary pt-guide-btn"
                @click=${() => this._openFieldGuideLink(footer.guidePath, d, "targets")}
              >
                <ha-icon icon="mdi:book-open-variant" aria-hidden="true"></ha-icon>
                <span>${labels.open_field_guide}</span>
                <ha-icon
                  class="kc-drill-icon pt-guide-chev"
                  icon="mdi:chevron-right"
                  aria-hidden="true"
                ></ha-icon>
              </button>
            `
            : nothing
        }
        ${this._renderChapterLink(d, footer, labels)}
      </div>
    `;
  }

  protected override render(): TemplateResult {
    const lang = this._resolvedLang();
    const labels = resolveCardLabels(PHASE_TIP_CARD_I18N, lang);
    const data = this._validData();
    const error = this._resolvedError();
    const loading = this._widget.loading;

    if (error && !data?.found) {
      return html`
        <ha-card>
          ${renderCardErrorBox({
            message: error,
            retryLabel: labels.retry,
            onRetry: this._handleRetry,
          })}
        </ha-card>
      `;
    }

    if (!data) {
      if (loading) {
        const showHeader = this._config.show_header !== false;
        return html`
          <ha-card>
            ${
              showHeader
                ? renderCardHeader({
                    icon: "mdi:book-open-page-variant-outline",
                    title: labels.heading_fallback,
                  })
                : nothing
            }
            <div class="kc-skeleton" role="status" aria-busy="true" aria-label=${labels.loading}>
              <div class="kc-skel-row" aria-hidden="true">
                <div class="kc-skel-box" style="width: 44%"></div>
                <div class="kc-skel-box" style="width: 22%"></div>
              </div>
              <div class="pt-skel-grid" aria-hidden="true">
                <div class="kc-skel-box pt-skel-tile"></div>
                <div class="kc-skel-box pt-skel-tile"></div>
                <div class="kc-skel-box pt-skel-tile"></div>
                <div class="kc-skel-box pt-skel-tile"></div>
              </div>
              <div class="kc-skel-box" style="width: 94%" aria-hidden="true"></div>
              <div class="kc-skel-box" style="width: 82%" aria-hidden="true"></div>
              <div class="kc-skel-box" style="width: 68%" aria-hidden="true"></div>
            </div>
          </ha-card>
        `;
      }
      return html`
        <ha-card>
          ${renderCardEmptyState({
            icon: "mdi:sprout-outline",
            message: labels.waiting,
          })}
        </ha-card>
      `;
    }

    if (!data.found) {
      return html`
        <ha-card>
          ${renderCardEmptyState({
            icon: "mdi:sprout-outline",
            message: _optTrimmedString(data.empty_message) || labels.empty_growbox,
          })}
        </ha-card>
      `;
    }

    const d = data;
    const showHeader = this._config.show_header !== false;
    const phaseMeta = getPhaseVisualMeta(d.phase);
    const recipeName = _optTrimmedString(d.custom_recipe_name);
    const phaseTitle = stripRecipeFromPhaseTitle(d.phase_title, recipeName);
    const phaseEid = _optTrimmedString(d.phase_entity_id);
    const deviations = _normalizeDeviations(d.deviations);
    const targets = _normalizeTargets(d.targets);
    const { guidance, advanceTip } = splitAdvanceTip(d.tips);
    const subTips = _normalizeSubstrateTips(d.substrate_tips);
    const footer = this._resolveFooterMeta(d);
    const displayPhaseTitle = phaseTitle || (phaseEid ? labels.change_phase : "");
    const headingText = _optTrimmedString(d.heading) || labels.heading_fallback;

    return html`
      <ha-card>
        ${
          showHeader
            ? renderCardHeader({
                icon: "mdi:book-open-page-variant-outline",
                title: headingText,
                growboxBadge: _optTrimmedString(d.growbox) || undefined,
              })
            : nothing
        }

        ${
          error
            ? renderCardErrorBox({
                message: error,
                retryLabel: labels.retry,
                onRetry: this._handleRetry,
                extraClass: "pt-refresh-error",
              })
            : nothing
        }

        ${this._renderPhaseRow(phaseMeta, displayPhaseTitle, recipeName, phaseEid, lang, labels)}

        ${this._renderDeviations(
          deviations,
          _optTrimmedString(d.deviates_label),
          _optTrimmedString(d.rec_short),
        )}

        ${this._renderTargets(targets, _optTrimmedString(d.targets_label))}

        ${this._renderTipsAndAdvance(guidance, advanceTip, labels)}

        ${this._renderSubstrates(subTips, lang)}

        ${this._renderFooter(d, footer, labels)}
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-phase-tip-card", KrautControlPhaseTipCard);

registerCustomCard(cardMeta("kraut-control-phase-tip-card").card);
