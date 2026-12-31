/**
 * Shared KrautControl Material 3 Design-System Tokens & CSS Primitives (ADR-19).
 *
 * Modular barrel re-exporting all active `KC_*` stylesheets from focused
 * submodules (`tokens_core.ts`, `chrome.ts`, `primitives.ts`, `layout.ts`,
 * `chips.ts`) so card imports stay concise and stable.
 */

export { KC_CHIP_STYLES } from "./chips.ts";
export {
  KC_ALERT_BANNER_STYLES,
  KC_ALERT_ROW_STYLES,
  KC_ALERT_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CONFIRM_BAR_STYLES,
} from "./chrome.ts";
export {
  KC_BULLET_GAUGE_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_ICON_CIRCLE_STYLES,
  KC_KPI_TILE_STYLES,
  KC_MARKDOWN_STYLES,
  KC_X_AXIS_STYLES,
} from "./layout.ts";
export {
  KC_BUTTON_STYLES,
  KC_EXTERNAL_LINK_STYLES,
  KC_INPUT_STYLES,
  KC_MENU_STYLES,
  KC_SEGMENTED_STYLES,
  KC_SELECT_STYLES,
} from "./primitives.ts";
export { KC_SR_ONLY_STYLES, KC_TOKENS } from "./tokens_core.ts";
