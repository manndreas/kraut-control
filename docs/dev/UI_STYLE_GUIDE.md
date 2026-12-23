# UI & UX Style Guide

This guide defines the visual, interaction, layout, RTL, accessibility, Lit
lifecycle, backend-parity, and bilingual (`en` / `de`) copy standards for all
KrautControl Lovelace cards (`frontend/src/cards/`), shared UI components
(`frontend/src/components/`), and Python dashboard builders
(`custom_components/kraut_control/frontend/dashboard/`).

Reference implementation:
[light-cycle-card.ts](../../frontend/src/cards/light_cycle/light-cycle-card.ts)
and [light_cycle/styles.ts](../../frontend/src/cards/light_cycle/styles.ts).

---

## 1. Core Philosophy: Home Assistant First

KrautControl cards must feel like **first-party Home Assistant components** —
never like a foreign embedded dashboard.

- **Inherit the active HA theme:** Always build on Home Assistant's CSS custom
  properties (`--ha-card-background`, `--ha-font-size-*`, `--primary-text-color`,
  `--secondary-text-color`, `--divider-color`, `--primary-color`,
  `--warning-color`, `--error-color`, `--info-color`, `--success-color`) via
  `KC_TOKENS` in [tokens.ts](../../frontend/src/styles/tokens.ts).
- **Respect HA layout contracts:** Wrap every card in `<ha-card>`, expose
  accurate `getCardSize()` and `getGridOptions()`
  (`{ columns: "full", rows: "auto" }` so standalone cards fill 100% of both
  `column_span: 1` 12-column and `column_span: 2` 24-column HA Sections grids),
  and let HA's Sections view manage outer margins and section headings.
- **Native drill-down over custom dialogs:** Prefer Home Assistant's native
  `hass-more-info` dialog (`dispatchMoreInfo()`) over inventing duplicate device
  controls inside informational cards. Keep custom dashboard navigation paths
  safe on standalone user dashboards (disable or fall back cleanly when no
  target view exists).
- **Calm normal state, unmistakable exceptions:** Normal operation should look
  quiet and airy like native HA tile cards; safety interlocks, hardware faults,
  and schedule mismatches must stand out immediately at the top of the card.

---

## 2. Design Tokens, Shared Primitives & Surface Architecture

Every Lit card MUST include `KC_TOKENS` as the first entry in
`static override styles = [KC_TOKENS, ...]` and reuse shared style sheets and
helpers instead of copy-pasting diverging card-local CSS. When a pattern is
shared by two or more cards, promote it into
[tokens.ts](../../frontend/src/styles/tokens.ts).

| Token / Primitive | Source | Purpose |
| --- | --- | --- |
| `--kc-font-xs` .. `--kc-font-l` | `KC_TOKENS` | HA-native type scale with a `>= 12px` readability floor |
| `--kc-font-subhead` | `KC_TOKENS` | Card-internal primary status/phase subheading (`0.9375rem` / `15px`), subordinate to HA's `16px` section headings |
| `--kc-card-title-size` | `KC_TOKENS` | Card header title (`var(--ha-font-size-l, 1rem)`) |
| `--kc-lh-tight` / `--kc-lh-normal` | `KC_TOKENS` | Condensed (`1.28`) for headings/pills, normal (`1.45`) for body copy |
| `--kc-radius-s` / `-m` / `-l` / `-pill` | `KC_TOKENS` | Consistent radii (`6px`, `10px`, `12px`, `999px`) |
| `--kc-surface-card` / `--kc-surface-subtle` | `KC_TOKENS` | Card surface & subtle chip/track fill |
| `--kc-divider` / `--kc-border-strong` | `KC_TOKENS` | Hairline separators & interactive control borders |
| `--kc-hover-bg` / `--kc-focus-ring` | `KC_TOKENS` | Unified hover tint & accessible `:focus-visible` outline |
| `--kc-warn-accent` | `KC_TOKENS` | WCAG 2.1 AA amber warning icon/accent (`64%` `--warning-color` mixed with `--primary-text-color`) |
| `KC_CARD_CHROME_STYLES` | `tokens.ts` | Standard `<ha-card>` shell, optional header bar (`.kc-card-header`, `.kc-badge`), utilities (`.kc-tabular`, `.kc-stack`, `.kc-drill-icon`, `.kc-card-footer`), pulsing skeleton, empty states, and error-with-retry box |
| `KC_STATUS_TONE_STYLES` | `tokens.ts` | Shared `3px` start status accent strip (`ha-card::before`) and decoupled `.tone-*` / `.state-tone-*` accent variables |
| `KC_BUTTON_STYLES` | `tokens.ts` | 3-tier HA-native buttons: `.kc-btn-tonal` (`>= 36px` primary action), `.kc-btn-secondary` (`>= 32px` neutral action), `.kc-icon-btn` (`36×36px` icon control + `.is-danger`) |
| `KC_SEGMENTED_STYLES` | `tokens.ts` | Recessed segmented tab/filter track (`.kc-segmented` / `.kc-seg-btn`) for metric, range, and view switchers |
| `KC_SELECT_STYLES` / `KC_INPUT_STYLES` | `tokens.ts` | Matching `40px` `.kc-select`, `.kc-input`, `.kc-textarea`, and `.kc-field-label` form primitives |
| `KC_DIVIDER_LIST_STYLES` | `tokens.ts` | Flat divider-separated rows (`.kc-divider-list` / `.kc-divider-item`) — no box-in-box border soup |
| `KC_ALERT_STYLES` | `tokens.ts` | Inline alerts (`.kc-alert`, `.kc-alert-body`), status alert banners (`.kc-alerts`, `.kc-alert-banner`), and interactive alert-row stacks (`.kc-alert-stack`, `.kc-alert-row*`) |
| `KC_CONFIRM_BAR_STYLES` | `tokens.ts` | Shared inline confirmation bar (`.kc-confirm-bar` + `.is-warn` / `.is-danger`, `.kc-confirm-text`, `.kc-confirm-actions`) |
| `KC_CHIP_STYLES` | `tokens.ts` | Shared status/metadata pills (`.kc-chip`, `.kc-chip.is-compact`, `.kc-chip-truncate`, interactive `button.kc-chip`, semantic `.is-ok`/`.is-warn`/`.is-error`/`.is-info`) |
| `KC_KPI_TILE_STYLES` | `tokens.ts` | Shared responsive KPI grid & polymorphic tile primitives (`.kc-kpi-grid`, `.kc-kpi-tile`, `.kc-kpi-top`, `.kc-kpi-val`) |
| `KC_BULLET_GAUGE_STYLES` | `tokens.ts` | Shared horizontal target-band bullet gauge (`.kc-gauge-track`, `.kc-gauge-band`, `.kc-gauge-needle`) |
| `KC_PRIO_BADGE_STYLES` | `tokens.ts` | Shared `P0`–`P4` controller priority badge (`.kc-prio`, `.kc-prio-dot`, `.prio-p0`–`.prio-p4`, `.prio-none`) |

