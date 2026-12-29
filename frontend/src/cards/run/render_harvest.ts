/**
 * Decluttered advisory harvest readiness block (harvest window, unified target
 * day trigger, flat divider-separated trichome readout & quick logger, live
 * 2-item pre-harvest checklist, and segmented harvest-slot selector) for
 * `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type { RunCardI18nKey } from "../../generated/i18n/run_card.ts";
import { formatDashSep, formatInteger } from "../../shared/format.ts";
import { parseTrichomeSplit, renderTrichomeBar } from "../../shared/trichome.ts";
import type {
  DryingReadinessStatus,
  HarvestSlotPreference,
  HarvestWindowStatus,
  RunHarvestReadinessPayload,
  RunLatestTrichomeReading,
} from "../../types.ts";
import { handleRovingTabKeydown } from "../shared.ts";
import {
  dryingReadinessLabelKey,
  formatDryingDetail,
  formatSlotWindowLocal,
  harvestWindowLabelKey,
  harvestWindowTone,
  parseHarvestTargetDay,
  trichomeStageLabelKey,
} from "./helpers.ts";
import type { RunTranslate } from "./render_energy.ts";

export interface TrichomeDraft {
  readonly clear: string;
  readonly cloudy: string;
  readonly amber: string;
  readonly note: string;
}

export interface RenderHarvestReadinessContext {
  hr: RunHarvestReadinessPayload;
  lang: string;
  hasTargetEntity: boolean;
  canManageMetadata?: boolean;
  editingHarvestTarget: boolean;
  harvestTargetDraft: string;
  savingHarvest: boolean;
  loggingTrichomes: boolean;
  trichomeDraft: TrichomeDraft;
  savingTrichomes: boolean;
  t: RunTranslate;
  onToggleHarvestTarget: () => void;
  onHarvestTargetInput: (value: string) => void;
  onSaveHarvestTarget: (clear: boolean) => void;
  onToggleTrichomeLogger: () => void;
  onTrichomeFieldChange: (field: "clear" | "cloudy" | "amber" | "note", value: string) => void;
  onSubmitTrichomeCheck: (ev: Event) => void;
  onSetHarvestSlotPreference: (pref: HarvestSlotPreference) => void;
  onToggleHarvestReady: (checked: boolean) => void;
  canFinishDrying: boolean;
  isConfirmingFinishDrying: boolean;
  busy: boolean;
  onRequestFinishDrying: () => void;
  finishConfirmBarTpl: TemplateResult | typeof nothing;
  lifecycleErrorTpl: TemplateResult | typeof nothing;
  actionErrorTpl: TemplateResult | typeof nothing;
}

export interface DryingReadinessPresentation {
  readonly status: DryingReadinessStatus;
  readonly itemClass: "" | "is-done" | "is-warn";
  readonly icon: string;
}

interface NormalizedTrichomeReading {
  readonly clearPct: number;
  readonly cloudyPct: number;
  readonly amberPct: number;
  readonly runDay: number | null;
}

interface TrichomePercentFieldSpec {
  readonly field: "clear" | "cloudy" | "amber";
  readonly id: string;
  readonly name: string;
  readonly labelKey: RunCardI18nKey;
}

// Null-prototype frozen records keep enum lookups exhaustive while blocking Object.prototype keys.
const _HARVEST_WINDOW_STATUSES: Readonly<Record<HarvestWindowStatus, HarvestWindowStatus>> =
  Object.freeze(
    Object.assign(Object.create(null) as Record<HarvestWindowStatus, HarvestWindowStatus>, {
      early: "early",
      in_window: "in_window",
      past_window: "past_window",
    } as const satisfies Readonly<Record<HarvestWindowStatus, HarvestWindowStatus>>),
  );

// Keep drying-warning parity with helpers.ts by treating offline Lung Room sensors ("unavailable") as a warning.
const _DRYING_PRESENTATIONS: Readonly<Record<DryingReadinessStatus, DryingReadinessPresentation>> =
  Object.freeze(
    Object.assign(
      Object.create(null) as Record<DryingReadinessStatus, DryingReadinessPresentation>,
      {
        ready: Object.freeze({
          status: "ready",
          itemClass: "is-done",
          icon: "mdi:check-circle",
        }),
        warm: Object.freeze({
          status: "warm",
          itemClass: "is-warn",
          icon: "mdi:alert-circle-outline",
        }),
        humid: Object.freeze({
          status: "humid",
          itemClass: "is-warn",
          icon: "mdi:alert-circle-outline",
        }),
        dry: Object.freeze({
          status: "dry",
          itemClass: "is-warn",
          icon: "mdi:alert-circle-outline",
        }),
        cold: Object.freeze({
          status: "cold",
          itemClass: "is-warn",
          icon: "mdi:alert-circle-outline",
        }),
        unavailable: Object.freeze({
          status: "unavailable",
          itemClass: "is-warn",
          icon: "mdi:alert-circle-outline",
        }),
        no_lung_room: Object.freeze({
          status: "no_lung_room",
          itemClass: "",
          icon: "mdi:information-outline",
        }),
      } as const satisfies Readonly<Record<DryingReadinessStatus, DryingReadinessPresentation>>,
    ),
  );

const _TRICHOME_PERCENT_FIELDS: readonly TrichomePercentFieldSpec[] = Object.freeze([
  Object.freeze({
    field: "clear",
    id: "run-tri-clear",
    name: "trichome_clear_pct",
    labelKey: "trichome_clear_lbl",
  }),
  Object.freeze({
    field: "cloudy",
    id: "run-tri-cloudy",
    name: "trichome_cloudy_pct",
    labelKey: "trichome_cloudy_lbl",
  }),
  Object.freeze({
    field: "amber",
    id: "run-tri-amber",
    name: "trichome_amber_pct",
    labelKey: "trichome_amber_lbl",
  }),
]);

const _SLOT_PREF_OPTIONS: readonly {
  readonly pref: HarvestSlotPreference;
  readonly labelKey: RunCardI18nKey;
}[] = Object.freeze([
  Object.freeze({ pref: "any_time", labelKey: "harvest_slot_any_time" }),
  Object.freeze({ pref: "end_of_dark_period", labelKey: "harvest_slot_end_of_dark" }),
]);

/** Resolve normalized drying-readiness status, semantic class, and icon without prototype leaks. */
export function resolveDryingReadinessPresentation(
  status: DryingReadinessStatus | string | null | undefined,
): DryingReadinessPresentation {
  return typeof status === "string" && Object.hasOwn(_DRYING_PRESENTATIONS, status)
    ? _DRYING_PRESENTATIONS[status as DryingReadinessStatus]
    : _DRYING_PRESENTATIONS.no_lung_room;
}

