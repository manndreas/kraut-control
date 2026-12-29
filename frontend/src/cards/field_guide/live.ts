/**
 * Home Assistant live-telemetry readers and Lit live-chip renderers
 * for the KrautControl Field Guide card.
 */

import { html, nothing, type TemplateResult } from "lit";

import type {
  HomeAssistant,
  NumberBand,
  SubstrateReference,
  TentContext,
  TentTargets,
} from "../../types.ts";
import { FALLBACK_SUBSTRATES, SYMPTOM_LIVE_GROUPS, type SymptomLiveGroup } from "./fallbacks.ts";
import { bandClass, calcMetrics, fmtNum, pctSuffix } from "./physics.ts";
import { renderLiveChip } from "./primitives.ts";
import type { BadgeToneClass, FieldGuideUiStrings, LiveTentReading } from "./types.ts";

const _DEFAULT_MIN_DP_SPREAD_C = 2.5;
const _DEFAULT_BURP_THRESHOLD_RH = 64;
const _DEFAULT_DAY_LEAF_OFFSET_C = -1.5;
const _DEFAULT_NIGHT_LEAF_OFFSET_C = 0.0;
const _DEFAULT_LUX_TO_PPFD_FACTOR = 0.0185;
const _KELVIN_OFFSET = 273.15;
const _PSI_TO_KPA = 6.894757293168361;
const _WATER_TEMP_BAND: NumberBand = Object.freeze([18, 22]);
const _CURING_JAR_RH_BAND: NumberBand = Object.freeze([58, 62]);

type UnitKind = "raw" | "temp_c" | "temp_delta_c" | "pressure_kpa" | "ec_ms_cm" | "ppfd";

function _isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function _readOwn(obj: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function _cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _readOwnString(obj: Record<string, unknown>, key: string): string {
  return _cleanText(_readOwn(obj, key));
}

function _cleanEntityId(value: unknown): string | null {
  const cleaned = _cleanText(value);
  return cleaned.length > 0 ? cleaned : null;
}

function _readOwnEntityId(obj: Record<string, unknown> | undefined, key: string): string | null {
  return obj ? _cleanEntityId(_readOwn(obj, key)) : null;
}

function _validRecords(raw: unknown): Record<string, unknown>[] {
  return Array.isArray(raw) ? raw.filter(_isRecord) : [];
}

function _normalizeZero(val: number): number {
  return val === 0 ? 0 : val;
}

function _finiteNumberOrNull(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? _normalizeZero(val) : null;
}

function _parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? _normalizeZero(raw) : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? _normalizeZero(n) : null;
}

function _makeNullMap<T>(entries: Readonly<Record<string, T>>): Readonly<Record<string, T>> {
  return Object.freeze(Object.assign(Object.create(null) as Record<string, T>, entries));
}

const _div10 = (v: number): number => v / 10;
const _div1000 = (v: number): number => v / 1000;

const _PRESSURE_TO_KPA = _makeNullMap<(v: number) => number>({
  pa: _div1000,
  hpa: _div10,
  mbar: _div10,
  bar: (v) => v * 100,
  psi: (v) => v * _PSI_TO_KPA,
});

const _EC_TO_MS_CM = _makeNullMap<(v: number) => number>({
  "µs/cm": _div1000,
  "μs/cm": _div1000,
  "us/cm": _div1000,
  "s/cm": (v) => v * 1000,
});

function _readEntityStateObj(
  hass: HomeAssistant | null | undefined,
  entityId: string | null | undefined,
): Record<string, unknown> | null {
  const id = _cleanEntityId(entityId);
  const states = hass?.states;
  if (!id || !_isRecord(states) || !Object.hasOwn(states, id)) return null;
  const st = states[id];
  return _isRecord(st) ? st : null;
}

function _readStateAttrToken(st: Record<string, unknown>, attrKey: string): string {
  const attrs = _readOwn(st, "attributes");
  if (!_isRecord(attrs)) return "";
  return _readOwnString(attrs, attrKey).toLowerCase();
}

function _convertUnitMap(
  val: number,
  unit: string,
  converters: Readonly<Record<string, (v: number) => number>>,
): number | null {
  return Object.hasOwn(converters, unit) ? _finiteNumberOrNull(converters[unit](val)) : val;
}