### `ha-card` Baseline & Elevation

```css
ha-card {
  display: block;
  box-sizing: border-box;
  container-type: inline-size;
  position: relative;
  /* Required whenever <kc-tooltip> or floating popovers are inside the card. */
  overflow: visible;
  padding: 14px 16px;
  color: var(--primary-text-color);
  background: var(--kc-surface-card);
}
```

`KC_TOKENS` elevates `:host(:hover), :host(:focus-within), :host(:has(kc-tooltip[data-open]))`
to `z-index: 20` so open `<kc-tooltip>` bubbles and dropdown menus never clip
underneath neighboring cards in Home Assistant's Sections grid — including on
touch devices where hover is absent.

### Tile-Adjacent Compact Geometry

> [!TIP]
> Compact cards sitting directly above or beside native Home Assistant `tile`
> cards (e.g., `status-card`, `nav-card`) MUST match `hui-tile-card` pixel
> geometry (`min-height: 56px`): `padding: 10px 12px 10px 10px` (placing the
> icon center at `X = 28px` and the left text edge at exact `X = 56px`),
> `36×36px` icon container (`22–24px` icon glyph) + `10px` gap, primary title at
> `14px` (`--kc-font-m`) / `20px` line-height / weight `500`, and secondary copy
> at `12px` (`--kc-font-xs`) / `16px` line-height / weight `400`
> (`10 + 20 + 16 + 10 = 56px`). Native HA draws a `36×36px` tinted circle only
> on interactive-icon tiles (`button`, `switch`, `fan`) and uses a bare `24px`
> icon in the `36×36px` slot on read-only/`select` tiles.

### Polymorphic Reset, Unified Chips & Optical Pill Centering

- **Reset `<button>` UA metrics on polymorphic tiles & chips:** Whenever a
  shared class (`.kc-kpi-tile`, `.kc-chip`) renders as `<button>` when backed by
  an entity and `<div>`/`<span>` otherwise, explicitly set `margin: 0`,
  `font-size`, `line-height`, `min-height`, `justify-content`, and
  `align-items` on the base class so browser `<button>` defaults
  (`line-height: normal`, vertical centering, UA margins) never shift sibling
  baselines or pill heights.
- **Unified chip primitives:** Build status, filter, metadata, and compact
  badges on `.kc-chip` / `.kc-chip.is-compact` (with `.kc-chip-truncate` for
  ellipsized labels), `.kc-badge`, or `.kc-prio` instead of re-declaring
  card-local pill CSS. Keep every template class covered by the static CSS
  parity guard in [css_parity.test.ts](../../frontend/tests/css_parity.test.ts).
