# UI & UX Style Guide

This guide defines the visual, interaction, layout, RTL, accessibility, Lit
lifecycle, backend-parity, and bilingual (`en` / `de`) copy standards for all
KrautControl Lovelace cards (`frontend/src/cards/`), shared UI components
(`frontend/src/components/`), Lit reactive controllers
(`frontend/src/controllers/`), shared styles (`frontend/src/styles/`), and
Python dashboard/widget builders (`custom_components/kraut_control/frontend/`).

Approved Material 3 redesign decisions (`K1`–`K5` and shared `ADR-19` defaults)
are tracked in
[2026-12-28_UI_REDESIGN_MATERIAL3.md](./plans/2026-12-28_UI_REDESIGN_MATERIAL3.md).

---

## 1. Core Philosophy: Home Assistant First

KrautControl cards must feel like **first-party Home Assistant components** —
never like a foreign embedded dashboard.

- **Inherit the active HA theme:** Build on Home Assistant's public CSS custom
  properties (`--ha-card-background`, `--card-background-color`,
  `--ha-font-size-*`, `--ha-line-height-*`, `--ha-border-radius-*`,
  `--ha-card-border-radius`, `--primary-text-color`, `--secondary-text-color`,
  `--divider-color`, `--primary-color`, `--warning-color`, `--error-color`,
  `--info-color`, `--success-color`) via `KC_TOKENS` in
  [tokens.ts](../../frontend/src/styles/tokens.ts).
- **Zero private `<ha-*>` elements:** Use semantic HTML (`<button>`, `<a>`,
  `<select>`, `<input>`, `<dialog>`) and public `<ha-card>` / `<ha-icon>`
  exclusively. Never depend on private Home Assistant dropdown or popover
  elements — build compact menus on `KC_MENU_STYLES` and `renderMenuPanel()` in
  [chrome.ts](../../frontend/src/cards/chrome.ts).
- **Respect HA layout contracts:** Wrap every card in `<ha-card>`, expose
  accurate `getCardSize()` and `getGridOptions()` sourced from
  `resolveCardSize()` / `resolveGridOptions()` and `cardMeta(tag)` in
  [meta.ts](../../frontend/src/cards/meta.ts)
  (`{ columns: "full", rows: "auto" }`, plus `min_columns: 6` on wide
  multi-panel workspaces such as Field Guide, Journal, and Settings Hub, so
  cards fill 100% of both `column_span: 1` 12-column and `column_span: 2`
  24-column HA Sections grids), and let HA's Sections view manage outer margins
  and section headings.
- **Native drill-down & notifications over custom dialogs:** Prefer Home
  Assistant's native `hass-more-info` dialog (`dispatchMoreInfo()` in
  [cards/shared.ts](../../frontend/src/cards/shared.ts)) over duplicating device
  controls inside informational cards, and dispatch transient confirmations via
  `showToast()` (`hass-notification` snackbar in
  [toast.ts](../../frontend/src/toast.ts)). Keep custom dashboard navigation
  paths safe on standalone user dashboards (`_resolve_dashboard_nav_path()` in
  Python and `navigateToLovelacePath()` in JS disable or fall back cleanly when
  no target view exists).
- **Calm normal state, unmistakable exceptions:** Normal operation should look
  quiet and airy like native HA tile cards; `P0`/`P1` safety interlocks,
  hardware faults, and schedule mismatches must stand out immediately at the
  top of the card.

---

## 2. Design Tokens, Shared Primitives & Surface Architecture

Every Lit card MUST include `KC_TOKENS` as the first entry in
`static override styles = [KC_TOKENS, ...]` and reuse shared style sheets,
chrome helpers, components, base classes, and headless controllers instead of
copy-pasting diverging card-local code. When a pattern is shared by two or more
cards, promote it into [tokens.ts](../../frontend/src/styles/tokens.ts) or
[chrome.ts](../../frontend/src/cards/chrome.ts). Per `ADR-19`, the core
Material 3 block at the top of `KC_TOKENS` stays prefix-normalized (`--kc-*` ↔
`--mv-*`) above KrautControl domain palettes.

### Style Tokens & CSS Primitives (`tokens.ts`)

