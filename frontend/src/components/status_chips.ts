/**
 * Shared Status Context Chips template & CSS primitive used by both
 * `custom:kraut-control-status-card` and `custom:kraut-control-overview-card`:
 * - Climate conflict chip (`data-climate-conflict`)
 * - User-limited settings chip (`data-limited-settings`)
 * - Actionable hint chip (`data-action-hint`, with optional snooze/dismiss buttons)
 * - Active countdown timer chips (`data-timer-kind`, clickable when entity-backed)
 * - Paused-devices summary chip (`data-paused-count`)
 */

import { css, html, nothing, type TemplateResult } from "lit";

import { isGermanLang } from "../shared/format.ts";
import type {
  ResolvedActionHintChip,
  ResolvedClimateConflict,
  ResolvedLimitedSettingsChip,
  StatusLocaleStrings,
  StatusTimerKind,
} from "../shared/status.ts";

const _STARTUP_GRACE_LABELS = Object.freeze({
  en: Object.freeze({
    label: "Startup grace",
    detail:
      "Sensors and devices are still initializing after startup; fault alerts are briefly held.",
  }),
  de: Object.freeze({
    label: "Anlaufphase",
    detail:
      "Sensoren und Geräte initialisieren sich nach dem Start; Störungsmeldungen werden kurz zurückgehalten.",
  }),
});

export interface StatusContextTimerItem {
  kind: StatusTimerKind;
  icon: string;
  label: string;
  remainingLabel: string;
  entityId?: string | null;
}

export interface StatusContextChipsOptions {
  variant: "status" | "overview";
  conflictChip: ResolvedClimateConflict | null;
  limitedChip: ResolvedLimitedSettingsChip | null;
  actionHintChip: ResolvedActionHintChip | null;
  timers: readonly StatusContextTimerItem[];
  excludedCount: number;
  excludedNames: readonly string[];
  labels: StatusLocaleStrings;
  openDetailsTitle: string;
  onOpenEntity: (entityId: string) => void;
  /** Optional startup grace flag surfaced calmly while entities finish initializing. */
  startupGraceActive?: boolean;
  /** Optional language hint (`en` / `de`) for component-scoped status copy. */
  lang?: string;
  /** Optional admin-gated Settings Hub handoff for the "Limited by your settings" chip. */
  onOpenLimitedSettings?: () => void;
  /** Optional Devices & Control navigation for the paused-devices summary chip. */
  onOpenPausedDevices?: () => void;
  /** Optional navigation target for the active action hint label (keeps Snooze/Dismiss separate). */
  actionHintNav?: {
    title: string;
    onNavigate: () => void;
  };
  /** Optional hint snooze/dismiss controls (enabled on the dedicated Status card). */
  hintActions?: {
    busy: boolean;
    onAction: (ev: Event, code: string, permanent: boolean) => void;
  };
}