function _normalizeWindowStatus(
  status: HarvestWindowStatus | string | null | undefined,
): HarvestWindowStatus {
  return typeof status === "string" && Object.hasOwn(_HARVEST_WINDOW_STATUSES, status)
    ? _HARVEST_WINDOW_STATUSES[status as HarvestWindowStatus]
    : "early";
}

function _optText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function _optAttr(value: string | null | undefined): string | typeof nothing {
  return _optText(value) ?? nothing;
}

function _cleanDraftString(value: string | null | undefined): string {
  return typeof value === "string" ? value : "";
}

/** Build a WCAG 2.5.3 Label-in-Name accessible name that disambiguates concurrent Close triggers. */
function _scopedCloseLabel(
  closeLabel: string,
  scopeLabel: string,
  lang: string,
): string | typeof nothing {
  const cleanClose = _optText(closeLabel);
  const cleanScope = _optText(scopeLabel);
  if (!cleanClose || !cleanScope) return nothing;
  return `${cleanClose}${formatDashSep(lang)}${cleanScope}`;
}

function _clampPercent(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  // Adding 0 normalizes -0 to +0 across inline widths and ARIA value attributes.
  return Math.min(100, value) + 0;
}

function _clampOptionalPercent(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(100, value)) + 0;
}

function _finiteNumberOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value + 0 : null;
}

function _nonNegativeFiniteInt(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value) + 0;
  return rounded >= 0 ? rounded : null;
}

function _positiveFiniteInt(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value) + 0;
  return rounded >= 1 ? rounded : null;
}

