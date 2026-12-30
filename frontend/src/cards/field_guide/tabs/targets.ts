/**
 * Lit template renderer for the Field Guide Targets & Substrates tab.
 */

import { html, nothing, type TemplateResult } from "lit";

export { TARGETS_TAB_STYLES as TAB_STYLES } from "./styles_targets.ts";

import { formatDuration, formatInteger, isGermanLang } from "../../../shared/format.ts";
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
import { matchesTent, renderLiveChip } from "../primitives.ts";
import type {
  FieldGuideLocale,
  FieldGuideUiStrings,
  GeneticsMode,
  LiveEntryChartPoint,
  LiveTentReading,
  PhaseChartMetric,
} from "../types.ts";

const AKF_MAX_RH_PCT = 68;
const DEFAULT_AUTOFLOWER_HOURS = 18;
const VALID_PHASE_METRICS: ReadonlySet<string> = new Set(["vpd", "temp", "rh", "dli"]);
const LEGACY_TEMP_COL_HEADERS: ReadonlySet<string> = new Set(["day / night", "tag / nacht"]);
const NON_FINITE_TOKEN_RE = /\b(?:nan|infinity)\b/i;
const RANGE_TEXT_RE = /^([+−-]?\d+(?:[.,]\d+)?)\s*[–-]\s*([+−-]?\d+(?:[.,]\d+)?)$/;
const SINGLE_NUM_RE = /^([+−-]?\d+(?:[.,]\d+)?)$/;
const DEVIATION_LOCALE_FIELDS = ["label", "configured", "recommended", "source"] as const;
const SUBSTRATE_LOCALE_FIELDS = ["ph_range", "ec_veg", "ec_flower"] as const;

export interface TargetsTabCallbacks {
  onSelectPhaseMetric: (metric: PhaseChartMetric) => void;
  onSelectGenetics: (genetics: GeneticsMode) => void;
  onOpenEntity: (entityId: string) => void;
  onToggleChecklist: (open: boolean) => void;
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
  checklistOpen?: boolean;
  callbacks: TargetsTabCallbacks;
}

interface NormalizedDeviationItem {
  readonly label: string;
  readonly configured: string;
  readonly recommended: string;
  readonly source: string;
}

interface NormalizedDeviationGroup {
  readonly tentName: string;
  readonly items: readonly NormalizedDeviationItem[];
}

interface NormalizedSubstrateLocale {
  readonly phRange: string;
  readonly ecVeg: string;
  readonly ecFlower: string;
}

