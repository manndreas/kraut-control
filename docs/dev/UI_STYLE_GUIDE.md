# UI & UX Style Guide

This guide defines the visual, interaction, accessibility, and copy standards for
all KrautControl Lovelace cards (`frontend/src/cards/`), shared UI components
(`frontend/src/components/`), and Python dashboard builders
(`custom_components/kraut_control/frontend/dashboard/`).

Reference implementation:
[light-cycle-card.ts](../../frontend/src/cards/light_cycle/light-cycle-card.ts) and
[light_cycle/styles.ts](../../frontend/src/cards/light_cycle/styles.ts).

---

## 1. Core Philosophy: Home Assistant First

KrautControl cards must feel like **first-party Home Assistant components** —
never like a foreign embedded dashboard.

- **Inherit the active HA theme:** Always build on Home Assistant's CSS custom
  properties (`--ha-card-background`, `--ha-font-size-*`, `--primary-text-color`,
  `--secondary-text-color`, `--divider-color`, `--primary-color`,
  `--warning-color`, `--error-color`, `--info-color`, `--success-color`) via
  [tokens.ts](../../frontend/src/styles/tokens.ts).
- **Respect HA layout contracts:** Wrap every card in `<ha-card>`, expose
  accurate `getCardSize()` and `getGridOptions()` (`{ columns: "full", rows: "auto" }`
  so standalone cards fill 100% of both `column_span: 1` 12-column and
  `column_span: 2` 24-column HA Sections grids), and let HA's Sections view
  manage outer margins and section headings.
- **Native drill-down over custom dialogs:** Prefer Home Assistant's native
  `hass-more-info` dialog (`dispatchMoreInfo()`) over inventing duplicate device
  controls inside informational cards.
- **Calm normal state, unmistakable exceptions:** Normal operation should look
  clean and quiet; safety interlocks, hardware faults, and schedule mismatches
  must stand out immediately at the top of the card.

---

## 2. Design Tokens & Shared Primitives

Every Lit card MUST include `KC_TOKENS` as the first entry in
`static override styles = [KC_TOKENS, ...]`.

