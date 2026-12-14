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
} from "../types.ts";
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

export function readLiveTent(
  ctx: TentContext | null,
  hass: HomeAssistant | null | undefined,
): LiveTentReading | null {
  if (!ctx) return null;
  const e = ctx.entities || {};
  const snap = ctx.snapshot || {};
  const temp =
    readNumEntity(hass, e.temp) ??
    (Number.isFinite(snap.air_temp_c) ? Number(snap.air_temp_c) : null);
  const rh =
    readNumEntity(hass, e.rh) ??
    (Number.isFinite(snap.rh_pct) ? Number(snap.rh_pct) : null);
  const vpd = readNumEntity(hass, e.vpd);
  const dpSpread = readNumEntity(hass, e.dp_spread);
  const condRisk = readBoolEntity(hass, e.condensation_risk);
  const dli = readNumEntity(hass, e.dli);
  const ppfd =
    readNumEntity(hass, e.ppfd) ??
    (Number.isFinite(snap.ppfd) ? Number(snap.ppfd) : null);
  const dryingEq = readBoolEntity(hass, e.drying_eq);
  const roomTemp =
    readNumEntity(hass, e.room_temp) ??
    (Number.isFinite(snap.room_temp_c) ? Number(snap.room_temp_c) : null);
  const roomRh =
    readNumEntity(hass, e.room_rh) ??
    (Number.isFinite(snap.room_rh_pct) ? Number(snap.room_rh_pct) : null);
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
  const leafOffset = Number.isFinite(snap.leaf_offset_c)
    ? Number(snap.leaf_offset_c)
    : cfgLeafOffset;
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
}

function renderLiveChip(chip: LiveChipData): TemplateResult {
  return html`
    <div class="live-chip">
      <div class="live-chip-head">
        <span>${chip.label}</span>
        <span class="badge ${chip.cls}">${chip.valStr}</span>
      </div>
      ${chip.targetStr ? html`<div class="hint">${chip.targetStr}</div>` : nothing}
    </div>
  `;
}

function dliLiveBadgeClass(
  val: number,
  band: NumberBand | null | undefined,
): string {
  if (!Array.isArray(band) || band.length < 2 || !Number.isFinite(val)) {
    return "badge-soft";
  }
  if (val > band[1] + 5) return "badge-danger";
  if (val > band[1]) return "badge-warn";
  if (val >= band[0]) return "badge-ok";
  // DLI accumulates over the light period; values below end-of-day target are normal progress.
  return "badge-soft";
}