function _normalizeDaysToTarget(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const clean = value + 0;
  if (clean === 0) return 0;
  // Floor positive fractional estimates to 1 so remaining time never rounds down to 0 days.
  return Math.max(1, Math.round(clean));
}

function _formatOptionalInt(value: number | null, lang: string): string {
  return value !== null ? formatInteger(value, lang) : "—";
}

function _normalizeLatestTrichomes(
  raw: RunLatestTrichomeReading | null | undefined,
): NormalizedTrichomeReading | null {
  if (!raw || typeof raw !== "object") return null;
  const clearPct = Math.round(_clampPercent(raw.clear_pct)) + 0;
  const cloudyPct = Math.round(_clampPercent(raw.cloudy_pct)) + 0;
  const amberPct = Math.round(_clampPercent(raw.amber_pct)) + 0;
  if (clearPct + cloudyPct + amberPct <= 0) return null;
  return {
    clearPct,
    cloudyPct,
    amberPct,
    runDay: _positiveFiniteInt(raw.run_day),
  };
}

function _onSlotGroupKeydown(ev: KeyboardEvent): void {
  const container = ev.currentTarget as HTMLElement;
  const target = ev.target;
  const current =
    target instanceof Element
      ? target.closest<HTMLButtonElement>("button[data-harvest-slot-pref]")
      : null;
  if (!current) return;
  const buttons = Array.from(
    container.querySelectorAll<HTMLButtonElement>("button[data-harvest-slot-pref]:not(:disabled)"),
  );
  if (buttons.length < 2) return;
  handleRovingTabKeydown(ev, buttons, current, (nextBtn) => nextBtn.focus(), "horizontal");
}

function _renderTargetControl(opts: {
  hasTargetEntity: boolean;
  showTargetEditor: boolean;
  expectedHarvestDay: number | null;
  lang: string;
  t: RunTranslate;
  onToggleHarvestTarget: () => void;
}): TemplateResult | typeof nothing {
  const { hasTargetEntity, showTargetEditor, expectedHarvestDay, lang, t, onToggleHarvestTarget } =
    opts;
  const expectedDayAttr = expectedHarvestDay !== null ? String(expectedHarvestDay) : nothing;
  const expectedDayText =
    expectedHarvestDay !== null
      ? t("harvest_target_day_badge", { day: formatInteger(expectedHarvestDay, lang) })
      : null;

  if (hasTargetEntity) {
    return html`
      <button
        type="button"
        class="kc-btn-secondary run-compact-btn run-target-btn"
        data-harvest-target-toggle="true"
        data-expected-harvest-day=${expectedDayAttr}
        aria-expanded=${showTargetEditor ? "true" : "false"}
        aria-controls=${showTargetEditor ? "run-harvest-target-editor" : nothing}
        aria-label=${
          showTargetEditor
            ? _scopedCloseLabel(t("harvest_target_close_btn"), t("harvest_edit_target_btn"), lang)
            : nothing
        }
        @click=${onToggleHarvestTarget}
      >
        <ha-icon
          icon=${showTargetEditor ? "mdi:close" : "mdi:calendar-edit-outline"}
          aria-hidden="true"
        ></ha-icon>
        <span class="kc-tabular">
          ${
            showTargetEditor
              ? t("harvest_target_close_btn")
              : (expectedDayText ?? t("harvest_edit_target_btn"))
          }
        </span>
      </button>
    `;
  }

  if (expectedDayText !== null) {
    return html`
      <span
        class="kc-chip run-harvest-target-chip kc-tabular"
        data-expected-harvest-day=${expectedDayAttr}
      >
        ${expectedDayText}
      </span>
    `;
  }

  return nothing;
}