| Token / Primitive | Source | Purpose |
| --- | --- | --- |
| `--kc-font-xs` .. `--kc-font-xl` | `KC_TOKENS` | HA-native type scale with a `>= 12px` readability floor |
| `--kc-font-subhead` | `KC_TOKENS` | Card-internal primary status/phase subheading (`0.9375rem` / `15px`), subordinate to HA's `16px` section headings |
| `--kc-card-title-size` | `KC_TOKENS` | Card header title (`var(--ha-font-size-l, 1rem)`) |
| `--kc-lh-tight` / `--kc-lh-normal` | `KC_TOKENS` | Condensed (`1.28`) for headings/pills, normal (`1.45`) for body copy |
| `--kc-radius-s` / `-m` / `-l` / `-pill` | `KC_TOKENS` | Consistent radii (`6px`, `10px`, `12px`, `999px`) |
| `--kc-surface-card` / `--kc-surface-subtle` | `KC_TOKENS` | Card surface & subtle chip/track fill |
| `--kc-divider` / `--kc-border-strong` | `KC_TOKENS` | Hairline separators & interactive control borders |
| `--kc-hover-bg` / `--kc-focus-ring` | `KC_TOKENS` | Unified hover tint & accessible `:focus-visible` outline |
| `KC_BUTTON_STYLES` | `tokens.ts` | 3-tier HA-native buttons: `.kc-btn-tonal` (`>= 36px` primary action), `.kc-btn-secondary` (`>= 32px` neutral action), `.kc-icon-btn` (`36×36px` icon control + `.is-danger`) |
| `KC_SEGMENTED_STYLES` | `tokens.ts` | Recessed segmented tab/filter track (`.kc-segmented` / `.kc-seg-btn`) for metric, range, and view switchers |
| `KC_SELECT_STYLES` | `tokens.ts` | Touch-friendly `40px` `<select>` dropdowns (`.kc-select`) |
| `KC_INPUT_STYLES` | `tokens.ts` | Matching `40px` `.kc-input`, `.kc-textarea`, and `.kc-field-label` form primitives |
| `KC_DIVIDER_LIST_STYLES` | `tokens.ts` | Flat divider-separated rows (`.kc-divider-list` / `.kc-divider-item`) — no box-in-box border soup |
| `KC_ALERT_STYLES` | `tokens.ts` | Inline error & warning alerts (`.kc-alert`, `.kc-alert-body`), status alert banners (`.kc-alerts`, `.kc-alert-banner`), and interactive alert-row stacks (`.kc-alert-stack`, `.kc-alert-row*`) |
| `KC_CARD_CHROME_STYLES` | `tokens.ts` | Standard `<ha-card>` shell, optional header bar (`.kc-card-header`), utilities (`.kc-tabular`, `.kc-stack`, `.kc-drill-icon`, `.kc-card-footer`), pulsing skeleton (`.kc-skeleton`, `.kc-skel-circle`, `.kc-skel-lines`), empty states (`.kc-empty-state`, `.kc-empty-box`), and error-with-retry box (`.kc-error-box`) |
| `KC_CONFIRM_BAR_STYLES` | `tokens.ts` | Shared inline confirmation bar (`.kc-confirm-bar` + `.is-warn` / `.is-danger`, `.kc-confirm-text`, `.kc-confirm-actions`) used by Curing, Irrigation, Run, and Journal cards |
| `KC_BULLET_GAUGE_STYLES` | `tokens.ts` | Shared horizontal target-band bullet gauge (`.kc-gauge-track`, `.kc-gauge-band`, `.kc-gauge-needle`) used by Curing RH and Irrigation VWC gauges |
| `KC_PRIO_BADGE_STYLES` | `tokens.ts` | Shared P0–P4 controller priority badge (`.kc-prio`, `.kc-prio-dot`, `.prio-p0`–`.prio-p4`, `.prio-none`) used by Actuators, Overview, and Status cards |
| `KC_CHIP_STYLES` | `tokens.ts` | Shared status/metadata pill chips (`.kc-chip`, interactive `button.kc-chip`, semantic `.is-ok`/`.is-warn`/`.is-error`/`.is-info`) used across cards |
| `KC_KPI_TILE_STYLES` | `tokens.ts` | Shared responsive KPI grid & interactive tile primitives (`.kc-kpi-grid`, `.kc-kpi-tile`, `.kc-kpi-top`, `.kc-kpi-val`) used by Overview, Run, and Phase Tip cards |
| `KC_STATUS_TONE_STYLES` | `tokens.ts` | Shared 3px left status accent strip (`ha-card::before`) and decoupled `.tone-*` / `.state-tone-*` variables used by Status and Overview cards |

### `ha-card` Baseline

```css
ha-card {
  display: block;
  container-type: inline-size;
  position: relative;
  /* Required whenever <kc-tooltip> or floating popovers are inside the card. */
  overflow: visible;
  padding: 14px 16px 13px;
  color: var(--primary-text-color);
  background: var(--kc-surface-card);
}
```

`KC_TOKENS` automatically elevates `:host(:hover), :host(:focus-within)` to
`z-index: 20` so open `<kc-tooltip>` bubbles and dropdown menus never clip
underneath neighboring cards in Home Assistant's Sections grid.

> [!TIP]
> **Tile-adjacent compact cards** (e.g., `status-card`, `nav-card`) that sit
> directly above or beside native Home Assistant `tile` cards MUST match
> `hui-tile-card` pixel geometry (`min-height: 56px`):
> `padding: 10px 12px 10px 10px` (putting the icon center at `X = 28px` and the
> left text edge at exact `X = 56px`), `36×36px` icon container (`22–24px` icon
> glyph) + `10px` gap, primary title at `14px` (`--kc-font-m`) / `20px`
> line-height / weight `500`, and secondary copy at `12px` (`--kc-font-xs`) /
> `16px` line-height / weight `400` (`10 + 20 + 16 + 10 = 56px`). Note that
> native HA draws a `36×36px` tinted circle only on interactive-icon tiles
> (`button`, `switch`, `fan`) and uses a bare `24px` icon in the `36×36px` slot
> on read-only/`select` tiles.

When a pattern (e.g., card header, top alert banner, clickable entity chip,
skeleton loader, or error-with-retry box) is shared by two or more cards,
promote it into [tokens.ts](../../frontend/src/styles/tokens.ts) instead of
copy-pasting diverging CSS.

---

## 3. Color, Contrast & Theming (Light & Dark Mode)

Every card must be verified in **both** Home Assistant Light Mode (`#ffffff`
card, `#ffa600` warning, `#db4437` error) and Dark Mode (`#1c1c1c` card).