| Token / Primitive | Source | Purpose |
| --- | --- | --- |
| `--kc-font-xs` .. `--kc-font-l`, `--kc-font-kpi`, `--kc-font-hero` | `KC_TOKENS` | HA-native type scale with a `>= 12px` readability floor (`max(12px, var(--ha-font-size-s, ...))`) |
| `--kc-font-subhead` / `--kc-card-title-size` | `KC_TOKENS` | Card-internal subheading (`15px`) and header `<h2>` title (`var(--ha-font-size-l, 1rem)`) |
| `--kc-lh-tight` / `--kc-lh-normal` | `KC_TOKENS` | Condensed (`1.28`) for headings/pills, normal (`1.45`) for body copy |
| `--kc-radius-s` / `-m` / `-l` / `-card` / `-pill` | `KC_TOKENS` | HA-aligned Material 3 radii (`--ha-border-radius-md: 8px`, `-lg: 12px`, `-xl: 16px`, `--ha-card-border-radius: 12px`, `-pill: 9999px`) |
| `--kc-space-1` .. `--kc-space-5`, `--kc-card-pad` | `KC_TOKENS` | Shared `4px`-based spacing ramp (`4px`, `8px`, `12px`, `16px`, `20px`) |
| `--kc-badge-size` / `--kc-shadow-popover` | `KC_TOKENS` | Circular `36px` header icon badge diameter (`20px` MDI icon) and elevated shadow for floating popovers/menus |
| `--kc-surface-card` | `KC_TOKENS` | Card surface (`var(--ha-card-background, var(--card-background-color, #fff))`) |
| `--kc-surface-tonal` / `--kc-surface-tonal-hover` | `KC_TOKENS` | Borderless Material 3 tonal surface fills (`6%` and `11%` `--primary-text-color` mixed into `--kc-surface-card`) for inner tiles, actuator tiles (`K4 = b`), chips, and tonal controls |
| `--kc-surface-recessed` | `KC_TOKENS` | Recessed tonal well (`9%` `--primary-text-color` into `--kc-surface-card`) for segmented-control tracks and gauge tracks |
| `--kc-state-hover` / `--kc-state-pressed` | `KC_TOKENS` | Subtle transparent hover (`6%`) and pressed (`10%`) state layers for ghost/title buttons and menu items |
| `--kc-active-fill` / `--kc-active-fill-hover` | `KC_TOKENS` | Tinted primary active/selected fill (`15%` / `22%` `--primary-color` into `--kc-surface-card`, paired with a `>= 3.0:1` accent/icon) |
| `--kc-tint-ok` / `-info` / `-warn` / `-error` | `KC_TOKENS` | Semantic tinted tonal fills (`14%` semantic color mixed into `--kc-surface-card`) for badges, chips, `K1 = b` alert rows, and `K2 = c` escalated priority pills |
| `--kc-divider` / `--kc-border-strong` / `--kc-control-border` | `KC_TOKENS` | Hairline separators, strong dividers, and mandatory WCAG 2.2 SC 1.4.11 form-control border (`54%` mix, `>= 3.59:1` Light / `>= 4.68:1` Dark) on `<input>`, `<select>`, and `<textarea>` |
| `--kc-focus-ring` | `KC_TOKENS` | Unified WCAG 2.2 SC 1.4.11 / SC 2.4.7 `:focus-visible` outline (`2px solid var(--kc-primary-accent)`) |
| `--kc-primary-accent` / `--kc-primary-ink` / `--kc-primary-fill` | `KC_TOKENS` | WCAG 2.2 AA primary tokens: icons/focus rings (`68%`), hover/link text (`60%`), and filled CTA background (`74%` primary with `#000`) |
| `--kc-warn-accent` / `--kc-error-accent` / `--kc-info-accent` / `--kc-ok-accent` / `--kc-subtle-muted` | `KC_TOKENS` | WCAG 2.2 AA semantic accents (`>= 3.0:1` on card & tonal surfaces) and muted copy (`70%` secondary / `30%` primary, `>= 4.5:1` over tonal and tinted fills) |
| `--kc-dur-fast` / `-normal` / `-slow` / `-enter` & `--kc-ease-standard` / `-out` | `KC_TOKENS` | Shared motion timing (`120ms`, `160ms`, `220ms`, `180ms`), easings, and `@keyframes kc-panel-in` |
| `--kc-placement-*` | `KC_TOKENS` | KrautControl domain sensor-placement palette (`canopy`, `upper`, `lower`, `controller-probe`, `monitor-only`) |
| `.kc-sr-only` | `KC_TOKENS` | Screen-reader-only utility keeping hidden inputs and live regions accessible |
| `KC_CARD_CHROME_STYLES` | `tokens.ts` | Standard `<ha-card>` shell, `.kc-card-header` (with `.kc-card-header-start`, `36px` `.kc-icon-badge`, `<h2>` `.kc-card-title`, kept hairline divider), utilities (`.kc-live-region.is-empty`, `.kc-tabular`, `.kc-stack`, `.kc-drill-icon`, `.kc-card-footer`), pulsing skeleton, empty states, and retryable error box |
| `KC_BUTTON_STYLES` | `tokens.ts` | Borderless tonal & HA-native pill buttons: `.kc-btn-primary` (single CTA), `.kc-btn-tonal` (`>= 36px`), `.kc-btn-secondary` (`>= 32px`, + `.is-danger`), circular `.kc-icon-btn` (`36×36px`, + `.is-danger`), `40px` touch target under `@media (pointer: coarse)` |
| `KC_MENU_STYLES` | `tokens.ts` | Zero-private-HA accessible dropdown menu primitive (`.kc-menu-anchor`, `.kc-menu-panel`, `.kc-menu-item`, `.kc-menu-divider`, `.kc-menu-footer`), `--kc-shadow-popover`, `>= 36px` (`44px` coarse) items, Forced Colors |
| `KC_SEGMENTED_STYLES` | `tokens.ts` | Recessed tonal segmented track (`.kc-segmented` / `.kc-seg-btn`) on `--kc-surface-recessed` for 2–4 item in-tab switchers (`K3`) |
| `KC_SELECT_STYLES` / `KC_INPUT_STYLES` | `tokens.ts` | Touch-friendly `40px` `.kc-select`, `.kc-input`, `.kc-textarea`, and `.kc-field-label` retaining `--kc-control-border`, themed `<option>` colors, RTL chevron mirroring, and Forced Colors native fallback |
| `KC_DIVIDER_LIST_STYLES` | `tokens.ts` | Flat divider-separated rows (`.kc-divider-list` / `.kc-divider-item` with `padding: 10px 0`, `.is-warn`/`.is-error`/`.is-active`, reduced-motion + Forced Colors) |
| `KC_DISCLOSURE_STYLES` | `tokens.ts` | Collapsible disclosure container (`.kc-disclosure`, `.kc-disclosure-btn`, rotating `.kc-disclosure-chevron.is-open`, animated `.kc-disclosure-body` via `kc-panel-in`) |
| `KC_ALERT_STYLES` / `KC_ALERT_BANNER_STYLES` / `KC_ALERT_ROW_STYLES` | `tokens.ts` | Dismissible inline alerts (`.kc-alert`), top-first banners (`.kc-alert-banner`), and `K1 = b` hybrid alert rows (`.kc-alert-stack`, `.kc-alert-row`, borderless `--kc-tint-*` + `3px` `border-inline-start`) |
| `KC_CONFIRM_BAR_STYLES` | `tokens.ts` | Shared inline confirmation bar (`.kc-confirm-bar` with `kc-panel-in` reveal + `.is-warn` / `.is-danger`, `.kc-confirm-text`, `.kc-confirm-actions`) |
| `KC_CHIP_STYLES` | `tokens.ts` | Shared borderless tonal status/metadata/filter pills (`.kc-chip`, `.is-compact`, `.is-filter`, `.is-muted`, `.kc-chip-truncate`, interactive `button.kc-chip`, semantic `.is-ok`/`.is-warn`/`.is-error`/`.is-info`) |
| `KC_KPI_TILE_STYLES` | `tokens.ts` | Shared responsive KPI grid & polymorphic tonal tile primitives (`.kc-kpi-grid`, `.kc-kpi-tile`, `.kc-kpi-top`, `.kc-kpi-val`) |
| `KC_EXTERNAL_LINK_STYLES` | `tokens.ts` | Shared external link primitive (`.kc-ext-link`, `.kc-ext-link-icon`, `.kc-ext-link-tail`) with WCAG 2.2 AA rest/hover contrast, `>= 24×24px` target floor, wrap-safe trailing word + icon binding, and RTL icon mirroring |
| `KC_BULLET_GAUGE_STYLES` | `tokens.ts` | Shared horizontal target-band bullet gauge (`.kc-gauge-track`, `.kc-gauge-band`, `.kc-gauge-needle`) |
| `KC_ICON_CIRCLE_STYLES` | `tokens.ts` | Shared `36×36px` semantic circular icon badge (`.kc-icon-circle` + `.is-ok`/`.is-info`/`.is-warn`/`.is-error`/`.is-muted`) |
| `KC_X_AXIS_STYLES` | `tokens.ts` | Shared pixel-aligned horizontal tick & HTML axis-label row (`.kc-x-ticks`, `.kc-x-tick`, `.kc-x-axis`, `.kc-x-lbl`) |
| `KC_MARKDOWN_STYLES` | `tokens.ts` | Shared safe rendered-Markdown container styles (`.kc-md`, `.ai-md-code`, `.ai-md-table-wrap`), paired with [markdown.ts](../../frontend/src/markdown.ts) |

### Shared Components, Chrome, Base Class & Headless Controllers

Reuse existing cross-card building blocks before creating card-local equivalents:

