/**
 * Lit template renderer for the Field Guide Targets & Substrates tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

export { TARGETS_TAB_STYLES as TAB_STYLES } from "./styles_targets.ts";

import { isGermanLang } from "../../../shared/format.ts";
import type {
  ActiveEntrySummary,
  FieldGuideConfig,
  NumberBand,
  PhaseReference,
  SubstrateReference,
  TentContext,
} from "../../../types.ts";
import { renderPhaseProfileChartSvg, renderSubstrateVwcChartSvg } from "../charts_targets.ts";
import { dliLiveBadgeClass, renderTargetsExtraLiveBar } from "../live.ts";
import { bandClass, fmtNum, pctSuffix } from "../physics.ts";
import { renderLiveChip } from "../primitives.ts";
import type {
  FieldGuideLocale,
  GeneticsMode,
  LiveEntryChartPoint,
  LiveTentReading,
  LiveZoneReading,
  PhaseChartMetric,
} from "../types.ts";

const AKF_MAX_RH_PCT = 68;

export interface TargetsTabCallbacks {
  onSelectPhaseMetric: (metric: PhaseChartMetric) => void;
  onSelectGenetics: (genetics: GeneticsMode) => void;
  onOpenEntity?: (entityId: string) => void;
  onToggleChecklist?: (open: boolean) => void;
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
  allLiveZones?: readonly LiveZoneReading[];
  checklistOpen?: boolean;
  callbacks: TargetsTabCallbacks;
}

function _renderInlineLiveChip(args: {
  badgeCls: string;
  text: string;
  title?: string;
  entityId?: string | null;
  openDetailsLabel: string;
  onOpenEntity?: (entityId: string) => void;
}): TemplateResult {
  return html`
    <div class="target-live-row">
      ${renderLiveChip({
        value: args.text,
        badgeCls: args.badgeCls,
        title: args.title,
        entityId: args.entityId,
        openDetailsLabel: args.openDetailsLabel,
        onOpenEntity: args.onOpenEntity,
        compact: true,
        className: "targets-live-chip live-inline",
      })}
    </div>
  `;
}

function _matchesTentEntry(entry: ActiveEntrySummary, activeCtx: TentContext | null): boolean {
  if (!activeCtx) return false;
  if (activeCtx.entry_id && entry.entry_id) {
    return entry.entry_id === activeCtx.entry_id;
  }
  const targetName = String(activeCtx.name || "")
    .trim()
    .toLowerCase();
  if (!targetName) return false;
  return (
    String(entry.name || "")
      .trim()
      .toLowerCase() === targetName
  );
}

function _resolveTentPhases(
  phases: readonly PhaseReference[],
  activeCtx: TentContext | null,
  autoHrs: number,
): readonly PhaseReference[] {
  const hasAkfOverride =
    activeCtx !== null &&
    (activeCtx.carbon_filter_installed !== undefined ||
      activeCtx.propagation_dome_used !== undefined);
  const akfCapEnabled =
    (activeCtx?.carbon_filter_installed ?? true) && !activeCtx?.propagation_dome_used;

  return phases.map((p) => {
    let next = p;
    if (hasAkfOverride) {
      const rawRh = p.unclipped_rh_pct ?? p.target_rh_pct;
      const exceedsAkf = rawRh[1] > AKF_MAX_RH_PCT || p.hard_max_rh_pct > AKF_MAX_RH_PCT;
      const akfCapActive = akfCapEnabled && exceedsAkf;
      const targetRh: NumberBand = akfCapActive
        ? [Math.min(rawRh[0], AKF_MAX_RH_PCT), Math.min(rawRh[1], AKF_MAX_RH_PCT)]
        : [rawRh[0], rawRh[1]];
      const hardMaxRh = akfCapActive ? AKF_MAX_RH_PCT : Math.max(p.hard_max_rh_pct, rawRh[1]);
      next = {
        ...next,
        target_rh_pct: targetRh,
        akf_rh_cap_active: akfCapActive,
        hard_max_rh_pct: hardMaxRh,
      };
    }
    if (next.photoperiod_h > 0 && next.dli_mol_m2_d && autoHrs > 0) {
      if (next.autoflower_h !== autoHrs || !next.ppfd_auto) {
        next = {
          ...next,
          autoflower_h: autoHrs,
          ppfd_auto: [
            Math.round((next.dli_mol_m2_d[0] * 1_000_000) / (autoHrs * 3600)),
            Math.round((next.dli_mol_m2_d[1] * 1_000_000) / (autoHrs * 3600)),
          ],
        };
      }
    }
    return next;
  });
}

function _splitChecklistItem(item: string): { lead: string; rest: string } {
  const idx = item.indexOf(":");
  if (idx > 0 && idx < 40) {
    return {
      lead: item.slice(0, idx + 1),
      rest: item.slice(idx + 1).trim(),
    };
  }
  return { lead: "", rest: item };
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
  checklistOpen,
  callbacks,
}: TargetsTabArgs): TemplateResult {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const pct = pctSuffix(sep);
  const activePhase = activeCtx?.phase || config.active_phase || null;
  const activeSub = activeCtx?.substrates?.[0] || config.active_substrate || null;
  const activeEntries = Array.isArray(config.active_entries) ? config.active_entries : null;
  const isMultiTent = Boolean(activeEntries && activeEntries.length >= 2);
  const scopedEntries =
    activeEntries && activeCtx && activeEntries.some((e) => _matchesTentEntry(e, activeCtx))
      ? activeEntries.filter((e) => _matchesTentEntry(e, activeCtx))
      : activeEntries;
  const deviatingEntries = scopedEntries
    ? scopedEntries.filter((e) => Array.isArray(e.deviations) && e.deviations.length > 0)
    : [];

  const isAuto = genetics === "autoflower";
  const autoHrs =
    (typeof activeCtx?.autoflower_hours_on === "number" &&
    Number.isFinite(activeCtx.autoflower_hours_on) &&
    activeCtx.autoflower_hours_on > 0
      ? activeCtx.autoflower_hours_on
      : Number(config.autoflower_hours_on)) || 18;
  const autoOff = Math.max(0, Math.round((24 - autoHrs) * 10) / 10);
  const autoSchedule = `${fmtNum(autoHrs, sep)}/${fmtNum(autoOff, sep)}`;
  const autoBtnLabel = t.targets_genetics_auto.replace("{sched}", autoSchedule);
  const effectivePhases = _resolveTentPhases(phases, activeCtx, autoHrs);

  const anyAkfCap = effectivePhases.some((p) => Boolean(p.akf_rh_cap_active));
  const actualPrefix = t.live_actual_prefix;
  const openDetailsLabel = t.live_open_details;
  const nightShort = t.chart_night_short;
  const vegShort = t.targets_veg_short;
  const flowerShort = t.targets_flower_short;

  const metricOptions: ReadonlyArray<{ key: PhaseChartMetric; label: string }> = [
    { key: "vpd", label: t.chart_metric_vpd },
    { key: "temp", label: t.chart_metric_temp },
    { key: "rh", label: t.chart_metric_rh },
    { key: "dli", label: t.chart_metric_dli },
  ];

  const phaseChartSvg = renderPhaseProfileChartSvg({
    phases: effectivePhases,
    metric: phaseMetric,
    lang,
    sep,
    activePhase,
    activeEntries,
    live,
    liveEntries,
    t,
  });

  const focusedLiveZones = live ? live.zones : allLiveZones || [];
  const substrateChartSvg = renderSubstrateVwcChartSvg({
    substrates,
    lang,
    sep,
    activeSub,
    activeEntries: scopedEntries,
    liveZones: focusedLiveZones,
    t,
  });

  const tgt = activeCtx?.targets || {};
  const ent = activeCtx?.entities || {};
  // Strict === false so unknown/missing light state defaults to day targets.
  const activeTempBand =
    live?.isLightsOn === false && tgt.night_temp_c ? tgt.night_temp_c : tgt.day_temp_c;
  const isDryingOrCuring = activePhase === "drying" || activePhase === "curing";
  const effectiveChecklistOpen = checklistOpen ?? isDryingOrCuring;

  return html`
    <div class="section-block targets-workspace">
      ${
        deviatingEntries.length > 0
          ? html`
            <div class="deviations-box" role="note">
              <div class="targets-dev-head">
                <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
                <span>${t.deviations_title}</span>
              </div>
              ${deviatingEntries.map(
                (entry) => html`
                  <div class="deviation-group">
                    <div class="deviation-tent">${entry.name}</div>
                    <ul class="targets-dev-list">
                      ${(entry.deviations || []).map((d) => {
                        const locDev = d.i18n?.[lang] || d.i18n?.en || {};
                        return html`
                          <li class="targets-dev-item">
                            <span class="targets-dev-main">
                              <span class="targets-dev-label">${locDev.label || ""}</span>
                              <span class="targets-dev-val">${locDev.configured || ""}</span>
                            </span>
                            <span class="targets-dev-meta">
                              ${t.deviations_rec} ${locDev.recommended || ""} ·
                              ${locDev.source || ""}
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
        <div class="targets-sec-head">
          <ha-icon icon="mdi:chart-timeline-variant" aria-hidden="true"></ha-icon>
          <span>${t.chart_phase_title}</span>
        </div>
        <div class="kc-segmented targets-metric-seg" role="group" aria-label=${t.chart_phase_title}>
          ${metricOptions.map(
            (m) => html`
              <button
                type="button"
                class="kc-seg-btn ${phaseMetric === m.key ? "is-active" : ""}"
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

      <div class="targets-section">
        <div class="targets-bar">
          <div class="targets-sec-head">
            <ha-icon icon="mdi:target" aria-hidden="true"></ha-icon>
            <span>${t.targets_phases}</span>
          </div>
          <div class="kc-segmented targets-genetics-seg" role="group" aria-label=${t.targets_phases}>
            <button
              type="button"
              class="kc-seg-btn ${!isAuto ? "is-active" : ""}"
              aria-pressed=${!isAuto ? "true" : "false"}
              data-genetics="photoperiod"
              @click=${() => callbacks.onSelectGenetics("photoperiod")}
            >
              ${t.targets_genetics_photo}
            </button>
            <button
              type="button"
              class="kc-seg-btn ${isAuto ? "is-active" : ""}"
              aria-pressed=${isAuto ? "true" : "false"}
              data-genetics="autoflower"
              @click=${() => callbacks.onSelectGenetics("autoflower")}
            >
              ${autoBtnLabel}
            </button>
          </div>
        </div>

        <div class="table-wrap targets-table-wrap">
          <table class="targets-table targets-phase-table">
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
              ${effectivePhases.map((p) => {
                const matchedTents = activeEntries
                  ? activeEntries.filter((e) => e.phase === p.phase).map((e) => e.name)
                  : [];
                const isAct = activeEntries ? matchedTents.length > 0 : p.phase === activePhase;
                const isSelectedTentPhase = Boolean(
                  live && activeCtx && activeCtx.phase === p.phase,
                );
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
                const dayTemp = `${fmtNum(p.day_temp_c[0], sep)}–${fmtNum(p.day_temp_c[1], sep)} °C`;
                const nightTemp = `${fmtNum(p.night_temp_c[0], sep)}–${fmtNum(p.night_temp_c[1], sep)} °C`;
                const sameDayNight =
                  p.day_temp_c[0] === p.night_temp_c[0] && p.day_temp_c[1] === p.night_temp_c[1];
                const rh = `${fmtNum(p.target_rh_pct[0], sep)}–${fmtNum(p.target_rh_pct[1], sep)}${pct}${p.akf_rh_cap_active ? "*" : ""}`;
                const vpd = p.leaf_vpd_kpa
                  ? `${fmtNum(p.leaf_vpd_kpa[0], sep, 2)}–${fmtNum(p.leaf_vpd_kpa[1], sep, 2)}`
                  : "—";
                const dli = p.dli_mol_m2_d
                  ? `${fmtNum(p.dli_mol_m2_d[0], sep)}–${fmtNum(p.dli_mol_m2_d[1], sep)}`
                  : "—";
                // Derive PPFD (µmol/m²/s) from DLI (mol/m²/d) whenever custom autoflower hours
                // differ from the precomputed phase reference (e.g. offline FALLBACK_PHASES at 18h).
                const autoPpfdComputed: readonly [number, number] | null =
                  isAuto &&
                  (!p.ppfd_auto || (p.autoflower_h !== undefined && p.autoflower_h !== autoHrs)) &&
                  p.dli_mol_m2_d &&
                  autoHrs > 0
                    ? [
                        Math.round((p.dli_mol_m2_d[0] * 1_000_000) / (autoHrs * 3600)),
                        Math.round((p.dli_mol_m2_d[1] * 1_000_000) / (autoHrs * 3600)),
                      ]
                    : null;
                const ppfdPair = isAuto
                  ? autoPpfdComputed || p.ppfd_auto || p.ppfd_18h
                  : p.ppfd_12h || p.ppfd_18h;
                const ppfd = ppfdPair ? `${ppfdPair[0]}–${ppfdPair[1]}` : "—";

                // Distinguish explicit null (axis disabled in Manual mode) from omitted keys so
                // live badges stay neutral instead of flagging disabled axes against phase defaults.
                const resolvedTempBand = "day_temp_c" in tgt ? activeTempBand : p.day_temp_c;
                const resolvedRhBand = "rh_pct" in tgt ? tgt.rh_pct : p.target_rh_pct;
                const resolvedVpdBand = "vpd_kpa" in tgt ? tgt.vpd_kpa : p.leaf_vpd_kpa;

                const liveTempChip =
                  isSelectedTentPhase && live && live.temp !== null
                    ? _renderInlineLiveChip({
                        badgeCls: bandClass(live.temp, resolvedTempBand, 1.5),
                        text: `${actualPrefix}: ${fmtNum(live.temp, sep, 1)} °C`,
                        title: resolvedTempBand
                          ? `${t.live_target_prefix}: ${fmtNum(resolvedTempBand[0], sep, 1)}–${fmtNum(resolvedTempBand[1], sep, 1)} °C`
                          : "",
                        entityId: ent.temp,
                        openDetailsLabel,
                        onOpenEntity: callbacks.onOpenEntity,
                      })
                    : nothing;

                // Hard RH ceiling (AKF/mold cap) forces danger immediately,
                // bypassing the ±5% warn tolerance band.
                const liveRhChip =
                  isSelectedTentPhase && live && live.rh !== null
                    ? _renderInlineLiveChip({
                        badgeCls:
                          Number.isFinite(tgt.max_rh_pct) && live.rh > Number(tgt.max_rh_pct)
                            ? "badge-danger"
                            : bandClass(live.rh, resolvedRhBand, 5),
                        text: `${actualPrefix}: ${fmtNum(live.rh, sep, 0)}${pct}`,
                        entityId: ent.rh,
                        openDetailsLabel,
                        onOpenEntity: callbacks.onOpenEntity,
                      })
                    : nothing;

                const liveVpdChip =
                  isSelectedTentPhase && live && live.vpd !== null
                    ? _renderInlineLiveChip({
                        badgeCls: bandClass(live.vpd, resolvedVpdBand, 0.2),
                        text: `${actualPrefix}: ${fmtNum(live.vpd, sep, 2)} kPa`,
                        entityId: ent.vpd,
                        openDetailsLabel,
                        onOpenEntity: callbacks.onOpenEntity,
                      })
                    : nothing;

                const liveDliChip =
                  isSelectedTentPhase && live && live.dli !== null
                    ? _renderInlineLiveChip({
                        badgeCls: dliLiveBadgeClass(live.dli, tgt.dli ?? p.dli_mol_m2_d),
                        text: `${actualPrefix}: ${fmtNum(live.dli, sep, 1)} mol/m²/d`,
                        entityId: ent.dli,
                        openDetailsLabel,
                        onOpenEntity: callbacks.onOpenEntity,
                      })
                    : nothing;

                const livePpfdChip =
                  isSelectedTentPhase && live && live.ppfd !== null
                    ? _renderInlineLiveChip({
                        badgeCls: bandClass(live.ppfd, tgt.ppfd ?? ppfdPair, 100),
                        text: `${actualPrefix}: ${Math.round(live.ppfd)}`,
                        entityId: ent.ppfd,
                        openDetailsLabel,
                        onOpenEntity: callbacks.onOpenEntity,
                      })
                    : nothing;

                return html`
                  <tr class=${isAct ? "row-active" : ""}>
                    <td class="targets-cell-name">
                      <div class="targets-name-stack">
                        <strong class="targets-name">${name}</strong>
                        ${
                          isAct
                            ? html`<span class="kc-chip is-compact targets-active-pill">${badgeText}</span>`
                            : nothing
                        }
                      </div>
                    </td>
                    <td class="targets-cell-light" data-label=${t.col_light}>
                      <span class="targets-light-pill">${light}</span>
                    </td>
                    <td class="targets-cell-metric" data-label=${t.col_temp}>
                      <div class="targets-dual-val">
                        <span class="targets-val-primary">${dayTemp}</span>
                        ${
                          sameDayNight
                            ? nothing
                            : html`
                                <span class="targets-dual-sep" aria-hidden="true">/</span>
                                <span class="targets-val-sub">
                                  <span class="targets-val-tag targets-mobile-hide-tag">${nightShort} </span>${nightTemp}
                                </span>
                              `
                        }
                      </div>
                      ${liveTempChip}
                    </td>
                    <td class="targets-cell-metric" data-label=${t.col_rh}>
                      <span class="targets-val-primary">${rh}</span>${liveRhChip}
                    </td>
                    <td
                      class="targets-cell-metric ${vpd === "—" && liveVpdChip === nothing ? "is-empty" : ""}"
                      data-label=${t.col_vpd}
                    >
                      <span class="targets-val-primary">${vpd}</span>${liveVpdChip}
                    </td>
                    <td
                      class="targets-cell-metric ${dli === "—" && liveDliChip === nothing ? "is-empty" : ""}"
                      data-label=${t.col_dli}
                    >
                      <span class="targets-val-primary">${dli}</span>${liveDliChip}
                    </td>
                    <td
                      class="targets-cell-metric ${ppfd === "—" && livePpfdChip === nothing ? "is-empty" : ""}"
                      data-label=${t.col_ppfd}
                    >
                      <span class="targets-val-primary">${ppfd}</span>${livePpfdChip}
                    </td>
                  </tr>
                `;
              })}
            </tbody>
          </table>
        </div>
        ${
          anyAkfCap
            ? html`
                <div class="targets-akf-note">
                  <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                  <span>${t.targets_akf_note}</span>
                </div>
              `
            : nothing
        }
        ${renderTargetsExtraLiveBar(activeCtx, live, t, sep, callbacks.onOpenEntity)}
      </div>

      <div class="targets-section">
        <div class="targets-bar">
          <div class="targets-sec-head">
            <ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon>
            <span>${t.targets_substrates}</span>
          </div>
        </div>
        <div data-chart-slot="substrate-vwc">${unsafeHTML(substrateChartSvg)}</div>
        <div class="table-wrap targets-table-wrap">
          <table class="targets-table targets-sub-table">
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
                const vegVwc = `${fmtNum(s.veg_vwc_pct[0], sep)}–${fmtNum(s.veg_vwc_pct[1], sep)}${pct}`;
                const flwVwc = `${fmtNum(s.flower_vwc_pct[0], sep)}–${fmtNum(s.flower_vwc_pct[1], sep)}${pct}`;
                const ecVeg = sLoc.ec_veg || "";
                const ecFlw = sLoc.ec_flower || "";
                const sameEc = ecVeg === ecFlw;
                return html`
                  <tr class=${isAct ? "row-active" : ""}>
                    <td class="targets-cell-name">
                      <div class="targets-name-stack">
                        <strong class="targets-name">${name}</strong>
                        ${
                          isAct
                            ? html`<span class="kc-chip is-compact targets-active-pill">${badgeText}</span>`
                            : nothing
                        }
                      </div>
                    </td>
                    <td class="targets-cell-metric" data-label=${t.col_vwc}>
                      <div class="targets-dual-val">
                        <span class="targets-val-primary">
                          <span class="targets-val-tag targets-mobile-hide-tag">${vegShort} </span>${vegVwc}
                        </span>
                        <span class="targets-dual-sep" aria-hidden="true">/</span>
                        <span class="targets-val-sub">
                          <span class="targets-val-tag targets-mobile-hide-tag">${flowerShort} </span>${flwVwc}
                        </span>
                      </div>
                    </td>
                    <td class="targets-cell-metric" data-label=${t.col_pulse}>
                      <span class="targets-val-primary">
                        ${s.pulse_seconds}\u00a0s / ${s.soak_minutes}\u00a0${isGermanLang(lang) ? "Min." : "min"}
                      </span>
                    </td>
                    <td class="targets-cell-metric" data-label=${t.col_ph}>
                      <span class="targets-val-primary">${sLoc.ph_range || ""}</span>
                    </td>
                    <td class="targets-cell-metric" data-label=${t.col_ec}>
                      ${
                        sameEc
                          ? html`<span class="targets-val-primary">${ecVeg}</span>`
                          : html`
                              <div class="targets-dual-val">
                                <span class="targets-val-primary">
                                  <span class="targets-val-tag">${vegShort}</span> ${ecVeg}
                                </span>
                                <span class="targets-dual-sep" aria-hidden="true">·</span>
                                <span class="targets-val-sub">
                                  <span class="targets-val-tag">${flowerShort}</span> ${ecFlw}
                                </span>
                              </div>
                            `
                      }
                    </td>
                  </tr>
                `;
              })}
            </tbody>
          </table>
        </div>
      </div>

      <details
        class="checklist-box targets-checklist ${isDryingOrCuring ? "is-active" : ""}"
        ?open=${effectiveChecklistOpen}
      >
        <summary
          class="targets-check-summary"
          @click=${(ev: Event) => {
            if (!callbacks.onToggleChecklist) return;
            ev.preventDefault();
            callbacks.onToggleChecklist(!effectiveChecklistOpen);
          }}
        >
          <span class="targets-check-head">
            <ha-icon class="targets-check-icon" icon="mdi:clipboard-check-outline" aria-hidden="true"></ha-icon>
            <span class="targets-check-title">${t.drying_checklist_title}</span>
            ${
              isDryingOrCuring
                ? html`<span class="kc-chip is-compact targets-active-pill">${t.active_badge}</span>`
                : nothing
            }
          </span>
          <ha-icon class="targets-check-chevron" icon="mdi:chevron-down" aria-hidden="true"></ha-icon>
        </summary>
        <div class="targets-check-body">
          <p class="targets-check-note">${t.drying_checklist_note}</p>
          <ol class="targets-check-list">
            ${t.drying_checklist_items.map((item, idx) => {
              const { lead, rest } = _splitChecklistItem(item);
              return html`
                <li class="targets-check-item">
                  <span class="targets-check-step" aria-hidden="true">${idx + 1}</span>
                  <span class="targets-check-text">
                    ${lead ? html`<strong>${lead}</strong> ` : nothing}${rest}
                  </span>
                </li>
              `;
            })}
          </ol>
        </div>
      </details>
    </div>
  `;
}