### Contrast Rules (WCAG 2.1 AA)

- **Body, label, and chip text:** `>= 4.5:1` contrast against its rendered
  background in both themes.
- **Icons, borders, and graphical indicators:** `>= 3:1` contrast.
- **Avoid raw `--primary-color` (`#03a9f4`), `--warning-color` (`#ffa600`), or
  `--disabled-text-color` (`#bdbdbd`) on Light cards:**
  - HA's default `--primary-color` (`#03a9f4`) yields only **2.63:1** on white
    `#ffffff` cards — failing both text (`>= 4.5:1`) and UI icon (`>= 3.0:1`)
    thresholds. Always mix with `var(--primary-text-color)`:
    `color-mix(in srgb, var(--primary-color, #03a9f4) 60%, var(--primary-text-color))`
    for hover/link text (`>= 4.7:1` Light / `>= 6.9:1` Dark) and `68–72%` for
    icons (`>= 4.2:1` Light / `>= 7.6:1` Dark).
  - HA's default `--warning-color` (`#ffa600`) fails AA on white cards; use
    `var(--kc-warn-accent)` for amber icons/accents and
    `var(--primary-text-color)` for alert/chip text paired with a colored
    `<ha-icon>`, a `3px` colored left border, and a `10–14%` `color-mix()` tint.
  - Standby/muted icon circles (`state-tone-grey`) must use
    `var(--secondary-text-color)` (or a primary-mixed secondary token) rather
    than `--disabled-text-color` so the icon stays `>= 3.0:1` on tinted Light
    backgrounds.
  - Bright semantic fills, needles, ticks, and legend dots (`#10b981`,
    `#f59e0b`, `#84cc16`) on pale Light surfaces should be mixed toward
    `var(--primary-text-color)` or framed with a subtle contrast hairline
    (`box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-text-color) 18%, transparent)`).
  - Do not stack translucent `opacity` (e.g., `0.72 × 0.72` or `0.55` on resting
    row icons) on top of `--secondary-text-color`, and do not place raw
    `--secondary-text-color` directly over `--kc-surface-subtle` (`#f0f0f0`),
    where it already sits at `4.22:1` in Light mode (`< 4.5:1`). Mix subtle
    panel hints, captions, tab counters, and inactive segmented controls toward
    `--primary-text-color` (`70%` secondary / `30%` primary yields `>= 6.0:1`
    in both themes), and mark unavailable or dimmed items via color/iconography
    rather than heavy opacity loss.
  - Controls placed over always-dark media stages (such as `#0d1117` lightboxes
    or photo captions) MUST declare explicit light-on-dark surface/hover colors
    and a dark scrim (`rgba(10, 14, 20, 0.78–0.92)`) instead of inheriting
    Light-theme `--kc-hover-bg` or `--primary-text-color`, which turn
    dark-on-dark on hover in HA Light mode.
- **Crisp primary text + colored icon:** Keep primary status, phase, and device
  titles in `var(--primary-text-color)` paired with a semantic colored
  `<ha-icon>` — do not tint headline text muddy amber/ochre or slate.
- **Decouple card escalation from state icon color:** When an active Tier-1
  problem escalates an outer card accent strip (`ha-card::before`), keep the
  controller/device status icon truthful to its own state tone (`--kc-state-accent`
  vs. `--kc-status-accent`) so a yellow maintenance pause icon never turns red
  because of an unrelated device alert.
- **Single left accent bar hierarchy (no parallel `3px` stripes):** Never nest
  two `3px` vertical left accent bars within the same card. If a card uses an
  outer `ha-card::before` `3px` strip (`status-card`), inner alert items must
  use a clean `1px` perimeter border + colored icon, and skeleton/empty/error
  states must hide `ha-card::before`. Cards without `ha-card::before` use
  `border-left: 3px solid` on inner alert/callout banners.
- **Halo rule for markers over multi-colored visuals:** Any cursor, needle, or
  crosshair crossing both light (amber/day) and dark (indigo/night) segments
  MUST include a contrasting halo (e.g.,
  `box-shadow: 0 0 0 1.5px var(--ha-card-background, #fff)` or a dual SVG
  stroke) so it stays crisp across every theme and segment.

### Semantic Accent Palette