function _renderHarvestTargetEditor(opts: {
  harvestTargetDraft: string;
  expectedHarvestDay: number | null;
  savingHarvest: boolean;
  t: RunTranslate;
  onHarvestTargetInput: (value: string) => void;
  onSaveHarvestTarget: (clear: boolean) => void;
}): TemplateResult {
  const {
    harvestTargetDraft,
    expectedHarvestDay,
    savingHarvest,
    t,
    onHarvestTargetInput,
    onSaveHarvestTarget,
  } = opts;
  const safeDraft = _cleanDraftString(harvestTargetDraft);
  const targetState = parseHarvestTargetDay(safeDraft);
  const targetInvalid = !targetState.valid;
  const showTargetErr = !targetState.empty && targetInvalid;

  return html`
    <form
      id="run-harvest-target-editor"
      class="run-harvest-inline-box"
      data-harvest-target-editor="true"
      aria-labelledby="run-harvest-target-label"
      novalidate
      @submit=${(ev: Event) => {
        ev.preventDefault();
        if (!savingHarvest && !targetInvalid) {
          onSaveHarvestTarget(false);
        }
      }}
    >
      <label
        id="run-harvest-target-label"
        class="run-plan-field-lbl"
        for="run-harvest-target-input"
      >
        ${t("harvest_target_label")}
      </label>
      <div class="run-harvest-inline-row">
        <input
          id="run-harvest-target-input"
          name="expected_harvest_day"
          type="number"
          inputmode="numeric"
          autocomplete="off"
          class="kc-input run-plan-input kc-tabular"
          min="21"
          max="240"
          step="1"
          data-harvest-target-input="true"
          placeholder=${t("harvest_target_placeholder")}
          ?disabled=${savingHarvest}
          aria-invalid=${showTargetErr ? "true" : "false"}
          aria-describedby=${showTargetErr ? "run-harvest-target-err" : nothing}
          .value=${live(safeDraft)}
          @input=${(ev: Event) => {
            onHarvestTargetInput((ev.currentTarget as HTMLInputElement).value);
          }}
        />
        <button
          type="submit"
          class="kc-btn-tonal"
          data-harvest-target-save="true"
          aria-busy=${savingHarvest ? "true" : nothing}
          ?disabled=${savingHarvest || targetInvalid}
        >
          ${t("harvest_target_save")}
        </button>
        ${
          expectedHarvestDay !== null
            ? html`
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-harvest-target-clear="true"
                  aria-busy=${savingHarvest ? "true" : nothing}
                  ?disabled=${savingHarvest}
                  @click=${() => onSaveHarvestTarget(true)}
                >
                  ${t("harvest_target_clear")}
                </button>
              `
            : nothing
        }
      </div>
      <span
        id="run-harvest-target-err"
        class="run-trichome-err ${showTargetErr ? "" : "is-empty"}"
        role="alert"
        aria-atomic="true"
        data-harvest-target-err=${showTargetErr ? "true" : nothing}
      >
        ${showTargetErr ? t("harvest_target_range_error") : ""}
      </span>
    </form>
  `;
}

function _renderTrichomeSummary(opts: {
  hr: RunHarvestReadinessPayload;
  lang: string;
  t: RunTranslate;
}): TemplateResult {
  const { hr, lang, t } = opts;
  const latest = _normalizeLatestTrichomes(hr.latest_trichomes);
  if (!latest) {
    return html`<span class="run-harvest-muted">${t("trichome_none")}</span>`;
  }

  const latestText = t("trichome_latest", {
    clear: latest.clearPct,
    cloudy: latest.cloudyPct,
    amber: latest.amberPct,
    day: _formatOptionalInt(latest.runDay, lang),
  });
  const daysToTarget = _normalizeDaysToTarget(hr.estimated_days_to_target);
  const trendText =
    daysToTarget === 0
      ? t("trichome_trend_ready")
      : daysToTarget !== null
        ? t("trichome_trend_days", { days: formatInteger(daysToTarget, lang) })
        : t(trichomeStageLabelKey(hr.trichome_stage));

  return html`
    ${renderTrichomeBar({
      clearPct: latest.clearPct,
      cloudyPct: latest.cloudyPct,
      amberPct: latest.amberPct,
      barClass: "run-trichome-bar",
      ariaLabel: latestText,
    })}
    <div class="run-trichome-meta kc-tabular">
      <span>${latestText}</span>
      <span class="run-trichome-trend" data-trichome-trend="true">${trendText}</span>
    </div>
  `;
}