- **Optical vertical centering for Roboto pills & buttons:** `Roboto` at `12px`
  has ~`1px` more font-box space below the baseline than above capital letters
  (`fontAscent = 11px`, `capHeight = 9px`, `fontDescent = 3px`), so
  mathematically symmetric padding looks bottom-heavy (especially on `1×` DPR
  and `2×` Retina screens). Counter this with a `+1px` top / `-1px` bottom
  integer optical padding shift (a `2px` top-minus-bottom delta = exact `1px`
  downward content-box shift, avoiding `0.5px` subpixel rounding loss:
  `4px 9px 2px` on `.kc-chip`, `3px 8px 1px` on `.kc-chip.is-compact` /
  `.kc-prio`, `5px 10px 3px` on `.kc-chip.is-filter` / `.kc-seg-btn`,
  `6px 12px 4px` on `.kc-btn-secondary`, `7px 14px 5px` on `.kc-btn-tonal`)
  paired with `transform: translateY(-1px)` on constrained `<ha-icon>` boxes
  (`display: inline-flex; align-items: center; justify-content: center; width: var(--mdc-icon-size); height: var(--mdc-icon-size); line-height: 1`)
  and status dots inside pills. When a card needs narrower or wider horizontal
  padding on a shared pill or button primitive, override **`padding-inline`**
  only — never shorthand `padding:` — so the shared optical `padding-block` is
  never accidentally reset to symmetric values. Constrain `.kc-drill-icon` to
  the same exact `inline-flex` box so chevrons and `mdi:open-in-new` glyphs
  align deterministically with neighboring text.

---

## 3. Color, Contrast & Theming (Light & Dark Mode)

Every card MUST be verified mathematically and visually in **both** Home
Assistant Light Mode (`#ffffff` card, `#f0f0f0` subtle, `#ffa600` warning,
`#db4437` error) and Dark Mode (`#1c1c1c` card, `#282828` subtle).

### Contrast Rules (WCAG 2.1 AA)

- **Body, label, and chip text:** `>= 4.5:1` contrast against its rendered
  background in both themes.
- **Icons, borders, switch tracks, and graphical indicators:** `>= 3.0:1`
  contrast in both themes.
- **Separate semantic color from readable text:** Keep primary KPI values,
  status/phase titles, and alert copy in `var(--primary-text-color)` and convey
  semantics via a colored `<ha-icon>`, dot, `3px` start border, and `10–14%`
  `color-mix()` tint — never color primary text with low-contrast theme accents.
- **Never use raw `--primary-color` (`#03a9f4`), `--warning-color` (`#ffa600`),
  or `--disabled-text-color` (`#bdbdbd`) on Light cards:**
  - HA's default `--primary-color` (`#03a9f4`) yields only **2.63:1** on `#fff`
    — failing both text (`>= 4.5:1`) and UI icon (`>= 3.0:1`) thresholds. Always
    mix with `var(--primary-text-color)`: `60%` primary for hover/link text
    (`>= 4.7:1` Light / `>= 6.9:1` Dark) and `68–72%` primary for icons
    (`>= 4.2:1` Light / `>= 7.6:1` Dark).
  - HA's default `--warning-color` (`#ffa600`) fails AA on white cards; use
    `var(--kc-warn-accent)` for amber icons/accents and
    `var(--primary-text-color)` for alert/chip copy.
  - Standby/muted icon circles (`state-tone-grey`) must use
    `var(--secondary-text-color)` (or a primary-mixed secondary token) instead
    of `--disabled-text-color`.
  - Bright semantic fills, needles, ticks, and legend dots (`#10b981`,
    `#f59e0b`, `#84cc16`) on pale Light surfaces should be mixed toward
    `var(--primary-text-color)` or framed with a contrast hairline
    (`box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-text-color) 18%, transparent)`).
- **Never stack translucent `opacity < 1` over text or place raw
  `--secondary-text-color` over `--kc-surface-subtle`:**
  - Avoid container `opacity < 1` on idle cards/rows containing readable text
    (desaturate only surface, border, or icon chrome instead).
  - Raw `--secondary-text-color` over `--kc-surface-subtle` (`#f0f0f0`) sits at
    only **4.22:1** in Light mode (`< 4.5:1`). Mix subtle panel hints, captions,
    badges, tab counters, and inactive segmented labels toward
    `--primary-text-color` (`70%` secondary / `30%` primary yields `>= 6.0:1` in
    both themes).
- **Calm surface & action hierarchy:** Reserve `.kc-btn-tonal` for primary
  actions and `.kc-btn-secondary` for secondary controls (avoid permanent
  `.is-danger` red borders on resting non-confirmation controls).

### Status Stripes, Escalation & Visual Halos

- **Decouple card escalation from state icon color:** When an active Tier-1
  problem escalates an outer card accent strip (`ha-card::before`), keep the
  controller/device status icon truthful to its own state tone
  (`--kc-state-accent` vs. `--kc-status-accent`) so a yellow maintenance pause
  icon never turns red because of an unrelated device alert.
- **Single `3px` start accent bar hierarchy (no parallel stripes):** Never nest
  two `3px` vertical accent bars inside the same card. If a card uses an outer
  `ha-card::before` `3px` strip (`status-card`, `overview-card`), inner alert
  items must use a clean `1px` perimeter border + colored icon, and
  skeleton/empty/error cards MUST carry `.is-chrome-state` to hide
  `ha-card::before`. Cards without `ha-card::before` use
  `border-inline-start: 3px solid` on inner alert/callout banners.
- **Halo rule for markers over multi-colored visuals:** Any cursor, needle, or
  crosshair crossing both light and dark segments MUST include a contrasting
  halo (e.g., `box-shadow: 0 0 0 1.5px var(--ha-card-background, #fff)` or a
  dual SVG stroke) so it stays crisp across every theme and segment.

