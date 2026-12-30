/**
 * Sensor calibration section & inline Salt Test Assistant renderer for
 * `custom:kraut-control-settings-card` (Sensors & Placement group).
 */

import { html, nothing, type TemplateResult } from "lit";
import { live as liveValue } from "lit/directives/live.js";

import "../../components/salt_test_assistant.ts";
import "../../components/tooltip.ts";
import {
  formatSensorMetricValue,
  formatSignedOffset,
  parseLocaleNumber,
} from "../../shared/salt_test.ts";
import type { CalibrationSensorInfo, HomeAssistant, SettingsGrowboxPayload } from "../../types.ts";
import type { SettingsTranslate } from "./portability_controller.ts";

const _CALIBRATION_SEARCH_KEYWORDS =
  "calibration calibrate recalibrate recalibration offset salt test salztest salz kalibrierung kalibrieren neukalibrierung hygrometer nacl mgcl2 drift implausible unplausibel sensor";

export interface CalibrationSearchMatch {
  readonly box: SettingsGrowboxPayload;
  readonly sensors: readonly CalibrationSensorInfo[];
}

/**
 * Find growboxes whose calibration sensors match a Settings Hub search query
 * (matching EN/DE calibration/salt-test keywords or individual sensor names/entity IDs).
 */
export function matchCalibrationSensorsForQuery(
  growboxes: readonly SettingsGrowboxPayload[],
  rawQuery: string,
): CalibrationSearchMatch[] {
  const tokens = rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const matchesKeywordAll = tokens.every((tok) => _CALIBRATION_SEARCH_KEYWORDS.includes(tok));
  const out: CalibrationSearchMatch[] = [];
  for (const box of growboxes) {
    const sensors = Array.isArray(box.sensor_calibrations) ? box.sensor_calibrations : [];
    if (sensors.length === 0) continue;
    if (matchesKeywordAll) {
      out.push({ box, sensors });
      continue;
    }
    const matched = sensors.filter((sensor) => {
      const haystack = [
        box.name,
        sensor.name,
        sensor.entity_id,
        sensor.scope_label,
        sensor.plausibility_reason_label ?? "",
        _CALIBRATION_SEARCH_KEYWORDS,
      ]
        .join(" ")
        .toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
    if (matched.length > 0) {
      out.push({ box, sensors: matched });
    }
  }
  return out;
}

export interface SensorCalibrationRenderContext {
  readonly hass: HomeAssistant | null;
  readonly lang: string;
  readonly entryId: string;
  readonly sensors: readonly CalibrationSensorInfo[];
  readonly drafts: ReadonlyMap<string, string>;
  readonly busyEntityIds: ReadonlySet<string>;
  readonly saltTestOpen: boolean;
  readonly t: SettingsTranslate;
  readonly onToggleSaltTest: () => void;
  readonly onDraftInput: (entityId: string, raw: string) => void;
  readonly onSave: (sensor: CalibrationSensorInfo, offset: number) => void;
  readonly onClear: (sensor: CalibrationSensorInfo) => void;
  readonly onSaltTestApplied: () => void;
  readonly onOpenMoreInfo: (entityId: string) => void;
}

function _sensorDraftValue(
  sensor: CalibrationSensorInfo,
  drafts: ReadonlyMap<string, string>,
): string {
  if (drafts.has(sensor.entity_id)) {
    return drafts.get(sensor.entity_id) ?? "";
  }
  if (typeof sensor.offset === "number" && Number.isFinite(sensor.offset)) {
    return String(sensor.offset === 0 ? 0 : sensor.offset);
  }
  return "";
}

function _findAmbientTempC(sensors: readonly CalibrationSensorInfo[]): number | null {
  for (const s of sensors) {
    if (s.metric !== "temp" || s.is_unavailable) continue;
    if (typeof s.calibrated_value === "number" && Number.isFinite(s.calibrated_value)) {
      return s.calibrated_value;
    }
    if (typeof s.raw_value === "number" && Number.isFinite(s.raw_value)) {
      return s.raw_value;
    }
  }
  return null;
}

function _safeIdToken(entityId: string): string {
  return entityId.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function _renderSensorReading(
  sensor: CalibrationSensorInfo,
  lang: string,
  t: SettingsTranslate,
  parsedDraft: number | null,
  outOfBounds: boolean,
): TemplateResult {
  if (sensor.is_unavailable) {
    return html`
      <span class="kc-chip is-compact is-error sh-cal-fault-chip" data-cal-fault="unavailable">
        <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
        <span>${t("cal_unavailable")}</span>
      </span>
    `;
  }
  if (sensor.is_stale) {
    return html`
      <span class="kc-chip is-compact is-warn sh-cal-fault-chip" data-cal-fault="stale">
        <ha-icon icon="mdi:clock-alert-outline" aria-hidden="true"></ha-icon>
        <span>${t("cal_stale")}</span>
      </span>
    `;
  }
  const hasRaw = typeof sensor.raw_value === "number" && Number.isFinite(sensor.raw_value);
  const savedOffset =
    typeof sensor.offset === "number" && Number.isFinite(sensor.offset) ? sensor.offset : null;
  const effectiveOffset =
    !outOfBounds && parsedDraft !== null && Number.isFinite(parsedDraft)
      ? parsedDraft
      : savedOffset;

  let readingTpl: TemplateResult;
  if (hasRaw && effectiveOffset !== null && effectiveOffset !== 0) {
    const rawVal = sensor.raw_value as number;
    const previewVal =
      !outOfBounds && parsedDraft !== null
        ? rawVal + parsedDraft
        : typeof sensor.calibrated_value === "number" && Number.isFinite(sensor.calibrated_value)
          ? sensor.calibrated_value
          : rawVal + effectiveOffset;
    const rawStr = formatSensorMetricValue(rawVal, sensor.metric, lang);
    const calStr = formatSensorMetricValue(previewVal, sensor.metric, lang);
    readingTpl = html`
      <span class="sh-cal-reading kc-tabular" data-cal-reading>
        <span>${rawStr}</span>
        <span class="sh-cal-arrow" aria-hidden="true">→</span>
        <strong>${calStr}</strong>
      </span>
    `;
  } else {
    const liveVal =
      hasRaw && effectiveOffset === 0
        ? sensor.raw_value
        : (sensor.calibrated_value ?? sensor.raw_value);
    readingTpl = html`
      <span class="sh-cal-reading kc-tabular" data-cal-reading>
        ${formatSensorMetricValue(liveVal, sensor.metric, lang)}
      </span>
    `;
  }

  if (sensor.is_implausible) {
    const reason = (sensor.plausibility_reason_label ?? "").trim();
    return html`
      <span class="sh-cal-implausible-wrap" data-cal-fault="implausible">
        <span
          class="kc-chip is-compact is-error sh-cal-fault-chip"
          title=${reason || nothing}
        >
          <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
          <span>${t("cal_implausible")}</span>
        </span>
        ${
          reason
            ? html`<kc-tooltip
                class="sh-cal-tip"
                .text=${reason}
                .label=${`${sensor.name}: ${t("cal_implausible")}`}
              ></kc-tooltip>`
            : nothing
        }
      </span>
      ${readingTpl}
    `;
  }

  return readingTpl;
}

/** Render the Sensor Calibration section inside Settings Hub → Sensors & Placement. */
export function renderSensorCalibrationSection(
  ctx: SensorCalibrationRenderContext,
): TemplateResult | typeof nothing {
  if (!Array.isArray(ctx.sensors) || ctx.sensors.length === 0) {
    return nothing;
  }
  const { lang, t } = ctx;
  const ambientTempC = _findAmbientTempC(ctx.sensors);
  const rhSensors = ctx.sensors.filter((s) => s.metric === "rh");
  const tempBounds = t("cal_bounds_hint", {
    min: formatSignedOffset(-5, "°C", lang, 0),
    max: formatSignedOffset(5, "°C", lang, 0),
  });
  const rhBounds = t("cal_bounds_hint", {
    min: formatSignedOffset(-15, "%", lang, 0),
    max: formatSignedOffset(15, "%", lang, 0),
  });

  return html`
    <section
      class="sh-cal-section"
      data-sensor-calibration-section
      aria-labelledby="sh-cal-heading"
    >
      <div class="sh-cal-head">
        <div class="sh-cal-head-text">
          <div id="sh-cal-heading" class="sh-cal-title" role="heading" aria-level="4">
            <ha-icon icon="mdi:tune-vertical" aria-hidden="true"></ha-icon>
            <span>${t("cal_section_title")}</span>
          </div>
          <p class="sh-cal-subtitle">${t("cal_section_subtitle")}</p>
          <span class="sh-cal-bounds-summary">${tempBounds} · ${rhBounds}</span>
        </div>
        <button
          type="button"
          class="kc-btn-secondary sh-cal-salt-toggle ${ctx.saltTestOpen ? "is-active" : ""}"
          aria-expanded=${ctx.saltTestOpen ? "true" : "false"}
          aria-controls=${ctx.saltTestOpen ? "sh-cal-salt-panel" : nothing}
          data-open-salt-test
          @click=${ctx.onToggleSaltTest}
        >
          <ha-icon icon="mdi:scale-balance" aria-hidden="true"></ha-icon>
          <span>${t("cal_open_salt_test")}</span>
        </button>
      </div>

      ${
        ctx.saltTestOpen
          ? html`
              <div id="sh-cal-salt-panel" class="sh-cal-salt-panel" data-salt-test-panel>
                <kc-salt-test-assistant
                  .hass=${ctx.hass}
                  .lang=${lang}
                  .entryId=${ctx.entryId}
                  .sensors=${rhSensors}
                  .isAdmin=${true}
                  .ambientTempC=${ambientTempC}
                  .compactHeader=${true}
                  @kc-calibration-applied=${ctx.onSaltTestApplied}
                ></kc-salt-test-assistant>
              </div>
            `
          : nothing
      }

      <div class="kc-divider-list sh-cal-list" data-cal-sensor-list>
        ${ctx.sensors.map((sensor) => {
          const icon = sensor.metric === "temp" ? "mdi:thermometer" : "mdi:water-percent";
          const draft = _sensorDraftValue(sensor, ctx.drafts);
          const parsed = parseLocaleNumber(draft);
          const hasInput = draft.trim().length > 0;
          const outOfBounds =
            hasInput &&
            (parsed === null || parsed < sensor.min_offset || parsed > sensor.max_offset);
          const busy = ctx.busyEntityIds.has(sensor.entity_id);
          const isDirty =
            parsed !== null &&
            !outOfBounds &&
            (sensor.offset === null || Math.abs(parsed - sensor.offset) > 1e-6);
          const canVerifyDue =
            sensor.calibration_due === true && !outOfBounds && (parsed !== null || !hasInput);
          const canSave = !busy && (isDirty || canVerifyDue);
          const saveOffset = parsed !== null ? parsed : 0;
          const hasStored = sensor.offset !== null || sensor.calibrated_at !== null;
          const errId = `sh-cal-err-${_safeIdToken(sensor.entity_id)}`;
          const rowBoundsText = t("cal_bounds_hint", {
            min: formatSignedOffset(sensor.min_offset, sensor.unit, lang, 0),
            max: formatSignedOffset(sensor.max_offset, sensor.unit, lang, 0),
          });
          const sharedTents =
            Array.isArray(sensor.shared_tents) && sensor.shared_tents.length > 1
              ? sensor.shared_tents.join(", ")
              : "";
          const implausibleReason = sensor.is_implausible
            ? (sensor.plausibility_reason_label ?? "").trim()
            : "";

          return html`
            <div class="sh-cal-row" data-cal-entity=${sensor.entity_id}>
              <div class="sh-cal-info">
                <div class="sh-cal-name-line">
                  <ha-icon class="sh-cal-metric-icon" icon=${icon} aria-hidden="true"></ha-icon>
                  <button
                    type="button"
                    class="sh-cal-name-btn"
                    @click=${() => ctx.onOpenMoreInfo(sensor.entity_id)}
                  >
                    <span class="sh-cal-name">${sensor.name}</span>
                    <ha-icon
                      class="kc-drill-icon"
                      icon="mdi:open-in-new"
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                  <span class="kc-chip is-compact is-muted sh-cal-scope-chip">
                    <span>${sensor.scope_label}</span>
                  </span>
                </div>

                <div class="sh-cal-meta-line">
                  ${_renderSensorReading(sensor, lang, t, parsed, outOfBounds)}
                  <span class="sh-cal-meta-sep" aria-hidden="true">·</span>
                  ${
                    sensor.calibration_due
                      ? html`
                          <span
                            class="kc-chip is-compact is-warn sh-cal-due-chip"
                            data-cal-due
                          >
                            <ha-icon icon="mdi:calendar-alert" aria-hidden="true"></ha-icon>
                            <span>${t("cal_due_badge", { days: sensor.age_days ?? 365 })}</span>
                          </span>
                        `
                      : sensor.calibrated_at
                        ? html`
                            <span class="sh-cal-date kc-tabular" data-cal-date>
                              ${sensor.calibrated_at}
                            </span>
                            ${
                              sensor.offset === 0
                                ? html`
                                    <span class="kc-chip is-compact is-ok sh-cal-verified-chip">
                                      ${t("cal_verified_zero")}
                                    </span>
                                  `
                                : nothing
                            }
                          `
                        : sensor.offset !== null
                          ? html`
                              <span class="sh-cal-date kc-tabular" data-cal-date>
                                ${formatSignedOffset(sensor.offset, sensor.unit, lang, 1)}
                              </span>
                            `
                          : html`
                              <span class="sh-cal-date is-muted" data-cal-uncalibrated>
                                ${t("cal_not_calibrated")}
                              </span>
                            `
                  }
                </div>

                ${
                  implausibleReason
                    ? html`
                        <span class="sh-cal-implausible-note" data-cal-implausible-reason>
                          ${implausibleReason}
                        </span>
                      `
                    : nothing
                }

                ${
                  sharedTents
                    ? html`
                        <span class="sh-cal-shared-note" data-cal-shared>
                          ${t("cal_shared_room_note", { tents: sharedTents })}
                        </span>
                      `
                    : nothing
                }
              </div>

              <div class="sh-cal-controls">
                <div class="sh-cal-input-group">
                  <input
                    type="number"
                    inputmode="decimal"
                    class="kc-input sh-cal-input"
                    min=${sensor.min_offset}
                    max=${sensor.max_offset}
                    step="0.1"
                    placeholder=${t("cal_offset_placeholder")}
                    aria-label=${t("cal_offset_aria", { name: sensor.name })}
                    aria-invalid=${outOfBounds ? "true" : "false"}
                    aria-describedby=${outOfBounds ? errId : nothing}
                    data-cal-offset-input=${sensor.entity_id}
                    ?disabled=${busy}
                    .value=${liveValue(draft)}
                    @input=${(ev: Event) =>
                      ctx.onDraftInput(
                        sensor.entity_id,
                        (ev.currentTarget as HTMLInputElement).value,
                      )}
                  />
                  <span class="sh-cal-unit">${sensor.unit}</span>
                  <button
                    type="button"
                    class="kc-btn-tonal sh-cal-save-btn"
                    data-cal-save=${sensor.entity_id}
                    aria-busy=${busy ? "true" : nothing}
                    ?disabled=${!canSave}
                    @click=${() => {
                      if (canSave) {
                        ctx.onSave(sensor, saveOffset);
                      }
                    }}
                  >
                    <span>${busy ? t("cal_saving") : t("cal_save_btn")}</span>
                  </button>
                  ${
                    hasStored
                      ? html`
                          <button
                            type="button"
                            class="kc-btn-secondary sh-cal-clear-btn"
                            data-cal-clear=${sensor.entity_id}
                            ?disabled=${busy}
                            @click=${() => ctx.onClear(sensor)}
                          >
                            <span>${t("cal_clear_btn")}</span>
                          </button>
                        `
                      : nothing
                  }
                </div>
                ${
                  outOfBounds
                    ? html`
                        <span id=${errId} class="sh-cal-err" role="status" data-cal-bounds-err>
                          ${rowBoundsText}
                        </span>
                      `
                    : nothing
                }
              </div>
            </div>
          `;
        })}
      </div>
    </section>
  `;
}
