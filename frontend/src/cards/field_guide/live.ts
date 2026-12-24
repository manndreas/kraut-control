/**
 * Home Assistant live-telemetry readers and Lit live-chip renderers
 * for the KrautControl Field Guide card.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { HomeAssistant, NumberBand, TentContext, TentEntities } from "../../types.ts";
import { SYMPTOM_LIVE_GROUPS } from "./fallbacks.ts";
import { bandClass, calcMetrics, fmtNum, pctSuffix } from "./physics.ts";
import { renderLiveChip } from "./primitives.ts";
import type { FieldGuideUiStrings, LiveTentReading } from "./types.ts";

function readNumEntity(
  hass: HomeAssistant | null | undefined,
  entityId: string | null | undefined,
): number | null {
  if (!entityId || !hass?.states) return null;
  const st = hass.states[entityId];
  if (!st || st.state === "unavailable" || st.state === "unknown") return null;
  const n = Number(st.state);
  return Number.isFinite(n) ? n : null;
}

/**
 * Fall back to hydration-time `ctx.snapshot` only when no entity ID is configured;
 * configured sensors that are unavailable/unknown return `null` honestly.
 */
function readNumOrSnapshot(
  hass: HomeAssistant | null | undefined,
  entityId: string | null | undefined,
  snapVal: number | null | undefined,
): number | null {
  if (entityId) return readNumEntity(hass, entityId);
  return typeof snapVal === "number" && Number.isFinite(snapVal) ? snapVal : null;
}

function readBoolEntity(
  hass: HomeAssistant | null | undefined,
  entityId: string | null | undefined,
): boolean | null {
  if (!entityId || !hass?.states) return null;
  const st = hass.states[entityId];
  if (!st || st.state === "unavailable" || st.state === "unknown") return null;
  return st.state === "on";
}

function substratePhBand(substrate: string): NumberBand {
  if (substrate === "coco_rockwool") return [5.6, 6.2];
  if (substrate === "living_soil") return [6.2, 6.8];
  return [6.0, 6.8];
}

const _BLOCKED_CAMERA_STATUSES: ReadonlySet<string> = new Set([
  "standby",
  "emergency_leak_lockout",
  "emergency_thermal_cutoff",
]);

export function canCaptureAiSnapshotNow(
  ctx: TentContext | null,
  live: LiveTentReading | null,
): boolean {
  if (!ctx || (ctx.camera_count ?? 0) <= 0) return false;
  if (live) {
    // Mirror backend camera_capture_block_key(): standby & P0 emergencies park grow lights.
    if (live.statusState && _BLOCKED_CAMERA_STATUSES.has(live.statusState)) {
      return false;
    }
    // Enforce live dark-period protection immediately when lights go off.
    if (!live.isLightsOn) return false;
    if (ctx.is_lights_on === false && live.isLightsOn) return true;
  }
  return Boolean(ctx.can_capture_snapshot_now);
}