/** Shared Material 3 borderless tonal CSS for status context chips (layered on `KC_CHIP_STYLES`). */
export const KC_STATUS_CHIPS_STYLES = css`
  .kc-ctx-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    min-width: 0;
    max-width: 100%;
  }

  .kc-ctx-chip {
    /* Default icon accent uses AA-safe --kc-warn-accent so even fallback timer kinds clear >= 3:1 on hover. */
    --kc-ctx-accent: var(--warning-color, #ffa600);
    --kc-ctx-icon: var(--kc-warn-accent);
    border-radius: var(--kc-radius-pill);
    border: none;
    background: var(--kc-tint-warn);
    min-width: 0;
    max-width: 100%;
    white-space: nowrap;
  }

  .kc-ctx-chip > ha-icon:not(.kc-drill-icon),
  .kc-ctx-hint-link > ha-icon:not(.kc-drill-icon) {
    color: var(--kc-ctx-icon);
  }

  .kc-ctx-chip.kind-maintenance_pause,
  .kc-ctx-chip.kind-paused {
    --kc-ctx-accent: var(--warning-color, #ffa600);
    --kc-ctx-icon: var(--kc-warn-accent);
    background: var(--kc-tint-warn);
  }

  .kc-ctx-chip.kind-manual_hold {
    --kc-ctx-accent: #fb8c00;
    --kc-ctx-icon: color-mix(in srgb, #fb8c00 72%, var(--primary-text-color, #212121));
    background: color-mix(in srgb, #fb8c00 14%, var(--kc-surface-card, #fff));
  }

  .kc-ctx-chip.kind-inspection_light,
  .kc-ctx-chip.kind-climate_conflict,
  .kc-ctx-chip.kind-limited_info,
  .kc-ctx-chip.kind-action_hint_info,
  .kc-ctx-chip.kind-startup_grace {
    --kc-ctx-accent: var(--info-color, #039be5);
    --kc-ctx-icon: var(--kc-info-accent);
    background: var(--kc-tint-info);
  }

  .kc-ctx-chip.kind-limited_warning,
  .kc-ctx-chip.kind-action_hint_warning {
    --kc-ctx-accent: var(--warning-color, #ffa600);
    --kc-ctx-icon: var(--kc-warn-accent);
    background: var(--kc-tint-warn);
  }

  button.kc-ctx-chip:hover {
    background: color-mix(in srgb, var(--kc-ctx-accent) 22%, var(--kc-surface-card, #fff));
  }

  button.kc-ctx-chip:hover .kc-drill-icon {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  .kc-ctx-chip-wrap {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }

  .kc-ctx-chip-wrap > .kc-ctx-chip {
    min-width: 0;
    flex: 0 1 auto;
  }

  .kc-ctx-chip > kc-tooltip,
  .kc-ctx-chip-wrap > kc-tooltip {
    flex-shrink: 0;
  }

  .kc-ctx-chip-wrap > kc-tooltip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: 0px;
  }

  .kc-ctx-hint-link {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: 0 1 auto;
    min-width: 0;
    min-height: 24px;
    padding-block: 3px;
    padding-inline: 10px 0;
    margin-block: -3px;
    margin-inline: -10px 0;
    border: none;
    border-radius: var(--kc-radius-pill);
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
    text-align: start;
  }

  .kc-ctx-chip .kc-ctx-hint-link + kc-tooltip {
    --kc-tip-gap: 3px;
  }

  .kc-ctx-hint-link:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .kc-ctx-hint-link:hover .kc-drill-icon {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  .kc-ctx-chip-sep {
    opacity: 0.55;
    flex-shrink: 0;
  }

  .kc-ctx-timer-rem {
    flex-shrink: 0;
  }

  .kc-ctx-hint-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    text-box: normal;
  }

  .kc-ctx-hint-more {
    flex-shrink: 0;
    white-space: nowrap;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    padding: 0 5px;
    border-radius: var(--kc-radius-pill);
    background: color-mix(in srgb, var(--kc-ctx-accent) 20%, var(--kc-surface-card, #fff));
    color: var(--primary-text-color);
  }

  /* Separate hint action controls from <kc-tooltip> (7px expanded hit area) and each other
     so WCAG 2.5.8 >= 24px touch targets never overlap between Snooze and Dismiss. */
  .kc-ctx-hint-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-inline-start: 5px;
    flex-shrink: 0;
  }

  .kc-ctx-hint-btn {
    position: relative;
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    margin: -2px 0;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--kc-subtle-muted);
    cursor: pointer;
    --mdc-icon-size: 15px;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  /* Expand pointer/touch hit target to 28x28px without overlapping adjacent buttons (6px gap). */
  .kc-ctx-hint-btn::after {
    content: "";
    position: absolute;
    inset: -2px;
  }

  .kc-ctx-hint-btn:hover:not(:disabled) {
    background: var(--kc-state-pressed);
    color: var(--primary-text-color);
  }

  .kc-ctx-hint-btn:disabled {
    opacity: 0.45;
    cursor: wait;
  }

  @supports (text-box: trim-both cap alphabetic) {
    :where(.kc-ctx-chip, .kc-ctx-hint-link)
      > span:where(:not(.kc-sr-only):not(.kc-chip-truncate):not(.kc-ctx-hint-label)) {
      text-box: trim-both cap alphabetic;
    }
  }

  @media (forced-colors: active) {
    .kc-ctx-hint-more {
      border: 1px solid CanvasText;
    }

    .kc-ctx-hint-btn {
      border: 1px solid ButtonBorder;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-ctx-hint-btn {
      transition: none;
    }
  }
`;