| Domain / Meaning | Accent Color | Notes |
| --- | --- | --- |
| Primary action / active focus | `var(--primary-color, #03a9f4)` | Header icons, active ranges, focus rings, scrubber cursor |
| P0 emergency / light leak / critical fault | `var(--error-color, #e53935)` | Top danger banner, fault badges |
| P1–P2 warning / dimming / inspection / mismatch | `var(--warning-color, #f59e0b)` | Mix with `--primary-text-color` (`~48%` dark amber `#b45309`) when used as text |
| Optimal / in target band / photoperiod genetics | `#10b981` / `var(--success-color, #4caf50)` | Target bands, healthy status dots |
| Active cooling / Pre-Dark Purge / info override | `#00acc1` / `var(--info-color, #039be5)` | Cyan purge track & info banner |
| Day period / grow light active | `#fbbf24` -> `#f59e0b` | Warm amber bar & active bulb icon |
| Dark period / flowering guard | `#263159` (track), `#5c6bc0` (accent) | Indigo night bar & shield icon |
| Quiet hours / autoflower genetics | `#9575cd` / `#8b5cf6` | Soft violet sub-track & autoflower badge |

---

## 4. Card Anatomy & 4-Tier Visual Hierarchy

Structure informational and operational cards consistently from highest to
lowest urgency:

1. **Tier 0 — Optional Header (`show_header !== false`):**
   - Dashboard sections place cards beneath an HA `heading` card and pass
     `show_header: false`; standalone cards default to `show_header: true`.
   - Left: `<ha-icon>` (`20px`, `var(--primary-color)`) + card title
     (`--kc-card-title-size`, `font-weight: 600`).
   - Right: compact context pills (e.g., active growth phase, genetics, growbox
     name), separated from the body by `1px solid var(--kc-divider)`.
   - When `show_header: false`, preserve essential context (such as genetics) in
     the live row without ever rendering duplicates.
2. **Tier 1 — Active Alerts & Overrides Stack (Always at the Top):**
   - Render active P0/P1 interlocks, schedule/hardware mismatches, unavailable
     devices, pauses/holds, or active temporary states (Pre-Dark Purge,
     inspection light) directly below the optional header inside a
     `role="status" aria-live="polite"` container.
   - Omit the container completely (`nothing`) when no alerts are active.
3. **Tier 2 — Primary Status & Secondary Context:**
   - One scannable row: primary state/metric on the left (`font-weight: 600`),
     next transition/countdown/target summary on the right (`tabular-nums`).
   - Never repeat the same live value across adjacent tiers (e.g., show dimmer
     `%` once in the live lamp chip, not also in the schedule phase pill).
   - Use the right slot cleanly even for steady states (e.g.,
     `Continuous dark (0/24)` left + `No scheduled switch` right).
4. **Tier 3 — Core Visualization or Content:**
   - Render axis labels, timestamps, and callouts as crisp **HTML** — never as
     proportionally scaled SVG `<text>`.
   - Position axis labels directly on tick coordinates (`position: relative` +
     percentage offsets), never with `justify-content: space-between` (which
     shifts intermediate labels like `06:00` and `18:00` off their ticks).
   - Keep visual bars/tracks at **fixed readable CSS heights** (`>= 24–28px` for
     primary bars, `5px` for sub-tracks) so narrow mobile viewports never squash
     overlays into unreadable `2–3px` slivers.
   - Place secondary timeline overlays (purge, quiet hours) in dedicated
     sub-tracks instead of overlapping ramps inside the primary bar.
   - Inside lists/tables, use `KC_DIVIDER_LIST_STYLES` instead of nested bordered
     cards ("border soup").
5. **Tier 4 — Live Interactive Chips & Lightweight Legend:**
   - **Avoid chip soup:** Separate live telemetry/interactive controls (bordered
     pills in a top row) from static schedule/chart legends (flat, unbordered
     inline items below a subtle `1px solid var(--kc-divider)` rule).
   - Every visual color or gradient drawn in a chart/bar MUST have a matching
     swatch (`.lc-dot` or gradient pill) in the legend.

---

## 5. Iconography & Typography

- **100% MDI vector icons (`<ha-icon icon="mdi:...">`):** Do **not** use raw
  system emojis (`☀️`, `🌙`, `🛡️`, `🌡️`, `🔦`) in card UI. Emojis render
  inconsistently across OSes, clash with HA's monochrome vector icon language,
  and create noisy screen-reader output.
- **Decorative icons:** Always set `aria-hidden="true"` on `<ha-icon>` elements
  paired with visible text labels.