function _convertEntityUnit(
  val: number,
  st: Record<string, unknown>,
  kind: UnitKind,
): number | null {
  if (kind === "raw") return val;
  const unit = _readStateAttrToken(st, "unit_of_measurement");
  if (kind === "temp_c") {
    if (unit === "°f" || unit === "f") return _finiteNumberOrNull(((val - 32) * 5) / 9);
    if (unit === "k" || unit === "°k") return _finiteNumberOrNull(val - _KELVIN_OFFSET);
    return val;
  }
  if (kind === "temp_delta_c") {
    return unit === "°f" || unit === "f" ? _finiteNumberOrNull((val * 5) / 9) : val;
  }
  if (kind === "pressure_kpa") return _convertUnitMap(val, unit, _PRESSURE_TO_KPA);
  if (kind === "ec_ms_cm") return _convertUnitMap(val, unit, _EC_TO_MS_CM);
  // Convert illuminance sensors (lx/lux) to PPFD, matching backend telemetry.read_ppfd_or_lux.
  const devClass = _readStateAttrToken(st, "device_class");
  if (devClass === "illuminance" || unit === "lx" || unit === "lux") {
    return val >= 0 ? _finiteNumberOrNull(val * _DEFAULT_LUX_TO_PPFD_FACTOR) : null;
  }
  return val;
}

function readNumEntity(
  hass: HomeAssistant | null | undefined,
  entityId: string | null | undefined,
  kind: UnitKind = "raw",
): number | null {
  const st = _readEntityStateObj(hass, entityId);
  if (!st) return null;
  const parsed = _parseFiniteNumber(_readOwn(st, "state"));
  return parsed === null ? null : _convertEntityUnit(parsed, st, kind);
}

/**
 * Fall back to hydration-time `ctx.snapshot` only when no entity ID is configured;
 * configured sensors that are unavailable/unknown return `null` honestly.
 */
function readNumOrSnapshot(
  hass: HomeAssistant | null | undefined,
  entityId: string | null | undefined,
  snapVal: unknown,
  kind: UnitKind = "raw",
): number | null {
  const id = _cleanEntityId(entityId);
  if (id) return readNumEntity(hass, id, kind);
  return _finiteNumberOrNull(snapVal);
}

function readBoolEntity(
  hass: HomeAssistant | null | undefined,
  entityId: string | null | undefined,
): boolean | null {
  const st = _readEntityStateObj(hass, entityId);
  if (!st) return null;
  const raw = _readOwn(st, "state");
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "on") return true;
  if (normalized === "off") return false;
  return null;
}

function _readStatusInfo(
  hass: HomeAssistant | null | undefined,
  entityId: string | null,
): { statusState: string | null; attrLightsOn: boolean | undefined } {
  const statusSt = _readEntityStateObj(hass, entityId);
  if (!statusSt) return { statusState: null, attrLightsOn: undefined };
  const trimmed = _readOwnString(statusSt, "state");
  const lower = trimmed.toLowerCase();
  if (!trimmed || lower === "unavailable" || lower === "unknown") {
    // Ignore stale attributes on unavailable/unknown status entities.
    return { statusState: null, attrLightsOn: undefined };
  }
  const attrs = _readOwn(statusSt, "attributes");
  const rawLights = _isRecord(attrs) ? _readOwn(attrs, "is_lights_on") : undefined;
  return {
    statusState: trimmed,
    attrLightsOn: typeof rawLights === "boolean" ? rawLights : undefined,
  };
}

function _parsePhRange(raw: unknown): NumberBand | null {
  if (typeof raw !== "string") return null;
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*[–-]\s*(\d+(?:[.,]\d+)?)\s*$/.exec(raw);
  if (!match) return null;
  const lo = Number(match[1].replace(",", "."));
  const hi = Number(match[2].replace(",", "."));
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  const min = Math.min(lo, hi);
  const max = Math.max(lo, hi);
  return max <= 14 ? [min, max] : null;
}

function _extractSubstratePhBand(sub: Record<string, unknown>): NumberBand | null {
  const i18n = _readOwn(sub, "i18n");
  if (!_isRecord(i18n)) return null;
  const enFields = _readOwn(i18n, "en");
  if (_isRecord(enFields)) {
    const enBand = _parsePhRange(_readOwn(enFields, "ph_range"));
    if (enBand) return enBand;
  }
  for (const locFields of Object.values(i18n)) {
    if (_isRecord(locFields)) {
      const band = _parsePhRange(_readOwn(locFields, "ph_range"));
      if (band) return band;
    }
  }
  return null;
}

function _buildPhBandMap(
  substrates: readonly SubstrateReference[],
): Readonly<Record<string, NumberBand>> {
  const map: Record<string, NumberBand> = Object.create(null) as Record<string, NumberBand>;
  for (const sub of substrates) {
    if (!_isRecord(sub)) continue;
    const key = _readOwnString(sub, "substrate");
    if (!key) continue;
    const band = _extractSubstratePhBand(sub);
    if (band) map[key] = Object.freeze(band);
  }
  return Object.freeze(map);
}

