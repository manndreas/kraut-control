/**
 * Active tab panel (`overview`, `plan`, `energy`) and compact dashboard summary
 * renderers for `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import { cleanString } from "../../shared/guards.ts";
import { requestSettingsHandoff } from "../../shared/nav_handoff.ts";
import type { HarvestSlotPreference, RunOverviewPayload } from "../../types.ts";
import { navigateToLovelacePath, sanitizeNavigationPath } from "../shared.ts";
import { buildCompactAction, type RunTranslate } from "./actions.ts";
import type { RunCardTab, RunConfirmAction } from "./helpers.ts";
import { renderCarbonFilterBlock, renderCompactCarbonFilterRow } from "./render_carbon_filter.ts";
import { renderEnergyBlock } from "./render_energy.ts";
import { renderHarvestReadinessBlock } from "./render_harvest.ts";
import {
  type ConfirmBarScope,
  type RunActionScope,
  renderHarvestSlotAlert,
  renderLifecycleBlock,
  renderOverviewTeasers,
  renderRunIdentityHeader,
  renderRunTopAlerts,
  renderStabilityGrid,
} from "./render_lifecycle.ts";
import { renderPhasePlanBlock } from "./render_phase_plan.ts";

export interface RunActiveTabPanelOptions {
  readonly data: RunOverviewPayload;
  readonly activeTab: RunCardTab;
  readonly hasTabs: boolean;
  readonly lang: string;
  readonly isAdmin: boolean;
  readonly hasTargetEntity: boolean;
  readonly hasAdminTarget: boolean;
  readonly pendingConfirm: RunConfirmAction | null;
  readonly busyAction: RunConfirmAction | null;
  readonly editingPlan: boolean;
  readonly planDraft: Readonly<Record<string, string>>;
  readonly savingPlan: boolean;
  readonly editingHarvestTarget: boolean;
  readonly harvestTargetDraft: string;
  readonly savingHarvest: boolean;
  readonly loggingTrichomes: boolean;
  readonly trichomeDraft: {
    readonly clear: string;
    readonly cloudy: string;
    readonly amber: string;
    readonly note: string;
  };
  readonly savingTrichomes: boolean;
  readonly t: RunTranslate;
  readonly onSelectTab: (tab: RunCardTab, focusTab?: boolean) => void;
  readonly onOpenMoreInfo: (entityId: string | null | undefined) => void;
  readonly onRequestConfirm: (action: RunConfirmAction) => void;
  readonly onToggleHarvestTarget: () => void;
  readonly onHarvestTargetInput: (val: string) => void;
  readonly onSaveHarvestTarget: (clear: boolean) => void;
  readonly onToggleTrichomeLogger: () => void;
  readonly onTrichomeFieldChange: (
    field: "clear" | "cloudy" | "amber" | "note",
    value: string,
  ) => void;
  readonly onSubmitTrichomeCheck: (ev: Event) => void;
  readonly onSetHarvestSlotPreference: (pref: HarvestSlotPreference) => void;
  readonly onToggleHarvestReady: (checked: boolean) => void;
  readonly onTogglePlanEditor: () => void;
  readonly onPlanInput: (phase: string, ev: Event) => void;
  readonly onPlanBlur: (phase: string, fallbackDays: number) => void;
  readonly onSavePlan: () => void;
  readonly renderActionError: (scope: RunActionScope) => TemplateResult | typeof nothing;
  readonly renderConfirmBar: (
    data: RunOverviewPayload,
    scope: ConfirmBarScope,
  ) => TemplateResult | typeof nothing;
}

/** Render the active tab panel (`overview`, `plan`, or `energy`) for full Run Card mode. */
export function renderRunActiveTabPanel(opts: RunActiveTabPanelOptions): TemplateResult {
  const { data, activeTab, hasTabs, lang, hasTargetEntity, hasAdminTarget, t } = opts;
  const panelRole = hasTabs ? "tabpanel" : nothing;
  const panelLabelledBy = hasTabs ? `run-tab-${activeTab}` : nothing;
  const panelId = hasTabs ? `run-panel-${activeTab}` : nothing;

  if (activeTab === "plan") {
    const hr = data.harvest_readiness;
    const plan = data.phase_plan;
    return html`
      <div
        id=${panelId}
        class="kc-stack run-tab-panel"
        role=${panelRole}
        aria-labelledby=${panelLabelledBy}
        data-run-panel="plan"
      >
        ${
          hr
            ? renderHarvestReadinessBlock({
                hr,
                lang,
                hasTargetEntity,
                canManageMetadata: hasAdminTarget,
                editingHarvestTarget: opts.editingHarvestTarget,
                harvestTargetDraft: opts.harvestTargetDraft,
                savingHarvest: opts.savingHarvest,
                loggingTrichomes: opts.loggingTrichomes,
                trichomeDraft: opts.trichomeDraft,
                savingTrichomes: opts.savingTrichomes,
                t,
                onToggleHarvestTarget: opts.onToggleHarvestTarget,
                onHarvestTargetInput: opts.onHarvestTargetInput,
                onSaveHarvestTarget: opts.onSaveHarvestTarget,
                onToggleTrichomeLogger: opts.onToggleTrichomeLogger,
                onTrichomeFieldChange: opts.onTrichomeFieldChange,
                onSubmitTrichomeCheck: opts.onSubmitTrichomeCheck,
                onSetHarvestSlotPreference: opts.onSetHarvestSlotPreference,
                onToggleHarvestReady: opts.onToggleHarvestReady,
                canFinishDrying:
                  hasAdminTarget && data.phase !== "drying" && data.phase !== "curing",
                isConfirmingFinishDrying: opts.pendingConfirm === "finish_drying",
                busy: opts.busyAction !== null,
                onRequestFinishDrying: () => opts.onRequestConfirm("finish_drying"),
                finishConfirmBarTpl:
                  opts.pendingConfirm === "finish_drying"
                    ? opts.renderConfirmBar(data, "lifecycle")
                    : nothing,
                lifecycleErrorTpl: opts.renderActionError("lifecycle"),
                actionErrorTpl: opts.renderActionError("harvest"),
              })
            : nothing
        }
        ${
          plan
            ? renderPhasePlanBlock({
                plan,
                isFirstInTab: !hr,
                hasTargetEntity: hasAdminTarget,
                editingPlan: opts.editingPlan,
                planDraft: opts.planDraft,
                savingPlan: opts.savingPlan,
                busy: opts.busyAction !== null,
                isConfirmingReset: opts.pendingConfirm === "reset_plan",
                t,
                onToggleEditor: opts.onTogglePlanEditor,
                onPlanInput: opts.onPlanInput,
                onPlanBlur: opts.onPlanBlur,
                onSavePlan: opts.onSavePlan,
                onRequestReset: () => opts.onRequestConfirm("reset_plan"),
                actionErrorTpl: opts.renderActionError("plan"),
                confirmBarTpl: opts.renderConfirmBar(data, "plan"),
              })
            : nothing
        }
      </div>
    `;
  }

  const energy = data.energy;
  if (energy && activeTab === "energy") {
    const settingsPath = sanitizeNavigationPath(data.settings_path);
    const canEditTariff = opts.isAdmin && Boolean(settingsPath);
    const entryId = cleanString(data.entry_id);
    return html`
      <div
        id=${panelId}
        class="kc-stack run-tab-panel"
        role=${panelRole}
        aria-labelledby=${panelLabelledBy}
        data-run-panel="energy"
      >
        ${renderEnergyBlock({
          data,
          energy,
          lang,
          t,
          onOpenMoreInfo: opts.onOpenMoreInfo,
          onEditTariff: canEditTariff
            ? () => {
                requestSettingsHandoff({
                  ...(entryId ? { scopeId: entryId } : {}),
                  groupKey: "auxiliary_safety",
                  rowKey: "electricity_price_per_kwh",
                });
                navigateToLovelacePath(settingsPath);
              }
            : null,
        })}
      </div>
    `;
  }

  return html`
    <div
      id=${panelId}
      class="kc-stack run-tab-panel"
      role=${panelRole}
      aria-labelledby=${panelLabelledBy}
      data-run-panel="overview"
    >
      ${renderStabilityGrid({
        data,
        lang,
        t,
        onOpenMoreInfo: opts.onOpenMoreInfo,
      })}

      ${
        data.run_type === "mother"
          ? html`
              <div class="run-mother-note" data-mother-mode-note="true">
                <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                <span>${t("mother_mode_note")}</span>
              </div>
            `
          : nothing
      }

      ${renderOverviewTeasers({
        data,
        lang,
        t,
        onSelectTab: opts.onSelectTab,
      })}

      ${
        data.carbon_filter
          ? renderCarbonFilterBlock({
              akf: data.carbon_filter,
              lang,
              hasTargetEntity: hasAdminTarget,
              isConfirmingReset: opts.pendingConfirm === "reset_akf",
              busy: opts.busyAction !== null,
              t,
              onRequestReset: () => opts.onRequestConfirm("reset_akf"),
              onOpenMoreInfo: opts.onOpenMoreInfo,
              actionErrorTpl: opts.renderActionError("akf"),
              confirmBarTpl: opts.renderConfirmBar(data, "akf"),
            })
          : nothing
      }

      ${
        hasAdminTarget
          ? renderLifecycleBlock({
              phase: data.phase,
              runType: data.run_type,
              pendingAction: opts.pendingConfirm,
              busy: opts.busyAction !== null,
              t,
              onRequestConfirm: opts.onRequestConfirm,
              actionErrorTpl: opts.renderActionError("lifecycle"),
              confirmBarTpl: opts.renderConfirmBar(data, "lifecycle"),
            })
          : nothing
      }
    </div>
  `;
}