- **Icon sizes:**
  - Card header icon: `20px`
  - Primary status / alert icon: `17–18px`
  - Chip / inline control icon: `14–15px`
  - Interactive drill-down affordance (`mdi:open-in-new`): `11–12px`
    (`opacity: 0.78` on `--secondary-text-color` / primary-mixed secondary so
    Light contrast stays `>= 3.0:1`; `opacity: 1` + primary-mixed accent on
    hover)
- **Typography:**
  - Never render text smaller than `12px` (`--kc-font-xs`).
  - Apply `font-variant-numeric: tabular-nums` to all timestamps, countdowns,
    percentages, climate readings, wattages, and cost figures so live updates
    never jitter horizontally.
  - **Inline numeric ranges in prose:** Do not wrap inline measurements or units
    inside prose sentences in padded background pills (which create fake
    whitespace inside `(`...`)` and before German compound hyphens like
    `30×-Lupe`); style inline `` `code` `` spans in guidance text with
    `padding: 0; background: none; font-weight: 600; font-variant-numeric: tabular-nums`
    and typographic `≤` / `≥` symbols.
  - **Emphasis = bold, never ALL-CAPS:** Emphasize words in prose, triage hints,
    and warnings with bold (`**…**` / `<strong>`), never by shouting in
    ALL-CAPS (screen readers may spell uppercase words letter by letter, and
    German caps lose noun capitalization cues). Standard technical acronyms
    (`PPFD`, `SCROG`, `HVAC`, `JSON`, `JPEG`, `YAML`, etc.) and CSS decorative
    uppercase section headers (`.eyebrow`, `.ac-scope-heading`) are excepted.
  - **Wrap-safe external links & status drill-down titles (`mdi:open-in-new`):**
    Render multi-word links and clickable status titles as `display: inline`
    (never `display: inline-flex` around a wrapping `<span>` + `<ha-icon>`) and
    bind the trailing word + `<ha-icon>` inside a `white-space: nowrap` span
    (using `splitTrailingWordForWrap` from
    [shared/status.ts](../../frontend/src/shared/status.ts)) so 2-line wraps
    never strand the `↗` icon alone on a new line.

---

## 6. Home Assistant Interactivity, Tooltips & Accessibility

### Entity Drill-Down (`more-info`)

- Whenever a displayed metric, device, or toggle maps to a Home Assistant
  entity ID, render it as a semantic `<button type="button">` that invokes
  `dispatchMoreInfo(this, entityId)` from
  [shared.ts](../../frontend/src/cards/shared.ts).
- Pair clickable chips/legend items with a `title` (localized `"Open details"` /
  `"Details öffnen"`), hover highlight (`--kc-hover-bg`), and subtle
  `mdi:open-in-new` icon so interactivity is discoverable without clutter.

### Interactive Controls, Tabs & Form Inputs

Reuse the shared primitives in [tokens.ts](../../frontend/src/styles/tokens.ts)
across all interactive cards (`actuators`, `camera`, `climate-chart`, `curing`,
`field-guide`, `irrigation`, `journal`, `overview`, `run`, `settings`):

- **Buttons (`KC_BUTTON_STYLES`):**
  - `.kc-btn-tonal` (`min-height: 36px` pill, `primary-color` tint +
    `--primary-text-color`) for primary card actions (*Resume Autopilot*,
    *+ New entry*, *Water now*, *Log burp*, *Run AI Check*).
  - `.kc-btn-secondary` (`min-height: 32px` pill, subtle fill + strong border)
    for secondary/navigation actions (*Open Field Guide*, *Edit*, *Replaced*,
    *Cancel*).
  - `.kc-icon-btn` (`36×36px` rounded square) for compact row actions
    (Pause/Extend/Edit/Delete); add `.is-danger` for destructive actions and
    always guard irreversible deletes/resets with confirmation.
- **Inline confirmation bars:** Guard high-impact actions (*Water now*, *Reset
  lockout*, *Carbon filter replaced*, *Finish / New run*, journal delete) with
  an inline confirmation bar inside the card/row (`role="region"` or
  `role="alertdialog"`, `Escape` cancels, focus moves cleanly) rather than
  browser `window.confirm()` dialogs.