interface NormalizedTimerItem {
  kind: string;
  kindCls: string;
  icon: string;
  label: string;
  remainingLabel: string;
  entityId: string | null;
}

const _SAFE_CLASS_TOKEN_RE = /^[a-z0-9_-]+$/i;

function _normalizeConflict(chip: ResolvedClimateConflict | null): ResolvedClimateConflict | null {
  if (!chip) return null;
  const kind = chip.kind.trim();
  const label = chip.label.trim();
  if (!kind || !label) return null;
  return {
    kind,
    icon: chip.icon.trim() || "mdi:scale-balance",
    label,
    detail: chip.detail.trim(),
  };
}

function _normalizeLimited(
  chip: ResolvedLimitedSettingsChip | null,
): ResolvedLimitedSettingsChip | null {
  if (!chip) return null;
  const label = chip.label.trim();
  if (!label) return null;
  return {
    ...chip,
    icon: chip.icon.trim() || (chip.isWarning ? "mdi:alert-circle-outline" : "mdi:tune-variant"),
    label,
    detail: chip.detail.trim(),
  };
}

function _normalizeActionHint(chip: ResolvedActionHintChip | null): ResolvedActionHintChip | null {
  if (!chip) return null;
  const code = chip.code.trim();
  const label = chip.label.trim();
  if (!code || !label) return null;
  return {
    ...chip,
    code,
    icon: chip.icon.trim() || "mdi:lightbulb-on-outline",
    label,
    moreLabel: chip.moreLabel?.trim() || null,
    detail: chip.detail.trim(),
  };
}

function _normalizeTimers(timers: readonly StatusContextTimerItem[]): NormalizedTimerItem[] {
  const out: NormalizedTimerItem[] = [];
  for (const timer of timers) {
    const kind = timer.kind.trim();
    const label = timer.label.trim();
    const remainingLabel = timer.remainingLabel.trim();
    if (!kind || !label || !remainingLabel) continue;
    const entityId = timer.entityId?.trim() || null;
    out.push({
      kind,
      // Guard dynamic CSS class tokens so unexpected runtime values cannot inject extra classes.
      kindCls: _SAFE_CLASS_TOKEN_RE.test(kind) ? ` kind-${kind}` : "",
      icon: timer.icon.trim() || "mdi:timer-outline",
      label,
      remainingLabel,
      entityId,
    });
  }
  return out;
}

