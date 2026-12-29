/**
 * State controller for Kraut Field Guide interactive calculators:
 * holds all 14 slider/mode values, live-telemetry clamping & sync, dirty flag,
 * and session snapshot helpers driven by `CALC_SLIDER_SPECS`.
 */

import type { ReactiveControllerHost } from "lit";

import type { FieldGuideConfig, LiveTelemetrySnapshot } from "../../types.ts";
import {
  CALC_SLIDER_LIST,
  CALC_SLIDER_SPECS,
  type CalcSliderKey,
  type CalcSliderSpec,
  VALID_CALC_KINDS,
} from "./constants.ts";
import type { CalcSessionFields, FieldGuideSessionSnapshot } from "./session_state.ts";
import type { CalculatorInputs, CalculatorKey, DliCalcMode, LiveTentReading } from "./types.ts";

export interface FieldGuideCalcOptions {
  getLive: () => LiveTentReading | null;
  getFallbackTelemetry: () => FieldGuideConfig["live_telemetry"];
  persistSession: () => void;
}

export const VALID_HOURS_PRESETS = Object.freeze([12, 18, 20] as const);
export type CalcHoursPreset = (typeof VALID_HOURS_PRESETS)[number];

type LiveSyncSliderKey = "airTemp" | "rh" | "leafOffset" | "ppfd" | "hours" | "roomTemp" | "roomRh";

interface LiveSyncBinding {
  readonly key: LiveSyncSliderKey;
  readonly liveKey: keyof LiveTentReading;
  readonly fallbackKey: keyof LiveTelemetrySnapshot;
  readonly requirePositive: boolean;
}

const _DEFAULT_CALC_KIND: CalculatorKey = "dli";
const _DEFAULT_DLI_MODE: DliCalcMode = "ppfd_to_dli";

const _DLI_MODE_MAP = Object.freeze({
  ppfd_to_dli: true,
  dli_to_ppfd: true,
} as const satisfies Readonly<Record<DliCalcMode, true>>);

const _LIVE_SYNC_BINDINGS: readonly LiveSyncBinding[] = Object.freeze([
  Object.freeze({
    key: "airTemp",
    liveKey: "temp",
    fallbackKey: "air_temp_c",
    requirePositive: false,
  }),
  Object.freeze({
    key: "rh",
    liveKey: "rh",
    fallbackKey: "rh_pct",
    requirePositive: false,
  }),
  Object.freeze({
    key: "leafOffset",
    liveKey: "leafOffset",
    fallbackKey: "leaf_offset_c",
    requirePositive: false,
  }),
  // Skip dark-period 0 PPFD and 0h schedules (Drying/Curing) so they do not clamp to slider floors.
  Object.freeze({
    key: "ppfd",
    liveKey: "ppfd",
    fallbackKey: "ppfd",
    requirePositive: true,
  }),
  Object.freeze({
    key: "hours",
    liveKey: "hoursOn",
    fallbackKey: "hours_on",
    requirePositive: true,
  }),
  Object.freeze({
    key: "roomTemp",
    liveKey: "roomTemp",
    fallbackKey: "room_temp_c",
    requirePositive: false,
  }),
  Object.freeze({
    key: "roomRh",
    liveKey: "roomRh",
    fallbackKey: "room_rh_pct",
    requirePositive: false,
  }),
]);

function _isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function _readOwnProp(record: Record<string, unknown>, key: string): unknown {
  if (!Object.hasOwn(record, key)) return undefined;
  try {
    return record[key];
  } catch {
    return undefined;
  }
}

function _readFiniteNumber(record: Record<string, unknown> | null, key: string): number | null {
  if (!record) return null;
  const val = _readOwnProp(record, key);
  return typeof val === "number" && Number.isFinite(val) ? val + 0 : null;
}

function _isValidCalcKind(value: unknown): value is CalculatorKey {
  return typeof value === "string" && (VALID_CALC_KINDS as readonly string[]).includes(value);
}