| Primitive | Source | Purpose |
| --- | --- | --- |
| `<kc-tooltip>` | [components/tooltip.ts](../../frontend/src/components/tooltip.ts) | Native Top-Layer Popover (`popover="manual"`) accessible plain & rich (`slot="content"`) tooltip with `visualViewport` clamping, auto-flip, hover bridge, capture-phase scroll dismiss, and genuine `>= 24×24px` DOM hitbox |
| `<kc-priority-badge>` | [components/priority_badge.ts](../../frontend/src/components/priority_badge.ts) | `K2 = c` hybrid `P0`–`P4` pill with interactive 5-tier hover/focus/tap preview (`aria-live="polite"`) and section-anchored Field Guide Chapter 15 deep-link |
| `KrautWidgetCard` | [cards/base_card.ts](../../frontend/src/cards/base_card.ts) | Shared Lit base class for WebSocket widget cards (`asConfigRecord`, `cleanConfigString`, `cleanOptionalBoolean`, `getStubConfig`, `getConfigForm`, `getCardSize`, `getGridOptions`, `WidgetDataController` lifecycle) |
| Card chrome templates | [cards/chrome.ts](../../frontend/src/cards/chrome.ts) | `renderCardChromeState()`, `renderCardHeader()` (`36px` `.kc-icon-badge` + `<h2>` landmark), `renderLiveRegion()`, `renderPostLoadErrorBanner()`, `renderErrorBox()`, `renderDismissibleErrorBox()`, `renderEmptyState()`, `renderCardSkeleton()`, `renderAlertRow()` (`K1 = b`), `renderExternalLink()` (wrap-safe trailing word + URL validation), `renderMenuPanel()` / `handleMenuKeydown()` |
| Runtime helpers | [cards/shared.ts](../../frontend/src/cards/shared.ts) | `resolveCardLang()`, `tCard()`, `resolveCardLabels()`, `buildStandardWsParams()`, `dispatchMoreInfo()`, `navigateToLovelacePath()`, `callHaService()`, `focusAfterUpdate()`, `focusFirstAvailable()`, `handleRovingTabKeydown()`, `quantizePowerState()`, plus compatible chrome re-exports |
| `renderBulletGauge()` | [components/bullet_gauge.ts](../../frontend/src/components/bullet_gauge.ts) | Clamped target-band bullet gauge (`<div>` or clickable `<button>`) built on `KC_BULLET_GAUGE_STYLES` |
| `renderHorizontalAxis()` | [components/x_axis.ts](../../frontend/src/components/x_axis.ts) | Pixel-aligned tick marks and crisp HTML axis labels built on `KC_X_AXIS_STYLES` |
| `renderStatusContextChips()` | [components/status_chips.ts](../../frontend/src/components/status_chips.ts) | Shared conflict, user-limited, action-hint, timer, and paused-devices chips (`KC_STATUS_CHIPS_STYLES`) |
| `renderMediaLightbox()` | [components/media_lightbox.ts](../../frontend/src/components/media_lightbox.ts) | Top-layer native `<dialog>` lightbox (`KC_MEDIA_LIGHTBOX_STYLES`, `trapDialogFocus()`) for Camera & Journal |
| `renderTrichomeBar()` | [shared/trichome.ts](../../frontend/src/shared/trichome.ts) | Shared 3-segment clear/cloudy/amber trichome maturity proportion bar (`KC_TRICHOME_STYLES`) for Run & Journal |
| `WidgetDataController` | [controllers/widget_data.ts](../../frontend/src/controllers/widget_data.ts) | Push-first `subscribeMessage` + serialized `callWS` fallback, `server_now_utc` skew offset, reconnect recovery, admin-change tracking, boundary refresh, and config resets |
| `IntervalController` | [controllers/interval.ts](../../frontend/src/controllers/interval.ts) | Unref'd, generation-guarded, reconnect-persistent interval timer with `pauseWhenHidden`, `onVisible`, and `host.ownerDocument` resolution |
| `ConfirmActionController` | [controllers/confirm_action.ts](../../frontend/src/controllers/confirm_action.ts) | Inline confirmation state, toggle-to-close, optional 32-bit clamped `autoDisarmMs`, `Escape` dismissal, busy gating, and deterministic focus return |
| `CardWidthController` | [controllers/card_width.ts](../../frontend/src/controllers/card_width.ts) | Observes `<ha-card>` content-box width via `ResizeObserver` so JS breakpoints match CSS `@container` queries (`ADR-19`) |
| `AnimationVisibilityController` | [controllers/animation_visibility.ts](../../frontend/src/controllers/animation_visibility.ts) | Pauses continuous animations when scrolled off-screen (`IntersectionObserver`) or tab-hidden (`visibilitychange`) (`ADR-19`) |
| `EscapeKeyController` | [controllers/escape.ts](../../frontend/src/controllers/escape.ts) | Reusable document-level `Escape` keydown listener for inline drawers, menus, and confirmation bars (`ADR-19`) |
| `MediaLightboxController` | [controllers/media_lightbox.ts](../../frontend/src/controllers/media_lightbox.ts) | Capture-phase modal `Escape`/`Tab`/`Arrow` handling, trigger capture, and safe fallback focus restoration |
| `MediaLoaderController` | [controllers/media_loader.ts](../../frontend/src/controllers/media_loader.ts) | Bounded-concurrency authenticated Blob-URL / signed-URL media loader with LRU eviction and `IntersectionObserver` lazy hydration |

### `ha-card` Baseline & Elevation

```css
ha-card {
  display: block;
  box-sizing: border-box;
  container-type: inline-size;
  position: relative;
  /* Required for floating dropdown menus and fallback tooltips. */
  overflow: visible;
  padding: 14px 16px;
  color: var(--primary-text-color);
  background: var(--kc-surface-card);
}
```

Cards whose `@container` queries adjust `ha-card` padding itself (e.g.,
`status-card`, `overview-card`, `settings-card`) move
`container-type: inline-size` onto `:host` and reset
`ha-card { container-type: normal; }`. Never override `<ha-card>`'s outer
theme-controlled radius or border.

### Tile-Adjacent Compact Geometry & `K4 = (b)` Tonal Actuator Tiles

> [!TIP]
> Compact cards sitting directly above or beside native Home Assistant `tile`
> cards (e.g., `status-card`, `nav-card`, Lung Room `actuators-card`) MUST
> align with `hui-tile-card` pixel geometry (`min-height: 56px`):
> `padding-block: 10px; padding-inline: 10px 12px` (icon center at `X = 28px`,
> start text edge at `X = 56px`), `36×36px` icon container (`20–24px` icon
> glyph) + `10px` gap, primary title at `14px` (`--kc-font-m`) / `20px`
> line-height / weight `500`, and secondary copy at `12px` (`--kc-font-xs`) /
> `16px` line-height / weight `400`.

- **Controlled actuators (`K4 = b`):** Controlled actuator cards (Lung Room and
  Devices & Control) render each actuator as a **borderless Material 3 tonal
  tile** (`--kc-surface-tonal` with `--kc-surface-tonal-hover` on interactive
  hover, `36px` circular tinted icon badge, circular tonal pause button, and
  outer card padding aligned directly with `status-card`). In Windows High
  Contrast Mode (`@media (forced-colors: active)`), tonal tiles restore a
  `1px solid CanvasText` / `ButtonBorder` outline.

### Polymorphic Reset, Unified Chips & Symmetric Pill Centering

- **Reset `<button>` UA metrics on polymorphic tiles & chips:** Whenever a
  shared class (`.kc-kpi-tile`, `.kc-chip`, `.kc-alert-row`) renders as
  `<button>` when interactive and `<div>`/`<span>` otherwise, explicitly set
  `margin: 0`, `font-size`, `line-height`, `min-height`, `justify-content`, and
  `align-items` on the base class so browser `<button>` defaults never shift
  sibling baselines or pill heights.