---

## 4. Card Anatomy, 4-Tier Visual Hierarchy & Typography

### 4-Tier Visual Hierarchy

Structure informational and operational cards consistently from highest to
lowest urgency:

1. **Tier 0 — Optional Header (`show_header !== false`):**
   - Dashboard sections place cards beneath an HA `heading` card and pass
     `show_header: false`; standalone cards default to `show_header: true`.
   - Start: `<ha-icon>` (`20px`, AA-mixed primary accent) + card title
     (`--kc-card-title-size`, `font-weight: 600`).
   - End: compact context badges/pills, separated from the body by
     `1px solid var(--kc-divider)`.
   - When `show_header: false`, preserve essential context in the live row
     without rendering duplicates.
2. **Tier 1 — Active Alerts & Overrides Stack (Always at the Top):**
   - Render active `P0`/`P1` interlocks, schedule/hardware mismatches,
     unavailable devices, pauses/holds, or active temporary states directly
     below the optional header, even when `show_header: false`.
   - Collapse to `0px` height when no alerts are active.
3. **Tier 2 — Primary Status, Controls & Secondary Context:**
   - One scannable row: primary state/metric on the start side
     (`font-weight: 600`), next transition/countdown/target summary on the end
     side (`tabular-nums`).
   - Never repeat the same live value across adjacent tiers, and fill steady
     states cleanly (e.g., `Continuous dark (0/24)` + `No scheduled switch`).
4. **Tier 3 — Core Visualization or Capability-Gated Content:**
   - Render axis labels, timestamps, and callouts as crisp **HTML** — never as
     proportionally scaled SVG `<text>`.
   - Position axis labels directly on tick coordinates (`position: relative` +
     percentage offsets), never with `justify-content: space-between`.
   - Keep visual bars/tracks at **fixed readable CSS heights** (`>= 24–28px` for
     primary bars, `5px` for sub-tracks) so narrow mobile viewports never squash
     overlays into `2–3px` slivers; place secondary overlays in dedicated
     sub-tracks.
   - Omit sections for unconfigured capabilities (zero empty boxes), and use
     `KC_DIVIDER_LIST_STYLES` inside lists/tables to prevent box-in-box border
     soup.
5. **Tier 4 — Live Interactive Chips & Lightweight Legend:**
   - **Avoid chip soup:** Separate live telemetry/interactive controls (bordered
     pills in a top row) from static schedule/chart legends (flat, unbordered
     inline items below a subtle `1px solid var(--kc-divider)` rule).
   - Every visual color or gradient drawn in a chart/bar MUST have a matching
     swatch in the legend.

### Iconography, Typography & Baseline Discipline

- **100% MDI vector icons (`<ha-icon icon="mdi:...">`):** Never use raw system
  emojis in card UI. Always set `aria-hidden="true"` on decorative icons paired
  with visible text labels.
- **Standard icon sizes:** Card header `20px`; primary status/alert `17–18px`;
  chip/inline control `14–15px`; drill-down affordance (`mdi:open-in-new` /
  `mdi:chevron-right`) `11–12px` (`opacity: 0.78–0.85` at rest so Light contrast
  stays `>= 3.0:1`; `opacity: 1` + AA-mixed primary accent on hover).
- **Readability floor & tabular digits:** Never render text smaller than `12px`
  (`--kc-font-xs`), including SVG labels after `viewBox` scaling at `360px`
  (`cssFontSize * scale >= 12`). Apply `font-variant-numeric: tabular-nums` to
  all timestamps, countdowns, percentages, climate readings, wattages, and cost
  figures.
- **2-layer baseline rule for mixed-size text + icons:** Use
  `align-items: baseline` whenever a value and its unit or secondary tag sit
  side by side (`60 %`, `1.2 kPa`, `Bedroom — Tent A`). Never apply
  `align-items: baseline` directly on a `min-height` flex container or alongside
  `<ha-icon>` siblings — CSS Flexbox pins baseline items to `flex-start` (top
  edge), which misaligns centered icons and leaves excess bottom gap. Always
  wrap mixed text spans in an inner `inline-flex; align-items: baseline` wrapper
  centered by an outer `align-items: center` container.
- **Flush alignment on clickable inline metrics:** Give clickable inline metric
  buttons negative inline-start margin compensation matching their horizontal
  padding so text stays flush with the card's start content edge.
- **Prose formatting & wrap-safe links:**
  - Do not wrap inline measurements or units inside prose sentences in padded
    background pills; style inline code spans in guidance text with
    `padding: 0; background: none; font-weight: 600; font-variant-numeric: tabular-nums`
    and typographic `≤` / `≥` symbols.
  - Emphasize prose words with bold (`<strong>`), never ALL-CAPS (standard
    technical acronyms and decorative CSS eyebrows excepted).
  - Render multi-word links and clickable status titles with `mdi:open-in-new`
    as `display: inline` (never `display: inline-flex` around a wrapping
    `<span>` + `<ha-icon>`) and bind the trailing word + icon inside a
    `white-space: nowrap` span (`splitTrailingWordForWrap` in
    [shared/status.ts](../../frontend/src/shared/status.ts)) so line wraps
    never strand the icon alone.