// Derive built-in pH corridors from FALLBACK_SUBSTRATES so live badges never drift from tables.
const _FALLBACK_PH_BANDS: Readonly<Record<string, NumberBand>> =
  _buildPhBandMap(FALLBACK_SUBSTRATES);

export function substratePhBand(
  substrate: string | null | undefined,
  substrates?: readonly SubstrateReference[] | null,
): NumberBand {
  const key = _cleanText(substrate);
  if (key) {
    if (Array.isArray(substrates) && substrates !== FALLBACK_SUBSTRATES) {
      const liveMap = _buildPhBandMap(substrates);
      if (Object.hasOwn(liveMap, key)) return liveMap[key];
    }
    if (Object.hasOwn(_FALLBACK_PH_BANDS, key)) {
      return _FALLBACK_PH_BANDS[key];
    }
  }
  return _FALLBACK_PH_BANDS.standard_soil;
}

function _resolveBurpThreshold(raw: unknown): number {
  const val = _finiteNumberOrNull(raw);
  return val !== null && val > 0 && val <= 100 ? val : _DEFAULT_BURP_THRESHOLD_RH;
}

function _resolveMinDpSpread(raw: unknown): number {
  const val = _finiteNumberOrNull(raw);
  return val !== null && val > 0 ? val : _DEFAULT_MIN_DP_SPREAD_C;
}

const _BLOCKED_CAMERA_STATUSES: ReadonlySet<string> = new Set([
  "standby",
  "emergency_leak_lockout",
  "emergency_thermal_cutoff",
]);

export function canCaptureAiSnapshotNow(
  ctx: TentContext | null | undefined,
  live: LiveTentReading | null | undefined,
): boolean {
  if (!_isRecord(ctx)) return false;
  const camCount = _finiteNumberOrNull(_readOwn(ctx, "camera_count"));
  if (camCount === null || camCount <= 0) return false;
  const ctxLightsOn = _readOwn(ctx, "is_lights_on");
  if (_isRecord(live)) {
    // Mirror backend camera_capture_block_key(): standby & P0 emergencies park grow lights.
    const status = _readOwnString(live, "statusState").toLowerCase();
    if (status && _BLOCKED_CAMERA_STATUSES.has(status)) {
      return false;
    }
    // Enforce live dark-period protection immediately when lights go off.
    if (_readOwn(live, "isLightsOn") !== true) return false;
    if (ctxLightsOn === false) return true;
  } else if (ctxLightsOn === false) {
    // Fail closed during dark period even if a drifted payload claims can_capture_snapshot_now.
    return false;
  }
  return _readOwn(ctx, "can_capture_snapshot_now") === true;
}