interface TargetsUiLabels {
  readonly deviationsTitle: string;
  readonly deviationsRec: string;
  readonly chartPhaseTitle: string;
  readonly metricVpd: string;
  readonly metricTemp: string;
  readonly metricRh: string;
  readonly metricDli: string;
  readonly targetsPhases: string;
  readonly targetsSubstrates: string;
  readonly geneticsPhoto: string;
  readonly geneticsAutoTemplate: string;
  readonly activeBadge: string;
  readonly colPhase: string;
  readonly colLight: string;
  readonly colTemp: string;
  readonly colRh: string;
  readonly colVpd: string;
  readonly colDli: string;
  readonly colPpfd: string;
  readonly colSub: string;
  readonly colVwc: string;
  readonly colPulse: string;
  readonly colPh: string;
  readonly colEc: string;
  readonly dayShort: string;
  readonly nightShort: string;
  readonly vegShort: string;
  readonly flowerShort: string;
  readonly akfNote: string;
  readonly actualPrefix: string;
  readonly targetPrefix: string;
  readonly openDetailsLabel: string;
  readonly checklistTitle: string;
  readonly checklistNote: string;
  readonly checklistItems: readonly string[];
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function uiText(value: unknown, fallback: string): string {
  return cleanText(value) || fallback;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeZero(val: number): number {
  return val === 0 ? 0 : val;
}

function finiteNumberOrNull(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? normalizeZero(val) : null;
}

function normalizeBand(band: unknown): NumberBand | null {
  if (!Array.isArray(band) || band.length < 2) return null;
  const lo = finiteNumberOrNull(band[0]);
  const hi = finiteNumberOrNull(band[1]);
  if (lo === null || hi === null) return null;
  return [Math.min(lo, hi), Math.max(lo, hi)];
}

function interpolate(template: string, values: Readonly<Record<string, string>>): string {
  // Single-pass own-property lookup avoids `$`-pattern expansion and cross-placeholder injection.
  return template.replace(/\{([a-z0-9_]+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? values[key] : match,
  );
}

function readOwnString(obj: Record<string, unknown>, key: string): string {
  return Object.hasOwn(obj, key) ? cleanText(obj[key]) : "";
}

function readOwnEntityId(obj: Record<string, unknown>, key: string): string | null {
  const id = readOwnString(obj, key);
  return id.length > 0 ? id : null;
}

function localeCandidates(lang: string): string[] {
  const out: string[] = [];
  const push = (tag: string): void => {
    if (tag && !out.includes(tag)) out.push(tag);
  };
  const hyphenated = lang.replaceAll("_", "-");
  const lower = hyphenated.toLowerCase();
  push(lang);
  push(hyphenated);
  push(lower);
  push(lower.split("-")[0]);
  push("en");
  return out;
}

function resolveLocalizedText(map: unknown, lang: string, fallback: string): string {
  if (isPlainRecord(map)) {
    for (const key of localeCandidates(lang)) {
      if (Object.hasOwn(map, key)) {
        const val = cleanText(map[key]);
        if (val) return val;
      }
    }
  }
  return cleanText(fallback);
}

function hasAnyPopulatedField(obj: Record<string, unknown>, fields: readonly string[]): boolean {
  return fields.some((field) => {
    if (!Object.hasOwn(obj, field)) return false;
    const val = obj[field];
    return Array.isArray(val) ? val.length >= 2 : cleanText(val).length > 0;
  });
}

function resolveLocalizedRecord(
  map: unknown,
  lang: string,
  fields: readonly string[],
): Record<string, unknown> | null {
  if (!isPlainRecord(map)) return null;
  for (const key of localeCandidates(lang)) {
    if (!Object.hasOwn(map, key)) continue;
    const entry = map[key];
    if (isPlainRecord(entry) && hasAnyPopulatedField(entry, fields)) {
      return entry;
    }
  }
  return null;
}

function isValidPhaseMetric(metric: unknown): metric is PhaseChartMetric {
  return typeof metric === "string" && VALID_PHASE_METRICS.has(metric);
}

function parseValidHours(raw: unknown): number | null {
  let num = finiteNumberOrNull(raw);
  if (num === null && typeof raw === "string" && raw.trim() !== "") {
    num = finiteNumberOrNull(Number(raw.trim()));
  }
  return num !== null && num > 0 && num <= 24 ? num : null;
}

function resolveAutoflowerHours(
  activeCtx: TentContext | null,
  config: Partial<FieldGuideConfig>,
): number {
  return (
    parseValidHours(activeCtx?.autoflower_hours_on) ??
    parseValidHours(config.autoflower_hours_on) ??
    DEFAULT_AUTOFLOWER_HOURS
  );
}

function formatPhotoperiod(
  rawHoursOn: unknown,
  isAuto: boolean,
  autoSchedule: string,
  sep: string,
): string {
  const h = finiteNumberOrNull(rawHoursOn);
  if (h === null || h < 0 || h > 24) return "—";
  if (h === 0) return "0/24";
  if (isAuto) return autoSchedule;
  const off = normalizeZero(Math.max(0, Math.round((24 - h) * 10) / 10));
  return `${fmtNum(h, sep)}/${fmtNum(off, sep)}`;
}

function formatBandTarget(
  band: NumberBand | null,
  unit: string,
  decimals: number,
  sep: string,
  targetPrefix: string,
): string {
  if (!band) return "";
  return `${targetPrefix}: ${fmtNum(band[0], sep, decimals)}–${fmtNum(band[1], sep, decimals)}${unit}`;
}

function formatIntBandTarget(band: NumberBand | null, lang: string, targetPrefix: string): string {
  if (!band) return "";
  return `${targetPrefix}: ${formatInteger(band[0], lang)}–${formatInteger(band[1], lang)}`;
}

function parseNumericToken(token: string): number {
  return Number(token.replace("−", "-").replace(",", "."));
}

function normalizeRangeText(
  raw: unknown,
  sep: string,
  bounds: { readonly min: number; readonly max?: number },
): string {
  if (Array.isArray(raw)) {
    const band = normalizeBand(raw);
    if (!band || band[0] < bounds.min || (bounds.max !== undefined && band[1] > bounds.max)) {
      return "";
    }
    return `${fmtNum(band[0], sep, 1)}–${fmtNum(band[1], sep, 1)}`;
  }
  const trimmed = cleanText(raw);
  if (!trimmed || NON_FINITE_TOKEN_RE.test(trimmed)) return "";
  const rangeMatch = RANGE_TEXT_RE.exec(trimmed);
  if (rangeMatch) {
    const a = parseNumericToken(rangeMatch[1]);
    const b = parseNumericToken(rangeMatch[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return "";
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (lo < bounds.min || (bounds.max !== undefined && hi > bounds.max)) return "";
    return a <= b ? `${rangeMatch[1]}–${rangeMatch[2]}` : `${rangeMatch[2]}–${rangeMatch[1]}`;
  }
  const singleMatch = SINGLE_NUM_RE.exec(trimmed);
  if (singleMatch) {
    const val = parseNumericToken(singleMatch[1]);
    if (
      !Number.isFinite(val) ||
      val < bounds.min ||
      (bounds.max !== undefined && val > bounds.max)
    ) {
      return "";
    }
    return trimmed;
  }
  return trimmed;
}

function resolveDeviationGroups(
  entries: readonly ActiveEntrySummary[] | null,
  lang: string,
): NormalizedDeviationGroup[] {
  if (!entries) return [];
  const groups: NormalizedDeviationGroup[] = [];
  for (const entry of entries) {
    if (!Array.isArray(entry.deviations) || entry.deviations.length === 0) continue;
    const items: NormalizedDeviationItem[] = [];
    for (const rawDev of entry.deviations) {
      if (!isPlainRecord(rawDev)) continue;
      const locDev = resolveLocalizedRecord(
        Object.hasOwn(rawDev, "i18n") ? rawDev.i18n : undefined,
        lang,
        DEVIATION_LOCALE_FIELDS,
      );
      if (!locDev) continue;
      items.push({
        label: readOwnString(locDev, "label"),
        configured: readOwnString(locDev, "configured"),
        recommended: readOwnString(locDev, "recommended"),
        source: readOwnString(locDev, "source"),
      });
    }
    if (items.length > 0) {
      groups.push({ tentName: cleanText(entry.name), items });
    }
  }
  return groups;
}

function resolveSubstrateLocale(
  sub: SubstrateReference,
  lang: string,
  sep: string,
): NormalizedSubstrateLocale {
  const rec = resolveLocalizedRecord(sub.i18n, lang, SUBSTRATE_LOCALE_FIELDS);
  if (!rec) {
    return { phRange: "", ecVeg: "", ecFlower: "" };
  }
  return {
    phRange: normalizeRangeText(Object.hasOwn(rec, "ph_range") ? rec.ph_range : undefined, sep, {
      min: 0,
      max: 14,
    }),
    ecVeg: normalizeRangeText(Object.hasOwn(rec, "ec_veg") ? rec.ec_veg : undefined, sep, {
      min: 0,
    }),
    ecFlower: normalizeRangeText(Object.hasOwn(rec, "ec_flower") ? rec.ec_flower : undefined, sep, {
      min: 0,
    }),
  };
}

function formatPulseSoak(sub: SubstrateReference, lang: string): string {
  const pulseSec = finiteNumberOrNull(sub.pulse_seconds);
  const soakMin = finiteNumberOrNull(sub.soak_minutes);
  const pulseStr =
    pulseSec !== null && pulseSec >= 0
      ? formatDuration(pulseSec, lang, { includeSeconds: true })
      : "";
  const soakSec = soakMin !== null && soakMin >= 0 ? soakMin * 60 : null;
  const soakStr = soakSec !== null && Number.isFinite(soakSec) ? formatDuration(soakSec, lang) : "";
  if (pulseStr && soakStr) return `${pulseStr} / ${soakStr}`;
  if (pulseStr) return `${pulseStr} / —`;
  if (soakStr) return `— / ${soakStr}`;
  return "—";
}

function formatActiveBadge(
  activeBadge: string,
  isMultiTent: boolean,
  matchedNames: readonly string[],
): string {
  return isMultiTent && matchedNames.length > 0
    ? `${activeBadge} · ${matchedNames.join(", ")}`
    : activeBadge;
}

function resolveTentTargetBand(
  tgt: Record<string, unknown>,
  key: string,
  fallback: NumberBand | null,
): NumberBand | null {
  // Distinguish explicit null (axis disabled in Manual mode) from omitted keys so
  // live badges stay neutral instead of flagging disabled axes against phase defaults.
  if (!Object.hasOwn(tgt, key) || tgt[key] === undefined) {
    return fallback;
  }
  return normalizeBand(tgt[key]);
}

function resolveTentTempBand(
  tgt: Record<string, unknown>,
  isLightsOff: boolean,
  dayBand: NumberBand | null,
  nightBand: NumberBand | null,
): NumberBand | null {
  if (isLightsOff && Object.hasOwn(tgt, "night_temp_c") && tgt.night_temp_c !== undefined) {
    return normalizeBand(tgt.night_temp_c);
  }
  return resolveTentTargetBand(tgt, "day_temp_c", isLightsOff ? (nightBand ?? dayBand) : dayBand);
}

function resolveMaxRhPct(tgt: Record<string, unknown>): number | null {
  const raw = Object.hasOwn(tgt, "max_rh_pct") ? tgt.max_rh_pct : undefined;
  const val = finiteNumberOrNull(raw);
  return val !== null && val > 0 && val <= 100 ? val : null;
}

function resolveTempColumnHeader(raw: unknown, lang: string): string {
  const cleaned = cleanText(raw);
  if (!cleaned || LEGACY_TEMP_COL_HEADERS.has(cleaned.toLowerCase())) {
    return isGermanLang(lang) ? "Temperatur" : "Temperature";
  }
  return cleaned;
}

function resolveUiLabels(ui: Partial<FieldGuideUiStrings>, lang: string): TargetsUiLabels {
  const checklistItems = Array.isArray(ui.drying_checklist_items)
    ? ui.drying_checklist_items.map(cleanText).filter((item) => item.length > 0)
    : [];
  const isDe = isGermanLang(lang);
  return {
    deviationsTitle: uiText(
      ui.deviations_title,
      "Active tent overrides vs. built-in recommendations",
    ),
    deviationsRec: uiText(ui.deviations_rec, "rec."),
    chartPhaseTitle: uiText(ui.chart_phase_title, "Phase target progression"),
    metricVpd: uiText(ui.chart_metric_vpd, "Leaf VPD"),
    metricTemp: uiText(ui.chart_metric_temp, "Temp °C"),
    metricRh: uiText(ui.chart_metric_rh, "RH %"),
    metricDli: uiText(ui.chart_metric_dli, "DLI"),
    targetsPhases: uiText(ui.targets_phases, "Phase targets"),
    targetsSubstrates: uiText(ui.targets_substrates, "Substrates & pH/EC"),
    geneticsPhoto: uiText(ui.targets_genetics_photo, "Photoperiod (12/12)"),
    geneticsAutoTemplate: uiText(ui.targets_genetics_auto, "Autoflower ({sched})"),
    activeBadge: uiText(ui.active_badge, "Active"),
    colPhase: uiText(ui.col_phase, "Phase"),
    colLight: uiText(ui.col_light, "Light"),
    colTemp: resolveTempColumnHeader(ui.col_temp, lang),
    colRh: uiText(ui.col_rh, "RH"),
    colVpd: uiText(ui.col_vpd, "Leaf VPD"),
    colDli: uiText(ui.col_dli, "DLI"),
    colPpfd: uiText(ui.col_ppfd, "PPFD"),
    colSub: uiText(ui.col_sub, "Substrate"),
    colVwc: uiText(ui.col_vwc, "Veg / Flower VWC"),
    colPulse: uiText(ui.col_pulse, "Pulse / Soak"),
    colPh: uiText(ui.col_ph, "pH"),
    colEc: uiText(ui.col_ec, "EC (mS/cm)"),
    dayShort: uiText(ui.chart_day_short, isDe ? "Tag" : "Day"),
    nightShort: uiText(ui.chart_night_short, isDe ? "Nacht" : "Night"),
    vegShort: uiText(ui.targets_veg_short, "Veg"),
    flowerShort: uiText(ui.targets_flower_short, "Flower"),
    akfNote: uiText(
      ui.targets_akf_note,
      "*Up to 75–85% (88% max) in propagation or 65–72% (75% max) in seedling with a propagation dome or without an activated carbon filter.",
    ),
    actualPrefix: uiText(ui.live_actual_prefix, "Live"),
    targetPrefix: uiText(ui.live_target_prefix, "Target"),
    openDetailsLabel: uiText(ui.live_open_details, "Open details"),
    checklistTitle: uiText(ui.drying_checklist_title, "Quick 60/60 drying & curing checklist"),
    checklistNote: cleanText(ui.drying_checklist_note),
    checklistItems,
  };
}

function renderInlineLiveChip(args: {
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

function resolveTentPhases(
  phases: readonly PhaseReference[],
  activeCtx: TentContext | null,
  autoHrs: number,
): readonly PhaseReference[] {
  const hasAkfOverride =
    activeCtx !== null &&
    (typeof activeCtx.carbon_filter_installed === "boolean" ||
      typeof activeCtx.propagation_dome_used === "boolean");
  const akfCapEnabled =
    hasAkfOverride &&
    activeCtx.carbon_filter_installed !== false &&
    activeCtx.propagation_dome_used !== true;

  return phases.map((p) => {
    let next = p;
    if (hasAkfOverride) {
      const rawRh = normalizeBand(p.unclipped_rh_pct) ?? normalizeBand(p.target_rh_pct);
      const finiteHardMax = finiteNumberOrNull(p.hard_max_rh_pct);
      const rawUnclippedHardMax = finiteNumberOrNull(p.unclipped_hard_max_rh_pct);
      const unclippedHardMax =
        rawUnclippedHardMax !== null && finiteHardMax !== null
          ? Math.max(rawUnclippedHardMax, finiteHardMax)
          : (rawUnclippedHardMax ?? finiteHardMax);
      if (rawRh) {
        const exceedsAkf =
          rawRh[1] > AKF_MAX_RH_PCT ||
          (unclippedHardMax !== null && unclippedHardMax > AKF_MAX_RH_PCT);
        const akfCapActive = akfCapEnabled && exceedsAkf;
        const cappedBand = p.akf_rh_cap_active === true ? normalizeBand(p.target_rh_pct) : null;
        const targetRh: NumberBand = akfCapActive
          ? cappedBand && cappedBand[1] <= AKF_MAX_RH_PCT
            ? cappedBand
            : [Math.min(rawRh[0], AKF_MAX_RH_PCT), Math.min(rawRh[1], AKF_MAX_RH_PCT)]
          : rawRh;
        const hardMaxRh = akfCapActive
          ? AKF_MAX_RH_PCT
          : unclippedHardMax !== null
            ? Math.max(unclippedHardMax, rawRh[1])
            : rawRh[1];
        next = {
          ...next,
          target_rh_pct: targetRh,
          akf_rh_cap_active: akfCapActive,
          hard_max_rh_pct: hardMaxRh,
        };
      } else if (unclippedHardMax !== null) {
        const akfCapActive = akfCapEnabled && unclippedHardMax > AKF_MAX_RH_PCT;
        next = {
          ...next,
          akf_rh_cap_active: akfCapActive,
          hard_max_rh_pct: akfCapActive ? AKF_MAX_RH_PCT : unclippedHardMax,
        };
      }
    }

    const photoH = finiteNumberOrNull(next.photoperiod_h);
    const dliBand = normalizeBand(next.dli_mol_m2_d);
    if (photoH !== null && photoH > 0 && photoH <= 24 && dliBand && dliBand[0] >= 0) {
      const existingAutoPpfd = normalizeBand(next.ppfd_auto);
      if (next.autoflower_h !== autoHrs || !existingAutoPpfd) {
        // Divide before multiplying by 1e6 so extreme finite DLI values avoid early overflow.
        const loPpfd = Math.round((dliBand[0] / (autoHrs * 3600)) * 1_000_000);
        const hiPpfd = Math.round((dliBand[1] / (autoHrs * 3600)) * 1_000_000);
        if (Number.isFinite(loPpfd) && Number.isFinite(hiPpfd)) {
          next = {
            ...next,
            autoflower_h: autoHrs,
            ppfd_auto: [loPpfd, hiPpfd],
          };
        }
      }
    }
    return next;
  });
}

function splitChecklistItem(item: string): { lead: string; rest: string } {
  const trimmed = item.trim();
  const idx = trimmed.indexOf(":");
  if (idx > 0 && idx < 40) {
    return {
      lead: trimmed.slice(0, idx + 1),
      rest: trimmed.slice(idx + 1).trim(),
    };
  }
  return { lead: "", rest: trimmed };
}

function renderDeviationsBox(
  groups: readonly NormalizedDeviationGroup[],
  labels: TargetsUiLabels,
): TemplateResult | typeof nothing {
  if (groups.length === 0) return nothing;
  return html`
    <div class="deviations-box" role="note" aria-labelledby="targets-dev-heading">
      <div id="targets-dev-heading" class="targets-dev-head" role="heading" aria-level="3">
        <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
        <span>${labels.deviationsTitle}</span>
      </div>
      ${groups.map(
        (group) => html`
          <div class="deviation-group">
            ${
              group.tentName
                ? html`<div class="deviation-tent" role="heading" aria-level="4">${group.tentName}</div>`
                : nothing
            }
            <ul class="targets-dev-list" role="list">
              ${group.items.map((dev) => {
                const metaParts: string[] = [];
                if (dev.recommended) metaParts.push(`${labels.deviationsRec} ${dev.recommended}`);
                if (dev.source) metaParts.push(dev.source);
                return html`
                  <li class="targets-dev-item">
                    ${
                      dev.label || dev.configured
                        ? html`
                            <span class="targets-dev-main">
                              ${dev.label ? html`<span class="targets-dev-label">${dev.label}</span>` : nothing}
                              ${dev.configured ? html`<span class="targets-dev-val">${dev.configured}</span>` : nothing}
                            </span>
                          `
                        : nothing
                    }
                    ${
                      metaParts.length > 0
                        ? html`<span class="targets-dev-meta">${metaParts.join(" · ")}</span>`
                        : nothing
                    }
                  </li>
                `;
              })}
            </ul>
          </div>
        `,
      )}
    </div>
  `;
}

function renderPhaseChartSection(args: {
  phaseChartSvg: TemplateResult | typeof nothing;
  activeMetric: PhaseChartMetric;
  labels: TargetsUiLabels;
  onSelectPhaseMetric: (metric: PhaseChartMetric) => void;
}): TemplateResult | typeof nothing {
  if (args.phaseChartSvg === nothing) return nothing;
  const metricOptions: ReadonlyArray<{ readonly key: PhaseChartMetric; readonly label: string }> = [
    { key: "vpd", label: args.labels.metricVpd },
    { key: "temp", label: args.labels.metricTemp },
    { key: "rh", label: args.labels.metricRh },
    { key: "dli", label: args.labels.metricDli },
  ];
  return html`
    <div class="targets-bar">
      <div id="targets-phase-chart-heading" class="targets-sec-head" role="heading" aria-level="3">
        <ha-icon icon="mdi:chart-timeline-variant" aria-hidden="true"></ha-icon>
        <span>${args.labels.chartPhaseTitle}</span>
      </div>
      <div
        class="kc-segmented targets-metric-seg"
        role="group"
        aria-labelledby="targets-phase-chart-heading"
      >
        ${metricOptions.map(
          (m) => html`
            <button
              type="button"
              class="kc-seg-btn ${args.activeMetric === m.key ? "is-active" : ""}"
              aria-pressed=${args.activeMetric === m.key ? "true" : "false"}
              data-chart-metric=${m.key}
              @click=${() => args.onSelectPhaseMetric(m.key)}
            >
              ${m.label}
            </button>
          `,
        )}
      </div>
    </div>
    <div data-chart-slot="phase-profile">${args.phaseChartSvg}</div>
  `;
}

function renderPhaseRow(args: {
  phase: PhaseReference;
  lang: string;
  sep: string;
  pct: string;
  isAuto: boolean;
  autoSchedule: string;
  activePhase: string | null;
  selectedTentPhase: string | null;
  activeEntries: readonly ActiveEntrySummary[] | null;
  isMultiTent: boolean;
  live: LiveTentReading | null;
  tgt: Record<string, unknown>;
  ent: Record<string, unknown>;
  labels: TargetsUiLabels;
  onOpenEntity: (entityId: string) => void;
}): TemplateResult {
  const { phase: p, lang, sep, pct, labels } = args;
  const phaseKey = cleanText(p.phase);
  const matchedEntries =
    phaseKey && args.activeEntries
      ? args.activeEntries.filter((e) => cleanText(e.phase) === phaseKey)
      : [];
  const matchedNames = matchedEntries.map((e) => cleanText(e.name)).filter((n) => n.length > 0);
  const isAct =
    phaseKey.length > 0 &&
    (args.activeEntries ? matchedEntries.length > 0 : phaseKey === args.activePhase);
  const isSelectedTentPhase = Boolean(
    args.live && args.selectedTentPhase && phaseKey === args.selectedTentPhase,
  );
  const badgeText = formatActiveBadge(labels.activeBadge, args.isMultiTent, matchedNames);
  const name = resolveLocalizedText(p.names, lang, phaseKey || "—");
  const light = formatPhotoperiod(p.photoperiod_h, args.isAuto, args.autoSchedule, sep);

  const dayBand = normalizeBand(p.day_temp_c);
  const nightBand = normalizeBand(p.night_temp_c);
  const rhBand = normalizeBand(p.target_rh_pct);
  const vpdBand = normalizeBand(p.leaf_vpd_kpa);
  const dliBand = normalizeBand(p.dli_mol_m2_d);
  const ppfdBand = args.isAuto
    ? (normalizeBand(p.ppfd_auto) ?? normalizeBand(p.ppfd_18h))
    : (normalizeBand(p.ppfd_12h) ?? normalizeBand(p.ppfd_18h));

  const dayTemp = dayBand ? `${fmtNum(dayBand[0], sep)}–${fmtNum(dayBand[1], sep)} °C` : "";
  const nightTemp = nightBand ? `${fmtNum(nightBand[0], sep)}–${fmtNum(nightBand[1], sep)} °C` : "";
  const sameDayNight =
    dayBand !== null &&
    nightBand !== null &&
    dayBand[0] === nightBand[0] &&
    dayBand[1] === nightBand[1];
  const tempEmpty = !dayTemp && !nightTemp;
  const hasAkfMark = Boolean(p.akf_rh_cap_active) && rhBand !== null;
  const rh = rhBand
    ? rhBand[0] === rhBand[1]
      ? `${fmtNum(rhBand[0], sep)}${pct}${hasAkfMark ? "*" : ""}`
      : `${fmtNum(rhBand[0], sep)}–${fmtNum(rhBand[1], sep)}${pct}${hasAkfMark ? "*" : ""}`
    : "—";
  const vpd = vpdBand ? `${fmtNum(vpdBand[0], sep, 2)}–${fmtNum(vpdBand[1], sep, 2)}` : "—";
  const dli = dliBand ? `${fmtNum(dliBand[0], sep)}–${fmtNum(dliBand[1], sep)}` : "—";
  const ppfd = ppfdBand
    ? `${formatInteger(ppfdBand[0], lang)}–${formatInteger(ppfdBand[1], lang)}`
    : "—";

  // Strict === false so unknown/missing light state defaults to day targets.
  const isLightsOff = args.live?.isLightsOn === false;
  const resolvedTempBand = resolveTentTempBand(args.tgt, isLightsOff, dayBand, nightBand);
  const resolvedRhBand = resolveTentTargetBand(args.tgt, "rh_pct", rhBand);
  const resolvedVpdBand = resolveTentTargetBand(args.tgt, "vpd_kpa", vpdBand);
  const resolvedDliBand = resolveTentTargetBand(args.tgt, "dli", dliBand);
  const resolvedPpfdBand = resolveTentTargetBand(args.tgt, "ppfd", ppfdBand);
  const maxRh = resolveMaxRhPct(args.tgt);

  const liveTemp = isSelectedTentPhase ? finiteNumberOrNull(args.live?.temp) : null;
  const liveRh = isSelectedTentPhase ? finiteNumberOrNull(args.live?.rh) : null;
  const liveVpd = isSelectedTentPhase ? finiteNumberOrNull(args.live?.vpd) : null;
  const liveDli = isSelectedTentPhase ? finiteNumberOrNull(args.live?.dli) : null;
  const livePpfd = isSelectedTentPhase ? finiteNumberOrNull(args.live?.ppfd) : null;

  const liveTempChip =
    liveTemp !== null
      ? renderInlineLiveChip({
          badgeCls: bandClass(liveTemp, resolvedTempBand, 1.5),
          text: `${labels.actualPrefix}: ${fmtNum(liveTemp, sep, 1)} °C`,
          title: formatBandTarget(resolvedTempBand, " °C", 1, sep, labels.targetPrefix),
          entityId: readOwnEntityId(args.ent, "temp"),
          openDetailsLabel: labels.openDetailsLabel,
          onOpenEntity: args.onOpenEntity,
        })
      : nothing;

  const liveRhChip =
    liveRh !== null
      ? renderInlineLiveChip({
          // Hard RH ceiling (AKF/mold cap) forces danger immediately, bypassing ±5% warn margin.
          badgeCls:
            maxRh !== null && liveRh > maxRh
              ? "badge-danger"
              : bandClass(liveRh, resolvedRhBand, 5),
          text: `${labels.actualPrefix}: ${fmtNum(liveRh, sep, 1)}${pct}`,
          title:
            formatBandTarget(resolvedRhBand, pct, 0, sep, labels.targetPrefix) ||
            (maxRh !== null ? `${labels.targetPrefix}: ≤ ${fmtNum(maxRh, sep, 0)}${pct}` : ""),
          entityId: readOwnEntityId(args.ent, "rh"),
          openDetailsLabel: labels.openDetailsLabel,
          onOpenEntity: args.onOpenEntity,
        })
      : nothing;

  const liveVpdChip =
    liveVpd !== null
      ? renderInlineLiveChip({
          badgeCls: bandClass(liveVpd, resolvedVpdBand, 0.2),
          text: `${labels.actualPrefix}: ${fmtNum(liveVpd, sep, 2)} kPa`,
          title: formatBandTarget(resolvedVpdBand, " kPa", 2, sep, labels.targetPrefix),
          entityId: readOwnEntityId(args.ent, "vpd"),
          openDetailsLabel: labels.openDetailsLabel,
          onOpenEntity: args.onOpenEntity,
        })
      : nothing;

  const liveDliChip =
    liveDli !== null
      ? renderInlineLiveChip({
          badgeCls: dliLiveBadgeClass(liveDli, resolvedDliBand),
          text: `${labels.actualPrefix}: ${fmtNum(liveDli, sep, 1)} mol/m²/d`,
          title: formatBandTarget(resolvedDliBand, " mol/m²/d", 0, sep, labels.targetPrefix),
          entityId: readOwnEntityId(args.ent, "dli"),
          openDetailsLabel: labels.openDetailsLabel,
          onOpenEntity: args.onOpenEntity,
        })
      : nothing;

  const livePpfdChip =
    livePpfd !== null
      ? renderInlineLiveChip({
          badgeCls: bandClass(livePpfd, resolvedPpfdBand, 100),
          text: `${labels.actualPrefix}: ${formatInteger(livePpfd, lang)}`,
          title: formatIntBandTarget(resolvedPpfdBand, lang, labels.targetPrefix),
          entityId: readOwnEntityId(args.ent, "ppfd"),
          openDetailsLabel: labels.openDetailsLabel,
          onOpenEntity: args.onOpenEntity,
        })
      : nothing;

  // Keep `<td role="rowheader">` instead of `<th scope="row">` so `styles_targets.ts`
  // mobile `td.targets-cell-name` inset rules and desktop `td` borders remain intact.
  return html`
    <tr class=${isAct ? "row-active" : ""}>
      <td class="targets-cell-name" role="rowheader">
        <div class="targets-name-stack">
          <strong class="targets-name">${name}</strong>
          ${
            isAct
              ? html`<span class="kc-chip is-compact targets-active-pill">${badgeText}</span>`
              : nothing
          }
        </div>
      </td>
      <td class="targets-cell-light" data-label=${labels.colLight}>
        <span class="targets-light-pill">${light}</span>
      </td>
      <td
        class="targets-cell-metric ${tempEmpty && liveTempChip === nothing ? "is-empty" : ""}"
        data-label=${labels.colTemp}
      >
        <div class="targets-cell-inner">
          ${
            dayTemp && nightTemp && !sameDayNight
              ? html`
                  <div class="targets-dual-val">
                    <span class="targets-val-primary targets-temp-line">
                      <ha-icon
                        class="targets-temp-icon is-day"
                        icon="mdi:weather-sunny"
                        aria-hidden="true"
                      ></ha-icon>
                      <span class="kc-sr-only">${labels.dayShort}: </span>
                      <span>${dayTemp}</span>
                    </span>
                    <span class="targets-dual-sep" aria-hidden="true">/</span>
                    <span class="targets-val-sub targets-temp-line">
                      <ha-icon
                        class="targets-temp-icon is-night"
                        icon="mdi:weather-night"
                        aria-hidden="true"
                      ></ha-icon>
                      <span class="kc-sr-only">${labels.nightShort}: </span>
                      <span>${nightTemp}</span>
                    </span>
                  </div>
                `
              : dayTemp
                ? html`<span class="targets-val-primary">${dayTemp}</span>`
                : nightTemp
                  ? html`
                      <span class="targets-val-primary targets-temp-line">
                        <ha-icon
                          class="targets-temp-icon is-night"
                          icon="mdi:weather-night"
                          aria-hidden="true"
                        ></ha-icon>
                        <span class="kc-sr-only">${labels.nightShort}: </span>
                        <span>${nightTemp}</span>
                      </span>
                    `
                  : html`<span class="targets-val-primary">—</span>`
          }
          ${liveTempChip}
        </div>
      </td>
      <td
        class="targets-cell-metric ${rh === "—" && liveRhChip === nothing ? "is-empty" : ""}"
        data-label=${labels.colRh}
        aria-describedby=${hasAkfMark ? "targets-akf-note" : nothing}
      >
        <div class="targets-cell-inner">
          <span class="targets-val-primary">${rh}</span>${liveRhChip}
        </div>
      </td>
      <td
        class="targets-cell-metric ${vpd === "—" && liveVpdChip === nothing ? "is-empty" : ""}"
        data-label=${labels.colVpd}
      >
        <div class="targets-cell-inner">
          <span class="targets-val-primary">${vpd}</span>${liveVpdChip}
        </div>
      </td>
      <td
        class="targets-cell-metric ${dli === "—" && liveDliChip === nothing ? "is-empty" : ""}"
        data-label=${labels.colDli}
      >
        <div class="targets-cell-inner">
          <span class="targets-val-primary">${dli}</span>${liveDliChip}
        </div>
      </td>
      <td
        class="targets-cell-metric ${ppfd === "—" && livePpfdChip === nothing ? "is-empty" : ""}"
        data-label=${labels.colPpfd}
      >
        <div class="targets-cell-inner">
          <span class="targets-val-primary">${ppfd}</span>${livePpfdChip}
        </div>
      </td>
    </tr>
  `;
}

function renderSubstrateRow(args: {
  sub: SubstrateReference;
  lang: string;
  sep: string;
  pct: string;
  activeSubSet: ReadonlySet<string>;
  activeEntries: readonly ActiveEntrySummary[] | null;
  isMultiTent: boolean;
  labels: TargetsUiLabels;
}): TemplateResult {
  const { sub: s, lang, sep, pct, labels } = args;
  const subKey = cleanText(s.substrate);
  const matchedEntries =
    subKey && args.activeEntries
      ? args.activeEntries.filter(
          (e) =>
            Array.isArray(e.substrates) &&
            e.substrates.some((entrySub) => cleanText(entrySub) === subKey),
        )
      : [];
  const matchedNames = matchedEntries.map((e) => cleanText(e.name)).filter((n) => n.length > 0);
  const isAct =
    subKey.length > 0 &&
    (args.activeEntries ? matchedEntries.length > 0 : args.activeSubSet.has(subKey));
  const badgeText = formatActiveBadge(labels.activeBadge, args.isMultiTent, matchedNames);
  const name = resolveLocalizedText(s.names, lang, subKey || "—");
  const sLoc = resolveSubstrateLocale(s, lang, sep);

  const vegBand = normalizeBand(s.veg_vwc_pct);
  const flwBand = normalizeBand(s.flower_vwc_pct);
  const vegVwc = vegBand ? `${fmtNum(vegBand[0], sep)}–${fmtNum(vegBand[1], sep)}${pct}` : "";
  const flwVwc = flwBand ? `${fmtNum(flwBand[0], sep)}–${fmtNum(flwBand[1], sep)}${pct}` : "";
  const vwcEmpty = !vegVwc && !flwVwc;

  const pulseSoak = formatPulseSoak(s, lang);
  const phDisplay = sLoc.phRange || "—";
  const ecVeg = sLoc.ecVeg;
  const ecFlw = sLoc.ecFlower;
  const ecEmpty = !ecVeg && !ecFlw;

  return html`
    <tr class=${isAct ? "row-active" : ""}>
      <td class="targets-cell-name" role="rowheader">
        <div class="targets-name-stack">
          <strong class="targets-name">${name}</strong>
          ${
            isAct
              ? html`<span class="kc-chip is-compact targets-active-pill">${badgeText}</span>`
              : nothing
          }
        </div>
      </td>
      <td class="targets-cell-metric ${vwcEmpty ? "is-empty" : ""}" data-label=${labels.colVwc}>
        ${
          vegVwc && flwVwc
            ? html`
                <div class="targets-dual-val">
                  <span class="targets-val-primary">
                    <span class="targets-val-tag targets-mobile-hide-tag">${labels.vegShort} </span>${vegVwc}
                  </span>
                  <span class="targets-dual-sep" aria-hidden="true">/</span>
                  <span class="targets-val-sub">
                    <span class="targets-val-tag targets-mobile-hide-tag">${labels.flowerShort} </span>${flwVwc}
                  </span>
                </div>
              `
            : vegVwc
              ? html`
                  <span class="targets-val-primary">
                    <span class="targets-val-tag targets-mobile-hide-tag">${labels.vegShort} </span>${vegVwc}
                  </span>
                `
              : flwVwc
                ? html`
                    <span class="targets-val-primary">
                      <span class="targets-val-tag targets-mobile-hide-tag">${labels.flowerShort} </span>${flwVwc}
                    </span>
                  `
                : html`<span class="targets-val-primary">—</span>`
        }
      </td>
      <td
        class="targets-cell-metric ${pulseSoak === "—" ? "is-empty" : ""}"
        data-label=${labels.colPulse}
      >
        <span class="targets-val-primary">${pulseSoak}</span>
      </td>
      <td
        class="targets-cell-metric ${!sLoc.phRange ? "is-empty" : ""}"
        data-label=${labels.colPh}
      >
        <span class="targets-val-primary">${phDisplay}</span>
      </td>
      <td class="targets-cell-metric ${ecEmpty ? "is-empty" : ""}" data-label=${labels.colEc}>
        ${
          ecVeg && ecFlw && ecVeg === ecFlw
            ? html`<span class="targets-val-primary">${ecVeg}</span>`
            : ecVeg && ecFlw
              ? html`
                  <div class="targets-dual-val">
                    <span class="targets-val-primary">
                      <span class="targets-val-tag">${labels.vegShort}</span> ${ecVeg}
                    </span>
                    <span class="targets-dual-sep" aria-hidden="true">·</span>
                    <span class="targets-val-sub">
                      <span class="targets-val-tag">${labels.flowerShort}</span> ${ecFlw}
                    </span>
                  </div>
                `
              : ecVeg
                ? html`
                    <span class="targets-val-primary">
                      <span class="targets-val-tag">${labels.vegShort}</span> ${ecVeg}
                    </span>
                  `
                : ecFlw
                  ? html`
                      <span class="targets-val-primary">
                        <span class="targets-val-tag">${labels.flowerShort}</span> ${ecFlw}
                      </span>
                    `
                  : html`<span class="targets-val-primary">—</span>`
        }
      </td>
    </tr>
  `;
}

function renderDryingChecklist(args: {
  isDryingOrCuring: boolean;
  open: boolean;
  labels: TargetsUiLabels;
  onToggleChecklist: (open: boolean) => void;
}): TemplateResult {
  const { labels } = args;
  return html`
    <details
      class="fg-disclosure checklist-box targets-checklist ${args.isDryingOrCuring ? "is-active" : ""}"
      ?open=${args.open}
    >
      <summary
        class="fg-disclosure-summary targets-check-summary"
        @click=${(ev: Event) => {
          ev.preventDefault();
          args.onToggleChecklist(!args.open);
        }}
      >
        <span class="fg-disclosure-head targets-check-head">
          <ha-icon class="fg-disclosure-icon targets-check-icon" icon="mdi:clipboard-check-outline" aria-hidden="true"></ha-icon>
          <span class="fg-disclosure-title targets-check-title">${labels.checklistTitle}</span>
          ${
            args.isDryingOrCuring
              ? html`<span class="kc-chip is-compact targets-active-pill">${labels.activeBadge}</span>`
              : nothing
          }
        </span>
        <ha-icon class="fg-disclosure-chevron targets-check-chevron" icon="mdi:chevron-down" aria-hidden="true"></ha-icon>
      </summary>
      <div class="fg-disclosure-body targets-check-body">
        ${labels.checklistNote ? html`<p class="targets-check-note">${labels.checklistNote}</p>` : nothing}
        ${
          labels.checklistItems.length > 0
            ? html`
                <ol class="targets-check-list" role="list">
                  ${labels.checklistItems.map((item, idx) => {
                    const { lead, rest } = splitChecklistItem(item);
                    return html`
                      <li class="targets-check-item">
                        <span class="targets-check-step" aria-hidden="true">${idx + 1}</span>
                        <span class="targets-check-text">
                          ${lead ? html`<strong>${lead}</strong>${rest ? " " : ""}` : nothing}${rest}
                        </span>
                      </li>
                    `;
                  })}
                </ol>
              `
            : nothing
        }
      </div>
    </details>
  `;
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
  checklistOpen,
  callbacks,
}: TargetsTabArgs): TemplateResult {
  const safeLoc: FieldGuideLocale | undefined = isPlainRecord(loc) ? loc : undefined;
  const rawUi: FieldGuideUiStrings | undefined = isPlainRecord(safeLoc?.ui)
    ? safeLoc.ui
    : undefined;
  const ui: Partial<FieldGuideUiStrings> = rawUi ?? {};
  const safeConfig: Partial<FieldGuideConfig> = isPlainRecord(config) ? config : {};
  const safeActiveCtx: TentContext | null = isPlainRecord(activeCtx) ? activeCtx : null;
  const safeLive: LiveTentReading | null = isPlainRecord(live) ? live : null;
  const safePhases = Array.isArray(phases)
    ? phases.filter((p): p is PhaseReference => isPlainRecord(p))
    : [];
  const safeSubstrates = Array.isArray(substrates)
    ? substrates.filter((s): s is SubstrateReference => isPlainRecord(s))
    : [];
  const safeLiveEntries = Array.isArray(liveEntries) ? liveEntries : [];

  const effectiveLang =
    cleanText(lang) || cleanText(safeLoc?.docs_lang) || cleanText(safeLoc?.number_locale) || "en";
  const sep = cleanText(safeLoc?.decimal_sep) || (isGermanLang(effectiveLang) ? "," : ".");
  const pct = pctSuffix(sep);
  const labels = resolveUiLabels(ui, effectiveLang);

  const selectedTentPhase = cleanText(safeActiveCtx?.phase) || null;
  const activePhase = selectedTentPhase || cleanText(safeConfig.active_phase) || null;

  const activeSubSet = new Set<string>();
  if (Array.isArray(safeActiveCtx?.substrates)) {
    for (const rawSub of safeActiveCtx.substrates) {
      const cleaned = cleanText(rawSub);
      if (cleaned) activeSubSet.add(cleaned);
    }
  }
  const activeSub =
    activeSubSet.values().next().value ?? (cleanText(safeConfig.active_substrate) || null);
  if (activeSub && activeSubSet.size === 0) {
    activeSubSet.add(activeSub);
  }

  const validEntries = Array.isArray(safeConfig.active_entries)
    ? safeConfig.active_entries.filter((e): e is ActiveEntrySummary => isPlainRecord(e))
    : [];
  const activeEntries = validEntries.length > 0 ? validEntries : null;
  const isMultiTent = Boolean(activeEntries && activeEntries.length >= 2);
  const scopedEntries =
    activeEntries && safeActiveCtx && activeEntries.some((e) => matchesTent(e, safeActiveCtx))
      ? activeEntries.filter((e) => matchesTent(e, safeActiveCtx))
      : activeEntries;
  const deviationGroups = resolveDeviationGroups(scopedEntries, effectiveLang);

  const isAuto = genetics === "autoflower";
  const activeMetric: PhaseChartMetric = isValidPhaseMetric(phaseMetric) ? phaseMetric : "vpd";
  const autoHrs = resolveAutoflowerHours(safeActiveCtx, safeConfig);
  const autoOff = normalizeZero(Math.max(0, Math.round((24 - autoHrs) * 10) / 10));
  const autoSchedule = `${fmtNum(autoHrs, sep)}/${fmtNum(autoOff, sep)}`;
  const autoBtnLabel = interpolate(labels.geneticsAutoTemplate, { sched: autoSchedule });
  const effectivePhases = resolveTentPhases(safePhases, safeActiveCtx, autoHrs);
  const anyAkfCap = effectivePhases.some(
    (p) => Boolean(p.akf_rh_cap_active) && normalizeBand(p.target_rh_pct) !== null,
  );

  const phaseChartSvg = renderPhaseProfileChartSvg({
    phases: effectivePhases,
    metric: activeMetric,
    lang: effectiveLang,
    sep,
    activePhase,
    activeEntries,
    live: safeLive,
    liveEntries: safeLiveEntries,
    t: ui,
  });

  const substrateChartSvg = renderSubstrateVwcChartSvg({
    substrates: safeSubstrates,
    lang: effectiveLang,
    sep,
    activeSub,
    activeEntries: scopedEntries,
    liveZones: safeLive?.zones ?? [],
    t: ui,
  });

  const tgt: Record<string, unknown> = isPlainRecord(safeActiveCtx?.targets)
    ? safeActiveCtx.targets
    : {};
  const ent: Record<string, unknown> = isPlainRecord(safeActiveCtx?.entities)
    ? safeActiveCtx.entities
    : {};
  const isDryingOrCuring = activePhase === "drying" || activePhase === "curing";
  const effectiveChecklistOpen =
    typeof checklistOpen === "boolean" ? checklistOpen : isDryingOrCuring;

  const extraLiveBar = rawUi
    ? renderTargetsExtraLiveBar(
        safeActiveCtx,
        safeLive,
        rawUi,
        sep,
        callbacks.onOpenEntity,
        safeSubstrates,
      )
    : nothing;

  return html`
    <section class="section-block targets-workspace">
      ${renderDeviationsBox(deviationGroups, labels)}

      ${renderPhaseChartSection({
        phaseChartSvg,
        activeMetric,
        labels,
        onSelectPhaseMetric: callbacks.onSelectPhaseMetric,
      })}

      ${
        effectivePhases.length > 0 || extraLiveBar !== nothing
          ? html`
              <div class="targets-section">
                ${
                  effectivePhases.length > 0
                    ? html`
                        <div class="targets-bar">
                          <div id="targets-phases-heading" class="targets-sec-head" role="heading" aria-level="3">
                            <ha-icon icon="mdi:target" aria-hidden="true"></ha-icon>
                            <span>${labels.targetsPhases}</span>
                          </div>
                          <div
                            class="kc-segmented targets-genetics-seg"
                            role="group"
                            aria-labelledby="targets-phases-heading"
                          >
                            <button
                              type="button"
                              class="kc-seg-btn ${!isAuto ? "is-active" : ""}"
                              aria-pressed=${!isAuto ? "true" : "false"}
                              data-genetics="photoperiod"
                              @click=${() => callbacks.onSelectGenetics("photoperiod")}
                            >
                              ${labels.geneticsPhoto}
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

                        <div
                          class="table-wrap targets-table-wrap"
                          tabindex="0"
                          role="region"
                          aria-label=${labels.targetsPhases}
                        >
                          <table class="targets-table targets-phase-table">
                            <caption class="kc-sr-only">${labels.targetsPhases}</caption>
                            <thead>
                              <tr>
                                <th scope="col">${labels.colPhase}</th>
                                <th scope="col">${labels.colLight}</th>
                                <th scope="col">${labels.colTemp}</th>
                                <th scope="col">${labels.colRh}</th>
                                <th scope="col">${labels.colVpd}</th>
                                <th scope="col">${labels.colDli}</th>
                                <th scope="col">${labels.colPpfd}</th>
                              </tr>
                            </thead>
                            <tbody>
                              ${effectivePhases.map((phase) =>
                                renderPhaseRow({
                                  phase,
                                  lang: effectiveLang,
                                  sep,
                                  pct,
                                  isAuto,
                                  autoSchedule,
                                  activePhase,
                                  selectedTentPhase,
                                  activeEntries,
                                  isMultiTent,
                                  live: safeLive,
                                  tgt,
                                  ent,
                                  labels,
                                  onOpenEntity: callbacks.onOpenEntity,
                                }),
                              )}
                            </tbody>
                          </table>
                        </div>
                        ${
                          anyAkfCap
                            ? html`
                                <div id="targets-akf-note" class="targets-akf-note" role="note">
                                  <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                                  <span>${labels.akfNote}</span>
                                </div>
                              `
                            : nothing
                        }
                      `
                    : nothing
                }
                ${extraLiveBar}
              </div>
            `
          : nothing
      }

      ${
        safeSubstrates.length > 0
          ? html`
              <div class="targets-section">
                <div class="targets-bar">
                  <div id="targets-substrates-heading" class="targets-sec-head" role="heading" aria-level="3">
                    <ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon>
                    <span>${labels.targetsSubstrates}</span>
                  </div>
                </div>
                <div data-chart-slot="substrate-vwc">${substrateChartSvg}</div>
                <div
                  class="table-wrap targets-table-wrap"
                  tabindex="0"
                  role="region"
                  aria-label=${labels.targetsSubstrates}
                >
                  <table class="targets-table targets-sub-table">
                    <caption class="kc-sr-only">${labels.targetsSubstrates}</caption>
                    <thead>
                      <tr>
                        <th scope="col">${labels.colSub}</th>
                        <th scope="col">${labels.colVwc}</th>
                        <th scope="col">${labels.colPulse}</th>
                        <th scope="col">${labels.colPh}</th>
                        <th scope="col">${labels.colEc}</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${safeSubstrates.map((sub) =>
                        renderSubstrateRow({
                          sub,
                          lang: effectiveLang,
                          sep,
                          pct,
                          activeSubSet,
                          activeEntries,
                          isMultiTent,
                          labels,
                        }),
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            `
          : nothing
      }

      ${renderDryingChecklist({
        isDryingOrCuring,
        open: effectiveChecklistOpen,
        labels,
        onToggleChecklist: callbacks.onToggleChecklist,
      })}
    </section>
  `;
}
