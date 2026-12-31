/**
 * Tier-1 active alert stack, Tier-2 controller status hero, missing/loading
 * chrome states, linked growbox context pills, and Tier-3 footer renderers for
 * `custom:kraut-control-status-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import { renderStatusContextChips } from "../../components/status_chips.ts";
import { splitTrailingWordForWrap } from "../../shared/format.ts";
import { optText } from "../../shared/guards.ts";
import { requestRunHandoff, requestSettingsHandoff } from "../../shared/nav_handoff.ts";
import type {
  ResolvedActionHintChip,
  ResolvedClimateConflict,
  ResolvedLimitedSettingsChip,
  StatusLocaleStrings,
  StatusPresentation,
  StatusTone,
} from "../../shared/status.ts";
import { navigateToLovelacePath, renderCardEmptyState, renderCardErrorBox } from "../shared.ts";
import {
  type ResolvedStatusAlert,
  type ResolvedStatusTimer,
  resolveActionHintTarget,
  resolveAlertTooltip,
  type StatusContextLink,
} from "./helpers.ts";

export interface DerivedStatusView {
  pres: StatusPresentation;
  activeAlerts: ResolvedStatusAlert[];
  effectiveTone: StatusTone;
  activeTimers: ResolvedStatusTimer[];
  excludedCount: number;
  hasExcluded: boolean;
  excludedNames: string[];
  conflictChip: ResolvedClimateConflict | null;
  limitedChip: ResolvedLimitedSettingsChip | null;
  actionHintChip: ResolvedActionHintChip | null;
  startupGraceActive: boolean;
  resumeEid: string | null;
  showResume: boolean;
  hasChips: boolean;
  showFooter: boolean;
}

export interface RenderStatusAlertsContext {
  alerts: readonly ResolvedStatusAlert[];
  t: StatusLocaleStrings;
  resolveAlertNavPath: (alert: ResolvedStatusAlert) => string;
  onAlertClick: (alert: ResolvedStatusAlert, navPath: string, entityId: string | null) => void;
}

export interface RenderStatusMissingStateContext {
  hydrating: boolean;
  hydrateError: string | null;
  notFound: boolean;
  t: StatusLocaleStrings;
  onRetryHydrate: () => void;
}

export interface RenderStatusHeroContext {
  pres: StatusPresentation;
  titleText: string;
  subtitle: string;
  primaryLabel: string;
  prio: string | null;
  lang: string;
  fieldGuidePath: string | null | undefined;
  entryId: string | undefined;
  attachedConflict: ResolvedClimateConflict | null;
  t: StatusLocaleStrings;
  onOpenPrimary: () => void;
}

export interface RenderStatusFooterContext {
  view: DerivedStatusView;
  resumeUnavailable: boolean;
  omitConflict: boolean;
  entryId: string | undefined;
  lang: string;
  isAdmin: boolean;
  busy: boolean;
  hintBusy: boolean;
  settingsPath: string;
  devicesPath: string;
  journalPath: string;
  lungRoomPath: string;
  t: StatusLocaleStrings;
  onOpenEntity: (entityId: string | null | undefined) => void;
  onResumeClick: (ev: Event) => void;
  onActionHintAction: (ev: Event, code: string, dismiss: boolean) => void;
}

/** Render the polite live-region Tier-1 active problem stack. */
export function renderStatusAlerts(ctx: RenderStatusAlertsContext): TemplateResult {
  const { alerts, t, resolveAlertNavPath, onAlertClick } = ctx;
  const hasAlerts = alerts.length > 0;
  return html`
    <div
      class="kc-live-region ${hasAlerts ? "" : "is-empty"}"
      role="status"
      aria-live="polite"
      aria-label=${t.alerts_region_label}
    >
      ${
        hasAlerts
          ? html`
            <div class="kc-alert-stack st-alerts-stack">
              ${alerts.map((alert) => {
                const navPath = resolveAlertNavPath(alert);
                const cleanEntity = optText(alert.entity);
                const hasAction = Boolean(navPath || cleanEntity);
                const body = html`
                  <ha-icon
                    class="kc-alert-row-icon st-alert-icon"
                    icon=${alert.icon}
                    aria-hidden="true"
                  ></ha-icon>
                  <span class="kc-alert-row-text">
                    <span class="kc-alert-row-title">${alert.title}</span>
                    ${
                      alert.detail
                        ? html`<span class="kc-alert-row-detail">${alert.detail}</span>`
                        : nothing
                    }
                  </span>
                `;
                if (!hasAction) {
                  return html`
                    <div
                      class="kc-alert-row st-alert-item sev-${alert.severity} is-static"
                      data-alert-kind=${alert.kind ?? nothing}
                    >
                      ${body}
                    </div>
                  `;
                }
                const effectiveAlert =
                  navPath && navPath !== alert.navigationPath
                    ? { ...alert, navigationPath: navPath }
                    : alert;
                return html`
                  <button
                    type="button"
                    class="kc-alert-row st-alert-item sev-${alert.severity}"
                    data-alert-entity=${cleanEntity ?? nothing}
                    data-alert-kind=${alert.kind ?? nothing}
                    title=${resolveAlertTooltip(effectiveAlert, t)}
                    @click=${() => onAlertClick(effectiveAlert, navPath, cleanEntity)}
                  >
                    ${body}
                    <ha-icon
                      class="kc-alert-row-affordance st-alert-affordance"
                      icon=${navPath ? "mdi:chevron-right" : "mdi:open-in-new"}
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                `;
              })}
            </div>
          `
          : nothing
      }
    </div>
  `;
}

