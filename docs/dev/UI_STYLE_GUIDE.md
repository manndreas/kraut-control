# UI & UX Style Guide

This guide defines the visual, interaction, accessibility, and copy standards for
all KrautControl Lovelace cards (`frontend/src/cards/`), shared UI components
(`frontend/src/components/`), and Python dashboard builders
(`custom_components/kraut_control/frontend/dashboard/`).

Reference implementation:
[light-cycle-card.ts](../../frontend/src/cards/light-cycle-card.ts) and
[light_cycle/styles.ts](../../frontend/src/light_cycle/styles.ts).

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
  accurate `getCardSize()` and `getGridOptions()` (`{ columns: 12, rows: "auto" }`),
  and let HA's Sections view manage outer margins and section headings.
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
| `--kc-card-title-size` | `KC_TOKENS` | Card header title (`var(--ha-font-size-l, 1rem)`) |
| `--kc-lh-tight` / `--kc-lh-normal` | `KC_TOKENS` | Condensed (`1.28`) for headings/pills, normal (`1.45`) for body copy |
| `--kc-radius-s` / `-m` / `-l` / `-pill` | `KC_TOKENS` | Consistent radii (`6px`, `10px`, `12px`, `999px`) |
| `--kc-surface-card` / `--kc-surface-subtle` | `KC_TOKENS` | Card surface & subtle chip/track fill |
| `--kc-divider` / `--kc-border-strong` | `KC_TOKENS` | Hairline separators & interactive control borders |
| `--kc-hover-bg` / `--kc-focus-ring` | `KC_TOKENS` | Unified hover tint & accessible `:focus-visible` outline |
| `KC_SELECT_STYLES` | `tokens.ts` | Touch-friendly `40px` `<select>` dropdowns (`.kc-select`) |
| `KC_DIVIDER_LIST_STYLES` | `tokens.ts` | Flat divider-separated rows (`.kc-divider-list` / `.kc-divider-item`) — no box-in-box border soup |
| `KC_ALERT_STYLES` | `tokens.ts` | Inline error & warning banners (`.kc-alert`) |
| `KC_CARD_CHROME_STYLES` | `tokens.ts` | Shared optional header bar (`.kc-card-header`), pulsing skeleton (`.kc-skeleton`), empty state (`.kc-empty-state`), and error-with-retry box (`.kc-error-box`) |

### `ha-card` Baseline

```css
ha-card {
  position: relative;
  /* Required whenever <kc-tooltip> or floating popovers are inside the card. */
  overflow: visible;
  padding: 14px 16px 13px;
  color: var(--primary-text-color);
  background: var(--kc-surface-card);
}
```

> [!TIP]
> **Tile-adjacent compact cards** (e.g., `status-card`, `nav-card`) that sit
> directly above or beside native Home Assistant `tile` cards should mirror
> `hui-tile-card` geometry so icon circles, left text edges, and type weights
> align seamlessly: `padding: 10px 12px`, `36×36px` icon circle (`20px` icon),
> `10px` icon-to-text gap, primary title at `var(--kc-font-m, 0.875rem)` /
> `var(--ha-font-weight-medium, 500)`, and secondary copy at
> `var(--kc-font-xs, 0.78rem)`.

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
- **Avoid raw `--warning-color` / `--error-color` for body text on tinted boxes:**
  HA's default `--warning-color` (`#ffa600`) fails AA on white cards, and
  `#e53935` often falls below AA on tinted dark cards. Use
  `var(--primary-text-color)` for alert/chip text, paired with a colored
  `<ha-icon>`, a `3px` colored left border, and a `10–14%` `color-mix()` tint.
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
    (`opacity: 0.55`, `0.95` + `var(--primary-color)` on hover)
- **Typography:**
  - Never render text smaller than `12px` (`--kc-font-xs`).
  - Apply `font-variant-numeric: tabular-nums` to all timestamps, countdowns,
    percentages, climate readings, wattages, and cost figures so live updates
    never jitter horizontally.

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

### Tooltips (`<kc-tooltip>`)

- Keep `overflow: visible` on `ha-card` so popovers are never clipped.
- Maintain a touch/pointer hit area of `>= 24×24px` (WCAG 2.5.8) — `<kc-tooltip>`
  expands its compact visual circle via `::after { inset: -7px }` (`>= 29×29px`).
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
- Always honor `:focus-visible` (inherited from `KC_TOKENS`) and
  `@media (prefers-reduced-motion: reduce)`.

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

---

## 8. Responsive Layout & Microcopy (`en` / `de`)

- **360px mobile baseline:** Every card MUST render with zero horizontal
  overflow (`haCard.scrollWidth <= haCard.clientWidth + 1`) at `360px` width,
  enforced via real-Chromium Vitest Browser Mode tests in
  [cards.browser.test.ts](../../frontend/tests/browser/cards.browser.test.ts).
- **Container queries over viewport media queries:** Use `@container` (e.g.,
  `680px` threshold for desktop tables/2-column forms vs. stacked mobile rows)
  so cards adapt accurately inside narrow HA dashboard columns regardless of
  window width.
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
2. **Light & Dark contrast:** Visually verified in both Light (`560px`) and Dark
   (`560px`) themes; markers over colored tracks have contrasting halos.
3. **Mobile (`360px`):** Zero horizontal overflow; fixed readable heights on
   bars/charts; no pill soup.
4. **Top-first urgency:** Active P0/P1 alerts, faults, and mismatches appear at
   the top of the card.
5. **Zero duplication:** Same metric/badge is not repeated across header,
   status, and chip tiers.
6. **Honest hardware state:** `unavailable` and schedule/actual mismatches are
   surfaced truthfully.
7. **Drill-down & tooltips:** Entity chips open `more-info`; `<kc-tooltip>`
   triggers align optically with text and keep `overflow: visible` on `ha-card`.
8. **Resilient states:** Skeleton loader (no CLS), clear empty state, error box
   with working Retry button.
9. **Accessibility:** Dynamic `aria-label` on visuals, keyboard support,
   `:focus-visible`, `prefers-reduced-motion`.
10. **Quality gates:** `make js-check`, `make test-browser` (real Chromium),
    `make lint`, `make mypy`, `make docs-lint`, and `pytest` all pass.