- **Unified chip primitives:** Build status, filter, metadata, and compact
  badges on `.kc-chip` / `.kc-chip.is-compact` (with `.kc-chip-truncate` for
  ellipsized labels; interactive `button.kc-chip.is-compact` enforces
  `min-height: 24px` for WCAG 2.2 SC 2.5.8), `.kc-badge`, or
  `<kc-priority-badge>` instead of re-declaring card-local pill CSS. Keep every
  template class covered by the static CSS parity guard in
  [css_parity.test.ts](../../frontend/tests/css_parity.test.ts).
- **Symmetric pill padding + progressive `text-box` trim:** Do **not** use the
  legacy `+1px`/`-1px` asymmetric padding hack or `transform: translateY(-1px)`
  on icons. Instead:
  - Use **symmetric `padding-block`** and `align-items: center` across chips,
    pill buttons, segmented controls, retry buttons, priority badges, and menu
    items.
  - Apply progressive cap-to-baseline optical trimming inside
    `@supports (text-box: trim-both cap alphabetic)` **strictly to non-truncated
    text label `<span>` children** (`:where(...) > span:where(:not(.kc-sr-only):not(.kc-chip-truncate))`)
    — never on `<ha-icon>` boxes and never on `.kc-chip-truncate`
    (`overflow: hidden; text-overflow: ellipsis`) nodes where cap/alphabetic
    trimming can clip descenders.
  - Keep every `<ha-icon>` inside a deterministic `inline-flex; align-items:
    center; justify-content: center; width: var(--mdc-icon-size); height:
    var(--mdc-icon-size); line-height: 1` box with zero vertical `translateY`
    offset.

### Shared Accessible Dropdown Menu Primitive (`KC_MENU_STYLES`)

Use `KC_MENU_STYLES` + `renderMenuPanel()` / `handleMenuKeydown()`
([chrome.ts](../../frontend/src/cards/chrome.ts)) for compact action/overflow
menus (e.g. mobile Settings Hub overflow, Journal entry menu, Actuator pause
picker):

- **Zero private `<ha-*>` elements:** Pure semantic `<button>` / `<a>` items
  inside `role="menu"` with `role="menuitem"` / `role="menuitemradio"` /
  `role="menuitemcheckbox"`.
- **Surface & layering:** `--kc-surface-card`, `--kc-radius-m`,
  `--kc-shadow-popover`, `1px solid var(--kc-divider)`, animated with
  `kc-panel-in` (disabled under `prefers-reduced-motion`).
- **Keyboard & targets:** `ArrowDown` / `ArrowUp` (wrapping), `Home` / `End`,
  `Escape` (close + focus restoration to trigger), `Tab` (close without
  trapping); `min-height: 36px` default and `44px` under
  `@media (pointer: coarse)`.

---

## 3. Color, Contrast, Tonal Surfaces & Forced Colors (WCAG 2.2 AA)

Every card MUST be verified mathematically and visually in **both** Home
Assistant Light Mode (`#ffffff` card, `#f0f0f0` / HA Core `#e5e5e5` secondary,
`#212121` primary text, `#727272` secondary text, `#ffa600` warning, `#db4437`
error) and Dark Mode (`#1c1c1c` card, `#282828` secondary, `#e1e1e1` primary
text, `#9b9b9b` secondary text).

### WCAG 2.2 Level AA Baseline

- **Body, label, and chip text (SC 1.4.3):** `>= 4.5:1` contrast against its
  actual rendered background (`--kc-surface-card`, `--kc-surface-tonal`,
  `--kc-surface-recessed`, or `--kc-tint-*`) in both themes.
- **Icons, borders, switch tracks, focus rings, and graphical indicators
  (SC 1.4.11):** `>= 3.0:1` contrast in both themes.
- **Reflow (SC 1.4.10):** Zero horizontal overflow down to `320px` CSS viewport
  width (in addition to the `360px` card layout baseline).
- **Focus Not Obscured (SC 2.4.11):** Keyboard-focused controls must remain
  unobscured by sticky headers/rails (offset sticky sidebars by
  `calc(var(--header-height, 56px) + 12px)` and isolate stacking), open
  popovers, or adjacent cards.
- **Label in Name (SC 2.5.3):** Every interactive control with visible text
  MUST preserve that exact visible label inside its accessible name.
- **Dragging Movements (SC 2.5.7):** Every drag or scrub gesture (charts,
  timelines, calculators) MUST provide single-pointer and keyboard parity.
- **Target Size (SC 2.5.8):** Hard `>= 24×24px` DOM hitbox minimum on every
  interactive control (including `<kc-tooltip>`), plus `40–44px` under
  `@media (pointer: coarse)` for primary buttons, segmented controls, and menu
  items.

### Tonal Surface & Borderless Contrast Rules

- **Borderless inner containers & labeled buttons:** Use `--kc-surface-tonal`
  (`6%` ink) and `--kc-surface-tonal-hover` (`11%`) for inner panels, KPI
  tiles, actuator tiles (`K4 = b`), chips, and labeled buttons instead of hard
  `1px` perimeter borders.
- **Form controls MUST retain `--kc-control-border`:** `<input>`, `<select>`,
  and `<textarea>` fields MUST keep `1px solid var(--kc-control-border)`
  (`>= 3.59:1` Light / `>= 4.68:1` Dark) to satisfy SC 1.4.11.
- **Selected/active states need a `>= 3.0:1` carrier:** Pair
  `--kc-active-fill` / `--kc-tint-*` with a `>= 3.0:1` accent indicator (such
  as `inset 0 0 0 1.5px var(--kc-primary-accent)`, bold label, or `>= 3.0:1`
  dot/icon) — never rely on a pale pastel fill alone.
- **Separate semantic color from readable text:** Keep primary KPI values,
  status/phase titles, and alert copy in `var(--primary-text-color)` and convey
  semantics via a colored `<ha-icon>`, tinted `36px` badge, dot, `3px` alert
  border, and `--kc-tint-*` fill.
- **Never use raw `--primary-color` (`#03a9f4`), `--warning-color` (`#ffa600`),
  or `--disabled-text-color` (`#bdbdbd`) on Light cards:**
  - Use `var(--kc-primary-ink)` (`60%`) for hover/link text,
    `var(--kc-primary-accent)` (`68%`) for icons & `--kc-focus-ring`, and
    `var(--kc-primary-fill)` (`74%` with `#000`) for filled `.kc-btn-primary`
    CTAs.
  - Use `var(--kc-warn-accent)`, `var(--kc-error-accent)`,
    `var(--kc-info-accent)`, and `var(--kc-ok-accent)` for icons, stripes, and
    dots.
  - Use `var(--kc-subtle-muted)` (`70%` secondary / `30%` primary) over tonal,
    recessed, and tinted surfaces instead of raw `--secondary-text-color` (which
    fails `4.5:1` over light tonal fills).
  - Never dim readable text with container `opacity < 1`.
- **Centralized Forced Colors (`@media (forced-colors: active)`):** Windows
  High Contrast Mode strips borderless M3 tonal fills (`--kc-surface-tonal`,
  `--kc-tint-*`) and inset `box-shadow` active rings. All shared primitives in
  [tokens.ts](../../frontend/src/styles/tokens.ts) include centralized
  `@media (forced-colors: active)` fallbacks using CSS system colors (`Canvas`,
  `CanvasText`, `ButtonBorder`, `ButtonFace`, `ButtonText`, `Field`,
  `FieldText`, `Highlight`, `HighlightText`, `GrayText`, `LinkText`). Card-local
  borderless surfaces or `box-shadow` focus/active indicators MUST provide
  matching card-scoped fallbacks. Never place `transition` or `animation` inside
  `@media (forced-colors: active)`, and reserve `forced-color-adjust: none`
  strictly for semantic color swatches.

