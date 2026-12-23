/**
 * State controller for Kraut Field Guide interactive calculators:
 * holds all 14 slider/mode values, live-telemetry clamping & sync, dirty flag,
 * and session snapshot helpers.
 */

import type { ReactiveControllerHost } from "lit";

import type { FieldGuideConfig } from "../../types.ts";
import type { CalcSliderKey } from "./constants.ts";
import type { FieldGuideSessionSnapshot } from "./session_state.ts";
import type { CalculatorInputs, CalculatorKey, DliCalcMode, LiveTentReading } from "./types.ts";

export interface FieldGuideCalcOptions {
  getLive: () => LiveTentReading | null;
  getFallbackTelemetry: () => FieldGuideConfig["live_telemetry"];
  persistSession: () => void;
}

export class FieldGuideCalcController {
  private readonly _host: ReactiveControllerHost;
  private readonly _options: FieldGuideCalcOptions;

  public calcKind: CalculatorKey = "dli";
  public dliMode: DliCalcMode = "ppfd_to_dli";
  public ppfd = 750;
  public targetDli = 35;
  public hours = 12;
  public airTemp = 24.5;
  public rh = 52;
  public leafOffset = -1.5;
  public nightTemp = 19.0;
  public roomTemp = 21.0;
  public roomRh = 48;
  public ecVal = 1.4;
  public tapEc = 0.75;
  public baseEc = 0.35;
  public mixLiters = 10;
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
    const clamp = (v: number, lo: number, hi: number, step: number): number => {
      const snapped = Math.round(v / step) * step;
      return Math.min(hi, Math.max(lo, Number(snapped.toFixed(2))));
    };
    let changed = false;
    const apply = (
      key: "airTemp" | "rh" | "leafOffset" | "ppfd" | "hours" | "roomTemp" | "roomRh",
      raw: number | null | undefined,
      lo: number,
      hi: number,
      step: number,
    ): void => {
      if (typeof raw !== "number" || !Number.isFinite(raw)) return;
      const clamped = clamp(raw, lo, hi, step);
      if (this[key] !== clamped) {
        this[key] = clamped;
        changed = true;
      }
    };

    apply("airTemp", live?.temp ?? fallback.air_temp_c, 14, 34, 0.5);
    apply("rh", live?.rh ?? fallback.rh_pct, 30, 85, 1);
    apply("leafOffset", live?.leafOffset ?? fallback.leaf_offset_c, -3, 1, 0.5);
    // Skip dark-period 0 PPFD so the DLI/PPFD calculator is not clamped to the 100 µmol/m²/s floor.
    const rawPpfd = live?.ppfd ?? fallback.ppfd;
    if (typeof rawPpfd === "number" && Number.isFinite(rawPpfd) && rawPpfd > 0) {
      apply("ppfd", rawPpfd, 100, 1400, 10);
    }
    // Skip 0h schedules (Drying/Curing dark periods) so they do not clamp to 6h in the DLI tool.
    const rawHours = live?.hoursOn ?? fallback.hours_on;
    if (typeof rawHours === "number" && Number.isFinite(rawHours) && rawHours > 0) {
      apply("hours", rawHours, 6, 24, 1);
    }
    apply("roomTemp", live?.roomTemp ?? fallback.room_temp_c, 12, 30, 0.5);
    apply("roomRh", live?.roomRh ?? fallback.room_rh_pct, 25, 85, 1);
    if (changed) {
      this._host.requestUpdate();
    }
    return changed;
  }

  toSessionFields(): Pick<
    FieldGuideSessionSnapshot,
    | "calcKind"
    | "dliMode"
    | "calcDirty"
    | "_ppfd"
    | "_targetDli"
    | "_hours"
    | "_airTemp"
    | "_rh"
    | "_leafOffset"
    | "_nightTemp"
    | "_roomTemp"
    | "_roomRh"
    | "_ecVal"
    | "_tapEc"
    | "_baseEc"
    | "_mixLiters"
  > {
    return {
      calcKind: this.calcKind,
      dliMode: this.dliMode,
      calcDirty: this.dirty,
      _ppfd: this.ppfd,
      _targetDli: this.targetDli,
      _hours: this.hours,
      _airTemp: this.airTemp,
      _rh: this.rh,
      _leafOffset: this.leafOffset,
      _nightTemp: this.nightTemp,
      _roomTemp: this.roomTemp,
      _roomRh: this.roomRh,
      _ecVal: this.ecVal,
      _tapEc: this.tapEc,
      _baseEc: this.baseEc,
      _mixLiters: this.mixLiters,
    };
  }

  restoreFromSession(patch: Partial<FieldGuideSessionSnapshot>): void {
    if (patch.calcKind !== undefined) this.calcKind = patch.calcKind;
    if (patch.dliMode !== undefined) this.dliMode = patch.dliMode;
    if (patch.calcDirty !== undefined) this.dirty = patch.calcDirty;
    if (patch._ppfd !== undefined) this.ppfd = patch._ppfd;
    if (patch._targetDli !== undefined) this.targetDli = patch._targetDli;
    if (patch._hours !== undefined) this.hours = patch._hours;
    if (patch._airTemp !== undefined) this.airTemp = patch._airTemp;
    if (patch._rh !== undefined) this.rh = patch._rh;
    if (patch._leafOffset !== undefined) this.leafOffset = patch._leafOffset;
    if (patch._nightTemp !== undefined) this.nightTemp = patch._nightTemp;
    if (patch._roomTemp !== undefined) this.roomTemp = patch._roomTemp;
    if (patch._roomRh !== undefined) this.roomRh = patch._roomRh;
    if (patch._ecVal !== undefined) this.ecVal = patch._ecVal;
    if (patch._tapEc !== undefined) this.tapEc = patch._tapEc;
    if (patch._baseEc !== undefined) this.baseEc = patch._baseEc;
    if (patch._mixLiters !== undefined) this.mixLiters = patch._mixLiters;
  }
}