function _isValidDliMode(value: unknown): value is DliCalcMode {
  return typeof value === "string" && Object.hasOwn(_DLI_MODE_MAP, value);
}

function _isValidHoursPreset(value: unknown): value is CalcHoursPreset {
  return typeof value === "number" && (VALID_HOURS_PRESETS as readonly number[]).includes(value);
}

function _getSliderSpec(key: unknown): CalcSliderSpec | null {
  if (typeof key !== "string" || !Object.hasOwn(CALC_SLIDER_SPECS, key)) {
    return null;
  }
  return CALC_SLIDER_SPECS[key as CalcSliderKey];
}

function _clampSliderValue(spec: CalcSliderSpec, value: number): number {
  // Adding +0 normalizes IEEE-754 -0 to +0 for strict Object.is comparisons and serialization.
  return Math.min(spec.max, Math.max(spec.min, value)) + 0;
}

function _sanitizeSliderValue(spec: CalcSliderSpec, value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return spec.defaultVal;
  }
  return _clampSliderValue(spec, value);
}

function _sanitizeCalcKind(value: unknown): CalculatorKey {
  return _isValidCalcKind(value) ? value : _DEFAULT_CALC_KIND;
}

function _sanitizeDliMode(value: unknown): DliCalcMode {
  return _isValidDliMode(value) ? value : _DEFAULT_DLI_MODE;
}

function _snapAndClampSlider(spec: CalcSliderSpec, raw: number): number {
  // Clamp before dividing by spec.step so extreme finite values (e.g. Number.MAX_VALUE / 0.5) never overflow.
  const bounded = _clampSliderValue(spec, raw);
  const snapped = Math.round(bounded / spec.step) * spec.step;
  return _clampSliderValue(spec, Number(snapped.toFixed(2)));
}

export class FieldGuideCalcController {
  private readonly _host: ReactiveControllerHost;
  private readonly _options: FieldGuideCalcOptions;