### Status Chrome, Hybrid Alerts (`K1 = b`), Hybrid Priority (`K2 = c`) & Halos

- **`36px` tinted header icon badge retires outer `3px` card-edge stripes:**
  Redesigned cards communicate status through the circular `36px` tinted header
  icon badge (`.kc-icon-badge` with `.is-ok`/`.is-info`/`.is-warn`/`.is-error`/
  `.is-muted`) paired with concise semantic header chips — eliminating nested
  parallel vertical stripes.
- **Hybrid Tier-1 Alerts (`K1 = b`):** `.kc-alert-row` uses a borderless M3
  tonal fill (`--kc-tint-error` / `--kc-tint-warn` / `--kc-tint-info`) with a
  `3px` `border-inline-start` urgency accent (`--kc-error-accent` /
  `--kc-warn-accent` / `--kc-info-accent`) and a `1px solid CanvasText` /
  `ButtonBorder` Forced Colors fallback.
- **Hybrid Priority Badge (`K2 = c`):** `<kc-priority-badge>` renders calm
  `P3`/`P4` states as a borderless neutral tonal dot chip (`--kc-surface-tonal`)
  and `P0`/`P1`/`P2` escalations as borderless semantic `--kc-tint-*` pills with
  bold text and a `>= 3.0:1` dot. Opening the rich popover reveals all 5 tiers
  as interactive preview buttons (`ArrowUp`/`ArrowDown`/`Home`/`End`,
  hover/focus/click) updating a height-stabilized `aria-live="polite"`
  explanation panel, plus a section-anchored deep-link to Chapter 15.
- **Halo rule for markers over multi-colored visuals:** Any cursor, needle, or
  crosshair crossing contrasting segments MUST include a contrasting halo
  (`var(--kc-surface-card)` border or dual SVG stroke).

---

## 4. Card Anatomy, 4-Tier Visual Hierarchy & Typography

### 4-Tier Visual Hierarchy

Structure informational and operational cards consistently from highest to
lowest urgency:

1. **Tier 0 — Optional Header (`show_header !== false`):**
   - Dashboard sections place cards beneath an HA `heading` card and pass
     `show_header: false`; standalone cards default to `show_header: true`.
   - Render via `renderCardHeader()` ([cards/chrome.ts](../../frontend/src/cards/chrome.ts)):
     circular `36px` tinted `.kc-icon-badge` (`--kc-badge-size`, `20px` MDI
     icon) + semantic `<h2>` heading landmark (`--kc-card-title-size`,
     `font-weight: 600`; place clickable `<button>` inside `<h2>`, never `<h2>`
     inside `<button>`) + end context pills/actions, separated from the body by
     the kept hairline `1px solid var(--kc-divider)`.
2. **Tier 1 — Active Alerts & Overrides Stack (Always at the Top):**
   - Render active `P0`/`P1` interlocks, hardware faults, unavailable sensors,
     or active overrides directly below the optional header via
     `renderAlertRow()` (`K1 = b`), even when `show_header: false`.
   - Collapse to `0px` height via persistent `renderLiveRegion()` /
     `.kc-live-region.is-empty` when no alerts are active.
3. **Tier 2 — Primary Status, Controls & Secondary Context:**
   - One scannable row: primary state/metric on the start side, next
     transition/countdown/target summary on the end side (`tabular-nums`).
   - Never repeat the same live value across adjacent tiers.
4. **Tier 3 — Core Visualization or Capability-Gated Content:**
   - **Climate charts (`K5 = a`):** Borderless plot area, tinted target band
     with crisp AA boundary strokes, subtle dark-phase shaded column, live dot
     aligned cleanly to the series end, and crisp HTML axes via
     `renderHorizontalAxis()`
     ([components/x_axis.ts](../../frontend/src/components/x_axis.ts)) — never
     proportionally scaled SVG `<text>` on live operational charts.
   - **Field Guide navigation (`K3 = a`):** Borderless pill tabs for the 6
     top-level Field Guide tabs (horizontal scroll-snap on `< 640px`), reserving
     recessed segmented tracks (`KC_SEGMENTED_STYLES`) for 2–4 item in-tab
     switchers.
   - **Actuators (`K4 = b`):** Borderless M3 tonal actuator tiles with `36px`
     tinted icon badge, circular tonal pause button, and tile-aligned outer card
     padding.
   - Omit sections for unconfigured capabilities (zero empty boxes).
5. **Tier 4 — Live Interactive Chips & Tonal Legend:**
   - Separate interactive telemetry/action controls from borderless tonal legend
     chips (`K5 = a`, zero plot-to-legend divider).
   - Every visual color or gradient drawn in a chart/bar MUST have a matching
     swatch in the legend.

### Iconography, Typography & Baseline Discipline

- **100% MDI vector icons (`<ha-icon icon="mdi:...">`):** Never use raw system
  emojis in card UI. Always set `aria-hidden="true"` on decorative icons paired
  with visible text labels.
- **Standard icon sizes:** Header badge `20px` inside `36px` `.kc-icon-badge`;
  primary status/alert `17–18px`; chip/inline control `14–15px`; drill-down
  affordance (`mdi:open-in-new` / `mdi:chevron-right`) `12px`
  (`var(--kc-subtle-muted)` at rest, `var(--kc-primary-accent)` on hover).
- **Readability floor & tabular digits:** Never render UI copy smaller than
  `12px` (`--kc-font-xs`), and keep any SVG `<text>` in static reference
  diagrams legible down to `360px`. Apply `font-variant-numeric: tabular-nums`
  (`.kc-tabular`) to all timestamps, countdowns, percentages, climate readings,
  wattages, and cost figures.
- **2-layer baseline rule for mixed-size text + icons:** Use
  `align-items: baseline` inside an inner `inline-flex` wrapper for mixed
  value + unit spans, centered by an outer `align-items: center` container so
  `<ha-icon>` siblings never pin to `flex-start`.
- **Prose formatting & wrap-safe links:**
  - Emphasize prose words with bold (`<strong>`), never ALL-CAPS (standard
    technical acronyms and decorative CSS eyebrows excepted; enforced by
    [test_i18n.py](../../tests/components/kraut_control/test_i18n.py)).
  - Use `renderExternalLink()` ([cards/chrome.ts](../../frontend/src/cards/chrome.ts))
    and `KC_EXTERNAL_LINK_STYLES` (or `splitTrailingWordForWrap()` in
    [shared/format.ts](../../frontend/src/shared/format.ts)) so the trailing
    word stays bound to `mdi:open-in-new` across line wraps and links pass URL
    scheme validation.

### Bilingual Copy & Typography (`en` / `de`)

- **Single source of truth & codegen pipeline:** Put HA-native strings in
  `custom_components/kraut_control/strings.json` + `translations/de.json`, and
  runtime/card/guide copy in `custom_components/kraut_control/locale/{en,de}.json`
  and `locale/field_guide/{en,de}.json`. Run `make i18n-sync` to regenerate
  `translations/en.json` and `frontend/src/generated/i18n/*.ts`, and read card
  labels via `tCard()` / `resolveCardLabels()`.