export function readLiveTent(
  ctx: TentContext | null | undefined,
  hass: HomeAssistant | null | undefined,
): LiveTentReading | null {
  if (!_isRecord(ctx)) return null;
  const rawEntities = _readOwn(ctx, "entities");
  const e = _isRecord(rawEntities) ? rawEntities : {};
  const rawSnap = _readOwn(ctx, "snapshot");
  const snap = _isRecord(rawSnap) ? rawSnap : {};
  const rawTargets = _readOwn(ctx, "targets");
  const tgt = _isRecord(rawTargets) ? rawTargets : {};

  const temp = readNumOrSnapshot(
    hass,
    _readOwnEntityId(e, "temp"),
    _readOwn(snap, "air_temp_c"),
    "temp_c",
  );
  const rh = readNumOrSnapshot(hass, _readOwnEntityId(e, "rh"), _readOwn(snap, "rh_pct"));
  const vpd = readNumEntity(hass, _readOwnEntityId(e, "vpd"), "pressure_kpa");
  const dpSpread = readNumEntity(hass, _readOwnEntityId(e, "dp_spread"), "temp_delta_c");
  const condRisk = readBoolEntity(hass, _readOwnEntityId(e, "condensation_risk"));
  const dli = readNumEntity(hass, _readOwnEntityId(e, "dli"));
  const ppfd = readNumOrSnapshot(hass, _readOwnEntityId(e, "ppfd"), _readOwn(snap, "ppfd"), "ppfd");
  const dryingEq = readBoolEntity(hass, _readOwnEntityId(e, "drying_eq"));
  const roomTemp = readNumOrSnapshot(
    hass,
    _readOwnEntityId(e, "room_temp"),
    _readOwn(snap, "room_temp_c"),
    "temp_c",
  );
  const roomRh = readNumOrSnapshot(
    hass,
    _readOwnEntityId(e, "room_rh"),
    _readOwn(snap, "room_rh_pct"),
  );

  const { statusState, attrLightsOn } = _readStatusInfo(hass, _readOwnEntityId(e, "status"));
  const ctxLightsOn = _readOwn(ctx, "is_lights_on");
  const isLightsOn =
    typeof attrLightsOn === "boolean"
      ? attrLightsOn
      : typeof ctxLightsOn === "boolean"
        ? ctxLightsOn
        : true;
  const cfgLeafOffset = isLightsOn
    ? (_finiteNumberOrNull(_readOwn(ctx, "day_leaf_offset_c")) ?? _DEFAULT_DAY_LEAF_OFFSET_C)
    : (_finiteNumberOrNull(_readOwn(ctx, "night_leaf_offset_c")) ?? _DEFAULT_NIGHT_LEAF_OFFSET_C);
  // Discard snapshot leaf_offset_c if lights switched since hydration; use configured day/night.
  const lightsTransitioned =
    typeof attrLightsOn === "boolean" &&
    typeof ctxLightsOn === "boolean" &&
    attrLightsOn !== ctxLightsOn;
  const snapLeafOffset = _finiteNumberOrNull(_readOwn(snap, "leaf_offset_c"));
  const leafOffset =
    !lightsTransitioned && snapLeafOffset !== null ? snapLeafOffset : cfgLeafOffset;
  // Derive dew-point spread client-side when no dedicated dp_spread entity is configured;
  // coerce non-finite outputs (e.g. faulty sensor <= -243.04 °C) to null.
  const effectiveDpSpread =
    dpSpread !== null
      ? dpSpread
      : temp !== null && rh !== null && rh > 0
        ? _finiteNumberOrNull(calcMetrics(temp, rh, leafOffset).spreadC)
        : null;
  const zones = _validRecords(_readOwn(e, "zones")).map((z) => ({
    name: _readOwnString(z, "name"),
    substrate: _readOwnString(z, "substrate"),
    vwc: readNumEntity(hass, _readOwnEntityId(z, "vwc")),
    ec: readNumEntity(hass, _readOwnEntityId(z, "ec"), "ec_ms_cm"),
    ph: readNumEntity(hass, _readOwnEntityId(z, "ph")),
    waterTemp: readNumEntity(hass, _readOwnEntityId(z, "water_temp"), "temp_c"),
  }));
  const jars = _validRecords(_readOwn(e, "jars")).map((j) => ({
    name: _readOwnString(j, "name"),
    rh: readNumEntity(hass, _readOwnEntityId(j, "rh")),
    burpThreshold: _resolveBurpThreshold(_readOwn(j, "burp_threshold")),
  }));
  return {
    temp,
    rh,
    vpd,
    dpSpread: effectiveDpSpread,
    condRisk,
    dli,
    ppfd,
    dryingEq,
    roomTemp,
    roomRh,
    isLightsOn,
    statusState,
    leafOffset,
    hoursOn:
      _finiteNumberOrNull(_readOwn(tgt, "hours_on")) ??
      _finiteNumberOrNull(_readOwn(snap, "hours_on")),
    zones,
    jars,
    tentName: _readOwnString(ctx, "name"),
  };
}

interface LiveChipData {
  label: string;
  valStr: string;
  targetStr: string;
  cls: BadgeToneClass;
  entityId?: string | null;
  okIcon?: string;
  extraClass?: string;
}

type ZoneChipField = "vwc" | "ph" | "ec" | "waterTemp";

function _formatTargetLine(prefix: string, body: string): string {
  const cleanPrefix = _cleanText(prefix);
  return cleanPrefix ? `${cleanPrefix}: ${body}` : body;
}

function fmtBandTarget(
  band: NumberBand | null | undefined,
  unit: string,
  decimals: number,
  sep: string,
  prefix: string,
): string {
  if (
    !Array.isArray(band) ||
    band.length < 2 ||
    !Number.isFinite(band[0]) ||
    !Number.isFinite(band[1])
  ) {
    return "";
  }
  const lo = Math.min(band[0], band[1]);
  const hi = Math.max(band[0], band[1]);
  return _formatTargetLine(
    prefix,
    `${fmtNum(lo, sep, decimals)}–${fmtNum(hi, sep, decimals)}${unit}`,
  );
}

function _zoneMetricLabel(zoneName: unknown, metric: string): string {
  const cleanName = _cleanText(zoneName);
  return cleanName ? `${cleanName} · ${metric}` : metric;
}

function buildAirTempChip(
  live: LiveTentReading,
  tempBand: NumberBand | null | undefined,
  entityId: string | null | undefined,
  t: FieldGuideUiStrings,
  sep: string,
): LiveChipData | null {
  const temp = _finiteNumberOrNull(live.temp);
  if (temp === null) return null;
  return {
    label: _cleanText(t.calc_air_temp).replace(" (°C)", ""),
    valStr: `${fmtNum(temp, sep, 1)} °C`,
    targetStr: fmtBandTarget(tempBand, " °C", 1, sep, t.live_target_prefix),
    cls: bandClass(temp, tempBand, 1.5),
    entityId,
  };
}