- **Locale-aware formatting & concise bilingual microcopy (`en` / `de`):**
  - Use shared cached `Intl` formatters in
    [shared/format.ts](../../frontend/src/shared/format.ts)
    (`formatNumberIntl()`, `formatInteger()`, `formatDateTime()`,
    `formatDashSep()`, `formatQuotes()`) with typographic minus (`−`, never
    `−0.0`), German decimal comma, DIN 5008 non-breaking spaces (`\u00a0`)
    before German `%` (`84,7 %` DE vs. `84.7%` EN) and abbreviated duration
    units (`Min.`, `Std.`, `T.`, `s`), spaced en-dashes (` – `) in DE vs.
    ` — ` in EN, and German quotes (`„…“` vs. `“…”`).
  - Keep chip and legend labels concise (especially in German) so pills do not
    wrap awkwardly at `360px`; put detailed explanations into `<kc-tooltip>`.
  - Never display stale-looking `in 0 min` countdowns — show `< 1 min` /
    `< 1 Min.` below 30 seconds.

---

## 5. Responsive Layout, Container Queries & RTL

- **360px mobile baseline & critical intermediate widths:** Every card MUST
  render with zero horizontal overflow
  (`haCard.scrollWidth <= haCard.clientWidth + 1`) across `360px` mobile,
  narrow 1-column desktop/tablet (`412px`, `440px`, `480px`), split-layout edges
  (`840px`/`880px`), and `1280px` desktop, enforced in real Chromium under
  [frontend/tests/browser/](../../frontend/tests/browser/).
- **Container queries (`@container`) & real HA column widths:** Prefer
  `@container` over `@media` viewport queries. In Home Assistant's 3-column
  Sections layout, a standard `column_span: 1` section (including sidebars) is
  **`360px–430px` wide even on desktop monitors**, whereas `column_span: 2`
  sections are `~760px–900px` wide. Treat `~380–430px` as the normal 1-column
  desktop & mobile layout, and reserve wide multi-column tables or 4-across
  grids for `@container (min-width: 560px)` / `680px`.
  - **Nested container contexts on split layouts:** Whenever a card splits into
    2 columns on wide screens, declare `container-type: inline-size` on each
    column/section so nested KPI and field grids respond to *column* width
    instead of full card width.
  - **Align `ResizeObserver` with `<ha-card>` content box:** `@container`
    queries measure `<ha-card>`'s content box (excluding horizontal card
    padding). Any JS `ResizeObserver` paired with a CSS `@container` breakpoint
    MUST observe `<ha-card>` (or the container element itself) via
    `contentRect.width` — never `:host` — and seed initial state in
    `connectedCallback()` rather than mutating reactive properties inside
    `updated()`.
- **RTL (`dir="rtl"`) completeness:**
  - Default to CSS logical properties (`inset-inline-start`, `padding-inline`,
    `margin-inline-start`, `border-inline-start`, `text-align: start`) in
    `tokens.ts` and card stylesheets.
  - Explicitly mirror physical `transform: translateX(...)`, background-positioned
    chevrons (`.kc-select`), directional icons (`mdi:chevron-right`), sliders,
    and switches under `:host(:dir(rtl))`.

---

## 6. Interactivity, Tooltips, WAI-ARIA & Motion

### Interactive Controls, Forms & Confirmation Bars

- **Buttons (`KC_BUTTON_STYLES`):** Use `.kc-btn-tonal` (`>= 36px`),
  `.kc-btn-secondary` (`>= 32px`), and `.kc-icon-btn` (`36×36px`, `.is-danger`
  for destructive icon buttons). Set `aria-busy="true"` during in-flight
  mutations.
- **Inline confirmation bars (`KC_CONFIRM_BAR_STYLES`):** Guard irreversible or
  high-impact actions with an inline confirmation bar (`role="region"` or
  `role="alertdialog"`, `Escape` cancels, focus moves cleanly and restores on
  close) — never browser `window.confirm()`.
- **Segmented tabs & filters (`KC_SEGMENTED_STYLES`):** Use `.kc-segmented` +
  `.kc-seg-btn` (`aria-selected="true"` for `role="tablist"` or
  `aria-pressed="true"` for toggles).
- **Form fields (`KC_SELECT_STYLES` + `KC_INPUT_STYLES`):**
  - Pair `.kc-field-label` with `40px` `.kc-select`, `.kc-input`, and
    `.kc-textarea` controls.
  - On `<input type="number">`, always guard `el.value.trim() === ""` before
    `Number(...)` — in JavaScript `Number("") === 0`, which silently clobbers
    live settings when a user clears a field; snap empty, non-finite, or
    unchanged clamped inputs back to the persisted value.
  - Never hide `<input type="file">` with `display: none` inside a styled
    `<label>` (removes it from keyboard tab order and the accessibility tree);
    use visually-hidden `sr-only` styles plus `:focus-within` on the `<label>`.
  - Custom CSS toggle switches (`role="switch"`) must meet WCAG 1.4.11
    (`>= 3.0:1`) in both **off** and **on** states across Light and Dark themes.