- **Shared locale formatters:** Reuse
  [shared/format.ts](../../frontend/src/shared/format.ts) (`formatNumberIntl`,
  `formatInteger`, `formatDecimal`, `formatCompactDecimal`, `formatPercent`,
  `formatDuration`, `formatRemainingFromIso`, `formatRelativeAge`,
  `formatDateTime`, `formatJournalTimestamp`, `formatClimateContext`,
  `formatDashSep`, `formatQuotes`, `formatGeneticsLabel`, `akfDisplayPercent`)
  and backend [i18n.py](../../custom_components/kraut_control/i18n.py).
- **German (`de`) DIN 5008 typography standard:**
  - Insert a non-breaking space (`U+00A0` / `\u00a0`) before units and `%`
    (`24,5 °C`, `1,2 kPa`, `84,7 %`, `145 W`), before numeric duration counts
    (`15 Min.`, `6 Std.`, `7 T.`, `30 s`), inside multi-part abbreviations
    (`z. B.`, `u. a.`), after leading abbreviations (`ca. 20 Min.`, `max. 68 %`),
    and after comparison operators/value labels (`pH 6,0`, `< 1 Min.`).
  - Omit the space on angle degrees (`90°`) and magnifications (`30×–60×`).
  - Use decimal comma (`,`), thousands dot (`.`, e.g., `1.400`), tight en-dash
    (`–`) for numeric ranges (`58–62 %`), spaced en-dash (` – `) for
    parenthetical separators (`formatDashSep("de")`), true minus (`−`,
    `U+2212`, never `−0,0`), horizontal ellipsis (`…`), and German quotes
    (`„…“`, via `formatQuotes()`).
- **English (`en`) idiomatic typography standard:**
  - Use a tight percent sign (`50%`, `84.7%`), decimal point (`.`), thousands
    comma (`,`, e.g., `1,400`), tight en-dash (`–`) for ranges (`58–62%`),
    spaced em-dash (` — `) for parenthetical separators (`formatDashSep("en")`),
    true minus (`−`, never `−0.0`), ellipsis (`…`), and typographic quotes
    (`“…”`, via `formatQuotes()`).
- **Honest countdowns:** Never display `in 0 min` — show `< 1 min` /
  `< 1 Min.` below one minute.

---

## 5. Responsive Layout, Container Queries & RTL

- **320px reflow (SC 1.4.10) & critical widths:** Every card MUST render with
  zero horizontal overflow (`haCard.scrollWidth <= haCard.clientWidth + 1`)
  across `320px` reflow, `360px` mobile, narrow 1-column widths (`372px`,
  `412px`, `440px`, `480px`), split-layout edges (`740px`/`820px`/`840px`), and
  `1280px` desktop, verified in real Chromium under
  [frontend/tests/browser/](../../frontend/tests/browser/).
- **Container queries (`@container`) & `CardWidthController`:** Prefer
  `@container` over `@media` viewport queries. In Home Assistant's 3-column
  Sections layout, a standard `column_span: 1` section is **`360px–430px` wide
  even on desktop monitors**, whereas `column_span: 2` sections are
  `~760px–900px`. Declare `container-type: inline-size` on split-layout columns
  so nested grids respond to column width. When JS breakpoints must align with
  `@container`, use `CardWidthController`
  ([controllers/card_width.ts](../../frontend/src/controllers/card_width.ts))
  which observes `<ha-card>`'s content box directly via `ResizeObserver`.
- **RTL (`dir="rtl"`) completeness:**
  - Default to CSS logical properties (`inset-inline-start`, `padding-inline`,
    `margin-inline-start`, `border-inline-start`, `border-block-start`,
    `text-align: start`).
  - Mirror directional icons (`mdi:open-in-new` on `.kc-ext-link-icon`,
    `mdi:chevron-right` on `.kc-drill-icon`), `.kc-select` chevrons, sliders,
    and custom switches under `:host(:dir(rtl))`. Use
    `handleRovingTabKeydown()` for automatic RTL tablist arrow mirroring.
  - Keep physical `dir="ltr"` on chronological 24h timelines, time-series plots,
    and `<input type="number">` fields so `00:00 → 24:00` axes and signed
    decimal entry stay unambiguous in RTL locales.

---

## 6. Interactivity, Top-Layer Popover Tooltips, WAI-ARIA & Motion

### Interactive Controls, Forms & Confirmation Bars

- **Buttons & menus (`KC_BUTTON_STYLES` + `KC_MENU_STYLES`):** Use
  `.kc-btn-primary` (single primary CTA), `.kc-btn-tonal`, `.kc-btn-secondary`,
  circular `.kc-icon-btn`, and `renderMenuPanel()`. Set `aria-busy="true"`
  during in-flight mutations.
- **Inline confirmation bars (`KC_CONFIRM_BAR_STYLES` + `ConfirmActionController`):**
  Guard irreversible or high-impact actions with an inline confirmation bar
  (`role="region"` or `role="alertdialog"`, `Escape` cancels, focus moves safely
  to Cancel on open and restores to trigger/fallback on close) — never
  `window.confirm()`.
- **Form fields (`KC_SELECT_STYLES` + `KC_INPUT_STYLES`):**
  - Keep `1px solid var(--kc-control-border)` on `<input>`, `<select>`, and
    `<textarea>` (SC 1.4.11).
  - On `<input type="number">`, guard empty/non-decimal input before
    `Number(...)` (`Number("") === 0`) and snap invalid inputs back via Lit's
    `live()`.
  - Hide `<input type="file">` with `.kc-sr-only` + `:focus-within` on its
    `<label>`, never `display: none`.
  - Custom CSS switches (`role="switch"`) must meet SC 1.4.11 (`>= 3.0:1`) in
    both **off** and **on** states across Light, Dark, and Forced Colors.

### Top-Layer Popover Tooltips (`<kc-tooltip>`) & Hitboxes (WCAG 1.4.13 & 2.5.8)

- `<kc-tooltip>` promotes `.kc-tip-bubble` to the browser **Top Layer** via
  `popover="manual"` (`position: fixed; inset: auto; margin: 0; overflow: visible;`),
  so open tooltips escape `ha-card { container-type: inline-size }` stacking
  contexts and never clip behind neighboring Sections cards. A feature-detected
  fallback keeps non-Popover test runtimes (`happy-dom`) fully functional.
- Post-`showPopover()` positioning reads `visualViewport` bounds, clamps
  horizontally (RTL-first inline-start pinning, pinch-zoom `max-width`), flips
  top/bottom when space is tighter, provides an invisible `10px` `::after` hover
  bridge (WCAG 1.4.13), and tracks/dismisses on capture-phase ancestor scroll.
- `<kc-tooltip>` wraps its visual glyph circle (`.kc-tip-glyph`,
  `--kc-tip-size: 18px`) inside a **genuine `>= 24×24px` DOM `<button>`
  hitbox** (`.kc-tip-btn`, `--kc-tip-hit-size: 24px`) satisfying WCAG 2.2 SC
  2.5.8 directly without overlapping negative-inset halos. Never nest
  `<kc-tooltip>` inside a `<button>`, always provide a contextual `label`, and
  verify `0px` hitbox overlap via `assertTooltipClearance()`
  ([browser/_helpers.ts](../../frontend/tests/browser/_helpers.ts)).