function buildVpdChip(
  live: LiveTentReading,
  vpdBand: NumberBand | null | undefined,
  entityId: string | null | undefined,
  t: FieldGuideUiStrings,
  sep: string,
): LiveChipData | null {
  const vpd = _finiteNumberOrNull(live.vpd);
  if (vpd === null) return null;
  return {
    label: _cleanText(t.col_vpd),
    valStr: `${fmtNum(vpd, sep, 2)} kPa`,
    targetStr: fmtBandTarget(vpdBand, " kPa", 2, sep, t.live_target_prefix),
    cls: bandClass(vpd, vpdBand, 0.2),
    entityId,
  };
}

function buildRhChip(
  live: LiveTentReading,
  tgt: TentTargets,
  entityId: string | null | undefined,
  t: FieldGuideUiStrings,
  sep: string,
  pct: string,
  checkHardMax: boolean,
): LiveChipData | null {
  const rh = _finiteNumberOrNull(live.rh);
  if (rh === null) return null;
  const maxRh = _finiteNumberOrNull(Object.hasOwn(tgt, "max_rh_pct") ? tgt.max_rh_pct : undefined);
  const rhBand = Object.hasOwn(tgt, "rh_pct") ? tgt.rh_pct : undefined;
  const cls: BadgeToneClass =
    checkHardMax && maxRh !== null && rh > maxRh ? "badge-danger" : bandClass(rh, rhBand, 5);
  return {
    label: _cleanText(t.col_rh),
    valStr: `${fmtNum(rh, sep, 0)}${pct}`,
    targetStr: fmtBandTarget(rhBand, pct, 0, sep, t.live_target_prefix),
    cls,
    entityId,
  };
}

function buildDpSpreadChip(
  live: LiveTentReading,
  rawMinSp: unknown,
  entityId: string | null | undefined,
  t: FieldGuideUiStrings,
  sep: string,
  opts?: { warnMargin?: number; extraClass?: string },
): LiveChipData | null {
  const dpSpread = _finiteNumberOrNull(live.dpSpread);
  if (dpSpread === null) return null;
  const minSp = _resolveMinDpSpread(rawMinSp);
  const cls: BadgeToneClass =
    dpSpread >= minSp
      ? "badge-ok"
      : opts?.warnMargin !== undefined && dpSpread >= minSp - opts.warnMargin
        ? "badge-warn"
        : "badge-danger";
  return {
    label: _cleanText(t.calc_dp_spread),
    valStr: `${fmtNum(dpSpread, sep, 1)} °C`,
    cls,
    targetStr: _formatTargetLine(t.live_target_prefix, `≥ ${fmtNum(minSp, sep, 1)} °C`),
    entityId,
    extraClass: opts?.extraClass,
  };
}

function buildZoneChips(
  live: LiveTentReading,
  entZones: readonly Record<string, unknown>[],
  fields: readonly ZoneChipField[],
  t: FieldGuideUiStrings,
  sep: string,
  pct: string,
  opts?: { extraClass?: string; substrates?: readonly SubstrateReference[] | null },
): LiveChipData[] {
  const chips: LiveChipData[] = [];
  const zones = _validRecords(live.zones);
  const extraClass = opts?.extraClass;
  const substrates = opts?.substrates;
  zones.forEach((z, idx) => {
    const ez = idx < entZones.length ? entZones[idx] : undefined;
    const zoneName = _readOwn(z, "name");
    for (const field of fields) {
      if (field === "vwc") {
        const vwc = _finiteNumberOrNull(_readOwn(z, "vwc"));
        if (vwc !== null) {
          chips.push({
            label: _zoneMetricLabel(zoneName, "VWC"),
            valStr: `${fmtNum(vwc, sep, 1)}${pct}`,
            cls: "badge-soft",
            targetStr: "",
            entityId: _readOwnEntityId(ez, "vwc"),
            extraClass,
          });
        }
      } else if (field === "ph") {
        const ph = _finiteNumberOrNull(_readOwn(z, "ph"));
        if (ph !== null) {
          const phBand = substratePhBand(_readOwnString(z, "substrate"), substrates);
          chips.push({
            label: _zoneMetricLabel(zoneName, "pH"),
            valStr: fmtNum(ph, sep, 2),
            cls: bandClass(ph, phBand, 0.3),
            targetStr: fmtBandTarget(phBand, "", 1, sep, t.live_target_prefix),
            entityId: _readOwnEntityId(ez, "ph"),
            extraClass,
          });
        }
      } else if (field === "ec") {
        const ec = _finiteNumberOrNull(_readOwn(z, "ec"));
        if (ec !== null) {
          chips.push({
            label: _zoneMetricLabel(zoneName, "EC"),
            valStr: `${fmtNum(ec, sep, 2)} mS/cm`,
            cls: "badge-soft",
            targetStr: "",
            entityId: _readOwnEntityId(ez, "ec"),
            extraClass,
          });
        }
      } else {
        const waterTemp = _finiteNumberOrNull(_readOwn(z, "waterTemp"));
        if (waterTemp !== null) {
          // Root-zone water >22 °C lowers dissolved O₂ (Pythium risk); <18 °C slows nutrient uptake.
          chips.push({
            label: _zoneMetricLabel(zoneName, "H₂O"),
            valStr: `${fmtNum(waterTemp, sep, 1)} °C`,
            cls: bandClass(waterTemp, _WATER_TEMP_BAND, 2),
            targetStr: fmtBandTarget(_WATER_TEMP_BAND, " °C", 0, sep, t.live_target_prefix),
            entityId: _readOwnEntityId(ez, "water_temp"),
            extraClass,
          });
        }
      }
    }
  });
  return chips;
}