/** Render hydrating skeleton, hydration error box, or empty waiting state. */
export function renderStatusMissingState(ctx: RenderStatusMissingStateContext): TemplateResult {
  const { hydrating, hydrateError, notFound, t, onRetryHydrate } = ctx;
  if (hydrating) {
    return html`
      <ha-card class="tone-grey is-chrome-state" aria-busy="true" aria-label=${t.waiting}>
        <div class="st-skel-wrap">
          <div class="kc-skel-box kc-skel-circle"></div>
          <div class="kc-skel-lines">
            <div class="kc-skel-box" style="width: 44%; height: 15px;"></div>
            <div class="kc-skel-box" style="width: 78%; height: 13px;"></div>
          </div>
        </div>
      </ha-card>
    `;
  }
  if (hydrateError) {
    return html`
      <ha-card class="tone-grey is-chrome-state">
        ${renderCardErrorBox({
          message: `${t.hydrate_error} ${hydrateError}`,
          retryLabel: t.retry_btn,
          onRetry: onRetryHydrate,
          retryAction: "retry-hydrate",
        })}
      </ha-card>
    `;
  }
  return html`
    <ha-card class="tone-grey is-chrome-state">
      ${renderCardEmptyState({
        icon: "mdi:power-standby",
        message: notFound ? t.empty_growbox : t.waiting,
      })}
    </ha-card>
  `;
}

/** Render the Tier-2 primary controller status button, P0–P4 badge, and attached conflict strip. */
export function renderStatusHero(ctx: RenderStatusHeroContext): TemplateResult {
  const {
    pres,
    titleText,
    subtitle,
    primaryLabel,
    prio,
    lang,
    fieldGuidePath,
    entryId,
    attachedConflict,
    t,
    onOpenPrimary,
  } = ctx;
  const { prefix: titlePrefix, tail: titleTail } = splitTrailingWordForWrap(titleText);

  return html`
    <div class="st-hero${attachedConflict ? " has-conflict" : ""}">
      <div class="st-main">
        <button
          type="button"
          class="st-primary-btn"
          aria-label=${primaryLabel}
          aria-describedby=${subtitle ? "st-reason" : nothing}
          title=${t.open_details}
          @click=${onOpenPrimary}
        >
          <span class="st-icon-wrap" aria-hidden="true">
            <ha-icon icon=${pres.icon} aria-hidden="true"></ha-icon>
          </span>
          <span class="st-text-col">
            <span class="st-title-line">
              <span class="st-state-title"
                >${titlePrefix}<span class="st-title-tail"
                  >${titleTail}<ha-icon
                    class="kc-drill-icon st-drill-icon"
                    icon="mdi:open-in-new"
                    aria-hidden="true"
                  ></ha-icon></span
              ></span>
            </span>
            ${subtitle ? html`<span id="st-reason" class="st-reason">${subtitle}</span>` : nothing}
          </span>
        </button>

        ${
          prio
            ? html`
              <span class="st-meta-badges">
                <kc-priority-badge
                  .priority=${prio}
                  .lang=${lang}
                  .fieldGuidePath=${fieldGuidePath}
                  .entryId=${entryId}
                ></kc-priority-badge>
              </span>
            `
            : nothing
        }
      </div>
      ${
        attachedConflict
          ? html`
              <div
                class="st-conflict-strip"
                data-climate-conflict=${attachedConflict.kind}
              >
                <ha-icon
                  class="st-conflict-icon"
                  icon=${attachedConflict.icon || "mdi:scale-balance"}
                  aria-hidden="true"
                ></ha-icon>
                <span class="st-conflict-label">${attachedConflict.label}</span>
                ${
                  attachedConflict.detail
                    ? html`<kc-tooltip
                        class="st-conflict-tip"
                        label=${attachedConflict.label}
                        text=${attachedConflict.detail}
                      ></kc-tooltip>`
                    : nothing
                }
              </div>
            `
          : nothing
      }
    </div>
  `;
}

