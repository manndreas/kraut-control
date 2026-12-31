/**
 * Pure state-reconciliation, watch-key, confirmation-spec, service-payload,
 * and compact-navigation action builders for `custom:kraut-control-run-card`.
 */

import type { RunCardI18nKey } from "../../generated/i18n/run_card.ts";
import { cleanString, isPlainRecord, lookupOwnState, ownAttrString } from "../../shared/guards.ts";
import { type RunHandoff, requestRunHandoff } from "../../shared/nav_handoff.ts";
import type { HomeAssistant, RunOverviewPayload, RunPhasePlanPayload } from "../../types.ts";
import type { IconBadgeTone } from "../chrome.ts";
import { navigateToLovelacePath, quantizePowerState } from "../shared.ts";
import { akfTone, type RunCardConfig, type RunCardTab, type RunConfirmAction } from "./helpers.ts";
import {
  CUSTOM_MOTHER_OPTION,
  type RunActionScope,
  type StartNewRunDraft,
} from "./render_lifecycle.ts";
import { parsePhasePlanDaysDraft } from "./render_phase_plan.ts";

const _MIN_PLAN_DAYS = 1;
const _MAX_PLAN_DAYS = 365;
const _MAX_LINEAGE_LABEL_LENGTH = 128;

export const RUN_SCOPED_CONFIRMS: ReadonlySet<RunConfirmAction> = new Set([
  "finish_drying",
  "finish_curing",
  "start_new",
  "reset_plan",
]);

export const DISMISS_ERROR_FOCUS_SELECTORS: Readonly<Record<RunActionScope, readonly string[]>> =
  Object.freeze({
    akf: ['[data-lifecycle-action="reset_akf"]', "[data-lifecycle-action]"],
    plan: ['[data-phase-plan-toggle="true"]'],
    shift: ['[data-run-cancel-shift="true"]', "[data-lifecycle-action]"],
    harvest: ['[data-harvest-target-toggle="true"]', '[data-trichome-log-toggle="true"]'],
    lifecycle: ["[data-lifecycle-action]"],
  });

export type RunTranslate = (
  key: RunCardI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface RunConfirmSpec {
  readonly service: string;
  readonly serviceData: Record<string, unknown>;
  readonly toast: string;
  readonly scope: RunActionScope;
}

/** Create a null-prototype mutable map for phase-plan day input drafts. */
export function emptyPlanDraft(): Record<string, string> {
  return Object.create(null) as Record<string, string>;
}

/** Return a shallow copy of a null-prototype phase-plan draft with `phase` updated. */
export function withPlanDraftEntry(
  src: Readonly<Record<string, string>>,
  phase: string,
  value: string,
): Record<string, string> {
  const next = Object.assign(emptyPlanDraft(), src);
  next[phase] = value;
  return next;
}

/** Clamp a planned phase duration to `[1, 365]` days. */
export function clampPlanDays(days: unknown): number {
  if (typeof days !== "number" || !Number.isFinite(days)) {
    return _MIN_PLAN_DAYS;
  }
  return Math.max(_MIN_PLAN_DAYS, Math.min(_MAX_PLAN_DAYS, Math.round(days)));
}

/** Return a rounded positive integer >= 1, or `null` for invalid/non-positive inputs. */
export function positiveFiniteInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  const rounded = Math.round(value);
  return rounded >= 1 ? rounded : null;
}

/** Extract sanitized `(phase, plannedDays)` entries from a phase-plan payload. */
export function validPlanItems(
  plan: RunPhasePlanPayload | null | undefined,
): Array<{ phase: string; plannedDays: number }> {
  if (!Array.isArray(plan?.items)) return [];
  const items: Array<{ phase: string; plannedDays: number }> = [];
  for (const item of plan.items) {
    if (!item || typeof item !== "object") continue;
    const phase = cleanString(item.phase);
    if (!phase) continue;
    items.push({ phase, plannedDays: clampPlanDays(item.planned_days) });
  }
  return items;
}

/** Resolve the primary target entity ID for growbox run service calls. */
export function resolveTargetEntityId(data: RunOverviewPayload | null | undefined): string | null {
  return cleanString(data?.entities?.growth_phase) || cleanString(data?.entities?.status) || null;
}