- **Segmented tabs & filters (`KC_SEGMENTED_STYLES`):** Use `.kc-segmented` +
  `.kc-seg-btn` (`aria-selected="true"` for `role="tablist"` or
  `aria-pressed="true"` for filter toggles) so metric switchers, time ranges,
  and view tabs share one recessed HA-native look.
- **Form fields (`KC_SELECT_STYLES` + `KC_INPUT_STYLES`):** Pair `.kc-field-label`
  with `40px` `.kc-select`, `.kc-input`, and `.kc-textarea` controls so mixed
  forms have uniform heights, `10px` radii, and identical focus rings.
  - On `<input type="number">`, always guard `el.value.trim() === ""` before
    `Number(...)` — in JavaScript `Number("") === 0`, which silently clobbers
    live settings when a user clears a field; snap empty, non-finite, or
    unchanged clamped inputs back to the persisted value.
  - Never hide `<input type="file">` with `display: none` inside a styled
    `<label>` (removes it from keyboard tab order and the accessibility tree);
    use visually-hidden `sr-only` styles plus `:focus-within` on the `<label>`.
  - Custom CSS toggle switches (`role="switch"`) must meet WCAG 1.4.11
    (`>= 3.0:1`) in both **off** and **on** states across Light and Dark themes
    (use M3-style `--secondary-text-color` track outline & thumb when off, and
    an AA-mixed primary track + `--kc-surface-card` thumb when on).

### Tooltips (`<kc-tooltip>`)

- Keep `overflow: visible` on `ha-card` so popovers are never clipped.
- `<kc-tooltip>` automatically clamps horizontal viewport overflow (`--kc-tip-shift`),
  flips vertically (`is-top` <-> `is-bottom`) when within `8px` of the top or
  bottom viewport edge, and elevates `:host([data-open])` above sibling pills.
- Maintain a touch/pointer hit area of `>= 24×24px` (WCAG 2.5.8) on every
  interactive control — place padding directly inside `<button>` (never on a
  wrapper `<div>` around a `padding: 0` button, which shrinks 1-line buttons
  below `24px` and leaves dead borders).
- `<kc-tooltip>` expands its compact visual circle via `::after { inset: -7px }`
  (`>= 29×29px`). Keep at least `>= 8px` horizontal gap between a `<kc-tooltip>`
  and adjacent interactive buttons, and avoid negative margins or tight flex
  `row-gap` that cause `::after` halos to overlap neighboring rows when chips
  or legends wrap at `360px` / `412px`. Enforce zero overlap in Chromium browser
  tests via `getBoundingClientRect()`.
- Match tooltip button sizing and optical vertical alignment to its surrounding
  line using the component custom properties:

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
  `Home`/`End`, `Escape` to clear, `blur` to clear).
- Anchor wide floating inspection pills by zone (`left: 0` near start, centered
  in middle, `right: 0` near end) with `max-width: 100%` so they never clip
  outside the card edge.
- Every visualization container with `role="img"` MUST expose a **dynamic,
  data-rich `aria-label`** summarizing the current state, schedule/targets, and
  next transition — never just the static card title.

### Semantic HTML5, WAI-ARIA & Focus Hygiene

- **Valid button content & heading hierarchy:** Never nest block `<div>`
  elements or `role="heading"` inside `<button>` (`<button>` enforces
  `Children Presentational: True` in WAI-ARIA 1.2, stripping heading semantics),
  and never put `role="listitem"` directly on `<button>` (which overrides the
  interactive `button` role — wrap in `<ul><li><button>…</button></li></ul>`
  instead). Put phrasing content (`<span>`, `<ha-icon>`) inside `<button>`, and
  wrap clickable card headings as `<h2><button>…</button></h2>`.
- **Modal & Lightbox focus/error hygiene:** Only move focus to a modal's Close
  button on initial open — never steal focus back from `Next`/`Previous` or
  toolbar controls while stepping between items inside an open dialog. Ignore
  modified arrow keys (`Alt`/`Ctrl`/`Meta` + `ArrowLeft`/`ArrowRight`), restore
  focus to a safe fallback if the opening trigger was deleted while the modal
  was open, and surface in-modal action errors inside the top-layer `<dialog>`
  (`topSlot`) rather than solely behind `::backdrop`.
