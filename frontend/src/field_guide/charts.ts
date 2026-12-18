/**
 * Barrel re-export of Field Guide SVG chart renderers.
 *
 * Tab renderers import directly from `./charts_calculators.ts` or
 * `./charts_targets.ts` so esbuild keeps calculator and target charts isolated
 * in their respective lazy tab chunks.
 */

export {
  type DliChartArgs,
  type NightSpikeChartArgs,
  renderDliChartSvg,
  renderNightSpikeChartSvg,
  renderVpdHeatmapSvg,
  type VpdHeatmapChartArgs,
} from "./charts_calculators.ts";
export {
  type PhaseProfileChartArgs,
  renderPhaseProfileChartSvg,
  renderSubstrateVwcChartSvg,
  type SubstrateVwcChartArgs,
} from "./charts_targets.ts";