function _renderTrichomeLoggerForm(opts: {
  trichomeDraft: TrichomeDraft;
  savingTrichomes: boolean;
  lang: string;
  t: RunTranslate;
  onTrichomeFieldChange: (field: "clear" | "cloudy" | "amber" | "note", value: string) => void;
  onSubmitTrichomeCheck: (ev: Event) => void;
}): TemplateResult {
  const { trichomeDraft, savingTrichomes, lang, t, onTrichomeFieldChange, onSubmitTrichomeCheck } =
    opts;
  const values: Readonly<Record<"clear" | "cloudy" | "amber", string>> = {
    clear: _cleanDraftString(trichomeDraft.clear),
    cloudy: _cleanDraftString(trichomeDraft.cloudy),
    amber: _cleanDraftString(trichomeDraft.amber),
  };
  const noteValue = _cleanDraftString(trichomeDraft.note);
  const split = parseTrichomeSplit(values.clear, values.cloudy, values.amber);

  return html`
    <form
      id="run-trichome-log-form"
      class="run-trichome-form"
      data-trichome-log-form="true"
      aria-labelledby="run-trichome-heading"
      novalidate
      @submit=${(ev: Event) => {
        ev.preventDefault();
        if (!savingTrichomes && split.valid) {
          onSubmitTrichomeCheck(ev);
        }
      }}
    >
      <div class="run-trichome-inputs">
        ${_TRICHOME_PERCENT_FIELDS.map(
          ({ field, id, name, labelKey }) => html`
            <label class="run-plan-field" for=${id}>
              <span class="run-plan-field-lbl">${t(labelKey)}</span>
              <input
                id=${id}
                name=${name}
                type="number"
                inputmode="numeric"
                autocomplete="off"
                class="kc-input run-plan-input kc-tabular"
                min="0"
                max="100"
                step="1"
                data-trichome-input=${field}
                ?disabled=${savingTrichomes}
                aria-invalid=${!split.valid ? "true" : "false"}
                aria-describedby=${!split.valid ? "run-trichome-sum-err" : nothing}
                .value=${live(values[field])}
                @input=${(ev: Event) => {
                  onTrichomeFieldChange(field, (ev.currentTarget as HTMLInputElement).value);
                }}
              />
            </label>
          `,
        )}
      </div>
      <label class="run-plan-field" for="run-tri-note">
        <span class="run-plan-field-lbl">${t("trichome_note_label")}</span>
        <input
          id="run-tri-note"
          name="trichome_note"
          type="text"
          autocomplete="off"
          class="kc-input run-plan-input"
          maxlength="240"
          data-trichome-note="true"
          placeholder=${t("trichome_note_placeholder")}
          ?disabled=${savingTrichomes}
          .value=${live(noteValue)}
          @input=${(ev: Event) => {
            onTrichomeFieldChange("note", (ev.currentTarget as HTMLInputElement).value);
          }}
        />
      </label>
      <span
        id="run-trichome-sum-err"
        class="run-trichome-err ${split.valid ? "is-empty" : ""}"
        role="alert"
        aria-atomic="true"
        data-trichome-sum-err=${split.valid ? nothing : "true"}
      >
        ${split.valid ? "" : t("trichome_sum_error", { sum: formatInteger(split.sum, lang) })}
      </span>
      <div class="run-plan-editor-actions">
        <button
          type="submit"
          class="kc-btn-tonal"
          data-trichome-save="true"
          aria-busy=${savingTrichomes ? "true" : nothing}
          ?disabled=${!split.valid || savingTrichomes}
        >
          ${t(savingTrichomes ? "phase_plan_saving" : "trichome_save_btn")}
        </button>
      </div>
    </form>
  `;
}