export interface RunCompactCardOptions {
  readonly data: RunOverviewPayload;
  readonly lang: string;
  readonly phaseColor: string;
  readonly navPath: string;
  readonly headerTpl: TemplateResult | typeof nothing;
  readonly t: RunTranslate;
  readonly onSelectTab: (tab: RunCardTab, focusTab?: boolean) => void;
  readonly onOpenMoreInfo: (entityId: string | null | undefined) => void;
}

/** Render the compact dashboard summary card body with handoff deep-links. */
export function renderRunCompactCard(opts: RunCompactCardOptions): TemplateResult {
  const { data, lang, phaseColor, navPath, headerTpl, t, onSelectTab, onOpenMoreInfo } = opts;
  const entryId = cleanString(data.entry_id);
  const onOpenCompactJournal = buildCompactAction(navPath, entryId, null, onOpenMoreInfo);
  const onOpenCompactPhasePlan = buildCompactAction(
    navPath,
    entryId,
    cleanString(data.phase_plan?.phase_plan_due_entity_id) || cleanString(data.entities?.phase_day),
    onOpenMoreInfo,
    { tab: "plan", scrollTo: "plan" },
  );
  const onOpenCompactHarvest = buildCompactAction(
    navPath,
    entryId,
    cleanString(data.harvest_readiness?.harvest_slot_entity_id) ||
      cleanString(data.entities?.phase_day),
    onOpenMoreInfo,
    { tab: "plan", scrollTo: "harvest" },
  );
  const onOpenCompactEnergy = buildCompactAction(
    navPath,
    entryId,
    cleanString(data.energy?.run_cost_entity_id) || cleanString(data.energy?.run_energy_entity_id),
    onOpenMoreInfo,
    { tab: "energy", scrollTo: "energy" },
  );
  const onOpenCompactAkf = buildCompactAction(navPath, entryId, null, onOpenMoreInfo, {
    tab: "overview",
    scrollTo: "akf",
  });
  const compactTooltip = navPath ? t("compact_open_journal") : t("open_details");
  const compactAkfRow = data.carbon_filter
    ? renderCompactCarbonFilterRow({
        akf: data.carbon_filter,
        lang,
        t,
        onOpenMoreInfo,
        onOpenNav: onOpenCompactAkf,
        navTooltip: compactTooltip,
      })
    : nothing;

  return html`
    <ha-card
      class="is-compact-run"
      style="--run-phase-color: ${phaseColor}"
      data-run-compact="true"
    >
      ${headerTpl}
      <div class="kc-stack">
        ${renderRunTopAlerts({
          data,
          lang,
          activeTab: "overview",
          t,
          onSelectTab,
          compact: true,
          onOpenPlan: onOpenCompactPhasePlan,
        })}

        ${renderRunIdentityHeader({
          data,
          lang,
          t,
          onOpenMoreInfo,
          compact: true,
          onOpenJournal: onOpenCompactJournal,
          compactTooltip,
        })}

        ${renderHarvestSlotAlert({
          data,
          lang,
          activeTab: "overview",
          t,
          onSelectTab,
          compact: true,
          onOpenPlan: onOpenCompactHarvest,
        })}

        ${renderOverviewTeasers({
          data,
          lang,
          t,
          onSelectTab,
          compact: true,
          onOpenCompactHarvest,
          onOpenCompactPhasePlan,
          onOpenCompactEnergy,
          compactTooltip,
          trailingRowTpl: compactAkfRow,
        })}
      </div>
    </ha-card>
  `;
}