export function renderTargetsLiveTemplate(
  ctx: TentContext | null,
  live: LiveTentReading | null,
  t: FieldGuideUiStrings,
  sep: string,
): TemplateResult | typeof nothing {
  if (!ctx || !live) return nothing;
  const tgt = ctx.targets || {};
  const tempBand =
    live.isLightsOn === false && tgt.night_temp_c
      ? tgt.night_temp_c
      : tgt.day_temp_c;
  const chips: LiveChipData[] = [];
  if (live.temp !== null) {
    const tStr = tempBand
      ? `${t.live_target_prefix}: ${fmtNum(tempBand[0], sep, 1)}–${fmtNum(tempBand[1], sep, 1)} °C`
      : "";
    chips.push({
      label: t.calc_air_temp.replace(" (°C)", ""),
      valStr: `${fmtNum(live.temp, sep, 1)} °C`,
      targetStr: tStr,
      cls: bandClass(live.temp, tempBand, 1.5),
    });
  }
  if (live.rh !== null) {
    const band = tgt.rh_pct;
    const cls =
      Number.isFinite(tgt.max_rh_pct) && live.rh > Number(tgt.max_rh_pct)
        ? "badge-danger"
        : bandClass(live.rh, band, 5);
    const tStr = band
      ? `${t.live_target_prefix}: ${fmtNum(band[0], sep, 0)}–${fmtNum(band[1], sep, 0)}%`
      : "";
    chips.push({
      label: t.col_rh,
      valStr: `${fmtNum(live.rh, sep, 0)}%`,
      targetStr: tStr,
      cls,
    });
  }
  if (live.vpd !== null) {
    const band = tgt.vpd_kpa;
    const tStr = band
      ? `${t.live_target_prefix}: ${fmtNum(band[0], sep, 2)}–${fmtNum(band[1], sep, 2)} kPa`
      : "";
    chips.push({
      label: t.col_vpd,
      valStr: `${fmtNum(live.vpd, sep, 2)} kPa`,
      targetStr: tStr,
      cls: bandClass(live.vpd, band, 0.2),
    });
  }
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
      targetStr: `${t.live_target_prefix}: ≥ ${fmtNum(minSp, sep, 1)} °C`,
      cls,
    });
  }
  if (live.dli !== null) {
    const band = tgt.dli;
    const tStr = band
      ? `${t.live_target_prefix}: ${fmtNum(band[0], sep, 0)}–${fmtNum(band[1], sep, 0)}`
      : "";
    chips.push({
      label: t.col_dli,
      valStr: `${fmtNum(live.dli, sep, 1)} mol/m²/d`,
      targetStr: tStr,
      cls: dliLiveBadgeClass(live.dli, band),
    });
  }
  if (live.ppfd !== null) {
    const band = tgt.ppfd;
    const tStr = band ? `${t.live_target_prefix}: ${band[0]}–${band[1]}` : "";
    chips.push({
      label: t.col_ppfd,
      valStr: `${Math.round(live.ppfd)} µmol`,
      targetStr: tStr,
      cls: bandClass(live.ppfd, band, 100),
    });
  }

  const subChips: LiveChipData[] = [];
  for (const z of live.zones) {
    if (z.vwc !== null) {
      subChips.push({
        label: `${z.name} · VWC`,
        valStr: `${fmtNum(z.vwc, sep, 1)}%`,
        targetStr: "",
        cls: "badge-soft",
      });
    }
    if (z.ph !== null) {
      const phBand: NumberBand =
        z.substrate === "coco_rockwool" ? [5.6, 6.2] : [6.0, 6.8];
      subChips.push({
        label: `${z.name} · pH`,
        valStr: fmtNum(z.ph, sep, 2),
        targetStr: `${t.live_target_prefix}: ${fmtNum(phBand[0], sep, 1)}–${fmtNum(phBand[1], sep, 1)}`,
        cls: bandClass(z.ph, phBand, 0.3),
      });
    }
    if (z.ec !== null) {
      subChips.push({
        label: `${z.name} · EC`,
        valStr: `${fmtNum(z.ec, sep, 2)} mS/cm`,
        targetStr: "",
        cls: "badge-soft",
      });
    }
    if (z.waterTemp !== null) {
      subChips.push({
        label: `${z.name} · H₂O`,
        valStr: `${fmtNum(z.waterTemp, sep, 1)} °C`,
        targetStr: `${t.live_target_prefix}: 18–22 °C`,
        cls: bandClass(z.waterTemp, [18, 22], 2),
      });
    }
  }

  const postChips: LiveChipData[] = [];
  if (ctx.phase === "drying" && live.dryingEq !== null) {
    postChips.push({
      label: "60/60",
      valStr: live.dryingEq ? t.live_eq_ready : t.live_eq_pending,
      targetStr: "",
      cls: live.dryingEq ? "badge-ok" : "badge-soft",
    });
  }
  for (const j of live.jars) {
    if (j.rh !== null) {
      const cls =
        j.rh >= j.burpThreshold
          ? "badge-danger"
          : bandClass(j.rh, [58, 62], 2);
      const note = j.rh >= j.burpThreshold ? t.live_burp_due : t.live_jar_ok;
      postChips.push({
        label: j.name,
        valStr: `${fmtNum(j.rh, sep, 1)}%`,
        targetStr: note,
        cls,
      });
    }
  }

  if (!chips.length && !subChips.length && !postChips.length) return nothing;
  return html`
    <div class="live-box">
      <div class="panel-title" style="margin-bottom: 8px;">
        ⚡ ${t.live_now_title.replace("{tent}", ctx.name)}
      </div>
      ${chips.length
        ? html`<div class="live-grid">${chips.map(renderLiveChip)}</div>`
        : nothing}
      ${subChips.length
        ? html`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${t.live_substrate_title}
            </div>
            <div class="live-grid">${subChips.map(renderLiveChip)}</div>
          `
        : nothing}
      ${postChips.length
        ? html`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${t.live_postharvest_title}
            </div>
            <div class="live-grid">${postChips.map(renderLiveChip)}</div>
          `
        : nothing}
    </div>
  `;
}