function _renderHarvestChecklist(opts: {
  hr: RunHarvestReadinessPayload;
  lang: string;
  t: RunTranslate;
}): TemplateResult {
  const { hr, lang, t } = opts;
  const trichomeCount = _nonNegativeFiniteInt(hr.trichome_count) ?? 0;
  const dryingPres = resolveDryingReadinessPresentation(hr.drying_readiness_status);
  const dryingDetail = formatDryingDetail(
    _finiteNumberOrNull(hr.drying_room_temp_c),
    _clampOptionalPercent(hr.drying_room_rh_pct),
    lang,
  );
  const dryingLabel = t(dryingReadinessLabelKey(dryingPres.status), {
    detail: dryingDetail || "—",
  });

  return html`
    <div class="run-harvest-group">
      <ul
        class="run-harvest-checklist"
        role="list"
        aria-label=${_optAttr(t("harvest_checklist_heading"))}
      >
        <li class="run-harvest-check-item ${trichomeCount > 0 ? "is-done" : ""}">
          <ha-icon
            icon=${trichomeCount > 0 ? "mdi:check-circle" : "mdi:circle-outline"}
            aria-hidden="true"
          ></ha-icon>
          <span>
            ${
              trichomeCount === 1
                ? t("harvest_check_trichomes_done_one")
                : trichomeCount > 1
                  ? t("harvest_check_trichomes_done", {
                      count: formatInteger(trichomeCount, lang),
                    })
                  : t("harvest_check_trichomes_todo")
            }
          </span>
        </li>
        <li
          class="run-harvest-check-item ${dryingPres.itemClass}"
          data-drying-readiness=${dryingPres.status}
        >
          <ha-icon icon=${dryingPres.icon} aria-hidden="true"></ha-icon>
          <span>${dryingLabel}</span>
        </li>
      </ul>
    </div>
  `;
}

function _renderHarvestSlotBox(opts: {
  hr: RunHarvestReadinessPayload;
  lang: string;
  hasTargetEntity: boolean;
  savingHarvest: boolean;
  t: RunTranslate;
  onSetHarvestSlotPreference: (pref: HarvestSlotPreference) => void;
  onToggleHarvestReady: (checked: boolean) => void;
}): TemplateResult {
  const {
    hr,
    lang,
    hasTargetEntity,
    savingHarvest,
    t,
    onSetHarvestSlotPreference,
    onToggleHarvestReady,
  } = opts;
  const slotPref: HarvestSlotPreference =
    hr.harvest_slot_preference === "end_of_dark_period" ? "end_of_dark_period" : "any_time";
  const slotWindowStr = formatSlotWindowLocal(hr.slot_start_utc, hr.slot_end_utc, lang).trim();
  const slotOpenNow = Boolean(hr.slot_open_now);
  const showSlotHint =
    slotPref === "end_of_dark_period" && Boolean(hr.slot_available) && slotWindowStr.length > 0;
  const readyChecked = Boolean(hr.harvest_ready_marked);

  return html`
    <div class="run-harvest-group run-harvest-slot-box" data-harvest-slot-box="true">
      <div class="run-harvest-slot-controls">
        <div
          class="kc-segmented run-harvest-slot-seg"
          role="group"
          aria-label=${_optAttr(t("harvest_slot_heading"))}
          @keydown=${_onSlotGroupKeydown}
        >
          ${_SLOT_PREF_OPTIONS.map(({ pref, labelKey }) => {
            const active = slotPref === pref;
            return html`
              <button
                type="button"
                class="kc-seg-btn ${active ? "is-active" : ""}"
                data-harvest-slot-pref=${pref}
                aria-pressed=${active ? "true" : "false"}
                aria-busy=${hasTargetEntity && savingHarvest ? "true" : nothing}
                ?disabled=${!hasTargetEntity || savingHarvest}
                @click=${() => onSetHarvestSlotPreference(pref)}
              >
                ${t(labelKey)}
              </button>
            `;
          })}
        </div>
        ${
          hasTargetEntity
            ? html`
                <label class="run-harvest-ready-lbl" for="run-harvest-ready-toggle">
                  <input
                    id="run-harvest-ready-toggle"
                    name="harvest_ready_marked"
                    type="checkbox"
                    data-harvest-ready-toggle="true"
                    .checked=${live(readyChecked)}
                    aria-busy=${savingHarvest ? "true" : nothing}
                    ?disabled=${savingHarvest}
                    @change=${(ev: Event) => {
                      onToggleHarvestReady((ev.currentTarget as HTMLInputElement).checked);
                    }}
                  />
                  <span>${t("harvest_ready_toggle")}</span>
                </label>
              `
            : nothing
        }
      </div>
      ${
        showSlotHint
          ? html`
              <div
                class="run-harvest-slot-hint kc-tabular ${slotOpenNow ? "is-open" : ""}"
                data-harvest-slot-hint=${slotOpenNow ? "open" : "upcoming"}
              >
                <ha-icon
                  icon=${slotOpenNow ? "mdi:weather-sunset-up" : "mdi:clock-outline"}
                  aria-hidden="true"
                ></ha-icon>
                <span>
                  ${t(slotOpenNow ? "harvest_slot_open_now" : "harvest_slot_next", {
                    window: slotWindowStr,
                  })}
                </span>
              </div>
            `
          : nothing
      }
    </div>
  `;
}

