/**
 * Native Home Assistant Tile Card Feature: Live Canopy Climate Readout
 * (`custom:kraut-control-climate-feature`).
 *
 * Renders a compact, read-only, responsive tonal pill strip showing live canopy
 * temperature, relative humidity, optional Leaf VPD (`kPa`), localized growth
 * phase + day, and optional climate stability percentage with zero tab stops.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import { defineElementOnce, registerCustomCardFeature } from "../registry.ts";
import { detectLang, formatDecimal, formatPercent, isGermanLang } from "../shared/format.ts";
import { phaseAccentColor } from "../shared/phases.ts";
import type { CustomCardFeatureContext, HassEntityState, HomeAssistant } from "../types.ts";
import {
  CLIMATE_FEATURE_CONFIG_FORM,
  CLIMATE_FEATURE_STUB_CONFIG,
  type ClimateFeatureConfig,
  featureMeta,
} from "./meta.ts";
import { resolveGrowboxTileSnapshot, resolveTargetEntityId } from "./resolve.ts";
import { TILE_FEATURE_STYLES } from "./styles.ts";

const _PHASE_LABELS_EN: Readonly<Record<string, string>> = Object.freeze({
  propagation: "Propagation / cloning",
  seedling: "Seedling",
  early_veg: "Early Veg",
  late_veg: "Late Veg",
  stretch: "Stretch",
  early_flower: "Early Flower",
  late_flower: "Late Flower",
  drying: "Drying",
  curing: "Curing",
});

const _PHASE_LABELS_DE: Readonly<Record<string, string>> = Object.freeze({
  propagation: "Anzucht / Stecklinge",
  seedling: "Sämling",
  early_veg: "Frühe Vegi",
  late_veg: "Späte Vegi",
  stretch: "Stretch",
  early_flower: "Frühe Blüte",
  late_flower: "Späte Blüte",
  drying: "Trocknung",
  curing: "Curing",
});

function _localizePhase(phase: string, lang: string): string {
  const table = isGermanLang(lang) ? _PHASE_LABELS_DE : _PHASE_LABELS_EN;
  return Object.hasOwn(table, phase) ? table[phase] : phase;
}

export class KrautControlClimateFeature extends LitElement {
  static override properties = {
    hass: { attribute: false },
    context: { attribute: false },
    stateObj: { attribute: false },
    _config: { state: true },
  };

  static override styles = [TILE_FEATURE_STYLES];

  hass?: HomeAssistant | null;
  context?: CustomCardFeatureContext | null;
  stateObj?: HassEntityState | null;

  private _config: {
    readonly show_vpd: boolean;
    readonly show_phase: boolean;
    readonly show_stability: boolean;
  } = {
    show_vpd: true,
    show_phase: true,
    show_stability: false,
  };

  static getStubConfig(): Record<string, unknown> {
    return CLIMATE_FEATURE_STUB_CONFIG();
  }

  static getConfigForm(): Record<string, unknown> {
    return CLIMATE_FEATURE_CONFIG_FORM();
  }

  setConfig(config: ClimateFeatureConfig | null | undefined): void {
    this._config = {
      show_vpd: config?.show_vpd !== false,
      show_phase: config?.show_phase !== false,
      show_stability: config?.show_stability === true,
    };
  }

  protected override render(): TemplateResult {
    const lang = detectLang(this.hass, undefined, undefined, { includeBrowser: true });
    const de = isGermanLang(lang);
    const targetEntityId = resolveTargetEntityId(this.context, this.stateObj);
    const snapshot = resolveGrowboxTileSnapshot(this.hass, targetEntityId);

    const tempText =
      snapshot.tempC !== null
        ? `${formatDecimal(snapshot.tempC, 1, lang)}\u00a0${snapshot.tempUnit}`
        : "—";
    const rhText = snapshot.rhPct !== null ? formatPercent(snapshot.rhPct, 0, lang) : "—";
    const vpdText =
      snapshot.leafVpdKpa !== null
        ? `${formatDecimal(snapshot.leafVpdKpa, 2, lang)}\u00a0kPa`
        : "—";
    const stabilityText =
      snapshot.stabilityPct !== null ? formatPercent(snapshot.stabilityPct, 0, lang) : "—";

    const dayPrefix = de ? "T" : "D";
    const phaseText =
      snapshot.phase !== null
        ? snapshot.phaseDay !== null
          ? `${_localizePhase(snapshot.phase, lang)} · ${dayPrefix}${snapshot.phaseDay}`
          : _localizePhase(snapshot.phase, lang)
        : null;

    return html`
      <div
        class="kcf-climate-row"
        role="group"
        aria-label=${de ? "KrautControl Live-Klima" : "KrautControl live climate"}
      >
        <span class="kcf-pill" data-metric="temp">
          <span class="kcf-pill-label">${de ? "Temp" : "Temp"}</span>
          <span class="kcf-pill-value">${tempText}</span>
        </span>
        <span class="kcf-pill" data-metric="rh">
          <span class="kcf-pill-label">${de ? "rF" : "RH"}</span>
          <span class="kcf-pill-value">${rhText}</span>
        </span>
        ${
          this._config.show_vpd
            ? html`
                <span class="kcf-pill" data-metric="vpd">
                  <span class="kcf-pill-label">VPD</span>
                  <span class="kcf-pill-value">${vpdText}</span>
                </span>
              `
            : nothing
        }
        ${
          this._config.show_phase && phaseText !== null
            ? html`
                <span class="kcf-pill" data-metric="phase">
                  <span
                    class="kcf-phase-dot"
                    aria-hidden="true"
                    style=${`--kcf-phase-color:${phaseAccentColor(snapshot.phase)}`}
                  ></span>
                  <span class="kcf-pill-value">${phaseText}</span>
                </span>
              `
            : nothing
        }
        ${
          this._config.show_stability
            ? html`
                <span class="kcf-pill" data-metric="stability">
                  <span class="kcf-pill-label">${de ? "Stabilität" : "Stability"}</span>
                  <span class="kcf-pill-value">${stabilityText}</span>
                </span>
              `
            : nothing
        }
      </div>
    `;
  }
}

defineElementOnce("kraut-control-climate-feature", KrautControlClimateFeature);
registerCustomCardFeature(featureMeta("kraut-control-climate-feature").feature);