export function readLiveTent(
  ctx: TentContext | null,
  hass: HomeAssistant | null | undefined,
): LiveTentReading | null {
  if (!ctx) return null;
  const e = ctx.entities || {};
  const snap = ctx.snapshot || {};
  const temp = readNumOrSnapshot(hass, e.temp, snap.air_temp_c);
  const rh = readNumOrSnapshot(hass, e.rh, snap.rh_pct);
  const vpd = readNumEntity(hass, e.vpd);
  const dpSpread = readNumEntity(hass, e.dp_spread);
  const condRisk = readBoolEntity(hass, e.condensation_risk);
  const dli = readNumEntity(hass, e.dli);
  const ppfd = readNumOrSnapshot(hass, e.ppfd, snap.ppfd);
  const dryingEq = readBoolEntity(hass, e.drying_eq);
  const roomTemp = readNumOrSnapshot(hass, e.room_temp, snap.room_temp_c);
  const roomRh = readNumOrSnapshot(hass, e.room_rh, snap.room_rh_pct);
  const statusSt = e.status && hass?.states ? hass.states[e.status] : undefined;
  const statusState =
    statusSt && statusSt.state !== "unavailable" && statusSt.state !== "unknown"
      ? statusSt.state
      : null;
  const attrLightsOn = statusSt?.attributes?.is_lights_on;
  const isLightsOn =
    typeof attrLightsOn === "boolean"
      ? attrLightsOn
      : typeof ctx.is_lights_on === "boolean"
        ? ctx.is_lights_on
        : true;
  const cfgLeafOffset = isLightsOn
    ? Number.isFinite(ctx.day_leaf_offset_c)
      ? Number(ctx.day_leaf_offset_c)
      : -1.5
    : Number.isFinite(ctx.night_leaf_offset_c)
      ? Number(ctx.night_leaf_offset_c)
      : 0.0;
  // Discard snapshot leaf_offset_c if lights switched since hydration; use configured day/night.
  const lightsTransitioned =
    typeof attrLightsOn === "boolean" &&
    typeof ctx.is_lights_on === "boolean" &&
    attrLightsOn !== ctx.is_lights_on;
  const leafOffset =
    !lightsTransitioned && Number.isFinite(snap.leaf_offset_c)
      ? Number(snap.leaf_offset_c)
      : cfgLeafOffset;
  // Derive dew-point spread client-side when no dedicated dp_spread entity is configured.
  const effectiveDpSpread =
    dpSpread !== null
      ? dpSpread
      : temp !== null && rh !== null && rh > 0
        ? calcMetrics(temp, rh, leafOffset).spreadC
        : null;
  const zones = (Array.isArray(e.zones) ? e.zones : []).map((z) => ({
    name: z.name,
    substrate: z.substrate,
    vwc: readNumEntity(hass, z.vwc),
    ec: readNumEntity(hass, z.ec),
    ph: readNumEntity(hass, z.ph),
    waterTemp: readNumEntity(hass, z.water_temp),
  }));
  const jars = (Array.isArray(e.jars) ? e.jars : []).map((j) => ({
    name: j.name,
    rh: readNumEntity(hass, j.rh),
    burpThreshold: j.burp_threshold ?? 64,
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
    hoursOn: ctx.targets?.hours_on ?? snap.hours_on ?? null,
    zones,
    jars,
    tentName: ctx.name,
  };
}

interface LiveChipData {
  label: string;
  valStr: string;
  targetStr: string;
  cls: string;
  entityId?: string | null;
  okIcon?: string;
  extraClass?: string;
}

type ZoneChipField = "vwc" | "ph" | "ec" | "waterTemp";

function fmtBandTarget(
  band: NumberBand | null | undefined,
  unit: string,
  decimals: number,
  sep: string,
  prefix: string,
): string {
  if (!Array.isArray(band) || band.length < 2) return "";
  return `${prefix}: ${fmtNum(band[0], sep, decimals)}–${fmtNum(band[1], sep, decimals)}${unit}`;
}

function buildAirTempChip(
  live: LiveTentReading,
  tempBand: NumberBand | null | undefined,
  entityId: string | null | undefined,
  t: FieldGuideUiStrings,
  sep: string,
): LiveChipData | null {
  if (live.temp === null) return null;
  return {
    label: t.calc_air_temp.replace(" (°C)", ""),
    valStr: `${fmtNum(live.temp, sep, 1)} °C`,
    targetStr: fmtBandTarget(tempBand, " °C", 1, sep, t.live_target_prefix),
    cls: bandClass(live.temp, tempBand, 1.5),
    entityId,
  };
}

function buildRhChip(
  live: LiveTentReading,
  tgt: NonNullable<TentContext["targets"]>,
  entityId: string | null | undefined,
  t: FieldGuideUiStrings,
  sep: string,
  pct: string,
  checkHardMax: boolean,
): LiveChipData | null {
  if (live.rh === null) return null;
  const cls =
    checkHardMax && Number.isFinite(tgt.max_rh_pct) && live.rh > Number(tgt.max_rh_pct)
      ? "badge-danger"
      : bandClass(live.rh, tgt.rh_pct, 5);
  return {
    label: t.col_rh,
    valStr: `${fmtNum(live.rh, sep, 0)}${pct}`,
    targetStr: fmtBandTarget(tgt.rh_pct, pct, 0, sep, t.live_target_prefix),
    cls,
    entityId,
  };
}

function buildDpSpreadChip(
  live: LiveTentReading,
  minSp: number,
  entityId: string | null | undefined,
  t: FieldGuideUiStrings,
  sep: string,
  opts?: { warnMargin?: number; extraClass?: string },
): LiveChipData | null {
  if (live.dpSpread === null) return null;
  const cls =
    live.dpSpread >= minSp
      ? "badge-ok"
      : opts?.warnMargin !== undefined && live.dpSpread >= minSp - opts.warnMargin
        ? "badge-warn"
        : "badge-danger";
  return {
    label: t.calc_dp_spread,
    valStr: `${fmtNum(live.dpSpread, sep, 1)} °C`,
    cls,
    targetStr: `${t.live_target_prefix}: ≥ ${fmtNum(minSp, sep, 1)} °C`,
    entityId,
    extraClass: opts?.extraClass,
  };
}

function buildZoneChips(
  live: LiveTentReading,
  entZones: readonly NonNullable<TentEntities["zones"]>[number][],
  fields: readonly ZoneChipField[],
  t: FieldGuideUiStrings,
  sep: string,
  pct: string,
  extraClass?: string,
): LiveChipData[] {
  const chips: LiveChipData[] = [];
  live.zones.forEach((z, idx) => {
    const ez = entZones[idx];
    for (const field of fields) {
      if (field === "vwc" && z.vwc !== null) {
        chips.push({
          label: `${z.name} · VWC`,
          valStr: `${fmtNum(z.vwc, sep, 1)}${pct}`,
          cls: "badge-soft",
          targetStr: "",
          entityId: ez?.vwc,
          extraClass,
        });
      } else if (field === "ph" && z.ph !== null) {
        const phBand = substratePhBand(z.substrate);
        chips.push({
          label: `${z.name} · pH`,
          valStr: fmtNum(z.ph, sep, 2),
          cls: bandClass(z.ph, phBand, 0.3),
          targetStr: fmtBandTarget(phBand, "", 1, sep, t.live_target_prefix),
          entityId: ez?.ph,
          extraClass,
        });
      } else if (field === "ec" && z.ec !== null) {
        chips.push({
          label: `${z.name} · EC`,
          valStr: `${fmtNum(z.ec, sep, 2)} mS/cm`,
          cls: "badge-soft",
          targetStr: "",
          entityId: ez?.ec,
          extraClass,
        });
      } else if (field === "waterTemp" && z.waterTemp !== null) {
        // Root-zone water >22 °C lowers dissolved O₂ (Pythium risk); <18 °C slows nutrient uptake.
        chips.push({
          label: `${z.name} · H₂O`,
          valStr: `${fmtNum(z.waterTemp, sep, 1)} °C`,
          cls: bandClass(z.waterTemp, [18, 22], 2),
          targetStr: `${t.live_target_prefix}: 18–22 °C`,
          entityId: ez?.water_temp,
          extraClass,
        });
      }
    }
  });
  return chips;
}

function renderLiveStrip(opts: {
  wrapperClass: string;
  headClass: string;
  headLabel: TemplateResult;
  chips: readonly LiveChipData[];
  openDetailsLabel: string;
  onOpenEntity?: (entityId: string) => void;
  dataLiveSlot?: string;
}): TemplateResult | typeof nothing {
  if (!opts.chips.length) return nothing;
  return html`
    <div
      class="fg-live-strip ${opts.wrapperClass}"
      data-live-slot=${opts.dataLiveSlot ?? nothing}
    >
      <div class="fg-live-strip-head ${opts.headClass}">
        <ha-icon icon="mdi:pulse" aria-hidden="true"></ha-icon>
        ${opts.headLabel}
      </div>
      <div class="diag-live-chips">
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

export function dliLiveBadgeClass(val: number, band: NumberBand | null | undefined): string {
  if (!Array.isArray(band) || band.length < 2 || !Number.isFinite(val)) {
    return "badge-soft";
  }
  if (val > band[1] + 5) return "badge-danger";
  if (val > band[1]) return "badge-warn";
  if (val >= band[0]) return "badge-ok";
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
): TemplateResult | typeof nothing {
  if (!ctx || !live) return nothing;
  const tgt = ctx.targets || {};
  const ent = ctx.entities || {};
  const entZones = Array.isArray(ent.zones) ? ent.zones : [];
  const entJars = Array.isArray(ent.jars) ? ent.jars : [];
  const pct = pctSuffix(sep);
  const chips: LiveChipData[] = [];

  const dpChip = buildDpSpreadChip(live, tgt.dp_spread_c ?? 2.5, ent.dp_spread, t, sep, {
    warnMargin: 0.8,
    extraClass: "targets-extra-item",
  });
  if (dpChip) chips.push(dpChip);

  chips.push(
    ...buildZoneChips(
      live,
      entZones,
      ["vwc", "ph", "ec", "waterTemp"],
      t,
      sep,
      pct,
      "targets-extra-item",
    ),
  );

  if (ctx.phase === "drying" && live.dryingEq !== null) {
    chips.push({
      label: "60/60",
      valStr: live.dryingEq ? t.live_eq_ready : t.live_eq_pending,
      cls: live.dryingEq ? "badge-ok" : "badge-soft",
      targetStr: "",
      entityId: ent.drying_eq,
      okIcon: live.dryingEq ? "mdi:check-circle-outline" : undefined,
      extraClass: "targets-extra-item",
    });
  }
  live.jars.forEach((j, idx) => {
    const ej = entJars[idx];
    if (j.rh !== null) {
      const cls = j.rh >= j.burpThreshold ? "badge-danger" : bandClass(j.rh, [58, 62], 2);
      const note = j.rh >= j.burpThreshold ? t.live_burp_due : t.live_jar_ok;
      chips.push({
        label: j.name,
        valStr: `${fmtNum(j.rh, sep, 1)}${pct}`,
        cls,
        targetStr: note,
        entityId: ej?.rh,
        extraClass: "targets-extra-item",
      });
    }
  });

  return renderLiveStrip({
    wrapperClass: "targets-extra-live",
    headClass: "targets-extra-head",
    headLabel: html`<span class="targets-extra-tent">${ctx.name}:</span>`,
    chips,
    openDetailsLabel: t.live_open_details,
    onOpenEntity,
    dataLiveSlot: "targets-extra",
  });
}

export function renderDiagLiveTemplate(
  ctx: TentContext | null,
  live: LiveTentReading | null,
  symptomId: string,
  t: FieldGuideUiStrings,
  sep: string,
  onOpenEntity?: (entityId: string) => void,
): TemplateResult | typeof nothing {
  if (!ctx || !live) return nothing;
  const grp = SYMPTOM_LIVE_GROUPS[symptomId] || "light_heat";
  const tgt = ctx.targets || {};
  const ent = ctx.entities || {};
  const entZones = Array.isArray(ent.zones) ? ent.zones : [];
  const tempBand =
    live.isLightsOn === false && tgt.night_temp_c ? tgt.night_temp_c : tgt.day_temp_c;
  const targetPrefix = t.live_target_prefix;
  const pct = pctSuffix(sep);
  const chips: LiveChipData[] = [];
  const pushIf = (chip: LiveChipData | null): void => {
    if (chip) chips.push(chip);
  };

  if (grp === "light_heat") {
    pushIf(buildAirTempChip(live, tempBand, ent.temp, t, sep));
    if (live.vpd !== null) {
      chips.push({
        label: t.col_vpd,
        valStr: `${fmtNum(live.vpd, sep, 2)} kPa`,
        targetStr: fmtBandTarget(tgt.vpd_kpa, " kPa", 2, sep, targetPrefix),
        cls: bandClass(live.vpd, tgt.vpd_kpa, 0.2),
        entityId: ent.vpd,
      });
    }
    if (live.ppfd !== null) {
      chips.push({
        label: t.col_ppfd,
        valStr: `${Math.round(live.ppfd)} µmol`,
        targetStr: fmtBandTarget(tgt.ppfd, " µmol", 0, sep, targetPrefix),
        cls: bandClass(live.ppfd, tgt.ppfd, 100),
        entityId: ent.ppfd,
      });
    } else if (live.dli !== null) {
      chips.push({
        label: t.col_dli,
        valStr: `${fmtNum(live.dli, sep, 1)} mol/m²/d`,
        targetStr: fmtBandTarget(tgt.dli, " mol/m²/d", 0, sep, targetPrefix),
        cls: dliLiveBadgeClass(live.dli, tgt.dli),
        entityId: ent.dli,
      });
    }
  } else if (grp === "nutrients_vpd") {
    if (live.vpd !== null) {
      chips.push({
        label: t.col_vpd,
        valStr: `${fmtNum(live.vpd, sep, 2)} kPa`,
        targetStr: fmtBandTarget(tgt.vpd_kpa, " kPa", 2, sep, targetPrefix),
        cls: bandClass(live.vpd, tgt.vpd_kpa, 0.2),
        entityId: ent.vpd,
      });
    }
    chips.push(...buildZoneChips(live, entZones, ["ph", "ec"], t, sep, pct));
  } else if (grp === "mold") {
    pushIf(buildRhChip(live, tgt, ent.rh, t, sep, pct, true));
    pushIf(buildDpSpreadChip(live, tgt.dp_spread_c ?? 2.5, ent.dp_spread, t, sep));
    if (live.condRisk !== null) {
      chips.push({
        label: t.live_dew_mold,
        valStr: live.condRisk ? t.condensation_on : t.condensation_off,
        targetStr: "",
        cls: live.condRisk ? "badge-danger" : "badge-ok",
        entityId: ent.condensation_risk,
      });
    }
  } else if (grp === "roots") {
    chips.push(...buildZoneChips(live, entZones, ["vwc", "waterTemp"], t, sep, pct));
    if (!chips.length) {
      pushIf(buildAirTempChip(live, tempBand, ent.temp, t, sep));
    }
  } else if (grp === "pests") {
    pushIf(buildAirTempChip(live, tempBand, ent.temp, t, sep));
    pushIf(buildRhChip(live, tgt, ent.rh, t, sep, pct, false));
  }

  return renderLiveStrip({
    wrapperClass: "diag-live-strip",
    headClass: "diag-live-head",
    headLabel: html`<span>${t.live_diag_title.replace("{tent}", ctx.name)}</span>`,
    chips,
    openDetailsLabel: t.live_open_details,
    onOpenEntity,
  });
}