- **Clean, non-duplicated accessible names:**
  - Never repeat status words in `aria-label` (e.g., avoid
    `"Temp —, Unavailable, Unavailable"`), and never toggle both a button's
    visible label (e.g. `"Newest"` / `"Oldest"`) and `aria-pressed`
    simultaneously (which announces double negations like `"Oldest, not
    pressed"`).
  - Scope multi-zone / multi-jar / multi-device / multi-row controls by item
    name while preserving WCAG 2.5.3 Label-in-Name (start `aria-label` with the
    visible label).
  - Always associate every `<label for="...">` with a unique input `id` in
    dynamic inline-edit forms, mark inline validation messages with
    `role="alert"` + `aria-invalid` / `aria-describedby`, give every
    `role="progressbar"` and `role="group"` an accessible name, add `role="img"`
    whenever an informative `<ha-icon>` carries an `aria-label`, and never put
    `aria-label` on a generic `<div>` / `<span>` without a semantic role.
  - On disabled buttons, omit `"— Open details"` suffixes, omit empty `title=""`
    attributes (pass `nothing`), and hide hover/chevron/drill affordances.
  - Set `aria-controls` only while the referenced element is actually mounted
    in the DOM.
  - Use `role="alert"` for critical P0/offline-safety banners and
    `role="status" aria-live="polite"` for calm alert/status regions and
    keyboard-scrubbing live regions.
- **Alert layout & focus return:** Wrap `.kc-alert` icon + text in
  `.kc-alert-body` so dismiss buttons align cleanly; whenever an inline
  confirmation bar or dismissible error closes, restore focus deterministically
  to the triggering control (or a safe fallback button).
- Always honor `:focus-visible` (inherited from `KC_TOKENS`) and
  `@media (prefers-reduced-motion: reduce)`. Never pass `var(--kc-focus-ring)`
  into `box-shadow` (it is a `2px solid ...` `outline` shorthand and is
  silently dropped by browsers inside `box-shadow`); for inset rings inside
  `overflow: hidden` cards, use `box-shadow: inset 0 0 0 2px <aa-accent>` with
  a contrast-safe primary mix (`>= 3.0:1` Light & Dark), and set
  `outline-offset: -2px` on `<summary>` elements inside `overflow: hidden`
  `<details>` containers so focus outlines are never clipped.

---

## 7. Honest States: Loading, Empty, Error & Unavailable

- **Loading (Skeleton):** Render a subtle, height-matched pulsing skeleton
  (`aria-busy="true"`, animations disabled under `prefers-reduced-motion`) rather
  than a single line of plain text so the dashboard suffers zero layout shift
  (CLS) on hydration.
- **Empty / Not Found:** Display a calm, helpful message in `--secondary-text-color`
  explaining what is missing or needs configuring.
- **Error Recovery:** Render a `role="alert"` error box with
  `mdi:alert-outline`, the extracted HA error message, and an explicit **Retry**
  button (`mdi:refresh`) that resets backoff and immediately re-fetches.
- **Unavailable Hardware:** Never silently substitute scheduled or target values
  when a backing HA entity is `unavailable` or `unknown`. Emit an explicit
  unavailability flag from the Python widget payload and display
  `Unavailable` / `Nicht verfügbar` honestly.
- **Schedule vs. Actual Mismatches:** Surface real contradictions clearly (e.g.,
  lamp ON during flowering dark period without inspection light = danger banner),
  while suppressing redundant mismatch warnings when an active safety interlock
  or override (e.g., P0 thermal shutoff, inspection light) already explains the
  hardware state.

### Card Lifecycle, Sizing & Backend Parity

- **Display-only `setConfig()` guards:** Only re-subscribe or re-fetch when the
  target (`growbox` / `entity`), `language`, or backend query scope changed
  (`resetForConfig(targetChanged, false, { resync: targetChanged || langChanged })`).
  Purely visual options (`show_header`, `show_camera`, `navigation_path`,
  `journal_path`, `suppress_redundant_alerts`) must never spam WS refetches or
  discard open confirmation UI.
- **Async race guards & reconnect/tab-resume hygiene:** Guard in-flight service
  and WS mutations with a generation/sequence counter against target switches
  and disconnects. Use `IntervalController` (`{ pauseWhenHidden: true, onVisible }`)
  instead of manual `visibilitychange` listeners, stop countdown intervals once
  no future timers remain, and refresh `_nowMs` on `connectedCallback()`.
- **Cold-start `getCardSize()` parity:** Before initial WS data arrives
  (`!this._widget.data`), `getCardSize()` must match `cardMeta(tag).cardSize`
  (used by lazy wrappers) so chunk load does not cause a masonry height jump.
