/**
 * Shared P0 fire shutdown emergency banner and admin acknowledgement confirmation flow
 * rendered at the top of `custom:kraut-control-status-card` and
 * `custom:kraut-control-overview-card` strictly when `fire_shutdown?.active === true`.
 */

import { css, html, nothing, type TemplateResult } from "lit";

import type {
  AcknowledgeFireShutdownPayload,
  FireShutdownBannerPayload,
  FireShutdownOriginZoneKind,
  HomeAssistant,
} from "../types.ts";
import { formatDateTime } from "./format.ts";
import { dispatchMoreInfo } from "./runtime.ts";
import type { StatusLocaleStrings } from "./status.ts";

export interface FireShutdownAckParams {
  readonly entryId?: string | null;
  readonly growbox?: string | null;
  readonly entityId?: string | null;
  readonly allowUnavailable: boolean;
  readonly lang: string;
}

export interface FireShutdownBannerRenderOptions {
  readonly fire: FireShutdownBannerPayload | null | undefined;
  readonly hass: HomeAssistant | null | undefined;
  readonly lang: string;
  readonly labels: StatusLocaleStrings;
  readonly confirmOpen: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onOpenConfirm: () => void;
  readonly onCancelConfirm: () => void;
  readonly onConfirmAck: () => void;
  readonly onOpenEntity?: (entityId: string) => void;
}

function _cleanNames(raw: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((name) => (typeof name === "string" ? name.trim() : "")).filter(Boolean);
}

/** Resolve localized scope label for the fire shutdown origin zone. */
export function resolveFireOriginLabel(
  originZone: FireShutdownOriginZoneKind | string | null | undefined,
  labels: StatusLocaleStrings,
): string {
  if (originZone === "lung_room") return labels.fire_banner_origin_lung_room;
  if (originZone === "sibling_growbox") return labels.fire_banner_origin_sibling_growbox;
  return labels.fire_banner_origin_growbox;
}

/** Format an ISO-8601 fire trigger timestamp for display, returning `""` if absent/invalid. */
export function formatFireTriggeredTimestamp(iso: string | null | undefined, lang: string): string {
  if (typeof iso !== "string") return "";
  const trimmed = iso.trim();
  if (!trimmed) return "";
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return "";
  const formatted = formatDateTime(parsedMs, { dateStyle: "short", timeStyle: "short" }, lang);
  return formatted === "—" ? "" : formatted;
}

/** Invoke the admin-gated `kraut_control/acknowledge_fire_shutdown` WebSocket command. */
export async function acknowledgeFireShutdown(
  hass: HomeAssistant,
  params: FireShutdownAckParams,
): Promise<AcknowledgeFireShutdownPayload> {
  const msg: Record<string, unknown> = {
    type: "kraut_control/acknowledge_fire_shutdown",
    allow_unavailable: params.allowUnavailable,
    language: params.lang,
  };
  const entryId = typeof params.entryId === "string" ? params.entryId.trim() : "";
  const growbox = typeof params.growbox === "string" ? params.growbox.trim() : "";
  const entityId = typeof params.entityId === "string" ? params.entityId.trim() : "";
  if (entryId) {
    msg.entry_id = entryId;
  } else if (growbox) {
    msg.growbox = growbox;
  } else if (entityId) {
    msg.entity_id = entityId;
  }
  return hass.callWS<AcknowledgeFireShutdownPayload>(msg);
}

/**
 * Render the P0 fire shutdown emergency banner, or `nothing` when inactive
 * (guaranteeing zero extra DOM nodes on healthy/default cards).
 */
