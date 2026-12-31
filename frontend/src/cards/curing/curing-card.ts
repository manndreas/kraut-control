/**
 * Live Drying & Curing Card (`custom:kraut-control-curing-card`).
 *
 * Replaces the scattered drying equilibrium & per-jar HA tile stack with one
 * Home Assistant-native card featuring:
 * - Top-first burp alert banner (`role="status" aria-live="polite"`) whenever
 *   any curing jar reaches its burp threshold,
 * - Drying 60/60 equilibrium readiness block (drying day, 24h passive stability
 *   progress bar with honest reset/waiting status, explanatory `<kc-tooltip>`,
 *   clickable 60/60 Temp/RH target-band chips, and next-step link when ready),
 * - Curing phase day/week context header with burping cadence guidance,
 * - Multi-container curing jar list with shared-scale 55%/58–62%/burp RH bullet
 *   gauges + legend, honest offline temperature chips, last-burped age, and
 *   WCAG AA pills,
 * - Focus-managed inline burp-container picker & preview bar (`Escape` cancels)
 *   writing via `kraut_control.add_journal_entry` (with `curing_container_ids`)
 *   and toast + optimistic card feedback,
 * - Real-time push updates via `kraut_control/subscribe_curing_overview`.
 */

import { html, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { CURING_CARD_I18N, type CuringCardI18nKey } from "../../generated/i18n/curing_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { cleanString, isPlainRecord, lookupOwnState } from "../../shared/guards.ts";
import { rememberActiveGrowbox } from "../../shared/nav_handoff.ts";
import {
  KC_ALERT_STYLES,
  KC_BULLET_GAUGE_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_ICON_CIRCLE_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  CuringContainerPayload,
  CuringDryingPayload,
  CuringOverviewPayload,
} from "../../types.ts";
import { type ConfigResetAction, KrautWidgetCard } from "../base_card.ts";
import { type IconBadgeTone, renderCardHeader } from "../chrome.ts";
import { cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  focusFirstAvailable,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  renderDismissibleAlert,
  resolveCardLabels,
  resolveCardLang,
  sanitizeNavigationPath,
  tCard,
} from "../shared.ts";
import {
  buildBurpJournalNote,
  type CuringCardConfig,
  computeSharedJarScale,
  defaultBurpSelectionIds,
  equilibriumTone,
  formatRelativeBurpAge,
  hasRelativeBurpTimestamp,
  jarStatusTone,
} from "./helpers.ts";
import {
  renderAddContainerButton,
  renderBurpBanner,
  renderBurpPickerPanel,
  renderCuringFooter,
  renderCuringSkeleton,
} from "./render_actions.ts";
import {
  hasLiveJarRh,
  isJarBurpDue,
  renderCuringContextBlock,
  renderDryingBlock,
  renderGaugeLegend,
  renderJarRow,
  safePositiveDay,
} from "./render_containers.ts";
import { CURING_CARD_STYLES } from "./styles.ts";

const _AGE_TICK_MS = 60_000;
const _OPTIMISTIC_SERVER_SYNC_GRACE_MS = 5_000;
const _INTEGRATION_SETTINGS_PATH = "/config/integrations/integration/kraut_control";

function _emptyBurpMap(): Record<string, string> {
  return Object.create(null) as Record<string, string>;
}

function _cloneBurpMap(src: Readonly<Record<string, string>>): Record<string, string> {
  return Object.assign(_emptyBurpMap(), src);
}

function _normalizeConfig(raw: unknown): CuringCardConfig {
  if (!isPlainRecord(raw)) {
    return {};
  }
  return { ...(raw as CuringCardConfig) };
}

function _foundContainers(
  payload: CuringOverviewPayload | null | undefined,
): readonly CuringContainerPayload[] {
  return payload?.found && Array.isArray(payload.containers) ? payload.containers : [];
}

function _resolveHeaderBadgeTone(
  drying: CuringDryingPayload | null,
  containers: readonly CuringContainerPayload[],
  burpCount: number,
): IconBadgeTone {
  if (
    burpCount > 0 ||
    containers.some((jar) => jarStatusTone(jar.rh_status) === "warn") ||
    (drying !== null && equilibriumTone(drying.equilibrium_state) === "warn")
  ) {
    return "warn";
  }
  if (drying?.equilibrium_state === "holding") return "info";
  if (drying?.equilibrium_ready || containers.length > 0) return "ok";
  return "primary";
}

export class KrautControlCuringCard extends KrautWidgetCard<
  CuringCardConfig,
  CuringOverviewPayload
> {
  protected static override _meta = cardMeta("kraut-control-curing-card");

  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    KC_BULLET_GAUGE_STYLES,
    KC_ICON_CIRCLE_STYLES,
    CURING_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _loggingBurp: { state: true },
    _actionError: { state: true },
    _selectedBurpIds: { state: true },
    _recentBurpedAt: { state: true },
    _lastLoggedAt: { state: true },
    _nowMs: { state: true },
  };

  private readonly _ageTimer = new IntervalController(this);
  private readonly _burpConfirm = new ConfirmActionController<"burp">(this, {
    restoreFocusOnToggle: true,
    isBusy: () => this._loggingBurp,
  });
  private _configGen = 0;

  declare private _loggingBurp: boolean;
  declare private _actionError: string | null;
  declare private _selectedBurpIds: string[];
  declare private _recentBurpedAt: Record<string, string>;
  declare private _lastLoggedAt: string | null;
  declare private _nowMs: number;

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_curing_overview",
      fallbackType: "kraut_control/curing_overview",
      initialConfig: {},
    });
    this._loggingBurp = false;
    this._actionError = null;
    this._selectedBurpIds = [];
    this._recentBurpedAt = _emptyBurpMap();
    this._lastLoggedAt = null;
    this._nowMs = Date.now();
  }

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): CuringCardConfig {
    return _normalizeConfig(rawInput as CuringCardConfig);
  }

  protected override _watchKey(): string {
    return this._computeWatchKey();
  }

  protected override _onPayload(payload: CuringOverviewPayload): void {
    if (payload.found) {
      rememberActiveGrowbox(payload.entry_id, payload.growbox);
    }
    this._nowMs = this._widget.serverNowMs();
    this._reconcileOptimisticBurps(_foundContainers(payload));
    this._reconcileBurpSelection(payload);
    this._syncAgeTimer();
  }

  protected override _configResetAction(
    prevConfig: CuringCardConfig,
    nextConfig: CuringCardConfig,
  ): ConfigResetAction {
    if (
      cleanString(nextConfig.growbox) !== cleanString(prevConfig.growbox) ||
      cleanString(nextConfig.entity) !== cleanString(prevConfig.entity)
    ) {
      return "clear";
    }
    return resolveCardLang(this._hass, nextConfig.language) !==
      resolveCardLang(this._hass, prevConfig.language)
      ? "refetch"
      : "none";
  }

  protected override _onConfigChanged(
    prevConfig: CuringCardConfig,
    nextConfig: CuringCardConfig,
  ): void {
    const targetChanged =
      cleanString(nextConfig.growbox) !== cleanString(prevConfig.growbox) ||
      cleanString(nextConfig.entity) !== cleanString(prevConfig.entity);
    const langChanged =
      resolveCardLang(this._hass, nextConfig.language) !==
      resolveCardLang(this._hass, prevConfig.language);
    if (targetChanged) {
      this._configGen += 1;
      this._loggingBurp = false;
      this._actionError = null;
      this._burpConfirm.close(false);
      this._selectedBurpIds = [];
      this._recentBurpedAt = _emptyBurpMap();
      this._lastLoggedAt = null;
      this._ageTimer.stop();
    } else if (langChanged) {
      this._actionError = null;
    }
  }

  protected override _onHassChanged(): void {
    this._syncAgeTimer();
  }

  override getCardSize(): number {
    const data = this._widget.data;
    if (!data) return super.getCardSize();
    const hasDrying = data.found && data.drying ? 2 : 0;
    const jars = _foundContainers(data).length;
    return Math.max(2, Math.min(8, hasDrying + Math.max(1, jars) + 1));
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._loggingBurp = false;
    this._nowMs = this._widget.serverNowMs();
    this._syncAgeTimer();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._configGen += 1;
    this._loggingBurp = false;
  }

  private _labels(): Readonly<Record<CuringCardI18nKey, string>> {
    return resolveCardLabels(CURING_CARD_I18N, this._lang());
  }

  private readonly _t = (
    key: CuringCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string => tCard(CURING_CARD_I18N, this._lang(), key, params);

  private readonly _onOpenMoreInfo = (entityId: string): void => {
    dispatchMoreInfo(this, entityId);
  };

  private _computeWatchKey(): string {
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const parts: string[] = [
      this._lang(),
      cleanString(this._config.growbox),
      cleanString(this._config.entity),
    ];
    if (states && data?.found) {
      const watchIds: (string | null | undefined)[] = [
        data.status_entity_id,
        data.drying?.equilibrium_entity_id,
        data.drying?.temp_check.entity_id,
        data.drying?.rh_check.entity_id,
      ];
      for (const jar of _foundContainers(data)) {
        watchIds.push(jar.entities?.humidity, jar.entities?.burp_needed, jar.entities?.temperature);
      }
      for (const eid of watchIds) {
        const cleanEid = cleanString(eid);
        if (!cleanEid) continue;
        const st = lookupOwnState(states, cleanEid);
        parts.push(`${cleanEid}:${st?.state ?? ""}`);
      }
    }
    return parts.join("|");
  }

  private _syncAgeTimer(): void {
    const data = this._widget.data;
    const containers = _foundContainers(data);
    const visibleLastLoggedAt =
      containers.length > 0 && cleanString(data?.status_entity_id) ? this._lastLoggedAt : null;
    const needsTick =
      this.isConnected &&
      Boolean(this._widget.hass) &&
      containers.length > 0 &&
      hasRelativeBurpTimestamp(containers, this._recentBurpedAt, visibleLastLoggedAt);
    if (needsTick && !this._ageTimer.running) {
      const tick = (): void => {
        this._nowMs = this._widget.serverNowMs();
      };
      this._ageTimer.ensure(tick, _AGE_TICK_MS, {
        pauseWhenHidden: true,
        onVisible: tick,
      });
    } else if (!needsTick && this._ageTimer.running) {
      this._ageTimer.stop();
    }
  }

  private _reconcileOptimisticBurps(containers: readonly CuringContainerPayload[]): void {
    const keys = Object.keys(this._recentBurpedAt);
    if (keys.length === 0) return;
    const byId = new Map(containers.map((c) => [c.container_id, c]));
    let changed = false;
    const next = _cloneBurpMap(this._recentBurpedAt);
    for (const cid of keys) {
      const jar = byId.get(cid);
      if (!jar) {
        delete next[cid];
        changed = true;
        continue;
      }
      const localTs = Date.parse(next[cid]);
      const serverIso = cleanString(jar.last_burped_at);
      const serverTs = serverIso ? Date.parse(serverIso) : Number.NaN;
      // Drop optimistic entry once the server confirms this burp so later journal deletes clear it.
      if (Number.isFinite(serverTs) && serverTs >= localTs - _OPTIMISTIC_SERVER_SYNC_GRACE_MS) {
        delete next[cid];
        changed = true;
      }
    }
    if (changed) {
      this._recentBurpedAt = next;
    }
  }

  private _reconcileBurpSelection(payload: CuringOverviewPayload): void {
    if (!this._burpConfirm.isOpen) return;
    const containers = _foundContainers(payload);
    if (containers.length === 0 || !cleanString(payload.status_entity_id)) {
      this._burpConfirm.close(false);
      this._selectedBurpIds = [];
      return;
    }
    const validIds = new Set(containers.map((c) => c.container_id));
    this._selectedBurpIds = this._selectedBurpIds.filter((id) => validIds.has(id));
  }

  private readonly _toggleBurpPanel = (): void => {
    const data = this._widget.data;
    const containers = _foundContainers(data);
    if (!containers.length || !cleanString(data?.status_entity_id) || this._loggingBurp) return;
    this._actionError = null;
    if (!this._burpConfirm.isOpen) {
      // Clear stale `burp_needed` flags on offline jars so default selection never pre-selects them.
      const sanitized = containers.map((jar) =>
        jar.burp_needed && !hasLiveJarRh(jar) ? { ...jar, burp_needed: false } : jar,
      );
      this._selectedBurpIds = defaultBurpSelectionIds(sanitized);
    }
    this._burpConfirm.open("burp", {
      open: "[data-burp-pick]",
      returnPrimary: '[data-log-burp="true"]',
    });
  };

  private readonly _toggleBurpContainer = (containerId: string): void => {
    if (this._loggingBurp) return;
    if (this._selectedBurpIds.includes(containerId)) {
      this._selectedBurpIds = this._selectedBurpIds.filter((id) => id !== containerId);
    } else {
      this._selectedBurpIds = [...this._selectedBurpIds, containerId];
    }
  };

  private _dismissActionError = (): void => {
    this._actionError = null;
    focusFirstAvailable(this, ['[data-log-burp="true"]', "button"]);
  };

  private readonly _confirmLogBurp = async (): Promise<void> => {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const statusEid = cleanString(data?.status_entity_id);
    const containers = _foundContainers(data);
    const validIds = new Set(containers.map((c) => c.container_id));
    const selectedIds = [...new Set(this._selectedBurpIds)].filter((id) => validIds.has(id));
    if (!hass || !statusEid || selectedIds.length === 0 || this._loggingBurp) {
      return;
    }
    const gen = this._configGen;
    const lang = this._lang();
    const labels = this._labels();
    const noteText = buildBurpJournalNote(containers, lang, labels, selectedIds);
    this._loggingBurp = true;
    this._actionError = null;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "add_journal_entry",
        {
          content: noteText,
          tags: ["note"],
          curing_container_ids: selectedIds,
        },
        { entity_id: statusEid },
      );
      if (!this.isConnected || gen !== this._configGen) return;
      const serverNowMs = this._widget.serverNowMs();
      const nowIso = new Date(serverNowMs).toISOString();
      const updatedRecent = _cloneBurpMap(this._recentBurpedAt);
      for (const cid of selectedIds) {
        updatedRecent[cid] = nowIso;
      }
      this._recentBurpedAt = updatedRecent;
      this._reconcileOptimisticBurps(_foundContainers(this._widget.data));
      this._lastLoggedAt = nowIso;
      this._nowMs = serverNowMs;
      // Clear busy before closing so focus restoration onto the trigger button is not blocked by `disabled`.
      this._loggingBurp = false;
      this._burpConfirm.close(true);
      this._syncAgeTimer();
      showToast(this._t("log_burp_toast"), { host: this, kind: "success" });
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._configGen) return;
      this._actionError = `${this._t("log_burp_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      if (this.isConnected && gen === this._configGen) {
        this._loggingBurp = false;
      }
    }
  };

  private _effectiveLastBurpedAt(jar: CuringContainerPayload): string | null {
    // Surviving `_recentBurpedAt` entries are always newer than `jar.last_burped_at`
    // because `_reconcileOptimisticBurps` prunes server-confirmed timestamps on every push/save.
    if (Object.hasOwn(this._recentBurpedAt, jar.container_id)) {
      return this._recentBurpedAt[jar.container_id];
    }
    return cleanString(jar.last_burped_at) || null;
  }

  private _isAdminUser(): boolean {
    return this._widget.hass?.user?.is_admin !== false;
  }

  private _openIntegrationSettings = (): void => {
    navigateToLovelacePath(_INTEGRATION_SETTINGS_PATH);
  };

  private _renderHeader(
    growboxName?: string,
    badgeTone: IconBadgeTone = "primary",
  ): TemplateResult | typeof nothing {
    if (this._config.show_header === false) return nothing;
    const cleanGrowbox = cleanString(growboxName);
    return renderCardHeader({
      icon: "mdi:bottle-tonic-outline",
      badgeTone,
      title: this._t("title"),
      trailing: cleanGrowbox
        ? html`<div class="kc-card-header-badges"><span class="kc-badge">${cleanGrowbox}</span></div>`
        : nothing,
    });
  }

  override render(): TemplateResult {
    const lang = this._lang();
    const data = this._widget.data;

    if (!this._widget.hass) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          ${renderCardEmptyState({
            icon: "mdi:bottle-tonic-outline",
            message: this._t("loading"),
          })}
        </ha-card>
      `;
    }

    // Check error before loading so background 30s retries do not flicker the error alert to a skeleton.
    if (this._widget.error && !data) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox, "error")}
          ${renderCardErrorBox({
            message: `${this._t("load_error")} ${this._widget.error}`,
            retryLabel: this._t("retry"),
            onRetry: this._widget.retry,
          })}
        </ha-card>
      `;
    }

    if (this._widget.loading && !data) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          ${renderCuringSkeleton(this._t("loading"))}
        </ha-card>
      `;
    }

    if (!data?.found) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          ${renderCardEmptyState({
            icon: "mdi:bottle-tonic-outline",
            message: cleanString(data?.empty_message) || this._t("not_found"),
          })}
        </ha-card>
      `;
    }

    const drying = data.drying ?? null;
    const containers = _foundContainers(data);
    const dueContainers = containers.filter(isJarBurpDue);
    const burpCount = dueContainers.length;
    const showBurpBanner =
      dueContainers.length > 0 && this._config.suppress_redundant_alerts !== true;

    if (!drying && containers.length === 0) {
      if (data.phase === "curing") {
        const day = safePositiveDay(data.phase_day);
        const addBtn = renderAddContainerButton(
          this._isAdminUser(),
          this._t,
          this._openIntegrationSettings,
        );
        return html`
          <ha-card>
            ${this._renderHeader(data.growbox, "ok")}
            <div class="kc-stack">
              ${renderCuringContextBlock({
                phaseDay: day,
                containers,
                lang,
                t: this._t,
              })}
              ${renderCardEmptyState({
                icon: "mdi:bottle-tonic-outline",
                message: this._t("empty_curing_phase", { day }),
                extraClass: "cur-empty-inline",
                dataState: "empty-curing",
              })}
              ${addBtn !== nothing ? html`<div class="cur-empty-actions">${addBtn}</div>` : nothing}
            </div>
          </ha-card>
        `;
      }
      return html`
        <ha-card>
          ${this._renderHeader(data.growbox)}
          ${renderCardEmptyState({
            icon: "mdi:bottle-tonic-outline",
            message: this._t("empty_no_data"),
            dataState: "empty-curing",
          })}
        </ha-card>
      `;
    }

    const nowMs = this._nowMs;
    const labels = this._labels();
    const sharedScale = computeSharedJarScale(containers);
    const showCuringContext = !drying && data.phase === "curing";
    const effectiveJournalPath =
      Object.hasOwn(this._config, "journal_path") && this._config.journal_path !== undefined
        ? sanitizeNavigationPath(this._config.journal_path)
        : sanitizeNavigationPath(data.journal_path);
    const effectiveSettingsPath =
      Object.hasOwn(this._config, "settings_path") && this._config.settings_path !== undefined
        ? sanitizeNavigationPath(this._config.settings_path)
        : sanitizeNavigationPath((data as { settings_path?: string | null }).settings_path);
    const calHandoff =
      this._isAdminUser() && effectiveSettingsPath
        ? { entryId: cleanString(data.entry_id), settingsPath: effectiveSettingsPath }
        : null;
    const canLogBurp = containers.length > 0 && Boolean(cleanString(data.status_entity_id));
    const lastLoggedAge = formatRelativeBurpAge(this._lastLoggedAt, nowMs, labels);
    const burpBtnLabel = this._loggingBurp
      ? this._t("log_burp_saving")
      : burpCount > 0
        ? this._t("log_burp_btn_due", { count: burpCount })
        : this._t("log_burp_btn");

    const headerBadgeTone = _resolveHeaderBadgeTone(drying, containers, burpCount);

    return html`
      <ha-card @keydown=${this._burpConfirm.handleKeydown}>
        ${this._renderHeader(data.growbox, headerBadgeTone)}
        <div class="kc-stack">
          <div
            class="kc-live-region ${showBurpBanner ? "" : "is-empty"}"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            ${showBurpBanner ? renderBurpBanner(dueContainers, this._t) : nothing}
          </div>

          ${
            drying
              ? renderDryingBlock({
                  drying,
                  journalPath: effectiveJournalPath,
                  lang,
                  entryId: data.entry_id,
                  t: this._t,
                  onOpenMoreInfo: this._onOpenMoreInfo,
                })
              : nothing
          }

          ${
            showCuringContext
              ? renderCuringContextBlock({
                  phaseDay: data.phase_day,
                  containers,
                  lang,
                  t: this._t,
                })
              : nothing
          }

          ${
            (drying || showCuringContext) && containers.length > 0
              ? html`
                  <div class="cur-section-sep">
                    <span class="cur-section-label">${this._t("jars_heading")}</span>
                  </div>
                `
              : nothing
          }

          ${
            containers.length > 0
              ? html`
                  <div class="cur-jars" data-jar-list="true">
                    ${containers.map((jar) =>
                      renderJarRow({
                        jar,
                        sharedScale,
                        nowMs,
                        lang,
                        labels,
                        effectiveLastBurpedAt: this._effectiveLastBurpedAt(jar),
                        calHandoff,
                        t: this._t,
                        onOpenMoreInfo: this._onOpenMoreInfo,
                      }),
                    )}
                  </div>
                  ${renderGaugeLegend(containers, lang, this._t)}
                `
              : (data.phase === "drying" || data.phase === "curing") && this._isAdminUser()
                ? html`
                    <div class="cur-empty-jars-row" data-empty-drying-containers="true">
                      <span class="cur-empty-jars-hint">
                        ${this._t("empty_drying_containers_hint")}
                      </span>
                      ${renderAddContainerButton(
                        this._isAdminUser(),
                        this._t,
                        this._openIntegrationSettings,
                      )}
                    </div>
                  `
                : nothing
          }

          ${
            this._actionError
              ? renderDismissibleAlert({
                  message: this._actionError,
                  dismissLabel: this._t("dismiss"),
                  onDismiss: this._dismissActionError,
                  extraClass: "cur-action-error",
                  dismissActionError: true,
                })
              : nothing
          }

          ${
            canLogBurp
              ? renderCuringFooter({
                  lastLoggedAge,
                  burpCount,
                  burpPanelOpen: this._burpConfirm.isOpen,
                  loggingBurp: this._loggingBurp,
                  burpBtnLabel,
                  t: this._t,
                  onTogglePanel: this._toggleBurpPanel,
                })
              : nothing
          }

          ${
            this._burpConfirm.isOpen && canLogBurp
              ? renderBurpPickerPanel({
                  containers,
                  lang,
                  labels,
                  selectedBurpIds: this._selectedBurpIds,
                  loggingBurp: this._loggingBurp,
                  t: this._t,
                  onToggleContainer: this._toggleBurpContainer,
                  onCancel: this._burpConfirm.cancel,
                  onConfirm: this._confirmLogBurp,
                })
              : nothing
          }
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-curing-card", KrautControlCuringCard);

registerCustomCard(cardMeta("kraut-control-curing-card").card);