  public calcKind: CalculatorKey = _DEFAULT_CALC_KIND;
  public dliMode: DliCalcMode = _DEFAULT_DLI_MODE;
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
      dliMode: _sanitizeDliMode(this.dliMode),
      ppfd: _sanitizeSliderValue(CALC_SLIDER_SPECS.ppfd, this.ppfd),
      targetDli: _sanitizeSliderValue(CALC_SLIDER_SPECS.targetDli, this.targetDli),
      hours: _sanitizeSliderValue(CALC_SLIDER_SPECS.hours, this.hours),
      airTemp: _sanitizeSliderValue(CALC_SLIDER_SPECS.airTemp, this.airTemp),
      rh: _sanitizeSliderValue(CALC_SLIDER_SPECS.rh, this.rh),
      leafOffset: _sanitizeSliderValue(CALC_SLIDER_SPECS.leafOffset, this.leafOffset),
      nightTemp: _sanitizeSliderValue(CALC_SLIDER_SPECS.nightTemp, this.nightTemp),
      roomTemp: _sanitizeSliderValue(CALC_SLIDER_SPECS.roomTemp, this.roomTemp),
      roomRh: _sanitizeSliderValue(CALC_SLIDER_SPECS.roomRh, this.roomRh),
      ecVal: _sanitizeSliderValue(CALC_SLIDER_SPECS.ecVal, this.ecVal),
      tapEc: _sanitizeSliderValue(CALC_SLIDER_SPECS.tapEc, this.tapEc),
      baseEc: _sanitizeSliderValue(CALC_SLIDER_SPECS.baseEc, this.baseEc),
      mixLiters: _sanitizeSliderValue(CALC_SLIDER_SPECS.mixLiters, this.mixLiters),
    };
  }

  setKind(kind: CalculatorKey): void {
    if (!_isValidCalcKind(kind) || kind === this.calcKind) return;
    this.calcKind = kind;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  setDliMode(mode: DliCalcMode): void {
    if (!_isValidDliMode(mode) || mode === this.dliMode) return;
    this.dliMode = mode;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  setHoursPreset(hrs: number): void {
    if (!_isValidHoursPreset(hrs)) return;
    this.setSliderValue("hours", hrs);
  }

  setSliderValue(key: CalcSliderKey, value: number): void {
    const spec = _getSliderSpec(key);
    if (!spec || typeof value !== "number" || !Number.isFinite(value)) return;
    const clamped = _clampSliderValue(spec, value);
    if (Object.is(this[spec.key], clamped)) return;
    this[spec.key] = clamped;
    this.dirty = true;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  resetToLive(): void {
    const wasDirty = this.dirty !== false;
    this.dirty = false;
    const synced = this._applyLiveValues();
    if (!wasDirty && !synced) return;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  clearDirtyAndSync(): void {
    const wasDirty = this.dirty !== false;
    this.dirty = false;
    const synced = this._applyLiveValues();
    if (wasDirty || synced) {
      this._host.requestUpdate();
    }
  }

  private _applyLiveValues(): boolean {
    const rawLive = this._options.getLive();
    const rawFallback = this._options.getFallbackTelemetry();
    const live = _isRecord(rawLive) ? rawLive : null;
    const fallback = _isRecord(rawFallback) ? rawFallback : null;
    let changed = false;

    for (const { key, liveKey, fallbackKey, requirePositive } of _LIVE_SYNC_BINDINGS) {
      const raw = _readFiniteNumber(live, liveKey) ?? _readFiniteNumber(fallback, fallbackKey);
      if (raw === null) continue;
      if (requirePositive && raw <= 0) continue;
      const clamped = _snapAndClampSlider(CALC_SLIDER_SPECS[key], raw);
      if (!Object.is(this[key], clamped)) {
        this[key] = clamped;
        changed = true;
      }
    }

    return changed;
  }

  syncLive(): boolean {
    const changed = this._applyLiveValues();
    if (changed) {
      this._host.requestUpdate();
    }
    return changed;
  }

  toSessionFields(): Pick<FieldGuideSessionSnapshot, "calcKind" | "dliMode" | "calcDirty"> &
    CalcSessionFields {
    const sliders = {} as CalcSessionFields;
    for (const spec of CALC_SLIDER_LIST) {
      sliders[spec.sessionKey] = _sanitizeSliderValue(spec, this[spec.key]);
    }
    return {
      calcKind: _sanitizeCalcKind(this.calcKind),
      dliMode: _sanitizeDliMode(this.dliMode),
      calcDirty: this.dirty === true,
      ...sliders,
    };
  }

  restoreFromSession(patch: Partial<FieldGuideSessionSnapshot>): void {
    if (!_isRecord(patch)) return;
    let changed = false;

    const rawCalcKind = _readOwnProp(patch, "calcKind");
    if (_isValidCalcKind(rawCalcKind) && rawCalcKind !== this.calcKind) {
      this.calcKind = rawCalcKind;
      changed = true;
    }

    const rawDliMode = _readOwnProp(patch, "dliMode");
    if (_isValidDliMode(rawDliMode) && rawDliMode !== this.dliMode) {
      this.dliMode = rawDliMode;
      changed = true;
    }

    const rawDirty = _readOwnProp(patch, "calcDirty");
    if (typeof rawDirty === "boolean" && rawDirty !== this.dirty) {
      this.dirty = rawDirty;
      changed = true;
    }

    for (const spec of CALC_SLIDER_LIST) {
      const rawVal = _readOwnProp(patch, spec.sessionKey);
      if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) continue;
      const clamped = _clampSliderValue(spec, rawVal);
      if (!Object.is(this[spec.key], clamped)) {
        this[spec.key] = clamped;
        changed = true;
      }
    }

    if (changed) {
      this._host.requestUpdate();
    }
  }
}