function _renderFinishDryingBlock(opts: {
  isConfirmingFinishDrying: boolean;
  busy: boolean;
  t: RunTranslate;
  onRequestFinishDrying: () => void;
  finishConfirmBarTpl: TemplateResult | typeof nothing;
  lifecycleErrorTpl: TemplateResult | typeof nothing;
}): TemplateResult {
  const {
    isConfirmingFinishDrying,
    busy,
    t,
    onRequestFinishDrying,
    finishConfirmBarTpl,
    lifecycleErrorTpl,
  } = opts;
  const hasFinishConfirmBar = isConfirmingFinishDrying && finishConfirmBarTpl !== nothing;

  return html`
    <div class="run-harvest-finish" data-harvest-finish-block="true">
      ${lifecycleErrorTpl}
      ${
        hasFinishConfirmBar
          ? html`<div id="run-harvest-finish-confirm">${finishConfirmBarTpl}</div>`
          : finishConfirmBarTpl
      }
      <div class="run-actions-row">
        <button
          type="button"
          class="kc-btn-secondary run-action-btn ${isConfirmingFinishDrying ? "is-confirming" : ""}"
          data-lifecycle-action="finish_drying"
          data-harvest-finish-btn="true"
          aria-expanded=${isConfirmingFinishDrying ? "true" : "false"}
          aria-controls=${hasFinishConfirmBar ? "run-harvest-finish-confirm" : nothing}
          aria-busy=${busy && isConfirmingFinishDrying ? "true" : nothing}
          ?disabled=${busy}
          @click=${onRequestFinishDrying}
        >
          <ha-icon icon="mdi:flag-checkered" aria-hidden="true"></ha-icon>
          <span>${t("btn_finish_drying")}</span>
        </button>
      </div>
    </div>
  `;
}

