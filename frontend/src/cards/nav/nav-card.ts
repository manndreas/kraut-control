/**
 * Reactive Subview Navigation Card (`custom:kraut-control-nav-card`).
 *
 * Compact Home Assistant-native navigation list for a growbox main tab linking
 * to the two detail subviews without F5 lag:
 * 1. Grow Journal & History  (`Day 9 · 8 photos · 2 notes`)
 * 2. Devices & Control       (`3 / 4 active`, with WCAG AA icon badges for pauses/faults)
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { IntervalController } from "../../controllers/interval.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { NAV_CARD_I18N, type NavCardI18nKey } from "../../generated/i18n/nav_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { akfDisplayPercent } from "../../shared/format.ts";
import { KC_CARD_CHROME_STYLES, KC_TOKENS } from "../../styles/tokens.ts";
import type { HomeAssistant, NavSummaryPayload } from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLabels,
  resolveCardLang,
  resolveNavigationPath,
  tCard,
} from "../shared.ts";

export { resolveNavigationPath };

export interface NavCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  language?: string;
  journal_path?: string;
  devices_path?: string;
  show_journal?: boolean;
  show_devices?: boolean;
}

// Fallback poll interval for photo/note counts (not HA entity states) when WS push is absent;
// becomes a no-op whenever `_wsSub` holds an active subscription.
const _BG_REFRESH_MS = 60_000;

function _safeNonNegInt(raw: unknown, fallback = 0): number {
  const num = Number(raw);
  return Number.isFinite(num) ? Math.max(0, Math.floor(num)) : fallback;
}

/** Format the live subtitle for the Journal & History navigation row. */
export function formatJournalNavSubtitle(data: NavSummaryPayload, lang?: string): string {
  const labels = resolveCardLabels(NAV_CARD_I18N, lang ?? data.language);
  const day = Math.max(1, _safeNonNegInt(data.run_day, 1));
  const photos = _safeNonNegInt(data.snapshot_count, 0);
  const notes = _safeNonNegInt(data.journal_count, 0);
  const parts: string[] = [labels.day_count.replace("{count}", String(day))];
  if (data.has_camera || photos > 0) {
    const photoTpl = photos === 1 ? labels.photo_singular : labels.photo_plural;
    parts.push(photoTpl.replace("{count}", String(photos)));
  }
  const noteTpl = notes === 1 ? labels.note_singular : labels.note_plural;
  parts.push(noteTpl.replace("{count}", String(notes)));
  return parts.join(" · ");
}

/**
 * Format the live subtitle for the Devices & Control navigation row.
 *
 * Shows calm `active / total` ratios without repeating `0 paused` or
 * duplicating the right-hand pause badge. When both faults and paused devices
 * exist simultaneously, the fault badge occupies the right slot so the pause
 * count is preserved cleanly in the subtitle.
 */
export function formatDevicesNavSubtitle(data: NavSummaryPayload, lang?: string): string {
  const labels = resolveCardLabels(NAV_CARD_I18N, lang ?? data.language);
  const total = _safeNonNegInt(data.devices_total, 0);
  const active = Math.min(total, _safeNonNegInt(data.devices_active, 0));
  const paused = _safeNonNegInt(data.devices_paused, 0);
  const faults = _safeNonNegInt(data.devices_fault, 0);
  if (total === 0) {
    return labels.no_devices;
  }
  const activeText = labels.active_of_total
    .replace("{active}", String(active))
    .replace("{total}", String(total));
  if (faults > 0 && paused > 0) {
    const pausedText = labels.paused_count.replace("{count}", String(paused));
    return `${activeText} · ${pausedText}`;
  }
  return activeText;
}

/** Format the fault badge with proper singular/plural grammar. */
export function formatFaultBadgeLabel(
  count: number,
  data: NavSummaryPayload | null,
  lang?: string,
): string {
  const num = Number(count);
  const safeCount = Number.isFinite(num) ? Math.max(1, Math.round(num)) : 1;
  const labels = resolveCardLabels(NAV_CARD_I18N, lang ?? data?.language);
  const tpl = safeCount === 1 ? labels.fault_badge_singular : labels.fault_badge_plural;
  return tpl.replace("{count}", String(safeCount));
}