export function renderDiagLiveTemplate(
  ctx: TentContext | null,
  live: LiveTentReading | null,
  symptomId: string,
  t: FieldGuideUiStrings,
  sep: string,
): TemplateResult | typeof nothing {
  if (!ctx || !live) return nothing;
  const grp = SYMPTOM_LIVE_GROUPS[symptomId] || "light_heat";
  const tgt = ctx.targets || {};
  const tempBand =
    live.isLightsOn === false && tgt.night_temp_c
      ? tgt.night_temp_c
      : tgt.day_temp_c;
  const chips: LiveChipData[] = [];

  if (grp === "light_heat") {
    if (live.temp !== null) {
      chips.push({
        label: t.calc_air_temp.replace(" (°C)", ""),
        valStr: `${fmtNum(live.temp, sep, 1)} °C`,
        targetStr: "",
        cls: bandClass(live.temp, tempBand, 1.5),
      });
    }
    if (live.vpd !== null) {
      chips.push({
        label: t.col_vpd,
        valStr: `${fmtNum(live.vpd, sep, 2)} kPa`,
        targetStr: "",
        cls: bandClass(live.vpd, tgt.vpd_kpa, 0.2),
      });
    }
    if (live.ppfd !== null) {
      chips.push({
        label: t.col_ppfd,
        valStr: `${Math.round(live.ppfd)} µmol`,
        targetStr: "",
        cls: bandClass(live.ppfd, tgt.ppfd, 100),
      });
    } else if (live.dli !== null) {
      chips.push({
        label: t.col_dli,
        valStr: `${fmtNum(live.dli, sep, 1)} mol/m²/d`,
        targetStr: "",
        cls: bandClass(live.dli, tgt.dli, 5),
      });
    }
  } else if (grp === "nutrients_vpd") {
    if (live.vpd !== null) {
      chips.push({
        label: t.col_vpd,
        valStr: `${fmtNum(live.vpd, sep, 2)} kPa`,
        targetStr: "",
        cls: bandClass(live.vpd, tgt.vpd_kpa, 0.2),
      });
    }
    for (const z of live.zones) {
      if (z.ph !== null) {
        const phBand: NumberBand =
          z.substrate === "coco_rockwool" ? [5.6, 6.2] : [6.0, 6.8];
        chips.push({
          label: `${z.name} · pH`,
          valStr: fmtNum(z.ph, sep, 2),
          targetStr: "",
          cls: bandClass(z.ph, phBand, 0.3),
        });
      }
      if (z.ec !== null) {
        chips.push({
          label: `${z.name} · EC`,
          valStr: `${fmtNum(z.ec, sep, 2)} mS/cm`,
          targetStr: "",
          cls: "badge-soft",
        });
      }
    }
  } else if (grp === "mold") {
    if (live.rh !== null) {
      const cls =
        Number.isFinite(tgt.max_rh_pct) && live.rh > Number(tgt.max_rh_pct)
          ? "badge-danger"
          : bandClass(live.rh, tgt.rh_pct, 5);
      chips.push({
        label: t.col_rh,
        valStr: `${fmtNum(live.rh, sep, 0)}%`,
        targetStr: "",
        cls,
      });
    }
    if (live.dpSpread !== null) {
      const minSp = tgt.dp_spread_c ?? 2.5;
      chips.push({
        label: t.calc_dp_spread,
        valStr: `${fmtNum(live.dpSpread, sep, 1)} °C`,
        targetStr: "",
        cls: live.dpSpread >= minSp ? "badge-ok" : "badge-danger",
      });
    }
    if (live.condRisk !== null) {
      chips.push({
        label: "Dew / Mold",
        valStr: live.condRisk ? t.condensation_on : t.condensation_off,
        targetStr: "",
        cls: live.condRisk ? "badge-danger" : "badge-ok",
      });
    }
  } else if (grp === "roots") {
    for (const z of live.zones) {
      if (z.vwc !== null) {
        chips.push({
          label: `${z.name} · VWC`,
          valStr: `${fmtNum(z.vwc, sep, 1)}%`,
          targetStr: "",
          cls: "badge-soft",
        });
      }
      if (z.waterTemp !== null) {
        chips.push({
          label: `${z.name} · H₂O`,
          valStr: `${fmtNum(z.waterTemp, sep, 1)} °C`,
          targetStr: "",
          cls: bandClass(z.waterTemp, [18, 22], 2),
        });
      }
    }
    if (!chips.length && live.temp !== null) {
      chips.push({
        label: t.calc_air_temp.replace(" (°C)", ""),
        valStr: `${fmtNum(live.temp, sep, 1)} °C`,
        targetStr: "",
        cls: bandClass(live.temp, tempBand, 1.5),
      });
    }
  } else if (grp === "pests") {
    if (live.temp !== null) {
      chips.push({
        label: t.calc_air_temp.replace(" (°C)", ""),
        valStr: `${fmtNum(live.temp, sep, 1)} °C`,
        targetStr: "",
        cls: bandClass(live.temp, tempBand, 1.5),
      });
    }
    if (live.rh !== null) {
      chips.push({
        label: t.col_rh,
        valStr: `${fmtNum(live.rh, sep, 0)}%`,
        targetStr: "",
        cls: bandClass(live.rh, tgt.rh_pct, 5),
      });
    }
  }

  if (!chips.length) return nothing;
  return html`
    <div class="live-diag-box">
      <div class="hint" style="font-weight: 600; margin-bottom: 6px;">
        ⚡ ${t.live_diag_title.replace("{tent}", ctx.name)}
      </div>
      <div class="live-grid">${chips.map(renderLiveChip)}</div>
    </div>
  `;
}