### Tooltips (`<kc-tooltip>`) & Hitboxes (WCAG 2.5.8)

- Keep `overflow: visible` on `ha-card` so popovers never clip. `<kc-tooltip>`
  auto-clamps horizontally (`--kc-tip-shift`), flips vertically when near
  viewport edges, elevates `:host([data-open])`, and dismisses on `Escape`,
  `Tab`, or outside tap.
- Never nest `<kc-tooltip>` inside a `<button>` — mount it as a sibling with a
  contextual `label` (never generic `"Info"`).
- Maintain a touch/pointer hit area of `>= 24×24px` (prefer `>= 28px`, primary
  actions `>= 36px`) on every interactive control — place padding directly
  inside `<button>`, never on a wrapper `<div>` around a `padding: 0` button.
- `<kc-tooltip>` expands its compact trigger circle via `::after { inset: -7px }`
  (`>= 29×29px`). Keep at least `>= 8px` gap between a `<kc-tooltip>` and
  adjacent interactive buttons, avoid negative margins or tight `row-gap` that
  cause halos to collide on wrapped `360px` / `412px` rows, and enforce `0px`
  overlap in Chromium browser tests via `getBoundingClientRect()`.
- Match tooltip trigger sizing and optical vertical alignment to its line:

```css
.my-row kc-tooltip {
  --kc-tip-size: 15px;        /* 16px for 0.95rem+ status rows, 15px for 12px chips/legends */
  --kc-tip-font-size: 10px;
  --kc-tip-gap: 0px;          /* avoid double spacing inside flex containers with gap */
  --kc-tip-offset-y: -0.5px;  /* optical center alignment against cap-height */
}
```

### Interactive Visualizations & Keyboard Access

- Charts and timelines with inspection overlays MUST work across **mouse hover**,
  **touch tap/drag**, and **keyboard** (`tabindex="0"`, `ArrowLeft`/`ArrowRight`,
  `Home`/`End`, `Escape` and `blur` to clear).
- Anchor wide floating inspection pills by zone (`left: 0` near start, centered
  in middle, `right: 0` near end) with `max-width: min(204px, calc(100% - 16px))`
  so they never clip outside the card edge.
- Every visualization container with `role="img"` MUST expose a **dynamic,
  data-rich `aria-label`** summarizing the current state, schedule/targets, and
  next transition — never just the static card title.

### Semantic HTML5, WAI-ARIA, Live Regions & Focus Hygiene

- **Valid button content & heading hierarchy:** Never nest block `<div>`
  elements or `role="heading"` inside `<button>` (`<button>` enforces
  `Children Presentational: True` in WAI-ARIA 1.2), and never put
  `role="listitem"` directly on `<button>` (wrap in
  `<ul><li><button>…</button></li></ul>`). Put phrasing content (`<span>`,
  `<ha-icon>`) inside `<button>`, and wrap clickable card headings as
  `<h2><button>…</button></h2>`. Render unbacked optional tiles/chips as
  `<div>`/`<span>` rather than `<button disabled>`.
- **Persistent live regions (never `:empty` on Lit):** Lit inserts comment
  markers that prevent CSS `:empty` from matching, and screen readers often miss
  updates when `role="status"` / `role="alert"` mounts at the same instant as
  its text. Keep live-region containers persistently mounted when announcements
  change dynamically, collapsing them visually via an `.is-empty` class. Use
  `role="alert"` for critical `P0`/offline-safety banners and
  `role="status" aria-live="polite"` for calm status and scrubbing regions.
- **Modal & Lightbox focus/error hygiene:** Only move focus to a modal's Close
  button on initial open — never steal focus back from `Next`/`Previous` or
  toolbar controls while stepping between items. Ignore modified arrow keys
  (`Alt`/`Ctrl`/`Meta` + arrows), restore focus to a safe fallback if the
  opening trigger was deleted while open, and surface in-modal action errors
  inside the top-layer `<dialog>` (`topSlot`) rather than behind `::backdrop`.
- **Clean, non-duplicated accessible names:**
  - Never repeat status words in `aria-label`, and never toggle both a button's
    visible label (e.g., `"Newest"` / `"Oldest"`) and `aria-pressed`
    simultaneously.
  - Scope repeated row/zone/device controls by item name while preserving WCAG
    2.5.3 Label-in-Name (start `aria-label` with the visible label), and avoid
    overriding rich disclosure button text with a redundant `aria-label`.
  - Associate every `<label for="...">` with a unique input `id`, mark inline
    validation errors with `role="alert"` + `aria-invalid` / `aria-describedby`,
    name every `role="progressbar"` and `role="group"`, add `role="img"` on
    informative `<ha-icon aria-label="...">`, and never put `aria-label` on a
    generic `<div>`/`<span>` without a semantic role.
  - On disabled buttons, omit `"— Open details"` suffixes, omit empty `title=""`
    attributes (pass `nothing`), and hide hover/chevron/drill affordances.
  - Set `aria-controls` only while the referenced element is mounted in the DOM.
