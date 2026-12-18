/**
 * Lit template renderer for the Field Guide Targets & Substrates tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import type {
  FieldGuideConfig,
  FieldGuideLocale,
  GeneticsMode,
  LiveEntryChartPoint,
  LiveTentReading,
  LiveZoneReading,
  PhaseChartMetric,
  PhaseReference,
  SubstrateReference,
  TentContext,
} from "../../types.ts";
import { renderPhaseProfileChartSvg, renderSubstrateVwcChartSvg } from "../charts.ts";
import { dliLiveBadgeClass, renderTargetsExtraLiveBar } from "../live.ts";
import { bandClass, fmtNum } from "../physics.ts";

export interface TargetsTabCallbacks {
  onSelectPhaseMetric: (metric: PhaseChartMetric) => void;
  onSelectGenetics: (genetics: GeneticsMode) => void;
}

export interface TargetsTabArgs {
  loc: FieldGuideLocale;
  lang: string;
  config: FieldGuideConfig;
  genetics: GeneticsMode;
  phaseMetric: PhaseChartMetric;
  phases: readonly PhaseReference[];
  substrates: readonly SubstrateReference[];
  activeCtx: TentContext | null;
  live: LiveTentReading | null;
  liveEntries: readonly LiveEntryChartPoint[];
  allLiveZones: readonly LiveZoneReading[];
  callbacks: TargetsTabCallbacks;
}

export function renderTargetsTab({
  loc,
  lang,
  config,
  genetics,
  phaseMetric,
  phases,
  substrates,
  activeCtx,
  live,
  liveEntries,
  allLiveZones,
  callbacks,
}: TargetsTabArgs): TemplateResult {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const activePhase = activeCtx?.phase || config.active_phase || null;
  const activeSub = config.active_substrate || null;
  const activeEntries = Array.isArray(config.active_entries) ? config.active_entries : null;
  const isMultiTent = Boolean(activeEntries && activeEntries.length >= 2);
  const deviatingEntries = activeEntries
    ? activeEntries.filter((e) => Array.isArray(e.deviations) && e.deviations.length > 0)
    : [];

  const isAuto = genetics === "autoflower";
  const autoHrs = Number(config.autoflower_hours_on) || 18;
  const autoOff = Math.max(0, Math.round((24 - autoHrs) * 10) / 10);
  const autoSchedule = `${fmtNum(autoHrs, sep)}/${fmtNum(autoOff, sep)}`;
  const autoBtnLabel = t.targets_genetics_auto.replace("{sched}", autoSchedule);

  const anyAkfCap = phases.some((p) => Boolean(p.akf_rh_cap_active));
  const actualPrefix = t.live_actual_prefix || "Live";

  const metricOptions: ReadonlyArray<{ key: PhaseChartMetric; label: string }> = [
    { key: "vpd", label: t.chart_metric_vpd || "Leaf VPD" },
    { key: "temp", label: t.chart_metric_temp || "Temp °C" },
    { key: "rh", label: t.chart_metric_rh || "RH %" },
    { key: "dli", label: t.chart_metric_dli || "DLI" },
  ];

  const phaseChartSvg = renderPhaseProfileChartSvg({
    phases,
    metric: phaseMetric,
    lang,
    sep,
    activePhase,
    activeEntries,
    live,
    liveEntries,
    t,
  });

  const substrateChartSvg = renderSubstrateVwcChartSvg({
    substrates,
    lang,
    sep,
    activeSub,
    activeEntries,
    liveZones: allLiveZones.length ? allLiveZones : live?.zones || [],
    t,
  });

  const tgt = activeCtx?.targets || {};
  // Strict === false so unknown/missing light state defaults to day targets.
  const activeTempBand =
    live?.isLightsOn === false && tgt.night_temp_c ? tgt.night_temp_c : tgt.day_temp_c;

  return html`
    <div class="section-block">
      ${
        deviatingEntries.length > 0
          ? html`
            <div class="deviations-box">
              <div class="panel-title" style="margin-bottom: 6px;">
                ${t.deviations_title}
              </div>
              ${deviatingEntries.map(
                (entry) => html`
                  <div class="deviation-group">
                    <div class="deviation-tent">${entry.name}</div>
                    <ul class="clean-list">
                      ${(entry.deviations || []).map((d) => {
                        const locDev = d.i18n?.[lang] || d.i18n?.en || {};
                        return html`
                          <li>
                            <strong>${locDev.label || ""}:</strong>
                            <code>${locDev.configured || ""}</code>
                            <span class="hint">
                              (${t.deviations_rec} ${locDev.recommended || ""} ·
                              ${locDev.source || ""})
                            </span>
                          </li>
                        `;
                      })}
                    </ul>
                  </div>
                `,
              )}
            </div>
          `
          : nothing
      }

      <div class="targets-bar">
        <div class="panel-title" style="margin-bottom: 0;">
          ${t.chart_phase_title || t.targets_phases}
        </div>
        <div class="preset-row" style="margin-bottom: 0;">
          ${metricOptions.map(
            (m) => html`
              <button
                type="button"
                class="mini-btn ${phaseMetric === m.key ? "active" : ""}"
                aria-pressed=${phaseMetric === m.key ? "true" : "false"}
                data-chart-metric=${m.key}
                @click=${() => callbacks.onSelectPhaseMetric(m.key)}
              >
                ${m.label}
              </button>
            `,
          )}
        </div>
      </div>
      <div data-chart-slot="phase-profile">${unsafeHTML(phaseChartSvg)}</div>

      <div class="targets-bar" style="margin-top: 14px;">
        <div class="panel-title">${t.targets_phases}</div>
        <div class="preset-row">
          <button
            type="button"
            class="mini-btn ${!isAuto ? "active" : ""}"
            aria-pressed=${!isAuto ? "true" : "false"}
            data-genetics="photoperiod"
            @click=${() => callbacks.onSelectGenetics("photoperiod")}
          >
            ${t.targets_genetics_photo}
          </button>
          <button
            type="button"
            class="mini-btn ${isAuto ? "active" : ""}"
            aria-pressed=${isAuto ? "true" : "false"}
            data-genetics="autoflower"
            @click=${() => callbacks.onSelectGenetics("autoflower")}
          >
            ${autoBtnLabel}
          </button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${t.col_phase}</th>
              <th>${t.col_light}</th>
              <th>${t.col_temp}</th>
              <th>${t.col_rh}</th>
              <th>${t.col_vpd}</th>
              <th>${t.col_dli}</th>
              <th>${t.col_ppfd}</th>
            </tr>
          </thead>
          <tbody>
            ${phases.map((p) => {
              const matchedTents = activeEntries
                ? activeEntries.filter((e) => e.phase === p.phase).map((e) => e.name)
                : [];
              const isAct = activeEntries ? matchedTents.length > 0 : p.phase === activePhase;
              const isSelectedTentPhase = Boolean(live && activeCtx && activeCtx.phase === p.phase);
              const badgeText =
                isMultiTent && matchedTents.length > 0
                  ? `${t.active_badge} · ${matchedTents.join(", ")}`
                  : t.active_badge;
              const name = p.names?.[lang] || p.names?.en || p.phase;
              const light =
                p.photoperiod_h === 0
                  ? "0/24"
                  : isAuto
                    ? autoSchedule
                    : `${fmtNum(p.photoperiod_h, sep)}/${fmtNum(24 - p.photoperiod_h, sep)}`;
              const temp = `${fmtNum(p.day_temp_c[0], sep)}–${fmtNum(p.day_temp_c[1], sep)}° / ${fmtNum(p.night_temp_c[0], sep)}–${fmtNum(p.night_temp_c[1], sep)}°`;
              const rh = `${fmtNum(p.target_rh_pct[0], sep)}–${fmtNum(p.target_rh_pct[1], sep)}%${p.akf_rh_cap_active ? "*" : ""}`;
              const vpd = p.leaf_vpd_kpa
                ? `${fmtNum(p.leaf_vpd_kpa[0], sep, 2)}–${fmtNum(p.leaf_vpd_kpa[1], sep, 2)}`
                : "—";
              const dli = p.dli_mol_m2_d
                ? `${fmtNum(p.dli_mol_m2_d[0], sep)}–${fmtNum(p.dli_mol_m2_d[1], sep)}`
                : "—";
              // Derive PPFD (µmol/m²/s) from DLI (mol/m²/d) for custom autoflower hours.
              const autoPpfdFallback: readonly [number, number] | null =
                isAuto && !p.ppfd_auto && p.dli_mol_m2_d && autoHrs > 0
                  ? [
                      Math.round((p.dli_mol_m2_d[0] * 1_000_000) / (autoHrs * 3600)),
                      Math.round((p.dli_mol_m2_d[1] * 1_000_000) / (autoHrs * 3600)),
                    ]
                  : null;
              const ppfdPair = isAuto
                ? p.ppfd_auto || autoPpfdFallback || p.ppfd_18h
                : p.ppfd_12h || p.ppfd_18h;
              const ppfd = ppfdPair ? `${ppfdPair[0]}–${ppfdPair[1]}` : "—";

              const liveTempChip =
                isSelectedTentPhase && live && live.temp !== null
                  ? html`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${bandClass(live.temp, activeTempBand ?? p.day_temp_c, 1.5)}"
                          title=${
                            activeTempBand
                              ? `${t.live_target_prefix}: ${fmtNum(activeTempBand[0], sep, 1)}–${fmtNum(activeTempBand[1], sep, 1)} °C`
                              : ""
                          }
                        >
                          ${actualPrefix}: ${fmtNum(live.temp, sep, 1)} °C
                        </span>
                      </div>
                    `
                  : nothing;

              // Hard RH ceiling (AKF/mold cap) forces danger immediately,
              // bypassing the ±5% warn tolerance band.
              const liveRhChip =
                isSelectedTentPhase && live && live.rh !== null
                  ? html`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${
                            Number.isFinite(tgt.max_rh_pct) && live.rh > Number(tgt.max_rh_pct)
                              ? "badge-danger"
                              : bandClass(live.rh, tgt.rh_pct ?? p.target_rh_pct, 5)
                          }"
                        >
                          ${actualPrefix}: ${fmtNum(live.rh, sep, 0)}%
                        </span>
                      </div>
                    `
                  : nothing;

              const liveVpdChip =
                isSelectedTentPhase && live && live.vpd !== null
                  ? html`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${bandClass(live.vpd, tgt.vpd_kpa ?? p.leaf_vpd_kpa, 0.2)}"
                        >
                          ${actualPrefix}: ${fmtNum(live.vpd, sep, 2)} kPa
                        </span>
                      </div>
                    `
                  : nothing;

              const liveDliChip =
                isSelectedTentPhase && live && live.dli !== null
                  ? html`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${dliLiveBadgeClass(live.dli, tgt.dli ?? p.dli_mol_m2_d)}"
                        >
                          ${actualPrefix}: ${fmtNum(live.dli, sep, 1)} mol/m²/d
                        </span>
                      </div>
                    `
                  : nothing;

              const livePpfdChip =
                isSelectedTentPhase && live && live.ppfd !== null
                  ? html`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${bandClass(live.ppfd, tgt.ppfd ?? ppfdPair, 100)}"
                        >
                          ${actualPrefix}: ${Math.round(live.ppfd)}
                        </span>
                      </div>
                    `
                  : nothing;

              return html`
                <tr class=${isAct ? "row-active" : ""}>
                  <td>
                    <strong>${name}</strong>
                    ${isAct ? html` <span class="badge badge-ok">${badgeText}</span>` : nothing}
                  </td>
                  <td><code>${light}</code></td>
                  <td>${temp}${liveTempChip}</td>
                  <td>${rh}${liveRhChip}</td>
                  <td>${vpd}${liveVpdChip}</td>
                  <td>${dli}${liveDliChip}</td>
                  <td>${ppfd}${livePpfdChip}</td>
                </tr>
              `;
            })}
          </tbody>
        </table>
      </div>
      ${renderTargetsExtraLiveBar(activeCtx, live, t, sep)}
      ${
        anyAkfCap
          ? html`<div class="hint" style="margin-top: 6px;">${t.targets_akf_note}</div>`
          : nothing
      }

      <div class="panel-title" style="margin-top: 16px;">${t.targets_substrates}</div>
      <div data-chart-slot="substrate-vwc">${unsafeHTML(substrateChartSvg)}</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${t.col_sub}</th>
              <th>${t.col_vwc}</th>
              <th>${t.col_pulse}</th>
              <th>${t.col_ph}</th>
              <th>${t.col_ec}</th>
            </tr>
          </thead>
          <tbody>
            ${substrates.map((s) => {
              const matchedTents = activeEntries
                ? activeEntries
                    .filter(
                      (e) => Array.isArray(e.substrates) && e.substrates.includes(s.substrate),
                    )
                    .map((e) => e.name)
                : [];
              const isAct = activeEntries ? matchedTents.length > 0 : s.substrate === activeSub;
              const badgeText =
                isMultiTent && matchedTents.length > 0
                  ? `${t.active_badge} · ${matchedTents.join(", ")}`
                  : t.active_badge;
              const name = s.names?.[lang] || s.names?.en || s.substrate;
              const sLoc = s.i18n?.[lang] || s.i18n?.en || {};
              const ecVeg = sLoc.ec_veg || "";
              const ecFlw = sLoc.ec_flower || "";
              const ec = ecVeg === ecFlw ? ecVeg : `${ecVeg} / ${ecFlw}`;
              return html`
                <tr class=${isAct ? "row-active" : ""}>
                  <td>
                    <strong>${name}</strong>
                    ${isAct ? html` <span class="badge badge-ok">${badgeText}</span>` : nothing}
                  </td>
                  <td>
                    ${fmtNum(s.veg_vwc_pct[0], sep)}–${fmtNum(s.veg_vwc_pct[1], sep)}% /
                    ${fmtNum(s.flower_vwc_pct[0], sep)}–${fmtNum(s.flower_vwc_pct[1], sep)}%
                  </td>
                  <td>${s.pulse_seconds}s / ${s.soak_minutes}m</td>
                  <td><code>${sLoc.ph_range || ""}</code></td>
                  <td><code>${ec}</code></td>
                </tr>
              `;
            })}
          </tbody>
        </table>
      </div>

      <div class="checklist-box">
        <div class="panel-title" style="margin-bottom: 4px;">
          ${t.drying_checklist_title}
        </div>
        <div class="hint" style="margin-bottom: 6px;">${t.drying_checklist_note}</div>
        <ul class="clean-list">
          ${t.drying_checklist_items.map((item) => html`<li>${item}</li>`)}
        </ul>
      </div>
    </div>
  `;
}