export function renderFireShutdownBanner(
  opts: FireShutdownBannerRenderOptions,
): TemplateResult | typeof nothing {
  const fire = opts.fire;
  if (fire?.active !== true) return nothing;

  const { labels, lang, confirmOpen, busy, error } = opts;
  const triggeredNames = _cleanNames(fire.triggered_by_names);
  const activeAlarmNames = _cleanNames(fire.active_alarm_names);
  const unavailableNames = _cleanNames(fire.unavailable_detector_names);
  const originZone: FireShutdownOriginZoneKind =
    fire.origin_zone === "lung_room" || fire.origin_zone === "sibling_growbox"
      ? fire.origin_zone
      : "growbox";
  const originLabel = resolveFireOriginLabel(originZone, labels);
  const triggeredTime = formatFireTriggeredTimestamp(fire.triggered_at_utc, lang);
  const triggeredText =
    triggeredNames.length > 0
      ? labels.fire_banner_triggered_by.replace("{detectors}", () => triggeredNames.join(", "))
      : "";

  let detectorState: "alarming" | "unavailable" | "clear";
  let stateToneCls: string;
  let stateIcon: string;
  let stateText: string;
  if (activeAlarmNames.length > 0) {
    detectorState = "alarming";
    stateToneCls = "is-alarm";
    stateIcon = "mdi:fire-alert";
    stateText = labels.fire_banner_status_alarming.replace("{detectors}", () =>
      activeAlarmNames.join(", "),
    );
  } else if (unavailableNames.length > 0) {
    detectorState = "unavailable";
    stateToneCls = "is-unavail";
    stateIcon = "mdi:alert-outline";
    stateText = labels.fire_banner_status_unavailable.replace("{detectors}", () =>
      unavailableNames.join(", "),
    );
  } else {
    detectorState = "clear";
    stateToneCls = "is-clear";
    stateIcon = "mdi:check-circle-outline";
    stateText = labels.fire_banner_status_clear;
  }

  const isAdmin = fire.is_admin === true && opts.hass?.user?.is_admin !== false;
  const canAck = fire.can_acknowledge === true && activeAlarmNames.length === 0;
  const requiresUnavailConfirm = fire.requires_unavailable_confirm === true;
  const unavailWarnNames = unavailableNames.length > 0 ? unavailableNames : triggeredNames;
  const unavailWarnText = requiresUnavailConfirm
    ? labels.fire_banner_confirm_unavailable_warn.replace("{detectors}", () =>
        unavailWarnNames.join(", "),
      )
    : "";
  const fireEntityId = typeof fire.entity_id === "string" ? fire.entity_id.trim() : "";
  const handleOpenEntity = (ev: Event): void => {
    if (!fireEntityId) return;
    if (opts.onOpenEntity) {
      opts.onOpenEntity(fireEntityId);
      return;
    }
    const target = ev.currentTarget instanceof HTMLElement ? ev.currentTarget : null;
    if (target) {
      dispatchMoreInfo(target, fireEntityId);
    }
  };

  return html`
    <div
      class="kc-fire-banner"
      role="alert"
      aria-live="assertive"
      data-fire-shutdown-banner="true"
    >
      <div class="kc-fire-head">
        <ha-icon class="kc-fire-head-icon" icon="mdi:fire-alert" aria-hidden="true"></ha-icon>
        <div class="kc-fire-head-text">
          <span class="kc-chip is-compact is-error kc-fire-p0">P0</span>
          <span class="kc-fire-title">${labels.fire_banner_title}</span>
        </div>
      </div>

      <div class="kc-fire-meta">
        <span class="kc-chip is-compact kc-fire-origin" data-fire-origin=${originZone}>
          <span>${originLabel}</span>
        </span>
        ${triggeredTime ? html`<span class="kc-fire-time kc-tabular">${triggeredTime}</span>` : nothing}
        ${triggeredText ? html`<span class="kc-fire-triggers">${triggeredText}</span>` : nothing}
      </div>

      <div class="kc-fire-state-row">
        ${
          fireEntityId
            ? html`
                <button
                  type="button"
                  class="kc-chip is-compact kc-fire-state ${stateToneCls} is-interactive"
                  data-fire-detector-state=${detectorState}
                  data-fire-entity-id=${fireEntityId}
                  title=${labels.open_details}
                  @click=${handleOpenEntity}
                >
                  <ha-icon icon=${stateIcon} aria-hidden="true"></ha-icon>
                  <span>${stateText}</span>
                  <ha-icon
                    class="kc-drill-icon kc-fire-drill-icon"
                    icon="mdi:open-in-new"
                    aria-hidden="true"
                  ></ha-icon>
                </button>
              `
            : html`
                <span
                  class="kc-chip is-compact kc-fire-state ${stateToneCls}"
                  data-fire-detector-state=${detectorState}
                >
                  <ha-icon icon=${stateIcon} aria-hidden="true"></ha-icon>
                  <span>${stateText}</span>
                </span>
              `
        }
      </div>

      <p class="kc-fire-disclaimer">${labels.fire_banner_disclaimer}</p>

      <div class="kc-fire-actions">
        ${
          !isAdmin
            ? html`
                <div class="kc-fire-admin-note" data-fire-admin-note="true">
                  <ha-icon icon="mdi:shield-lock-outline" aria-hidden="true"></ha-icon>
                  <span>${labels.fire_banner_admin_required}</span>
                </div>
              `
            : confirmOpen
              ? html`
                  <div
                    class="kc-confirm-bar is-danger kc-fire-confirm"
                    role="region"
                    aria-label=${labels.fire_banner_ack_btn}
                    data-fire-confirm="true"
                  >
                    <div class="kc-confirm-text kc-fire-confirm-body">
                      <span>${labels.fire_banner_confirm_prompt}</span>
                      ${
                        requiresUnavailConfirm
                          ? html`
                              <span class="kc-fire-confirm-warn" data-fire-unavail-warn="true">
                                <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                                <span>${unavailWarnText}</span>
                              </span>
                            `
                          : nothing
                      }
                    </div>
                    <div class="kc-confirm-actions">
                      <button
                        type="button"
                        class="kc-btn-secondary kc-fire-cancel-btn"
                        data-action="fire-ack-cancel"
                        ?disabled=${busy}
                        @click=${opts.onCancelConfirm}
                      >
                        ${labels.fire_banner_confirm_cancel}
                      </button>
                      <button
                        type="button"
                        class="kc-btn-primary kc-fire-confirm-btn"
                        data-action="fire-ack-confirm"
                        aria-busy=${busy ? "true" : nothing}
                        ?disabled=${busy || !canAck}
                        @click=${opts.onConfirmAck}
                      >
                        <ha-icon icon="mdi:shield-check-outline" aria-hidden="true"></ha-icon>
                        <span>${busy ? labels.fire_banner_ack_working : labels.fire_banner_confirm_yes}</span>
                      </button>
                    </div>
                  </div>
                `
              : html`
                  <div class="kc-fire-btn-row">
                    <button
                      type="button"
                      class="kc-btn-secondary is-danger kc-fire-ack-btn"
                      data-action="fire-ack-open"
                      aria-busy=${busy ? "true" : nothing}
                      ?disabled=${busy || !canAck}
                      @click=${opts.onOpenConfirm}
                    >
                      <ha-icon icon="mdi:shield-check-outline" aria-hidden="true"></ha-icon>
                      <span>${busy ? labels.fire_banner_ack_working : labels.fire_banner_ack_btn}</span>
                    </button>
                  </div>
                `
        }
      </div>

      ${
        error
          ? html`
              <div class="kc-fire-error" role="alert" data-fire-error="true">
                <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
                <span>${error}</span>
              </div>
            `
          : nothing
      }
    </div>
  `;
}