function renderLiveStrip(opts: {
  wrapperClass: string;
  headClass: string;
  headLabel: TemplateResult | typeof nothing;
  groupAriaLabel: string;
  chips: readonly LiveChipData[];
  openDetailsLabel: string;
  onOpenEntity?: (entityId: string) => void;
  dataLiveSlot?: string;
}): TemplateResult | typeof nothing {
  if (!opts.chips.length) return nothing;
  const groupLabel = _cleanText(opts.groupAriaLabel);
  return html`
    <div
      class="fg-live-strip ${opts.wrapperClass}"
      data-live-slot=${opts.dataLiveSlot ?? nothing}
    >
      ${
        opts.headLabel !== nothing
          ? html`
              <div class="fg-live-strip-head ${opts.headClass}">
                <ha-icon icon="mdi:pulse" aria-hidden="true"></ha-icon>
                ${opts.headLabel}
              </div>
            `
          : nothing
      }
      <div
        class="diag-live-chips"
        role=${groupLabel ? "group" : nothing}
        aria-label=${groupLabel || nothing}
      >
        ${opts.chips.map((chip) =>
          renderLiveChip({
            label: chip.label,
            value: chip.valStr,
            badgeCls: chip.cls,
            title: chip.targetStr,
            entityId: chip.entityId,
            openDetailsLabel: opts.openDetailsLabel,
            onOpenEntity: opts.onOpenEntity,
            okIcon: chip.okIcon,
            className: chip.extraClass ? `diag-live-chip ${chip.extraClass}` : "diag-live-chip",
          }),
        )}
      </div>
    </div>
  `;
}

export function dliLiveBadgeClass(
  val: number,
  band: NumberBand | null | undefined,
): BadgeToneClass {
  if (
    !Array.isArray(band) ||
    band.length < 2 ||
    !Number.isFinite(val) ||
    !Number.isFinite(band[0]) ||
    !Number.isFinite(band[1])
  ) {
    return "badge-soft";
  }
  const lo = Math.min(band[0], band[1]);
  const hi = Math.max(band[0], band[1]);
  if (val > hi + 5) return "badge-danger";
  if (val > hi) return "badge-warn";
  if (val >= lo) return "badge-ok";
  // DLI accumulates over the light period; values below end-of-day target are normal progress.
  return "badge-soft";
}

/**
 * Compact strip in the Targets tab for supplementary live values not shown
 * in the phase table (dew-point spread, root-zone probes, drying/curing jars).
 */
