/**
 * Composed stylesheet list for `custom:kraut-control-journal-card`.
 *
 * Split into focused modules (`styles_base.ts`, `styles_panels.ts`,
 * `styles_timeline.ts`) layered on top of shared HA-native primitives from
 * `frontend/src/styles/tokens.ts`, `components/media_lightbox.ts`, and
 * `shared/trichome.ts`.
 */

import type { CSSResult } from "lit";

import { JOURNAL_BASE_STYLES, JOURNAL_RESPONSIVE_STYLES } from "./styles_base.ts";
import { JOURNAL_PANELS_STYLES } from "./styles_panels.ts";
import { JOURNAL_TIMELINE_STYLES } from "./styles_timeline.ts";

// Keep JOURNAL_BASE_STYLES first (sets `container-name: jr-card`) and
// JOURNAL_RESPONSIVE_STYLES last so @container breakpoints and
// prefers-reduced-motion override panels and timeline base rules.
export const JOURNAL_CARD_STYLES: readonly CSSResult[] = Object.freeze([
  JOURNAL_BASE_STYLES,
  JOURNAL_PANELS_STYLES,
  JOURNAL_TIMELINE_STYLES,
  JOURNAL_RESPONSIVE_STYLES,
]);