/** Render optional display-only linked growbox navigation pills for Lung Room status cards. */
export function renderStatusContextLinks(
  contextLinks: readonly StatusContextLink[],
  t: StatusLocaleStrings,
): TemplateResult | typeof nothing {
  if (contextLinks.length === 0) return nothing;
  return html`
    <div
      class="st-context-links"
      role="group"
      aria-label=${t.context_links_label}
      data-context-links="true"
    >
      ${contextLinks.map((link) => {
        const openLabel = t.open_growbox.replace("{name}", () => link.label);
        return html`
          <button
            type="button"
            class="kc-chip is-compact st-context-link-btn"
            data-context-link-path=${link.path}
            title=${openLabel}
            @click=${() => navigateToLovelacePath(link.path)}
          >
            <ha-icon icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
            <span class="kc-chip-truncate">${link.label}</span>
            <ha-icon
              class="kc-drill-icon st-context-link-chev"
              icon="mdi:chevron-right"
              aria-hidden="true"
            ></ha-icon>
          </button>
        `;
      })}
    </div>
  `;
}

/** Render the Tier-3 context chips (timers, overrides, limits, action hints) and Resume button. */
export function renderStatusFooter(ctx: RenderStatusFooterContext): TemplateResult {
  const {
    view,
    resumeUnavailable,
    omitConflict,
    entryId,
    lang,
    isAdmin,
    busy,
    hintBusy,
    settingsPath,
    devicesPath,
    journalPath,
    lungRoomPath,
    t,
    onOpenEntity,
    onResumeClick,
    onActionHintAction,
  } = ctx;

  const hintTarget = view.actionHintChip
    ? resolveActionHintTarget(
        view.actionHintChip.code,
        {
          journalPath,
          lungRoomPath,
          devicesPath,
          settingsPath: isAdmin ? settingsPath : undefined,
        },
        t,
      )
    : null;

  return html`
    <div class="kc-card-footer st-footer">
      ${renderStatusContextChips({
        variant: "status",
        conflictChip: omitConflict ? null : view.conflictChip,
        limitedChip: view.limitedChip,
        actionHintChip: view.actionHintChip,
        startupGraceActive: view.startupGraceActive,
        lang,
        timers: view.activeTimers.map((timer) => ({
          kind: timer.kind,
          icon: timer.icon,
          label: timer.label,
          remainingLabel: timer.remainingLabel,
          entityId: timer.entity,
        })),
        excludedCount: view.excludedCount,
        excludedNames: view.excludedNames,
        labels: t,
        openDetailsTitle: t.open_details,
        onOpenEntity,
        onOpenLimitedSettings:
          isAdmin && settingsPath
            ? () => {
                requestSettingsHandoff({
                  ...(entryId ? { scopeId: entryId } : {}),
                  openLimits: true,
                });
                navigateToLovelacePath(settingsPath);
              }
            : undefined,
        onOpenPausedDevices: devicesPath ? () => navigateToLovelacePath(devicesPath) : undefined,
        actionHintNav: hintTarget
          ? {
              title: hintTarget.title,
              onNavigate: () => {
                if (hintTarget.kind === "akf") {
                  requestRunHandoff({
                    ...(entryId ? { entryId } : {}),
                    tab: "overview",
                    scrollTo: "akf",
                  });
                } else if (hintTarget.kind === "lights_on_shift") {
                  requestSettingsHandoff({
                    ...(entryId ? { scopeId: entryId } : {}),
                    groupKey: "light_photoperiod",
                    rowKey: "lights_on_time",
                  });
                }
                navigateToLovelacePath(hintTarget.path);
              },
            }
          : undefined,
        hintActions: {
          busy: hintBusy,
          onAction: onActionHintAction,
        },
      })}
      ${
        view.showResume
          ? html`
            <div class="st-actions">
              <button
                type="button"
                class="kc-btn-tonal st-resume-btn"
                data-action="resume-autopilot"
                aria-busy=${busy ? "true" : nothing}
                ?disabled=${busy || resumeUnavailable}
                @click=${onResumeClick}
              >
                <ha-icon icon="mdi:play" aria-hidden="true"></ha-icon>
                ${t.resume_btn}
              </button>
            </div>
          `
          : nothing
      }
    </div>
  `;
}