- **Focus-ring shorthand & focus return:**
  - `--kc-focus-ring` already expands to `2px solid var(--primary-color, #03a9f4)`.
    Always write `outline: var(--kc-focus-ring);` — never
    `outline: 2px solid var(--kc-focus-ring);` and never pass
    `var(--kc-focus-ring)` into `box-shadow` (browsers silently drop invalid
    shorthands). For inset rings inside `overflow: hidden` cards, use
    `box-shadow: inset 0 0 0 2px <aa-accent>`, and set `outline-offset: -2px` on
    `<summary>` elements inside `overflow: hidden` `<details>`.
  - Wrap `.kc-alert` icon + text in `.kc-alert-body` so dismiss buttons align
    cleanly, and restore focus deterministically to the triggering control (or a
    safe fallback) whenever a confirmation bar or dismissible error closes.

### Reduced Motion & SVG Performance

- Guard every CSS `transition` and `animation` with
  `@media (prefers-reduced-motion: reduce)` and **match or exceed the animated
  rule's selector specificity** (e.g., include modifier classes on the reduced-motion
  override, not just the base class).
- Pause off-screen continuous SVG animations via `IntersectionObserver` and
  quantize dynamic animation durations to avoid continuous style churn.

---

## 7. Honest States, Lit Lifecycle & Backend Parity

### Resilient Card Chrome

- **Loading (Skeleton):** Render a subtle, height-matched pulsing skeleton
  (`aria-busy="true"`, animations disabled under `prefers-reduced-motion`) to
  prevent layout shift (CLS) on hydration.
- **Empty / Not Found:** Display a calm, helpful message explaining what is
  missing or needs configuring.
- **Error Recovery & Refresh Resilience:** Render a `role="alert"` error box
  with `mdi:alert-outline`, the extracted HA error message, and an explicit
  **Retry** button (`mdi:refresh`) that resets backoff and immediately
  re-fetches. When a background refresh fails *after* initial load, show an
  inline dismissible error banner without wiping already-rendered telemetry.
- **Unavailable Hardware & Mismatches:** Never silently substitute scheduled or
  target values (or `0`) when a backing HA entity is `unavailable` or `unknown`.
  Emit an explicit unavailability flag from Python and display `Unavailable` /
  `Nicht verfügbar` honestly. Surface real schedule-vs.-actual contradictions
  while suppressing redundant warnings already explained by an active safety
  interlock or override.

### Card Lifecycle, Sizing, Bundle & Backend Parity

- **Display-only `setConfig()` guards:** Validate and normalize malformed YAML,
  reset cleared optional defaults and stale drafts, and only re-subscribe or
  re-fetch when target (`growbox` / `entity`), `language`, or backend query
  scope changed (`resetForConfig(targetChanged, false, { resync: targetChanged || langChanged })`).
  Purely visual options (`show_header`, `show_camera`, `navigation_path`,
  `journal_path`, `suppress_redundant_alerts`) must never spam WS refetches or
  discard open confirmation UI.
- **Async race guards & reconnect/tab-resume hygiene:** Guard in-flight service
  and WS mutations with a generation/sequence counter against target switches
  and disconnects. Track `_settledSeriesKey` vs. `_inFlightSeriesKey` on history
  fetches so `disconnectedCallback()` cancels stale loading flags cleanly and
  `connectedCallback()` resumes interrupted fetches. Use `IntervalController`
  (`{ pauseWhenHidden: true, onVisible }`) instead of manual `visibilitychange`
  listeners, stop countdown intervals once no future timers remain, and refresh
  `_nowMs` on `connectedCallback()`.
- **Complete fallback watch keys & language resolution:** Keep `_watchKey()`
  entity sets complete so `callWS`-fallback mode never misses state transitions,
  and resolve UI language via
  `config.language` → `hass.locale?.language || hass.language` → `data.language`.
- **Cold-start `getCardSize()` & Lit-free entrypoint:** Before initial WS data
  arrives (`!this._widget.data`), `getCardSize()` MUST match
  `cardMeta(tag).cardSize` so lazy chunk load causes zero masonry height jump.
  Keep the eager bundle entrypoint (`index.ts` → `lazy_wrappers.ts` → `meta.ts`
  → `shared/format.ts`) Lit-free.
- **Backend↔Frontend contract parity:**
  - Emit fresh wall-clock `dt_util.utcnow()` (never a stale coordinator
    `data.snapshot.now_utc`) for `server_now_utc` and active timer filtering so
    client clock-skew compensation stays accurate.
  - Align displayed rounded readings with classification flags and readiness
    states (e.g., never display `24/24 h` while `equilibrium_ready` is `False`,
    and evaluate cold-start `data is None` consistently against unrounded engine
    thresholds).
  - Inspect every `adapter.watched_entity_ids` entry on composite adapters when
    reporting availability, and disable interactive buttons truthfully when
    backing entities or navigation paths are absent.
  - Query HA Recorder history with `include_start_time_state: true` and project
    the pre-window carry-forward point onto `startMs` so flat curves reach the
    left edge cleanly, while breaking polylines across genuine `unavailable` /
    `unknown` outages.

---

