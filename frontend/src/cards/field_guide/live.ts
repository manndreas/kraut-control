/**
 * HTML escaping, Home Assistant live-telemetry readers, and Lit live-chip
 * renderers for the KrautControl Field Guide card.
 */

import { html, nothing, type TemplateResult } from "lit";

import type {
  FieldGuideUiStrings,
  HomeAssistant,
  LiveTentReading,
  NumberBand,
  TentContext,
} from "../../types.ts";
import { SYMPTOM_LIVE_GROUPS } from "./fallbacks.ts";
import { bandClass, calcMetrics, fmtNum } from "./physics.ts";

export function esc(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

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

export function canCaptureAiSnapshotNow(
  ctx: TentContext | null,
  live: LiveTentReading | null,
): boolean {
  if (!ctx || (ctx.camera_count ?? 0) <= 0) return false;
  if (live) {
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
  // Fall back to hydration-time ctx.snapshot only when no entity ID is configured;
  // configured sensors that are unavailable/unknown return null honestly.
  const temp = e.temp
    ? readNumEntity(hass, e.temp)
    : Number.isFinite(snap.air_temp_c)
      ? Number(snap.air_temp_c)
      : null;
  const rh = e.rh
    ? readNumEntity(hass, e.rh)
    : Number.isFinite(snap.rh_pct)
      ? Number(snap.rh_pct)
      : null;
  const vpd = readNumEntity(hass, e.vpd);
  const dpSpread = readNumEntity(hass, e.dp_spread);
  const condRisk = readBoolEntity(hass, e.condensation_risk);
  const dli = readNumEntity(hass, e.dli);
  const ppfd = e.ppfd
    ? readNumEntity(hass, e.ppfd)
    : Number.isFinite(snap.ppfd)
      ? Number(snap.ppfd)
      : null;
  const dryingEq = readBoolEntity(hass, e.drying_eq);
  const roomTemp = e.room_temp
    ? readNumEntity(hass, e.room_temp)
    : Number.isFinite(snap.room_temp_c)
      ? Number(snap.room_temp_c)
      : null;
  const roomRh = e.room_rh
    ? readNumEntity(hass, e.room_rh)
    : Number.isFinite(snap.room_rh_pct)
      ? Number(snap.room_rh_pct)
      : null;
  const statusSt = e.status && hass?.states ? hass.states[e.status] : undefined;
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

function diagToneClass(badgeCls: string): string {
  if (badgeCls === "badge-ok") return "is-ok";
  if (badgeCls === "badge-warn") return "is-warn";
  if (badgeCls === "badge-danger") return "is-danger";
  return "is-soft";
}

function renderLiveChip(
  chip: LiveChipData,
  openDetailsLabel: string,
  onOpenEntity?: (entityId: string) => void,
): TemplateResult {
  const tone = diagToneClass(chip.cls);
  const indicator =
    tone === "is-danger"
      ? html`<ha-icon class="diag-live-status-icon" icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>`
      : tone === "is-warn"
        ? html`<ha-icon class="diag-live-status-icon" icon="mdi:alert-outline" aria-hidden="true"></ha-icon>`
        : tone === "is-ok" && chip.okIcon
          ? html`<ha-icon class="diag-live-status-icon" icon=${chip.okIcon} aria-hidden="true"></ha-icon>`
          : html`<span class="diag-live-dot" aria-hidden="true"></span>`;
  const entityId = chip.entityId || null;
  const extra = chip.extraClass ? ` ${chip.extraClass}` : "";
  if (entityId && onOpenEntity) {
    const tooltip = chip.targetStr ? `${chip.targetStr} · ${openDetailsLabel}` : openDetailsLabel;
    return html`
      <button
        type="button"
        class="diag-live-chip${extra} is-clickable ${tone}"
        data-entity-id=${entityId}
        data-tone=${tone}
        title=${tooltip}
        @click=${() => onOpenEntity(entityId)}
      >
        ${indicator}
        <span class="diag-live-label">${chip.label}</span>
        <span class="diag-live-val">${chip.valStr}</span>
        <ha-icon class="diag-live-ext" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
      </button>
    `;
  }
  return html`
    <span
      class="diag-live-chip${extra} ${tone}"
      data-tone=${tone}
      title=${chip.targetStr || nothing}
    >
      ${indicator}
      <span class="diag-live-label">${chip.label}</span>
      <span class="diag-live-val">${chip.valStr}</span>
    </span>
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
  const openDetailsLabel = t.live_open_details || (sep === "," ? "Details öffnen" : "Open details");
  const chips: LiveChipData[] = [];

  if (live.dpSpread !== null) {
    const minSp = tgt.dp_spread_c ?? 2.5;
    const cls =
      live.dpSpread >= minSp
        ? "badge-ok"
        : live.dpSpread >= minSp - 0.8
          ? "badge-warn"
          : "badge-danger";
    chips.push({
      label: t.calc_dp_spread,
      valStr: `${fmtNum(live.dpSpread, sep, 1)} °C`,
      cls,
      targetStr: `${t.live_target_prefix}: ≥ ${fmtNum(minSp, sep, 1)} °C`,
      entityId: ent.dp_spread,
      extraClass: "targets-extra-item",
    });
  }

  live.zones.forEach((z, idx) => {
    const ez = entZones[idx];
    if (z.vwc !== null) {
      chips.push({
        label: `${z.name} · VWC`,
        valStr: `${fmtNum(z.vwc, sep, 1)}%`,
        cls: "badge-soft",
        targetStr: "",
        entityId: ez?.vwc,
        extraClass: "targets-extra-item",
      });
    }
    if (z.ph !== null) {
      const phBand = substratePhBand(z.substrate);
      chips.push({
        label: `${z.name} · pH`,
        valStr: fmtNum(z.ph, sep, 2),
        cls: bandClass(z.ph, phBand, 0.3),
        targetStr: `${t.live_target_prefix}: ${fmtNum(phBand[0], sep, 1)}–${fmtNum(phBand[1], sep, 1)}`,
        entityId: ez?.ph,
        extraClass: "targets-extra-item",
      });
    }
    if (z.ec !== null) {
      chips.push({
        label: `${z.name} · EC`,
        valStr: `${fmtNum(z.ec, sep, 2)} mS/cm`,
        cls: "badge-soft",
        targetStr: "",
        entityId: ez?.ec,
        extraClass: "targets-extra-item",
      });
    }
    // Root-zone water >22 °C lowers dissolved O₂ (Pythium risk); <18 °C slows nutrient uptake.
    if (z.waterTemp !== null) {
      chips.push({
        label: `${z.name} · H₂O`,
        valStr: `${fmtNum(z.waterTemp, sep, 1)} °C`,
        cls: bandClass(z.waterTemp, [18, 22], 2),
        targetStr: `${t.live_target_prefix}: 18–22 °C`,
        entityId: ez?.water_temp,
        extraClass: "targets-extra-item",
      });
    }
  });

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
        valStr: `${fmtNum(j.rh, sep, 1)}%`,
        cls,
        targetStr: note,
        entityId: ej?.rh,
        extraClass: "targets-extra-item",
      });
    }
  });

  if (!chips.length) return nothing;
  return html`
    <div class="targets-extra-live" data-live-slot="targets-extra">
      <div class="targets-extra-head">
        <ha-icon icon="mdi:pulse" aria-hidden="true"></ha-icon>
        <span class="targets-extra-tent">${ctx.name}:</span>
      </div>
      <div class="diag-live-chips">
        ${chips.map((chip) => renderLiveChip(chip, openDetailsLabel, onOpenEntity))}
      </div>
    </div>
  `;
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
  const openDetailsLabel = t.live_open_details || (sep === "," ? "Details öffnen" : "Open details");
  const chips: LiveChipData[] = [];

  if (grp === "light_heat") {
    if (live.temp !== null) {
      chips.push({
        label: t.calc_air_temp.replace(" (°C)", ""),
        valStr: `${fmtNum(live.temp, sep, 1)} °C`,
        targetStr: fmtBandTarget(tempBand, " °C", 1, sep, targetPrefix),
        cls: bandClass(live.temp, tempBand, 1.5),
        entityId: ent.temp,
      });
    }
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
    live.zones.forEach((z, idx) => {
      const ez = entZones[idx];
      if (z.ph !== null) {
        const phBand = substratePhBand(z.substrate);
        chips.push({
          label: `${z.name} · pH`,
          valStr: fmtNum(z.ph, sep, 2),
          targetStr: fmtBandTarget(phBand, "", 1, sep, targetPrefix),
          cls: bandClass(z.ph, phBand, 0.3),
          entityId: ez?.ph,
        });
      }
      if (z.ec !== null) {
        chips.push({
          label: `${z.name} · EC`,
          valStr: `${fmtNum(z.ec, sep, 2)} mS/cm`,
          targetStr: "",
          cls: "badge-soft",
          entityId: ez?.ec,
        });
      }
    });
  } else if (grp === "mold") {
    if (live.rh !== null) {
      const cls =
        Number.isFinite(tgt.max_rh_pct) && live.rh > Number(tgt.max_rh_pct)
          ? "badge-danger"
          : bandClass(live.rh, tgt.rh_pct, 5);
      chips.push({
        label: t.col_rh,
        valStr: `${fmtNum(live.rh, sep, 0)}%`,
        targetStr: fmtBandTarget(tgt.rh_pct, "%", 0, sep, targetPrefix),
        cls,
        entityId: ent.rh,
      });
    }
    if (live.dpSpread !== null) {
      const minSp = tgt.dp_spread_c ?? 2.5;
      chips.push({
        label: t.calc_dp_spread,
        valStr: `${fmtNum(live.dpSpread, sep, 1)} °C`,
        targetStr: `${targetPrefix}: ≥ ${fmtNum(minSp, sep, 1)} °C`,
        cls: live.dpSpread >= minSp ? "badge-ok" : "badge-danger",
        entityId: ent.dp_spread,
      });
    }
    if (live.condRisk !== null) {
      chips.push({
        label: t.live_dew_mold || "Dew / Mold",
        valStr: live.condRisk ? t.condensation_on : t.condensation_off,
        targetStr: "",
        cls: live.condRisk ? "badge-danger" : "badge-ok",
        entityId: ent.condensation_risk,
      });
    }
  } else if (grp === "roots") {
    live.zones.forEach((z, idx) => {
      const ez = entZones[idx];
      if (z.vwc !== null) {
        chips.push({
          label: `${z.name} · VWC`,
          valStr: `${fmtNum(z.vwc, sep, 1)}%`,
          targetStr: "",
          cls: "badge-soft",
          entityId: ez?.vwc,
        });
      }
      if (z.waterTemp !== null) {
        chips.push({
          label: `${z.name} · H₂O`,
          valStr: `${fmtNum(z.waterTemp, sep, 1)} °C`,
          targetStr: `${targetPrefix}: 18–22 °C`,
          cls: bandClass(z.waterTemp, [18, 22], 2),
          entityId: ez?.water_temp,
        });
      }
    });
    if (!chips.length && live.temp !== null) {
      chips.push({
        label: t.calc_air_temp.replace(" (°C)", ""),
        valStr: `${fmtNum(live.temp, sep, 1)} °C`,
        targetStr: fmtBandTarget(tempBand, " °C", 1, sep, targetPrefix),
        cls: bandClass(live.temp, tempBand, 1.5),
        entityId: ent.temp,
      });
    }
  } else if (grp === "pests") {
    if (live.temp !== null) {
      chips.push({
        label: t.calc_air_temp.replace(" (°C)", ""),
        valStr: `${fmtNum(live.temp, sep, 1)} °C`,
        targetStr: fmtBandTarget(tempBand, " °C", 1, sep, targetPrefix),
        cls: bandClass(live.temp, tempBand, 1.5),
        entityId: ent.temp,
      });
    }
    if (live.rh !== null) {
      chips.push({
        label: t.col_rh,
        valStr: `${fmtNum(live.rh, sep, 0)}%`,
        targetStr: fmtBandTarget(tgt.rh_pct, "%", 0, sep, targetPrefix),
        cls: bandClass(live.rh, tgt.rh_pct, 5),
        entityId: ent.rh,
      });
    }
  }

  if (!chips.length) return nothing;
  return html`
    <div class="diag-live-strip">
      <div class="diag-live-head">
        <ha-icon icon="mdi:pulse" aria-hidden="true"></ha-icon>
        <span>${t.live_diag_title.replace("{tent}", ctx.name)}</span>
      </div>
      <div class="diag-live-chips">
        ${chips.map((chip) => renderLiveChip(chip, openDetailsLabel, onOpenEntity))}
      </div>
    </div>
  `;
}