/** Render the shared status context chips bar (or `nothing` when no context items are active). */
export function renderStatusContextChips(
  opts: StatusContextChipsOptions,
): TemplateResult | typeof nothing {
  const {
    variant,
    conflictChip,
    limitedChip,
    actionHintChip,
    timers,
    excludedCount,
    excludedNames,
    labels,
    openDetailsTitle,
    onOpenEntity,
    startupGraceActive,
    lang,
    onOpenLimitedSettings,
    onOpenPausedDevices,
    actionHintNav,
    hintActions,
  } = opts;

  const conflict = _normalizeConflict(conflictChip);
  const limited = _normalizeLimited(limitedChip);
  const actionHint = _normalizeActionHint(actionHintChip);
  const activeTimers = _normalizeTimers(timers);
  const hasStartupGrace = startupGraceActive === true;
  // Reject NaN/Infinity and fractional noise before rendering a paused-devices badge.
  const safeExcludedCount = Number.isFinite(excludedCount) ? Math.floor(excludedCount) : 0;
  const hasExcluded = safeExcludedCount > 0;

  if (
    !conflict &&
    !limited &&
    !actionHint &&
    activeTimers.length === 0 &&
    !hasExcluded &&
    !hasStartupGrace
  ) {
    return nothing;
  }

  const isStatus = variant === "status";
  const baseChip = isStatus ? "kc-chip kc-ctx-chip" : "kc-chip kc-ctx-chip ov-chip";
  const drillCls = isStatus ? "kc-drill-icon st-drill-icon" : "kc-drill-icon ov-drill-icon";
  const detailsTitle = openDetailsTitle.trim();

  const startupGraceCopy = isGermanLang(lang) ? _STARTUP_GRACE_LABELS.de : _STARTUP_GRACE_LABELS.en;
  const startupGraceTpl = hasStartupGrace
    ? html`
        <span class="${baseChip} kind-startup_grace" data-startup-grace="true">
          <ha-icon icon="mdi:clock-start" aria-hidden="true"></ha-icon>
          <span class="kc-chip-truncate">${startupGraceCopy.label}</span>
          <kc-tooltip
            label=${startupGraceCopy.label}
            text=${startupGraceCopy.detail}
          ></kc-tooltip>
        </span>
      `
    : nothing;

  const conflictTpl = conflict
    ? html`
        <span
          class="${baseChip} kind-climate_conflict"
          data-climate-conflict=${conflict.kind}
        >
          <ha-icon icon=${conflict.icon} aria-hidden="true"></ha-icon>
          <span class="kc-chip-truncate">${conflict.label}</span>
          ${
            conflict.detail
              ? html`<kc-tooltip
                  label=${conflict.label}
                  text=${conflict.detail}
                ></kc-tooltip>`
              : nothing
          }
        </span>
      `
    : nothing;

  let limitedTpl: TemplateResult | typeof nothing = nothing;
  if (limited) {
    const toneCls = limited.isWarning ? "is-warning kind-limited_warning" : "kind-limited_info";
    const severity = limited.isWarning ? "warning" : "info";
    const limitedTip = limited.detail
      ? html`<kc-tooltip label=${limited.label} text=${limited.detail}></kc-tooltip>`
      : nothing;
    if (onOpenLimitedSettings) {
      const limitedTitle = [limited.detail, labels.open_settings.trim()]
        .filter(Boolean)
        .join(" · ");
      limitedTpl = html`
        <span
          class="${baseChip} ${toneCls} ${limited.detail ? "has-tip is-interactive" : ""}"
          data-limited-settings=${severity}
        >
          <button
            type="button"
            class="kc-ctx-hint-link"
            title=${limitedTitle || nothing}
            @click=${onOpenLimitedSettings}
          >
            <ha-icon icon=${limited.icon} aria-hidden="true"></ha-icon>
            <span class="kc-chip-truncate">${limited.label}</span>
            <ha-icon class=${drillCls} icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
          </button>
          ${limitedTip}
        </span>
      `;
    } else {
      limitedTpl = html`
        <span class="${baseChip} ${toneCls}" data-limited-settings=${severity}>
          <ha-icon icon=${limited.icon} aria-hidden="true"></ha-icon>
          <span class="kc-chip-truncate">${limited.label}</span>
          ${limitedTip}
        </span>
      `;
    }
  }

  let actionHintTpl: TemplateResult | typeof nothing = nothing;
  if (actionHint) {
    const hintToneCls = actionHint.isWarning
      ? "is-warning kind-action_hint_warning"
      : "kind-action_hint_info";
    const hintBody = html`
      <ha-icon icon=${actionHint.icon} aria-hidden="true"></ha-icon>
      <span class="kc-ctx-hint-label">${actionHint.label}</span>
      ${
        actionHint.moreLabel
          ? html`<span class="kc-ctx-hint-more kc-tabular">${actionHint.moreLabel}</span>`
          : nothing
      }
    `;
    let hintActionsTpl: TemplateResult | typeof nothing = nothing;
    if (hintActions) {
      const snoozeTitle = labels.action_hint_snooze.trim();
      const dismissTitle = labels.action_hint_dismiss.trim();
      hintActionsTpl = html`
        <span class="kc-ctx-hint-actions">
          <button
            type="button"
            class="kc-ctx-hint-btn"
            data-action="snooze-hint"
            title=${snoozeTitle || nothing}
            aria-label=${snoozeTitle ? `${snoozeTitle}: ${actionHint.label}` : actionHint.label}
            aria-busy=${hintActions.busy ? "true" : nothing}
            ?disabled=${hintActions.busy}
            @click=${(ev: Event) => hintActions.onAction(ev, actionHint.code, false)}
          >
            <ha-icon icon="mdi:clock-outline" aria-hidden="true"></ha-icon>
          </button>
          <button
            type="button"
            class="kc-ctx-hint-btn"
            data-action="dismiss-hint"
            title=${dismissTitle || nothing}
            aria-label=${dismissTitle ? `${dismissTitle}: ${actionHint.label}` : actionHint.label}
            aria-busy=${hintActions.busy ? "true" : nothing}
            ?disabled=${hintActions.busy}
            @click=${(ev: Event) => hintActions.onAction(ev, actionHint.code, true)}
          >
            <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
          </button>
        </span>
      `;
    }
    actionHintTpl = html`
      <span class="${baseChip} ${hintToneCls}" data-action-hint=${actionHint.code}>
        ${
          actionHintNav
            ? html`
                <button
                  type="button"
                  class="kc-ctx-hint-link"
                  data-action="navigate-hint"
                  title=${actionHintNav.title.trim() || nothing}
                  @click=${actionHintNav.onNavigate}
                >
                  ${hintBody}
                  <ha-icon class=${drillCls} icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                </button>
              `
            : hintBody
        }
        ${
          actionHint.detail
            ? html`<kc-tooltip
                label=${actionHint.label}
                text=${actionHint.detail}
              ></kc-tooltip>`
            : nothing
        }
        ${hintActionsTpl}
      </span>
    `;
  }

  let pausedTpl: TemplateResult | typeof nothing = nothing;
  if (hasExcluded) {
    const countStr = String(safeExcludedCount);
    const pausedLabel = labels.paused_devices.replace("{count}", countStr).trim() || countStr;
    const excludedSummary = excludedNames
      .map((name) => name.trim())
      .filter(Boolean)
      .join(", ");
    const pausedTip = excludedSummary
      ? html`<kc-tooltip
          label=${labels.paused_devices_label.trim() || pausedLabel}
          text=${excludedSummary}
        ></kc-tooltip>`
      : nothing;
    if (onOpenPausedDevices) {
      const pausedTitle = [excludedSummary, labels.open_devices.trim()].filter(Boolean).join(" · ");
      pausedTpl = html`
        <span
          class="${baseChip} kind-paused ${excludedSummary ? "has-tip is-interactive" : ""}"
          data-paused-count=${countStr}
        >
          <button
            type="button"
            class="kc-ctx-hint-link"
            title=${pausedTitle || nothing}
            @click=${onOpenPausedDevices}
          >
            <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
            <span class="kc-chip-truncate">${pausedLabel}</span>
            <ha-icon class=${drillCls} icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
          </button>
          ${pausedTip}
        </span>
      `;
    } else {
      pausedTpl = html`
        <span class="${baseChip} kind-paused" data-paused-count=${countStr}>
          <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
          <span class="kc-chip-truncate">${pausedLabel}</span>
          ${pausedTip}
        </span>
      `;
    }
  }

  return html`
    <div class="kc-ctx-chips">
      ${startupGraceTpl}
      ${conflictTpl}
      ${limitedTpl}
      ${actionHintTpl}
      ${activeTimers.map((timer) => {
        const timerCls = `${baseChip}${timer.kindCls}`;
        const labelHtml = html`
          <span class="kc-chip-truncate">${timer.label}</span>
          <span class="kc-ctx-chip-sep" aria-hidden="true">·</span>
          <span class="kc-ctx-timer-rem">${timer.remainingLabel}</span>
        `;
        if (timer.entityId) {
          const eid = timer.entityId;
          return html`
            <button
              type="button"
              class=${timerCls}
              data-timer-kind=${timer.kind}
              title=${detailsTitle || nothing}
              @click=${() => onOpenEntity(eid)}
            >
              <ha-icon icon=${timer.icon} aria-hidden="true"></ha-icon>
              ${labelHtml}
              <ha-icon
                class=${drillCls}
                icon="mdi:open-in-new"
                aria-hidden="true"
              ></ha-icon>
            </button>
          `;
        }
        return html`
          <span class=${timerCls} data-timer-kind=${timer.kind}>
            <ha-icon icon=${timer.icon} aria-hidden="true"></ha-icon>
            ${labelHtml}
          </span>
        `;
      })}
      ${pausedTpl}
    </div>
  `;
}