## 8. Card UX Review Checklist

Verify every new or redesigned card against this checklist before merging:

1. **HA-native look & unified primitives:** Uses `KC_TOKENS`, HA theme
   variables, shared chip/button/tile primitives (with optical pill padding and
   polymorphic `<button>`/`<div>` resets), and MDI `<ha-icon>` only (zero
   emojis).
2. **Light & Dark WCAG 2.1 AA contrast:** Verified mathematically and visually
   in Light (`#fff`/`#f0f0f0`) and Dark (`#1c1c1c`/`#282828`) (`>= 4.5:1` text,
   `>= 3.0:1` icons/borders/switches — no raw `#03a9f4`/`#ffa600`/`#bdbdbd` or
   raw `--secondary-text-color` on subtle surfaces); markers over colored tracks
   have contrasting halos.
3. **Responsive layout, baselines & RTL:** Zero horizontal overflow at `360px`,
   `412px`, `440px`/`480px`, `840px`/`880px`, and `1280px`; 2-layer baseline
   alignment; logical CSS properties + `:dir(rtl)` mirroring verified.
4. **Top-first urgency & zero duplication:** Active `P0`/`P1` alerts, faults,
   and mismatches appear at the top without nested `3px` stripes; no metric or
   badge is repeated across header, status, and chip tiers.
5. **Honest hardware & backend parity:** `unavailable`, composite adapters,
   rounding edges, cold-start (`data is None`), fresh `server_now_utc`, and
   Recorder left-edge boundaries stay in sync with engine invariants; unbacked
   controls are disabled or rendered non-interactive cleanly.
6. **Drill-down, tooltips & hitboxes:** Entity chips open `more-info`;
   `<kc-tooltip>` stays outside `<button>`, aligns optically, keeps
   `overflow: visible` on `ha-card`, and meets `>= 24×24px` touch targets with
   `0px` halo overlap at `360px`/`412px`.
7. **Resilient lifecycle & sizing:** Height-matched skeleton loader, cold-start
   `getCardSize()` matching `meta.ts`, display-only `setConfig()` guards,
   sequence-guarded async actions, `IntervalController` tab-resume sync,
   post-load refresh error preservation, and Retry recovery.
8. **Accessibility & motion:** Valid HTML5/ARIA (no `<div>` or `role="heading"`
   inside `<button>`), persistent live regions, clean non-duplicated
   `aria-label`s, no empty `title=""`, keyboard support, focus return after
   confirm/dismiss, valid `:focus-visible` rings, and selector-matched
   `prefers-reduced-motion: reduce`.
9. **Bilingual copy & formatting (`en` / `de`):** Concise labels, cached `Intl`
   formatters, typographic minus, DIN 5008 German percent spacing, and
   terminology invariants enforced.
10. **Quality gates:** `make check` (`ruff`, `mypy`, `ws-types`,
    `export-schema-check`, `i18n-check`, `js-check` incl. `css_parity.test.ts`,
    `docs-lint`, `simulate`, `pytest`) and `make test-browser` (real Chromium)
    all pass.

---

## Appendix A: KrautControl-Specific Standards & Semantic Palette

### Semantic Accent Palette

| Domain / Meaning | Accent Color | Notes |
| --- | --- | --- |
| Primary action / active focus | `var(--primary-color, #03a9f4)` | Mix `60%` (text) / `68–72%` (icons) with `--primary-text-color` on Light cards |
| `P0` emergency / light leak / critical fault | `var(--error-color, #e53935)` | Top danger banner, fault badges |
| `P1`–`P2` warning / dimming / inspection / mismatch | `var(--warning-color, #f59e0b)` | Use `var(--kc-warn-accent)` for icons/accents; primary text for copy |
| Optimal / in target band / photoperiod genetics | `#10b981` / `var(--success-color, #4caf50)` | Target bands, healthy status dots |
| Active cooling / Pre-Dark Purge / info override | `#00acc1` / `var(--info-color, #039be5)` | Cyan purge track & info banner |
| Day period / grow light active | `#fbbf24` -> `#f59e0b` | Warm amber bar & active bulb icon |
| Dark period / flowering guard | `#263159` (track), `#5c6bc0` (accent) | Indigo night bar & shield icon |
| Quiet hours / autoflower genetics | `#9575cd` / `#8b5cf6` | Soft violet sub-track & autoflower badge |

### Dark-Stage Media & Lightbox Surfaces

Controls placed over always-dark media stages (such as `#0d1117` lightboxes,
camera previews, or photo captions) MUST declare explicit light-on-dark
surface/hover colors and a dark scrim (`rgba(10, 14, 20, 0.78–0.92)`) instead of
inheriting Light-theme `--kc-hover-bg` or `--primary-text-color`, which turn
dark-on-dark on hover in HA Light mode.

### Agronomic Microcopy & Terminology Invariant

- Follow the `"kraut"` terminology invariant from [AGENTS.md](../../AGENTS.md)
  across all user-facing strings, cards, tooltips, and Field Guide chapters.
- Keep `locale/{en,de}.json` and `locale/field_guide/{en,de}.json` in sync via
  `make i18n-sync`.
