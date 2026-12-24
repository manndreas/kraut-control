/**
 * State controller for Kraut Field Guide interactive calculators:
 * holds all 14 slider/mode values, live-telemetry clamping & sync, dirty flag,
 * and session snapshot helpers driven by `CALC_SLIDER_SPECS`.
 */

import type { ReactiveControllerHost } from "lit";

import type { FieldGuideConfig } from "../../types.ts";
import { CALC_SLIDER_LIST, CALC_SLIDER_SPECS, type CalcSliderKey } from "./constants.ts";
import type { CalcSessionFields, FieldGuideSessionSnapshot } from "./session_state.ts";
import type { CalculatorInputs, CalculatorKey, DliCalcMode, LiveTentReading } from "./types.ts";

export interface FieldGuideCalcOptions {
  getLive: () => LiveTentReading | null;
  getFallbackTelemetry: () => FieldGuideConfig["live_telemetry"];
  persistSession: () => void;
}

type LiveSyncSliderKey = "airTemp" | "rh" | "leafOffset" | "ppfd" | "hours" | "roomTemp" | "roomRh";

export class FieldGuideCalcController {
  private readonly _host: ReactiveControllerHost;
  private readonly _options: FieldGuideCalcOptions;

  public calcKind: CalculatorKey = "dli";
  public dliMode: DliCalcMode = "ppfd_to_dli";
  public ppfd: number = CALC_SLIDER_SPECS.ppfd.defaultVal;
  public targetDli: number = CALC_SLIDER_SPECS.targetDli.defaultVal;
  public hours: number = CALC_SLIDER_SPECS.hours.defaultVal;
  public airTemp: number = CALC_SLIDER_SPECS.airTemp.defaultVal;
  public rh: number = CALC_SLIDER_SPECS.rh.defaultVal;
  public leafOffset: number = CALC_SLIDER_SPECS.leafOffset.defaultVal;
  public nightTemp: number = CALC_SLIDER_SPECS.nightTemp.defaultVal;
  public roomTemp: number = CALC_SLIDER_SPECS.roomTemp.defaultVal;
  public roomRh: number = CALC_SLIDER_SPECS.roomRh.defaultVal;
  public ecVal: number = CALC_SLIDER_SPECS.ecVal.defaultVal;
  public tapEc: number = CALC_SLIDER_SPECS.tapEc.defaultVal;
  public baseEc: number = CALC_SLIDER_SPECS.baseEc.defaultVal;
  public mixLiters: number = CALC_SLIDER_SPECS.mixLiters.defaultVal;
  public dirty = false;

  constructor(host: ReactiveControllerHost, options: FieldGuideCalcOptions) {
    this._host = host;
    this._options = options;
  }

  inputs(): CalculatorInputs {
    return {
      dliMode: this.dliMode,
      ppfd: this.ppfd,
      targetDli: this.targetDli,
      hours: this.hours,
      airTemp: this.airTemp,
      rh: this.rh,
      leafOffset: this.leafOffset,
      nightTemp: this.nightTemp,
      roomTemp: this.roomTemp,
      roomRh: this.roomRh,
      ecVal: this.ecVal,
      tapEc: this.tapEc,
      baseEc: this.baseEc,
      mixLiters: this.mixLiters,
    };
  }

  setKind(kind: CalculatorKey): void {
    this.calcKind = kind;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  setDliMode(mode: DliCalcMode): void {
    this.dliMode = mode;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  setHoursPreset(hrs: number): void {
    this.hours = hrs;
    this.dirty = true;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  setSliderValue(key: CalcSliderKey, value: number): void {
    this[key] = value;
    this.dirty = true;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  resetToLive(): void {
    this.dirty = false;
    this.syncLive();
    this._options.persistSession();
    this._host.requestUpdate();
  }

  clearDirtyAndSync(): void {
    this.dirty = false;
    this.syncLive();
    this._host.requestUpdate();
  }

  syncLive(): boolean {
    const live = this._options.getLive();
    const fallback = this._options.getFallbackTelemetry() || {};
    let changed = false;
    const apply = (
      key: LiveSyncSliderKey,
      raw: number | null | undefined,
      requirePositive = false,
    ): void => {
      if (typeof raw !== "number" || !Number.isFinite(raw)) return;
      if (requirePositive && raw <= 0) return;
      const { min, max, step } = CALC_SLIDER_SPECS[key];
      const snapped = Math.round(raw / step) * step;
      const clamped = Math.min(max, Math.max(min, Number(snapped.toFixed(2))));
      if (this[key] !== clamped) {
        this[key] = clamped;
        changed = true;
      }
    };

    apply("airTemp", live?.temp ?? fallback.air_temp_c);
    apply("rh", live?.rh ?? fallback.rh_pct);
    apply("leafOffset", live?.leafOffset ?? fallback.leaf_offset_c);
    // Skip dark-period 0 PPFD and 0h schedules (Drying/Curing) so they do not clamp to slider floors.
    apply("ppfd", live?.ppfd ?? fallback.ppfd, true);
    apply("hours", live?.hoursOn ?? fallback.hours_on, true);
    apply("roomTemp", live?.roomTemp ?? fallback.room_temp_c);
    apply("roomRh", live?.roomRh ?? fallback.room_rh_pct);
    if (changed) {
      this._host.requestUpdate();
    }
    return changed;
  }

  toSessionFields(): Pick<FieldGuideSessionSnapshot, "calcKind" | "dliMode" | "calcDirty"> &
    CalcSessionFields {
    const sliders = {} as CalcSessionFields;
    for (const spec of CALC_SLIDER_LIST) {
      sliders[spec.sessionKey] = this[spec.key];
    }
    return {
      calcKind: this.calcKind,
      dliMode: this.dliMode,
      calcDirty: this.dirty,
      ...sliders,
    };
  }

  restoreFromSession(patch: Partial<FieldGuideSessionSnapshot>): void {
    if (patch.calcKind !== undefined) this.calcKind = patch.calcKind;
    if (patch.dliMode !== undefined) this.dliMode = patch.dliMode;
    if (patch.calcDirty !== undefined) this.dirty = patch.calcDirty;
    for (const spec of CALC_SLIDER_LIST) {
      const val = patch[spec.sessionKey];
      if (val !== undefined) this[spec.key] = val;
    }
  }
}