export function renderHarvestReadinessBlock(ctx: RenderHarvestReadinessContext): TemplateResult {
  const {
    hr,
    lang,
    hasTargetEntity,
    canManageMetadata = hasTargetEntity,
    editingHarvestTarget,
    harvestTargetDraft,
    savingHarvest,
    loggingTrichomes,
    trichomeDraft,
    savingTrichomes,
    t,
    onToggleHarvestTarget,
    onHarvestTargetInput,
    onSaveHarvestTarget,
    onToggleTrichomeLogger,
    onTrichomeFieldChange,
    onSubmitTrichomeCheck,
    onSetHarvestSlotPreference,
    onToggleHarvestReady,
    canFinishDrying,
    isConfirmingFinishDrying,
    busy,
    onRequestFinishDrying,
    finishConfirmBarTpl,
    lifecycleErrorTpl,
    actionErrorTpl,
  } = ctx;

  const windowStatus = _normalizeWindowStatus(hr.window_status);
  const winTone = harvestWindowTone(windowStatus);
  const dayRatioKey: RunCardI18nKey =
    hr.reference_basis === "total_day" ? "harvest_total_day_ratio" : "harvest_flower_day_ratio";
  const dayRatioText = t(dayRatioKey, {
    day: _formatOptionalInt(_nonNegativeFiniteInt(hr.current_day), lang),
    start: _formatOptionalInt(_positiveFiniteInt(hr.window_start_day), lang),
    end: _formatOptionalInt(_positiveFiniteInt(hr.window_end_day), lang),
  });
  const progressPct = _clampPercent(hr.progress_pct);
  const expectedHarvestDay = _positiveFiniteInt(hr.expected_harvest_day);
  const showTargetEditor = canManageMetadata && editingHarvestTarget;
  const showTrichomeForm = hasTargetEntity && loggingTrichomes;

  return html`
    <div class="run-tab-section" data-harvest-readiness="true" data-run-section="harvest">
      <div class="run-sec-head">
        <span class="run-sec-title">
          <ha-icon icon="mdi:flower-tulip-outline" aria-hidden="true"></ha-icon>
          <span>${t("harvest_heading")}</span>
          <kc-tooltip
            label=${t("harvest_tooltip_label")}
            text=${t("harvest_tooltip")}
          ></kc-tooltip>
        </span>
        <span
          class="kc-chip run-harvest-chip is-${winTone}"
          data-harvest-window-status=${windowStatus}
        >
          ${t(harvestWindowLabelKey(windowStatus))}
        </span>
      </div>

      <div class="run-harvest-window-row">
        <span class="run-harvest-day-lbl kc-tabular">${dayRatioText}</span>
        ${_renderTargetControl({
          hasTargetEntity: canManageMetadata,
          showTargetEditor,
          expectedHarvestDay,
          lang,
          t,
          onToggleHarvestTarget,
        })}
      </div>

      <div
        class="run-akf-track"
        role="progressbar"
        aria-label=${_optAttr(dayRatioText)}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow=${Math.round(progressPct)}
      >
        <div
          class="run-akf-fill is-${winTone} ${progressPct > 0 ? "has-wear" : ""}"
          style="width: ${progressPct.toFixed(1)}%"
        ></div>
      </div>

      ${
        showTargetEditor
          ? _renderHarvestTargetEditor({
              harvestTargetDraft,
              expectedHarvestDay,
              savingHarvest,
              t,
              onHarvestTargetInput,
              onSaveHarvestTarget,
            })
          : nothing
      }

      <div class="run-harvest-group" data-trichome-summary="true">
        <div class="run-trichome-head">
          <span class="run-trichome-title">
            <ha-icon icon="mdi:magnify" aria-hidden="true"></ha-icon>
            <span id="run-trichome-heading">${t("trichome_heading")}</span>
          </span>
          ${
            hasTargetEntity
              ? html`
                  <button
                    type="button"
                    class="kc-btn-secondary run-compact-btn"
                    data-trichome-log-toggle="true"
                    aria-expanded=${showTrichomeForm ? "true" : "false"}
                    aria-controls=${showTrichomeForm ? "run-trichome-log-form" : nothing}
                    aria-label=${
                      showTrichomeForm
                        ? _scopedCloseLabel(t("trichome_log_close"), t("trichome_heading"), lang)
                        : nothing
                    }
                    @click=${onToggleTrichomeLogger}
                  >
                    <ha-icon
                      icon=${showTrichomeForm ? "mdi:close" : "mdi:plus"}
                      aria-hidden="true"
                    ></ha-icon>
                    <span>${t(showTrichomeForm ? "trichome_log_close" : "trichome_log_btn")}</span>
                  </button>
                `
              : nothing
          }
        </div>

        ${_renderTrichomeSummary({ hr, lang, t })}

        ${
          showTrichomeForm
            ? _renderTrichomeLoggerForm({
                trichomeDraft,
                savingTrichomes,
                lang,
                t,
                onTrichomeFieldChange,
                onSubmitTrichomeCheck,
              })
            : nothing
        }
      </div>

      ${_renderHarvestChecklist({ hr, lang, t })}

      ${_renderHarvestSlotBox({
        hr,
        lang,
        hasTargetEntity: canManageMetadata,
        savingHarvest,
        t,
        onSetHarvestSlotPreference,
        onToggleHarvestReady,
      })}

      ${actionErrorTpl}

      ${
        canFinishDrying
          ? _renderFinishDryingBlock({
              isConfirmingFinishDrying,
              busy,
              t,
              onRequestFinishDrying,
              finishConfirmBarTpl,
              lifecycleErrorTpl,
            })
          : nothing
      }
    </div>
  `;
}