export function renderTargetsExtraLiveBar(
  ctx: TentContext | null,
  live: LiveTentReading | null,
  t: FieldGuideUiStrings,
  sep: string,
  onOpenEntity?: (entityId: string) => void,
  substrates?: readonly SubstrateReference[] | null,
): TemplateResult | typeof nothing {
  if (!_isRecord(ctx) || !_isRecord(live) || !_isRecord(t)) return nothing;
  const rawTgt = _readOwn(ctx, "targets");
  const tgt = _isRecord(rawTgt) ? rawTgt : {};
  const rawEnt = _readOwn(ctx, "entities");
  const ent = _isRecord(rawEnt) ? rawEnt : {};
  const entZones = _validRecords(_readOwn(ent, "zones"));
  const entJars = _validRecords(_readOwn(ent, "jars"));
  const pct = pctSuffix(sep);
  const chips: LiveChipData[] = [];

  const dpChip = buildDpSpreadChip(
    live,
    _readOwn(tgt, "dp_spread_c"),
    _readOwnEntityId(ent, "dp_spread"),
    t,
    sep,
    {
      warnMargin: 0.8,
      extraClass: "targets-extra-item",
    },
  );
  if (dpChip) chips.push(dpChip);

  chips.push(
    ...buildZoneChips(live, entZones, ["vwc", "ph", "ec", "waterTemp"], t, sep, pct, {
      extraClass: "targets-extra-item",
      substrates,
    }),
  );

  if (_readOwn(ctx, "phase") === "drying" && typeof live.dryingEq === "boolean") {
    chips.push({
      label: "60/60",
      valStr: live.dryingEq ? _cleanText(t.live_eq_ready) : _cleanText(t.live_eq_pending),
      cls: live.dryingEq ? "badge-ok" : "badge-soft",
      targetStr: "",
      entityId: _readOwnEntityId(ent, "drying_eq"),
      okIcon: live.dryingEq ? "mdi:check-circle-outline" : undefined,
      extraClass: "targets-extra-item",
    });
  }
  _validRecords(live.jars).forEach((j, idx) => {
    const ej = idx < entJars.length ? entJars[idx] : undefined;
    const jarRh = _finiteNumberOrNull(_readOwn(j, "rh"));
    if (jarRh !== null) {
      const threshold = _resolveBurpThreshold(_readOwn(j, "burpThreshold"));
      const cls: BadgeToneClass =
        jarRh >= threshold ? "badge-danger" : bandClass(jarRh, _CURING_JAR_RH_BAND, 2);
      const note = jarRh >= threshold ? _cleanText(t.live_burp_due) : _cleanText(t.live_jar_ok);
      chips.push({
        label: _readOwnString(j, "name"),
        valStr: `${fmtNum(jarRh, sep, 1)}${pct}`,
        cls,
        targetStr: note,
        entityId: _readOwnEntityId(ej, "rh"),
        extraClass: "targets-extra-item",
      });
    }
  });

  const tentName = _readOwnString(ctx, "name");
  const actualPrefix = _cleanText(t.live_actual_prefix);
  const groupAriaLabel =
    tentName && actualPrefix ? `${actualPrefix}: ${tentName}` : tentName || actualPrefix;

  return renderLiveStrip({
    wrapperClass: "targets-extra-live",
    headClass: "targets-extra-head",
    headLabel: tentName ? html`<span class="targets-extra-tent">${tentName}:</span>` : nothing,
    groupAriaLabel,
    chips,
    openDetailsLabel: _cleanText(t.live_open_details),
    onOpenEntity,
    dataLiveSlot: "targets-extra",
  });
}

function _buildDiagGroupChips(args: {
  grp: SymptomLiveGroup;
  live: LiveTentReading;
  tgt: TentTargets;
  ent: Record<string, unknown>;
  entZones: readonly Record<string, unknown>[];
  tempBand: NumberBand | null | undefined;
  t: FieldGuideUiStrings;
  sep: string;
  pct: string;
  substrates?: readonly SubstrateReference[] | null;
}): LiveChipData[] {
  const { grp, live, tgt, ent, entZones, tempBand, t, sep, pct, substrates } = args;
  const chips: LiveChipData[] = [];
  const pushIf = (chip: LiveChipData | null): void => {
    if (chip) chips.push(chip);
  };
  const vpdBand = Object.hasOwn(tgt, "vpd_kpa") ? tgt.vpd_kpa : undefined;

  switch (grp) {
    case "light_heat": {
      pushIf(buildAirTempChip(live, tempBand, _readOwnEntityId(ent, "temp"), t, sep));
      pushIf(buildVpdChip(live, vpdBand, _readOwnEntityId(ent, "vpd"), t, sep));
      const ppfd = _finiteNumberOrNull(live.ppfd);
      const dli = _finiteNumberOrNull(live.dli);
      if (ppfd !== null) {
        const ppfdBand = Object.hasOwn(tgt, "ppfd") ? tgt.ppfd : undefined;
        chips.push({
          label: _cleanText(t.col_ppfd),
          valStr: `${fmtNum(ppfd, sep, 0)} µmol`,
          targetStr: fmtBandTarget(ppfdBand, " µmol", 0, sep, t.live_target_prefix),
          cls: bandClass(ppfd, ppfdBand, 100),
          entityId: _readOwnEntityId(ent, "ppfd"),
        });
      } else if (dli !== null) {
        const dliBand = Object.hasOwn(tgt, "dli") ? tgt.dli : undefined;
        chips.push({
          label: _cleanText(t.col_dli),
          valStr: `${fmtNum(dli, sep, 1)} mol/m²/d`,
          targetStr: fmtBandTarget(dliBand, " mol/m²/d", 0, sep, t.live_target_prefix),
          cls: dliLiveBadgeClass(dli, dliBand),
          entityId: _readOwnEntityId(ent, "dli"),
        });
      }
      return chips;
    }
    case "nutrients_vpd": {
      pushIf(buildVpdChip(live, vpdBand, _readOwnEntityId(ent, "vpd"), t, sep));
      chips.push(...buildZoneChips(live, entZones, ["ph", "ec"], t, sep, pct, { substrates }));
      return chips;
    }
    case "mold": {
      pushIf(buildRhChip(live, tgt, _readOwnEntityId(ent, "rh"), t, sep, pct, true));
      pushIf(
        buildDpSpreadChip(
          live,
          Object.hasOwn(tgt, "dp_spread_c") ? tgt.dp_spread_c : undefined,
          _readOwnEntityId(ent, "dp_spread"),
          t,
          sep,
        ),
      );
      if (typeof live.condRisk === "boolean") {
        chips.push({
          label: _cleanText(t.live_dew_mold),
          valStr: live.condRisk ? _cleanText(t.condensation_on) : _cleanText(t.condensation_off),
          targetStr: "",
          cls: live.condRisk ? "badge-danger" : "badge-ok",
          entityId: _readOwnEntityId(ent, "condensation_risk"),
        });
      }
      return chips;
    }
    case "roots": {
      chips.push(...buildZoneChips(live, entZones, ["vwc", "waterTemp"], t, sep, pct));
      if (!chips.length) {
        pushIf(buildAirTempChip(live, tempBand, _readOwnEntityId(ent, "temp"), t, sep));
      }
      return chips;
    }
    case "pests": {
      pushIf(buildAirTempChip(live, tempBand, _readOwnEntityId(ent, "temp"), t, sep));
      pushIf(buildRhChip(live, tgt, _readOwnEntityId(ent, "rh"), t, sep, pct, false));
      return chips;
    }
  }
}