/** Compute the live-entity signature key that gates Run Card re-renders on `hass` updates. */
export function computeRunWatchKey(
  hass: HomeAssistant | null | undefined,
  config: RunCardConfig,
  data: RunOverviewPayload | null | undefined,
  lang: string,
): string {
  const states = hass?.states;
  const parts: string[] = [lang, cleanString(config.growbox), cleanString(config.entity)];
  if (states && data) {
    const watchIds: readonly (string | null | undefined)[] = [
      data.entities?.status,
      data.entities?.growth_phase,
      data.entities?.phase_day,
      data.entities?.run_day,
      data.entities?.stability_score,
      data.phase_plan?.phase_plan_due_entity_id,
      data.harvest_readiness?.harvest_slot_entity_id,
      data.energy?.run_energy_entity_id,
      data.energy?.lifetime_energy_entity_id,
      data.energy?.run_cost_entity_id,
      data.energy?.projected_cost_entity_id,
      data.carbon_filter?.entity_id,
    ];
    for (const rawId of watchIds) {
      const eid = cleanString(rawId);
      if (!eid) continue;
      parts.push(`${eid}:${lookupOwnState(states, eid)?.state ?? ""}`);
    }
    const statusEid = cleanString(data.entities?.status);
    const statusAttrs = statusEid ? lookupOwnState(states, statusEid)?.attributes : undefined;
    if (statusAttrs) {
      parts.push(`due:${ownAttrString(statusAttrs, "phase_plan_due")}`);
      const rawShift = Object.hasOwn(statusAttrs, "lights_on_shift")
        ? statusAttrs.lights_on_shift
        : undefined;
      const shiftAttr = isPlainRecord(rawShift) ? rawShift : null;
      parts.push(
        shiftAttr
          ? `shift:${ownAttrString(shiftAttr, "current_time")}:${ownAttrString(shiftAttr, "target_time")}:${ownAttrString(shiftAttr, "completed_steps")}:${ownAttrString(shiftAttr, "max_minutes_per_day")}:${ownAttrString(shiftAttr, "total_steps")}`
          : "shift:",
      );
    }
    const powerIds = new Set<string>();
    const livePowerEid = cleanString(data.energy?.live_power_entity_id);
    if (livePowerEid) {
      powerIds.add(livePowerEid);
    }
    if (Array.isArray(data.energy?.power_sensor_entity_ids)) {
      for (const rawPid of data.energy.power_sensor_entity_ids) {
        const pid = cleanString(rawPid);
        if (pid) powerIds.add(pid);
      }
    }
    for (const pid of powerIds) {
      parts.push(`${pid}=${quantizePowerState(lookupOwnState(states, pid)?.state)}`);
    }
  }
  return parts.join("|");
}

/** Decide whether a pending confirmation bar remains valid after a catalog/run update. */
export function isRunConfirmStillValid(
  pending: RunConfirmAction,
  data: RunOverviewPayload | null | undefined,
  activeTab: RunCardTab,
  pendingConfirmRunId: string | null,
): boolean {
  if (!data?.found || !resolveTargetEntityId(data)) return false;
  const phase = data.phase;
  const currentRunId = cleanString(data.run_id);
  if (
    RUN_SCOPED_CONFIRMS.has(pending) &&
    pendingConfirmRunId &&
    currentRunId &&
    currentRunId !== pendingConfirmRunId
  ) {
    // Guard multi-client race: another client already switched to a different run.
    return false;
  }
  if (
    pending === "finish_drying" &&
    (data.run_type === "mother" ||
      phase === "drying" ||
      phase === "curing" ||
      (activeTab === "plan" && !data.harvest_readiness))
  ) {
    return false;
  }
  if (pending === "finish_curing" && phase !== "drying") {
    return false;
  }
  if (pending === "reset_akf") {
    const wearHours = data.carbon_filter?.wear_hours;
    return typeof wearHours === "number" && Number.isFinite(wearHours) && wearHours > 0;
  }
  if (pending === "reset_plan" && !data.phase_plan) {
    return false;
  }
  if (pending === "cancel_shift" && !data.lights_on_shift) {
    return false;
  }
  return true;
}