export class KrautControlNavCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    css`
      :host {
        --nav-primary-accent: color-mix(
          in srgb,
          var(--primary-color, #03a9f4) 68%,
          var(--primary-text-color)
        );
        --nav-journal-accent: color-mix(in srgb, #26a69a 72%, var(--primary-text-color));
        --nav-muted-on-subtle: color-mix(
          in srgb,
          var(--secondary-text-color) 70%,
          var(--primary-text-color)
        );
      }

      ha-card {
        overflow: hidden;
        padding: 0;
      }

      .nav-list {
        display: flex;
        flex-direction: column;
      }

      /* Exact native HA hui-tile-card baseline: 10px left + 36px icon + 10px gap = 56px text X-edge. */
      .nav-row {
        appearance: none;
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        min-height: 56px;
        padding: 10px 12px 10px 10px;
        margin: 0;
        border: none;
        border-bottom: 1px solid var(--kc-divider);
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
        transition: background-color 0.14s ease;
      }

      .nav-row:last-child {
        border-bottom: none;
      }

      .nav-row:hover {
        background: var(--kc-hover-bg);
      }

      .nav-row:active {
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
      }

      .nav-row:hover .nav-sub,
      .nav-row:active .nav-sub {
        color: var(--nav-muted-on-subtle);
      }

      /* Use valid inset box-shadow inside overflow:hidden ha-card so the AA ring never clips. */
      .nav-row:focus-visible {
        outline: none;
        box-shadow: inset 0 0 0 2px var(--nav-primary-accent);
      }

      .nav-row:first-child:focus-visible {
        border-top-left-radius: var(--ha-card-border-radius, 12px);
        border-top-right-radius: var(--ha-card-border-radius, 12px);
      }

      .nav-row:last-child:focus-visible {
        border-bottom-left-radius: var(--ha-card-border-radius, 12px);
        border-bottom-right-radius: var(--ha-card-border-radius, 12px);
      }

      .nav-list.has-footer .nav-row:last-child:focus-visible {
        border-bottom-left-radius: 0;
        border-bottom-right-radius: 0;
      }

      .nav-icon-wrap {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: color-mix(
          in srgb,
          var(--primary-color, #03a9f4) 16%,
          transparent
        );
        color: var(--nav-primary-accent);
      }

      .nav-icon-wrap.is-journal {
        background: color-mix(in srgb, #26a69a 16%, transparent);
        color: var(--nav-journal-accent);
      }

      .nav-icon-wrap.is-warn {
        background: color-mix(
          in srgb,
          var(--warning-color, #f59e0b) 18%,
          transparent
        );
        color: var(--kc-warn-accent);
      }

      .nav-icon-wrap.is-danger {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 18%,
          transparent
        );
        color: var(--error-color, #e53935);
      }

      .nav-icon-wrap ha-icon {
        --mdc-icon-size: 22px;
      }

      .nav-text {
        flex: 1 1 auto;
        min-width: 0;
        min-height: 36px;
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 0;
      }

      .nav-title {
        font-size: var(--kc-font-m, 0.875rem);
        font-weight: var(--ha-font-weight-medium, 500);
        line-height: 20px;
        letter-spacing: 0.1px;
        color: var(--primary-text-color);
        overflow-wrap: anywhere;
      }

      .nav-sub {
        font-size: var(--kc-font-xs, 0.75rem);
        font-weight: 400;
        line-height: 16px;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        overflow-wrap: anywhere;
      }

      /* Exact 56px standalone skeleton rows (10+10 pad + 20px title + 16px subtitle = 56px). */
      .nav-skel-row {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 56px;
        padding: 10px 12px 10px 10px;
        border-bottom: 1px solid var(--kc-divider);
      }

      .nav-skel-row:last-child {
        border-bottom: none;
      }

      .nav-skel-title {
        display: block;
        height: 14px;
        width: 124px;
        max-width: 58%;
        margin: 3px 0;
        border-radius: 4px;
      }

      /* Exact 16px vertical slot (12px bar + 2px top/bottom margin) for zero CLS on hydration. */
      .nav-sub-skel {
        display: block;
        height: 12px;
        width: 148px;
        max-width: 72%;
        margin: 2px 0;
        border-radius: 4px;
      }

      .nav-right {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      /* WCAG 2.1 AA pill badges: primary-text-color + colored semantic icon (Light & Dark safe). */
      .nav-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        line-height: 1.25;
        font-variant-numeric: tabular-nums;
        color: var(--primary-text-color);
        white-space: nowrap;
      }

      .nav-badge ha-icon {
        --mdc-icon-size: 14px;
        flex-shrink: 0;
      }

      .nav-badge.is-warn {
        background: color-mix(
          in srgb,
          var(--warning-color, #f59e0b) 13%,
          transparent
        );
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #f59e0b) 42%, transparent);
      }

      .nav-badge.is-warn ha-icon {
        color: var(--kc-warn-accent);
      }

      .nav-badge.is-danger {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 13%,
          transparent
        );
        border: 1px solid
          color-mix(in srgb, var(--error-color, #e53935) 42%, transparent);
      }

      .nav-badge.is-danger ha-icon {
        color: var(--error-color, #e53935);
      }

      .nav-chevron {
        --mdc-icon-size: 20px;
        color: var(--secondary-text-color);
        opacity: 0.85;
        transition: opacity 0.14s ease, transform 0.14s ease, color 0.14s ease;
      }

      .nav-row:hover .nav-chevron {
        opacity: 1;
        color: var(--nav-primary-accent);
        transform: translateX(2px);
      }

      .nav-err-wrap {
        padding: 10px 12px;
      }

      .nav-counter-fallback {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        padding: 7px 12px 7px 14px;
        border-top: 1px solid var(--kc-divider);
        background: var(--kc-surface-subtle);
        font-size: var(--kc-font-xs);
        line-height: 1.3;
        color: var(--nav-muted-on-subtle);
      }

      .nav-counter-msg {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }

      .nav-counter-msg ha-icon {
        --mdc-icon-size: 15px;
        flex-shrink: 0;
      }

      .nav-counter-fallback .kc-retry-btn {
        min-height: 26px;
        padding: 3px 9px;
      }

      .nav-empty-wrap {
        padding: 12px 14px;
      }

      @container (max-width: 340px) {
        .nav-badge {
          padding: 2px 7px;
          gap: 3px;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .nav-row,
        .nav-chevron {
          transition: none;
        }
        .nav-row:hover .nav-chevron {
          transform: none;
        }
      }
    `,
  ];

  static override properties = {
    _config: { state: true },
  };

  static getStubConfig(): NavCardConfig {
    return cardMeta("kraut-control-nav-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-nav-card");
  }

  private readonly _poll = new IntervalController(this);
  private readonly _widget: WidgetDataController<NavSummaryPayload>;
  private _hasConfig = false;
  private _restoreFocusAfterRetry = false;

  declare private _config: NavCardConfig;

  constructor() {
    super();
    this._config = {};
    this._widget = new WidgetDataController<NavSummaryPayload>(this, {
      subscribeType: "kraut_control/subscribe_nav_summary",
      fallbackType: "kraut_control/nav_summary",
      retryCooldownMs: 15_000,
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
    });
  }

  private readonly _triggerBackgroundRefresh = (): void => {
    if (this._widget.isSubscribed) return;
    if (
      typeof document !== "undefined" &&
      (document.hidden || document.visibilityState === "hidden")
    ) {
      return;
    }
    this._widget.invalidateWatchKey();
    if (this._widget.hass && Date.now() >= this._widget.retryAfterMs) {
      void this._widget.refresh();
    }
  };

  private _syncPoll(): void {
    const canPoll = typeof this._widget.hass?.callWS === "function";
    const needsPoll = this.isConnected && canPoll && !this._widget.isSubscribed;
    if (!needsPoll) {
      this._poll.stop();
      return;
    }
    if (!this._poll.running) {
      this._poll.ensure(this._triggerBackgroundRefresh, _BG_REFRESH_MS, {
        pauseWhenHidden: true,
        onVisible: this._triggerBackgroundRefresh,
      });
    }
  }

  private readonly _handleRetry = (): void => {
    this._restoreFocusAfterRetry = true;
    this._widget.retry();
  };

  override connectedCallback(): void {
    super.connectedCallback();
    this._syncPoll();
  }

  protected override updated(): void {
    this._syncPoll();
    if (this._restoreFocusAfterRetry && !this._widget.loading) {
      if (!this._widget.error) {
        if (this._widget.data || this.shadowRoot?.querySelector("button.nav-row")) {
          this._restoreFocusAfterRetry = false;
          if (!this.shadowRoot?.activeElement) {
            this.shadowRoot?.querySelector<HTMLButtonElement>("button.nav-row")?.focus();
          }
        }
      } else {
        this._restoreFocusAfterRetry = false;
        if (!this.shadowRoot?.activeElement) {
          this.shadowRoot?.querySelector<HTMLButtonElement>(".kc-retry-btn")?.focus();
        }
      }
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._restoreFocusAfterRetry = false;
    this._poll.stop();
  }

  setConfig(config: NavCardConfig): void {
    const prevGrowbox = this._config.growbox;
    const prevEntity = this._config.entity;
    const prevLang = this._config.language;
    this._hasConfig = true;
    this._config = config || {};
    const targetChanged =
      this._config.growbox !== prevGrowbox || this._config.entity !== prevEntity;
    const langChanged = this._config.language !== prevLang;
    if (targetChanged) {
      this._restoreFocusAfterRetry = false;
    }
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

  private _resolveEffectiveRows(data: NavSummaryPayload | null): {
    journalPath: string;
    devicesPath: string;
    showJournal: boolean;
    showDevices: boolean;
    showInitialSkeleton: boolean;
  } {
    const d = data?.found ? data : null;
    const cfgJournal =
      typeof this._config.journal_path === "string" ? this._config.journal_path.trim() : "";
    const cfgDevices =
      typeof this._config.devices_path === "string" ? this._config.devices_path.trim() : "";
    const journalAllowed = this._config.show_journal !== false;
    const devicesAllowed = this._config.show_devices !== false;
    const journalPath = journalAllowed ? cfgJournal || d?.journal_path?.trim() || "" : "";
    const devicesPath = devicesAllowed ? cfgDevices || d?.devices_path?.trim() || "" : "";
    const showJournal = Boolean(journalPath);
    const showDevices = Boolean(devicesPath);
    const showInitialSkeleton =
      !showJournal &&
      !showDevices &&
      !data &&
      !this._widget.error &&
      this._widget.loading &&
      (journalAllowed || devicesAllowed);
    return { journalPath, devicesPath, showJournal, showDevices, showInitialSkeleton };
  }

  getCardSize(): number {
    if (!this._hasConfig) {
      return cardMeta("kraut-control-nav-card").cardSize;
    }
    const data = this._widget.data;
    const error = this._widget.error;
    if (data && !data.found && !error) {
      return 1;
    }
    const { showJournal, showDevices, showInitialSkeleton } = this._resolveEffectiveRows(data);
    if (showInitialSkeleton) {
      const skelRows =
        (this._config.show_journal !== false ? 1 : 0) +
        (this._config.show_devices !== false ? 1 : 0);
      return Math.max(1, skelRows);
    }
    const rowCount = (showJournal ? 1 : 0) + (showDevices ? 1 : 0);
    if (rowCount === 0) {
      return 1;
    }
    return rowCount + (error ? 1 : 0);
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-nav-card").gridOptions };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._widget.hass, this._config.language);
  }

  private _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = { language: this._resolvedLang() };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    return params;
  }

  // Gates fallback `callWS` polling against unrelated HA state ticks when WS push is absent.
  private _computeWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox || "";
    const cfgEntity = this._config.entity || "";
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const statusEid = data?.status_entity_id || cfgEntity;
    const runDayEid = data?.run_day_entity_id || "";
    const phaseEid = data?.phase_entity_id || "";
    const akfEid = data?.carbon_filter_entity_id || "";
    const statusObj = statusEid && states ? states[statusEid] : undefined;
    const statusSig = statusObj
      ? `${statusObj.state}|${String(statusObj.attributes?.excluded_actuators_count ?? "")}|${String(statusObj.attributes?.manual_override_active ?? "")}|${statusObj.last_updated ?? ""}`
      : "";
    const runDayState = runDayEid && states ? (states[runDayEid]?.state ?? "") : "";
    const phaseState = phaseEid && states ? (states[phaseEid]?.state ?? "") : "";
    const akfState = akfEid && states ? (states[akfEid]?.state ?? "") : "";
    const actSigs = (data?.actuator_entity_ids ?? [])
      .map((eid) => (states ? (states[eid]?.state ?? "") : ""))
      .join(",");
    return `${lang}|${growbox}|${cfgEntity}|${statusSig}|${runDayState}|${phaseState}|${akfState}|${actSigs}`;
  }

  private _lbl(key: NavCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(NAV_CARD_I18N, this._resolvedLang(), key, params);
  }

  // Trigger Home Assistant's client-side SPA router without a full page reload.
  private _navigate(targetPath: string | undefined): void {
    navigateToLovelacePath(targetPath);
  }

  private _renderSubtitle(text: string | null): TemplateResult | typeof nothing {
    if (text !== null) {
      return html`<span class="nav-sub">${text}</span>`;
    }
    if (this._widget.error) {
      return nothing;
    }
    return html`<span class="nav-sub-skel kc-skel-box" aria-busy="true"></span>`;
  }

  private _renderStandaloneSkeleton(): TemplateResult {
    const count =
      (this._config.show_journal !== false ? 1 : 0) + (this._config.show_devices !== false ? 1 : 0);
    const rows = Array.from({ length: Math.max(1, count) });
    return html`
      <ha-card>
        <div
          class="nav-list"
          role="status"
          aria-busy="true"
          aria-label=${this._lbl("loading")}
        >
          ${rows.map(
            () => html`
              <div class="nav-skel-row">
                <span class="kc-skel-box kc-skel-circle" aria-hidden="true"></span>
                <span class="nav-text">
                  <span class="nav-skel-title kc-skel-box" aria-hidden="true"></span>
                  <span class="nav-sub-skel kc-skel-box" aria-hidden="true"></span>
                </span>
              </div>
            `,
          )}
        </div>
      </ha-card>
    `;
  }

  protected override render(): TemplateResult {
    const data = this._widget.data;
    const error = this._widget.error;
    if (data && !data.found && !error) {
      return html`
        <ha-card>
          <div class="nav-empty-wrap">
            ${renderCardEmptyState({
              icon: "mdi:sprout-outline",
              message: data.empty_message || this._lbl("empty_growbox"),
            })}
          </div>
        </ha-card>
      `;
    }

    const d = data?.found ? data : null;
    const lang = this._resolvedLang();
    const { journalPath, devicesPath, showJournal, showDevices, showInitialSkeleton } =
      this._resolveEffectiveRows(data);

    if (showInitialSkeleton) {
      return this._renderStandaloneSkeleton();
    }

    const hasRows = showJournal || showDevices;

    if (!hasRows && !error) {
      return html`
        <ha-card>
          <div class="nav-empty-wrap">
            ${renderCardEmptyState({
              icon: "mdi:compass-off-outline",
              message: this._lbl("no_links"),
            })}
          </div>
        </ha-card>
      `;
    }

    const paused = _safeNonNegInt(d?.devices_paused, 0);
    const faults = _safeNonNegInt(d?.devices_fault, 0);
    const akfStatus = d?.carbon_filter_status ?? null;
    const akfWearPct =
      typeof d?.carbon_filter_wear_pct === "number" && Number.isFinite(d.carbon_filter_wear_pct)
        ? akfDisplayPercent(d.carbon_filter_wear_pct)
        : null;

    const journalSub = d ? formatJournalNavSubtitle(d, lang) : null;
    const devicesSub = d ? formatDevicesNavSubtitle(d, lang) : null;
    const journalIconCls = akfStatus === "replace" ? "is-danger" : "is-journal";
    const devicesIconCls = faults > 0 ? "is-danger" : paused > 0 ? "is-warn" : "";

    const hasFooter = Boolean(error && hasRows);

    return html`
      <ha-card>
        ${
          error && !hasRows
            ? html`
              <div class="nav-err-wrap">
                ${renderCardErrorBox({
                  message: error,
                  retryLabel: this._lbl("retry"),
                  onRetry: this._handleRetry,
                })}
              </div>
            `
            : nothing
        }
        ${
          hasRows
            ? html`
              <nav
                class="nav-list ${hasFooter ? "has-footer" : ""}"
                aria-label=${this._lbl("nav_aria_label")}
              >
                ${
                  showJournal
                    ? html`
                      <button
                        type="button"
                        class="nav-row"
                        data-nav="journal"
                        aria-busy=${journalSub === null && !error ? "true" : nothing}
                        @click=${() => this._navigate(journalPath)}
                      >
                        <span class="nav-icon-wrap ${journalIconCls}" aria-hidden="true">
                          <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                        </span>
                        <span class="nav-text">
                          <span class="nav-title">
                            ${this._lbl("journal_title")}
                          </span>
                          ${this._renderSubtitle(journalSub)}
                        </span>
                        <span class="nav-right">
                          ${
                            akfStatus === "replace"
                              ? html`
                                <span class="nav-badge is-danger" data-nav-akf="replace">
                                  <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
                                  <span>${this._lbl("akf_replace_badge")}</span>
                                </span>
                              `
                              : akfStatus === "warning" && akfWearPct !== null
                                ? html`
                                  <span class="nav-badge is-warn" data-nav-akf="warning">
                                    <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
                                    <span>${this._lbl("akf_warning_badge", { pct: akfWearPct })}</span>
                                  </span>
                                `
                                : nothing
                          }
                          <ha-icon
                            class="nav-chevron"
                            icon="mdi:chevron-right"
                            aria-hidden="true"
                          ></ha-icon>
                        </span>
                      </button>
                    `
                    : nothing
                }
                ${
                  showDevices
                    ? html`
                      <button
                        type="button"
                        class="nav-row"
                        data-nav="devices"
                        aria-busy=${devicesSub === null && !error ? "true" : nothing}
                        @click=${() => this._navigate(devicesPath)}
                      >
                        <span
                          class="nav-icon-wrap ${devicesIconCls}"
                          aria-hidden="true"
                        >
                          <ha-icon icon="mdi:devices"></ha-icon>
                        </span>
                        <span class="nav-text">
                          <span class="nav-title">
                            ${this._lbl("devices_title")}
                          </span>
                          ${this._renderSubtitle(devicesSub)}
                        </span>
                        <span class="nav-right">
                          ${
                            faults > 0
                              ? html`
                                <span class="nav-badge is-danger">
                                  <ha-icon
                                    icon="mdi:alert-circle-outline"
                                    aria-hidden="true"
                                  ></ha-icon>
                                  <span>${formatFaultBadgeLabel(faults, d, lang)}</span>
                                </span>
                              `
                              : paused > 0
                                ? html`
                                  <span class="nav-badge is-warn">
                                    <ha-icon
                                      icon="mdi:pause-circle-outline"
                                      aria-hidden="true"
                                    ></ha-icon>
                                    <span>${this._lbl("paused_badge", { count: paused })}</span>
                                  </span>
                                `
                                : nothing
                          }
                          <ha-icon
                            class="nav-chevron"
                            icon="mdi:chevron-right"
                            aria-hidden="true"
                          ></ha-icon>
                        </span>
                      </button>
                    `
                    : nothing
                }
              </nav>
            `
            : nothing
        }
        ${
          hasFooter
            ? html`
              <div class="nav-counter-fallback">
                <span
                  class="nav-counter-msg"
                  role="status"
                  aria-live="polite"
                  title=${error || nothing}
                >
                  <ha-icon icon="mdi:sync-off" aria-hidden="true"></ha-icon>
                  <span>${this._lbl("counters_unavailable")}</span>
                </span>
                <button
                  type="button"
                  class="kc-retry-btn"
                  data-retry="true"
                  @click=${this._handleRetry}
                >
                  <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                  <span>${this._lbl("refresh")}</span>
                </button>
              </div>
            `
            : nothing
        }
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-nav-card", KrautControlNavCard);

registerCustomCard(cardMeta("kraut-control-nav-card").card);