/** Shared HA-native high-contrast styles for the P0 fire shutdown emergency banner. */
export const KC_FIRE_BANNER_STYLES = css`
  .kc-fire-banner {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    padding: 12px;
    border-radius: var(--kc-radius-m);
    border: 1.5px solid var(--kc-error-accent);
    border-inline-start: 4px solid var(--kc-error-accent);
    background: var(--kc-tint-error);
    color: var(--primary-text-color, #212121);
    overflow-wrap: anywhere;
  }

  .kc-fire-head {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    min-width: 0;
  }

  .kc-fire-head-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    line-height: 1;
    --mdc-icon-size: 20px;
    color: var(--kc-error-accent);
    flex-shrink: 0;
    margin-block-start: 1px;
  }

  .kc-fire-head-text {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .kc-chip.kc-fire-p0 {
    font-weight: 700;
    background: var(--kc-surface-card);
    color: var(--primary-text-color, #212121);
    box-shadow: inset 0 0 0 1.5px var(--kc-error-accent);
    flex-shrink: 0;
  }

  .kc-fire-title {
    font-size: var(--kc-font-m);
    font-weight: 700;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color, #212121);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .kc-fire-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color, #212121);
  }

  .kc-chip.kc-fire-origin {
    background: var(--kc-surface-card);
    color: var(--primary-text-color, #212121);
    font-weight: 600;
    flex-shrink: 0;
  }

  .kc-fire-time {
    font-weight: 500;
    color: var(--primary-text-color, #212121);
  }

  .kc-fire-triggers {
    min-width: 0;
    overflow-wrap: anywhere;
    color: var(--primary-text-color, #212121);
  }

  .kc-fire-state-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .kc-chip.kc-fire-state {
    max-width: 100%;
    white-space: normal;
    line-height: 1.3;
    padding-block: 4px;
    background: var(--kc-surface-card);
    color: var(--primary-text-color, #212121);
    font-weight: 600;
  }

  button.kc-chip.kc-fire-state {
    appearance: none;
    min-height: 28px;
    text-align: start;
    cursor: pointer;
  }

  button.kc-chip.kc-fire-state:hover {
    background: var(--kc-surface-tonal-hover);
  }

  button.kc-chip.kc-fire-state .kc-fire-drill-icon {
    --mdc-icon-size: 13px;
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  button.kc-chip.kc-fire-state:hover .kc-fire-drill-icon {
    color: var(--kc-primary-accent);
  }

  .kc-chip.kc-fire-state.is-alarm {
    box-shadow: inset 0 0 0 1.5px var(--kc-error-accent);
  }

  .kc-chip.kc-fire-state.is-alarm > ha-icon {
    color: var(--kc-error-accent);
  }

  .kc-chip.kc-fire-state.is-unavail {
    box-shadow: inset 0 0 0 1.5px var(--kc-warn-accent);
  }

  .kc-chip.kc-fire-state.is-unavail > ha-icon {
    color: var(--kc-warn-accent);
  }

  .kc-chip.kc-fire-state.is-clear {
    box-shadow: inset 0 0 0 1.5px var(--kc-ok-accent);
  }

  .kc-chip.kc-fire-state.is-clear > ha-icon {
    color: var(--kc-ok-accent);
  }

  .kc-fire-disclaimer {
    margin: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--primary-text-color, #212121);
    overflow-wrap: anywhere;
  }

  @media (max-width: 420px) {
    .kc-fire-banner {
      gap: 6px;
      padding: 10px;
    }

    .kc-fire-disclaimer {
      font-size: 11px;
      line-height: 1.3;
    }
  }

  .kc-fire-actions {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .kc-fire-btn-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .kc-fire-ack-btn {
    background: var(--kc-surface-card);
    color: var(--primary-text-color, #212121);
    box-shadow: inset 0 0 0 1.5px var(--kc-error-accent);
  }

  .kc-fire-ack-btn:hover:where(:not(:disabled)) {
    background: var(--kc-surface-tonal-hover);
  }

  .kc-fire-ack-btn > ha-icon {
    color: var(--kc-error-accent);
  }

  .kc-fire-admin-note {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color, #212121);
    --mdc-icon-size: 15px;
  }

  .kc-fire-admin-note > ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    line-height: 1;
    color: var(--kc-error-accent);
    flex-shrink: 0;
  }

  .kc-confirm-bar.kc-fire-confirm {
    margin-block-start: 0;
    background: var(--kc-surface-card);
    border: 1px solid var(--kc-error-accent);
  }

  .kc-fire-confirm-body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .kc-fire-confirm-warn {
    display: inline-flex;
    align-items: flex-start;
    gap: 6px;
    padding: 6px 8px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-tint-warn);
    color: var(--primary-text-color, #212121);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: var(--kc-lh-normal);
  }

  .kc-fire-confirm-warn > ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    line-height: 1;
    --mdc-icon-size: 15px;
    color: var(--kc-warn-accent);
    flex-shrink: 0;
    margin-block-start: 1px;
  }

  .kc-fire-cancel-btn,
  .kc-fire-confirm-btn {
    min-height: 36px;
  }

  .kc-btn-primary.kc-fire-confirm-btn {
    background: color-mix(in srgb, var(--error-color, #db4437) 68%, #000);
    color: #fff;
  }

  .kc-fire-error {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    padding: 7px 9px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-card);
    box-shadow: inset 0 0 0 1.5px var(--kc-error-accent);
    color: var(--primary-text-color, #212121);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: var(--kc-lh-normal);
    overflow-wrap: anywhere;
  }

  .kc-fire-error > ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    line-height: 1;
    --mdc-icon-size: 15px;
    color: var(--kc-error-accent);
    flex-shrink: 0;
    margin-block-start: 1px;
  }

  @media (forced-colors: active) {
    .kc-fire-banner {
      border: 2px solid CanvasText;
      border-inline-start-width: 4px;
    }

    .kc-chip.kc-fire-p0,
    .kc-chip.kc-fire-origin,
    .kc-chip.kc-fire-state,
    .kc-fire-confirm,
    .kc-fire-confirm-warn,
    .kc-fire-error {
      border: 1px solid CanvasText;
      box-shadow: none;
    }

    .kc-fire-ack-btn {
      border: 1px solid ButtonBorder;
      box-shadow: none;
    }
  }
`;