/** Build `start_new_run` service payload including optional mother-plant lineage fields. */
export function buildStartNewServiceData(
  data: RunOverviewPayload,
  draft: StartNewRunDraft,
): Record<string, unknown> {
  const serviceData: Record<string, unknown> = {
    initial_phase: draft.initialPhase,
  };
  if (draft.runType === "mother") {
    serviceData.run_type = "mother";
    return serviceData;
  }
  const motherEntryId = cleanString(draft.sourceMotherEntryId);
  const mothers = Array.isArray(data.available_mothers) ? data.available_mothers : [];
  if (motherEntryId && motherEntryId !== CUSTOM_MOTHER_OPTION) {
    const matched = mothers.find((item) => cleanString(item.entry_id) === motherEntryId);
    if (matched) {
      serviceData.source_mother_entry_id = matched.entry_id;
      const matchedRunId = cleanString(matched.run_id);
      const matchedLabel = cleanString(matched.label);
      if (matchedRunId) serviceData.source_mother_run_id = matchedRunId;
      if (matchedLabel) {
        serviceData.source_mother_label = matchedLabel.slice(0, _MAX_LINEAGE_LABEL_LENGTH);
      }
    }
    return serviceData;
  }
  if (motherEntryId === CUSTOM_MOTHER_OPTION || mothers.length === 0) {
    const customLabel = cleanString(draft.sourceMotherLabel).slice(0, _MAX_LINEAGE_LABEL_LENGTH);
    if (customLabel) {
      serviceData.source_mother_label = customLabel;
    }
  }
  return serviceData;
}

/** Map a confirmed run action to its HA service name, payload, toast message, and error scope. */
export function buildRunConfirmSpec(
  action: RunConfirmAction,
  growboxName: string,
  finishCuringData: Record<string, unknown>,
  startNewData: Record<string, unknown>,
  t: RunTranslate,
): RunConfirmSpec {
  switch (action) {
    case "finish_drying":
      return {
        service: "finish_run",
        serviceData: { next_phase: "drying" },
        toast: t("toast_finish_drying", { growbox: growboxName }),
        scope: "lifecycle",
      };
    case "finish_curing":
      return {
        service: "finish_run",
        serviceData: finishCuringData,
        toast: t("toast_finish_curing", { growbox: growboxName }),
        scope: "lifecycle",
      };
    case "start_new":
      return {
        service: "start_new_run",
        serviceData: startNewData,
        toast: t("toast_start_new", { growbox: growboxName }),
        scope: "lifecycle",
      };
    case "reset_akf":
      return {
        service: "reset_carbon_filter_wear",
        serviceData: {},
        toast: t("akf_reset_done_toast"),
        scope: "akf",
      };
    case "reset_plan":
      return {
        service: "set_phase_plan",
        serviceData: { reset_to_defaults: true },
        toast: t("phase_plan_reset_toast"),
        scope: "plan",
      };
    case "cancel_shift":
      return {
        service: "shift_lights_on_time",
        serviceData: { cancel: true },
        toast: t("shift_cancelled_toast"),
        scope: "shift",
      };
  }
}

/** Build the validated `set_phase_plan` service payload from current draft inputs, or `null` if invalid. */
export function buildPhasePlanPayload(
  plan: RunPhasePlanPayload | null | undefined,
  planDraft: Readonly<Record<string, string>>,
): Record<string, number> | null {
  const items = validPlanItems(plan);
  if (items.length === 0) return null;
  const payload: Record<string, number> = {};
  for (const { phase, plannedDays } of items) {
    let days = plannedDays;
    if (Object.hasOwn(planDraft, phase)) {
      const parsed = parsePhasePlanDaysDraft(planDraft[phase]);
      if (parsed.value === null) return null;
      days = parsed.value;
    }
    Object.defineProperty(payload, phase, {
      value: days,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return payload;
}

/** Resolve the semantic icon-badge tone for the Run Card header. */
export function resolveRunHeaderBadgeTone(data?: RunOverviewPayload | null): IconBadgeTone {
  if (!data?.found) return "primary";
  if (data.carbon_filter) {
    const filterTone = akfTone(data.carbon_filter.status, data.carbon_filter.severity);
    if (filterTone === "error") return "error";
    if (filterTone === "warn") return "warn";
  }
  if (data.phase_plan?.active_phase_due || data.energy?.live_power_unavailable) {
    return "warn";
  }
  return "ok";
}

/** Build a compact-mode click action (Lovelace handoff navigation or `more-info` fallback). */
export function buildCompactAction(
  navPath: string,
  entryId: string,
  fallbackEntityId: string | null | undefined,
  onOpenMoreInfo: (entityId: string) => void,
  handoff?: Omit<RunHandoff, "entryId">,
): (() => void) | null {
  if (navPath) {
    return () => {
      if (handoff) {
        requestRunHandoff({
          ...handoff,
          ...(entryId ? { entryId } : {}),
        });
      }
      navigateToLovelacePath(navPath);
    };
  }
  const cleanFallback = cleanString(fallbackEntityId);
  if (cleanFallback) {
    return () => onOpenMoreInfo(cleanFallback);
  }
  return null;
}