### Accessible Fallback Toasts (`toast.ts`)

- `showToast()` dispatches Home Assistant's native `hass-notification` snackbar
  (using a capture-phase `window` probe to avoid duplicate dispatch across
  Shadow DOM). Outside `<home-assistant>`, the fallback toast mounts inside a
  persistent `role="region"` live container (`#kc-fallback-toast-live`), pauses
  auto-dismiss on hover or keyboard focus, clamps delays to the 32-bit timer
  limit (`MAX_TOAST_DURATION_MS`), guards against re-entrant listener races,
  supports `Escape` dismiss, and includes an explicit localized `>= 24×24px`
  Close button (`Schließen` / `Close`).

### Interactive Visualizations, Semantic HTML5 & Live Regions

- Charts and timelines MUST support mouse hover, touch tap/drag, and keyboard
  (`tabindex="0"`, `ArrowLeft`/`ArrowRight`, `Home`/`End`, `Escape`/`blur`),
  exposing a dynamic data-rich `aria-label`.
- **Valid button content & heading landmarks:** Never nest `<div>` or
  `role="heading"` inside `<button>`, and never place `role="listitem"` on
  `<button>`. Render visible card titles as `<h2>` landmarks
  (`renderCardHeader()`), and wrap clickable titles as `<h2><button>…</button></h2>`.
- **Persistent live regions (SC 4.1.3 — never `:empty` on Lit):** Keep
  `role="status"` / `role="alert"` containers persistently mounted via
  `renderLiveRegion()` and `.kc-live-region.is-empty`.
- **Modal & Lightbox focus/error hygiene:** Build photo lightboxes on
  `renderMediaLightbox()` and `MediaLightboxController` (initial focus to Close
  only, safe fallback focus restoration, in-modal errors inside `<dialog>`).
- **Focus-ring shorthand:** `--kc-focus-ring` expands to
  `2px solid var(--kc-primary-accent)`. Always write
  `outline: var(--kc-focus-ring);` — never `outline: 2px solid var(--kc-focus-ring);`.

### Motion Tokens & Reduced Motion

- Use the shared motion tokens from `KC_TOKENS` (`--kc-dur-fast: 120ms`,
  `--kc-dur-normal: 160ms`, `--kc-dur-slow: 220ms`, `--kc-dur-enter: 180ms`,
  `--kc-ease-standard`, `--kc-ease-out`, `@keyframes kc-panel-in`) rather than
  ad-hoc durations.
- Guard every CSS `transition` and `animation` with a selector-matched
  `@media (prefers-reduced-motion: reduce)` rule, and pause continuous
  animations when off-screen or hidden via `AnimationVisibilityController`.
- Hydrate authenticated photo galleries lazily via `MediaLoaderController`.

---

## 7. Honest States, Localized Errors, Lit Lifecycle & Backend Parity

### Resilient Card Chrome & Localized Errors (`errors.ts`)

- **Standard chrome preamble:** Use `renderCardChromeState()`
  ([cards/chrome.ts](../../frontend/src/cards/chrome.ts)) for height-matched
  pulsing skeletons (`aria-busy="true"`), initial `role="alert"` retryable error
  boxes, and calm empty states; use `renderPostLoadErrorBanner()` when a
  background refresh fails *after* initial load so live telemetry is never wiped.
- **Localized HA & KrautControl error codes (`errors.ts`):** Route all WS,
  service, and chunk-load errors through `extractHaErrorMessage(err, fallback, lang)`
  and classify machine error codes with `extractHaErrorCode(err)` /
  `localizeHaErrorCode(code, lang)` (covering numeric HA WS codes `1`–`4`,
  `"Connection lost"`, `"unauthorized"`, `"unknown_command"`, `"timeout"`,
  `"not_found"`, `"unknown_error"`, `"home_assistant_error"`,
  `"service_validation_error"`, and KrautControl WS error codes) — never
  pattern-match English-only error strings.
- **Unavailable hardware:** Never silently substitute scheduled/target values or
  `0` when a backing entity is `unavailable` or `unknown`.

### Card Lifecycle, `KrautWidgetCard`, Lazy Wrappers & Backend Parity

- **Shared `KrautWidgetCard` base class:** Extend `KrautWidgetCard`
  ([cards/base_card.ts](../../frontend/src/cards/base_card.ts)) for WebSocket
  widget cards so `setConfig()` normalization (`asConfigRecord`,
  `cleanConfigString`, `cleanOptionalBoolean`), `set hass` reactivity,
  `getStubConfig()`, `getConfigForm()`, `getCardSize()`, and `getGridOptions()`
  stay consistent across cards (`nav-card.ts` and `field-guide-card.ts` remain
  standalone).
- **Push-first subscriptions & serialized refreshes:** `WidgetDataController`
  prefers `hass.connection.subscribeMessage(...)`, serializes overlapping
  `refresh()` calls cleanly, tracks `user.is_admin` changes, compensates clock
  skew via `server_now_utc`, recovers on `"ready"` reconnect events, and
  deduplicates timed deadline refreshes via `refreshIfBoundaryExpired()`.
- **Display-only `setConfig()` guards:** Only re-subscribe or re-fetch when
  target (`growbox` / `entity` / `scope`) or `language` changed; display-only
  toggles must never spam WS traffic or discard open confirmation UI.
- **Cold-start sizing & Lit-free entrypoint:** Keep `index.ts` → `strategy.ts`
  → `cards/lazy_wrappers.ts` → `cards/meta.ts` → `registry.ts` → `errors.ts` →
  `shared/format.ts` strictly Lit-free. `lazy_wrappers.ts` uses config-aware
  `resolveCardSize()` / `resolveGridOptions()`, localized `spec.cardName(lang)`
  error banners with `extractHaErrorMessage()` and AA focus rings, and `null`
  `set hass` guards.
- **Backend↔Frontend contract parity:**
  - Define every WS payload as a strict `TypedDict` under
    `custom_components/kraut_control/frontend/schemas/` and regenerate
    `frontend/src/generated/ws_types.ts` via `make ws-types`.
  - Emit fresh wall-clock `dt_util.utcnow()` for `server_now_utc`, keep idle
    wall-clock fields excluded from push digests (`subscriptions.py`), align
    rounded displayed metrics with classification thresholds, inspect all
    composite `adapter.watched_entity_ids`, and query HA Recorder with
    `include_start_time_state: true` while splitting polylines across genuine
    `unavailable`/`unknown` gaps.

---

## 8. Card UX Review Checklist

Verify every new or redesigned card against this checklist before merging:

1. **HA-native M3 look & unified primitives:** Uses `KC_TOKENS` (tonal ramp,
   HA radii, spacing/motion tokens), symmetric pill padding + progressive
   `text-box` trim (non-truncated label `<span>`s only), polymorphic resets,
   `KC_MENU_STYLES` (zero private `<ha-*>` elements), `chrome.ts`,
   `KrautWidgetCard`, and MDI `<ha-icon>` only (zero emojis).
