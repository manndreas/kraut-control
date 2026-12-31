/**
 * Composed stylesheet list for `custom:kraut-control-settings-card`.
 *
 * Split into focused modules (`styles_base.ts`, `styles_groups.ts`,
 * `styles_portability.ts`, `styles_calibration.ts`) layered on top of shared
 * HA-native primitives from `frontend/src/styles/tokens.ts`.
 */

import type { CSSResult } from "lit";

import { SETTINGS_BASE_STYLES, SETTINGS_RESPONSIVE_STYLES } from "./styles_base.ts";
import { SETTINGS_CALIBRATION_STYLES } from "./styles_calibration.ts";
import { SETTINGS_GROUPS_STYLES } from "./styles_groups.ts";
import { SETTINGS_PORTABILITY_STYLES } from "./styles_portability.ts";

// Keep SETTINGS_BASE_STYLES first (sets `container-name: kc-settings` on :host)
// and SETTINGS_RESPONSIVE_STYLES last so @container breakpoints, forced-colors,
// and prefers-reduced-motion override group, portability, and calibration rules.
export const SETTINGS_CARD_STYLES: readonly CSSResult[] = Object.freeze([
  SETTINGS_BASE_STYLES,
  SETTINGS_GROUPS_STYLES,
  SETTINGS_PORTABILITY_STYLES,
  SETTINGS_CALIBRATION_STYLES,
  SETTINGS_RESPONSIVE_STYLES,
]);