- **Backend↔Frontend contract parity:**
  - Emit fresh wall-clock `dt_util.utcnow()` (never a stale coordinator
    `data.snapshot.now_utc`) for `server_now_utc` and active timer filtering so
    client clock-skew compensation stays accurate.
  - Align displayed rounded readings with classification flags and readiness
    states (e.g., never display `24/24 h` while `equilibrium_ready` is `False`,
    and evaluate cold-start `data is None` consistently against unrounded
    engine thresholds).
  - Inspect every `adapter.watched_entity_ids` entry on composite adapters when
    reporting availability, and disable interactive buttons truthfully when
    backing entities or navigation paths are absent.

---

## 8. Responsive Layout & Microcopy (`en` / `de`)

- **360px mobile baseline:** Every card MUST render with zero horizontal
  overflow (`haCard.scrollWidth <= haCard.clientWidth + 1`) at `360px` width,
  enforced via real-Chromium Vitest Browser Mode tests under
  [frontend/tests/browser/](../../frontend/tests/browser/).
- **Container queries & real HA section column widths:** Always use `@container`
  over `@media` viewport queries. In Home Assistant's 3-column `sections` layout,
  a standard `column_span: 1` section (including sidebars) is **`360px–430px`
  wide even on desktop monitors**, whereas `column_span: 2` sections are
  `~760px–900px` wide. Treat `~380–430px` as the normal 1-column desktop &
  mobile layout, and reserve wide multi-column tables or 4-across grids for
  `@container (min-width: 560px)` / `680px`.
- **Concise bilingual microcopy (`locale/{en,de}.json`):**
  - Keep chip and legend labels concise (especially in German, e.g., `Rampe`,
    `Blüte-Schutz`) so pills do not wrap awkwardly on `360px` screens; put full
    agronomic explanations into `<kc-tooltip>`.
  - Never display stale-looking `in 0 min` countdowns — show `< 1 min` /
    `< 1 Min.` below 30 seconds.
  - Follow the `"kraut"` terminology invariant from
    [AGENTS.md](../../AGENTS.md) across all user-facing strings.

---

## 9. Card UX Review Checklist

Verify every new or redesigned card against this checklist before merging:

1. **HA-native look:** Uses `KC_TOKENS`, HA theme variables, and MDI `<ha-icon>`
   only (zero system emojis).
2. **Light & Dark contrast:** Verified mathematically and visually in both Light
   (`#fff`/`#f0f0f0`) and Dark (`#1c1c1c`/`#282828`) themes (`>= 4.5:1` text,
   `>= 3.0:1` icons/borders/indicators — no raw `#03a9f4`/`#ffa600`/`#bdbdbd`
   failures in Light); markers over colored tracks have contrasting halos.
3. **Mobile (`360px` / `412px`) & hitboxes:** Zero horizontal overflow; fixed
   readable heights on bars/charts; no pill soup; all interactive buttons
   `>= 24×24px` with `0px` overlap against `<kc-tooltip>` (`-7px`) halos.
4. **Top-first urgency:** Active P0/P1 alerts, faults, and mismatches appear at
   the top of the card.
5. **Zero duplication:** Same metric/badge is not repeated across header,
   status, and chip tiers.
6. **Honest hardware & backend parity:** `unavailable`, composite adapters,
   rounding edges, cold-start (`data is None`), and fresh `server_now_utc` stay
   in sync with engine invariants; buttons without backing entities/paths are
   disabled cleanly.
7. **Drill-down & tooltips:** Entity chips open `more-info`; `<kc-tooltip>`
   triggers align optically with text and keep `overflow: visible` on `ha-card`.
8. **Resilient lifecycle & sizing:** Height-matched skeleton loader, cold-start
   `getCardSize()` matching `meta.ts`, display-only `setConfig` guards,
   sequence-guarded async actions, `IntervalController` tab-resume sync, and
   error box with working Retry button.
9. **Accessibility:** Valid HTML5/ARIA (no `<div>` or `role="heading"` inside
   `<button>`), clean non-duplicated `aria-label`s, no empty `title=""`,
   keyboard support, focus return after confirm/dismiss, `:focus-visible`, and
   `prefers-reduced-motion`.
10. **Quality gates:** `make js-check`, `make test-browser` (real Chromium),
    `make lint`, `make mypy`, `make docs-lint`, and `pytest` all pass.