function _formatDiagLiveTitle(template: string, tentName: string): string {
  const cleanTemplate = _cleanText(template);
  if (!cleanTemplate) return tentName;
  if (tentName) {
    // Callback replacement prevents `$&`/`$1` pattern expansion from user tent names.
    return cleanTemplate.replace("{tent}", () => tentName);
  }
  return cleanTemplate
    .replace(/\s*\(\{tent\}\)/g, "")
    .replace("{tent}", "")
    .trim();
}

export function renderDiagLiveTemplate(
  ctx: TentContext | null,
  live: LiveTentReading | null,
  symptomId: string,
  t: FieldGuideUiStrings,
  sep: string,
  onOpenEntity?: (entityId: string) => void,
  substrates?: readonly SubstrateReference[] | null,
): TemplateResult | typeof nothing {
  if (!_isRecord(ctx) || !_isRecord(live) || !_isRecord(t)) return nothing;
  const cleanSymptomId = _cleanText(symptomId);
  const rawGrp =
    cleanSymptomId && Object.hasOwn(SYMPTOM_LIVE_GROUPS, cleanSymptomId)
      ? SYMPTOM_LIVE_GROUPS[cleanSymptomId]
      : undefined;
  const grp: SymptomLiveGroup = rawGrp ?? "light_heat";
  const rawTgt = _readOwn(ctx, "targets");
  const tgt: TentTargets = _isRecord(rawTgt) ? (rawTgt as TentTargets) : {};
  const rawEnt = _readOwn(ctx, "entities");
  const ent = _isRecord(rawEnt) ? rawEnt : {};
  const entZones = _validRecords(_readOwn(ent, "zones"));
  // Keep explicit `tgt.night_temp_c` access (verified by test_field_guide.py).
  const nightBand = Object.hasOwn(tgt, "night_temp_c") ? tgt.night_temp_c : undefined;
  const dayBand = Object.hasOwn(tgt, "day_temp_c") ? tgt.day_temp_c : undefined;
  const tempBand = live.isLightsOn === false && nightBand ? nightBand : dayBand;

  const chips = _buildDiagGroupChips({
    grp,
    live,
    tgt,
    ent,
    entZones,
    tempBand,
    t,
    sep,
    pct: pctSuffix(sep),
    substrates,
  });

  const diagTitle = _formatDiagLiveTitle(t.live_diag_title, _readOwnString(ctx, "name"));

  return renderLiveStrip({
    wrapperClass: "diag-live-strip",
    headClass: "diag-live-head",
    headLabel: diagTitle ? html`<span>${diagTitle}</span>` : nothing,
    groupAriaLabel: diagTitle,
    chips,
    openDetailsLabel: _cleanText(t.live_open_details),
    onOpenEntity,
  });
}