2. **Light, Dark & Forced Colors WCAG 2.2 AA contrast:** Verified in Light
   (`#fff`/`#f0f0f0`/`#e5e5e5`) and Dark (`#1c1c1c`/`#282828`) across card,
   `--kc-surface-tonal`, and `--kc-tint-*` surfaces (`>= 4.5:1` text,
   `>= 3.0:1` icons, focus rings, switches, active indicators, and mandatory
   `--kc-control-border` on inputs/selects; no raw `#03a9f4`/`#ffa600`/`#bdbdbd`
   or raw `--secondary-text-color` on tonal surfaces), with centralized and
   card-scoped `@media (forced-colors: active)` fallbacks.
3. **Responsive layout, baselines & RTL:** Zero horizontal overflow at `320px`
   reflow, `360px`, `372–480px`, `740–840px`, and `1280px`; 2-layer baseline
   alignment; nested `@container` + `CardWidthController` alignment; logical CSS
   properties, `:dir(rtl)` mirroring, and `dir="ltr"` on time plots and numeric
   inputs verified.
4. **Approved `K1`–`K5` & top-first urgency:** `36px` tinted header icon badge
   with `<h2>` and hairline header divider; `K1 = b` hybrid alerts (`--kc-tint-*`
   and `3px` `border-inline-start`); `K2 = c` hybrid priority badge with interactive
   `P0`–`P4` preview; `K3 = a` Field Guide pill tabs vs. 2–4 item segmented
   tracks; `K4 = b` borderless M3 tonal actuator tiles aligned with
   `status-card`; `K5 = a` borderless climate plot + tonal legend chips; zero
   metric duplication across adjacent tiers.
5. **Honest hardware & backend parity:** `unavailable`, composite adapters,
   rounding edges, cold-start (`data is None`), fresh `server_now_utc`,
   `ws_types.ts` schema parity, localized `errors.ts` codes, and Recorder
   left-edge/outage boundaries stay in sync with engine invariants.
6. **Drill-down, Top-Layer tooltips, targets & non-drag parity:** Entity chips
   open `more-info`; `<kc-tooltip>` uses Top-Layer `popover="manual"`, stays
   outside `<button>`, exposes a genuine `>= 24×24px` DOM hitbox (`40–44px`
   primary controls under `@media (pointer: coarse)`), and clears `0px` overlap
   in `assertTooltipClearance()`; every drag/scrub control offers single-pointer
   and keyboard parity (SC 2.5.7).
7. **Resilient lifecycle & sizing:** Height-matched skeleton loader, cold-start
   `getCardSize()` matching `meta.ts`, display-only `setConfig()` guards,
   `KrautWidgetCard` + `WidgetDataController` + `ConfirmActionController` +
   `IntervalController` hygiene, sequence-guarded async actions, post-load error
   banner, and Retry recovery.
8. **Accessibility & motion:** Valid HTML5/ARIA (`<h2>` landmarks, no `<div>`
   or `role="heading"` inside `<button>`), persistent live regions
   (`renderLiveRegion()` / `.kc-live-region.is-empty`), Label in Name (SC
   2.5.3), Focus Not Obscured (SC 2.4.11), no empty `title=""`, keyboard
   navigation & focus return, valid `:focus-visible` rings, shared motion
   tokens, selector-matched `prefers-reduced-motion: reduce`, and
   `AnimationVisibilityController` pausing.
9. **Bilingual copy & typography (`en` / `de`):** Concise labels via `tCard()`
   and `locale/*.json`, cached `Intl` / `shared/format.ts` & `i18n.py`
   formatters, typographic minus, German DIN 5008 NBSP/decimal/quote/dash rules,
   idiomatic English typography, no ALL-CAPS emphasis, and Kraut terminology
   enforced.
10. **Quality gates:** Run `make sync` after code/schema/i18n edits and verify
    `make check-full` passes — covering `lint` (Ruff), `hygiene`, `mypy`,
    `export-schema-check`, `i18n-check`, `simulate`, `js-check`
    (`ws-types-check`, Biome, `tsc --noEmit`, `frontend/build.mjs --check`,
    `check:js-syntax`, `svg-check`, Vitest + V8 coverage incl.
    `css_parity.test.ts`), `docs-lint`, `test` (`pytest` `>= 98%` branch
    coverage), and `test-browser` (real Chromium).

---

## Appendix A: KrautControl-Specific Standards & Semantic Palette

### Semantic Accent Palette

| Domain / Meaning | Accent Color / Token | Notes |
| --- | --- | --- |
| Primary action / active focus | `var(--primary-color, #03a9f4)` | Use `var(--kc-primary-ink)` (`60%`) for text/links, `var(--kc-primary-accent)` (`68%`) for icons & focus rings, and `var(--kc-primary-fill)` (`74%` with `#000`) for `.kc-btn-primary` |
| `P0` emergency / light leak / critical fault | `var(--error-color, #e53935)` | Use `var(--kc-error-accent)` (`80%`) for icons/stripes and `var(--kc-tint-error)` (`14%`) for surfaces |
| `P1`–`P2` warning / dimming / inspection / mismatch | `var(--warning-color, #ffa600)` | Use `var(--kc-warn-accent)` (`64%`) for icons/stripes, `var(--kc-tint-warn)` (`14%`) for surfaces, and `var(--primary-text-color)` for copy |
| Optimal / in target band / photoperiod genetics | `#10b981` / `var(--success-color, #4caf50)` | Use `var(--kc-ok-accent)` (`72%`) for icons/dots and `var(--kc-tint-ok)` (`14%`) for surfaces |
| Active cooling / Pre-Dark Purge / info override | `#00acc1` / `var(--info-color, #039be5)` | Use `var(--kc-info-accent)` (`72%`) for icons/stripes and `var(--kc-tint-info)` (`14%`) for surfaces |
| Day period / grow light active | `#fbbf24` → `#f59e0b` | Warm amber bar & active bulb icon |
| Dark period / flowering guard | `#263159` (track), `#5c6bc0` (accent) | Indigo night bar & shield icon |
| Quiet hours / autoflower genetics | `#9575cd` / `#8b5cf6` | Soft violet sub-track & autoflower badge |
| Multi-probe sensor placement | `--kc-placement-canopy` (`#10b981`), `-upper` (`#ef4444`), `-lower` (`#6366f1`), `-controller-probe` (`#a855f7`), `-monitor-only` (`#9ca3af`) | Shared across Climate History probe overlays and Regulated Devices placement chips |

### Dark-Stage Media & Lightbox Surfaces

Controls placed over always-dark media stages (such as `#0d1117` lightboxes in
[media_lightbox.ts](../../frontend/src/components/media_lightbox.ts), camera
previews, or photo captions) MUST declare explicit light-on-dark surface/hover
colors and a dark scrim (`rgba(10, 14, 20, 0.78–0.92)`) instead of inheriting
Light-theme `--kc-state-hover` or `--primary-text-color`, which turn
dark-on-dark on hover in HA Light mode.

### Agronomic Microcopy & Terminology Invariant

- Follow the `"kraut"` terminology invariant from [AGENTS.md](../../AGENTS.md)
  across all user-facing strings, cards, tooltips, and Field Guide chapters
  (enforced automatically by `tools/sync_translations.py`, `test_i18n.py`, and
  `test_field_guide.py`).
- Keep `strings.json` / `translations/{en,de}.json`, `locale/{en,de}.json`,
  `locale/field_guide/{en,de}.json`, and `frontend/src/generated/i18n/*.ts` in
  sync via `make i18n-sync` (and check without writing via `make i18n-check`).
