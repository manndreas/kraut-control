import { nothing, render } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  KC_STATUS_CHIPS_STYLES,
  renderStatusContextChips,
  type StatusContextChipsOptions,
} from "../src/components/status_chips.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import type { StatusLocaleStrings, StatusTimerKind } from "../src/shared/status.ts";

const EN_LABELS: StatusLocaleStrings = STATUS_CARD_I18N.en;

function makeOpts(overrides: Partial<StatusContextChipsOptions> = {}): StatusContextChipsOptions {
  return {
    variant: "status",
    conflictChip: null,
    limitedChip: null,
    actionHintChip: null,
    timers: [],
    excludedCount: 0,
    excludedNames: [],
    labels: EN_LABELS,
    openDetailsTitle: EN_LABELS.open_details,
    onOpenEntity: vi.fn(),
    ...overrides,
  };
}

function renderIntoContainer(opts: StatusContextChipsOptions): HTMLDivElement {
  const host = document.createElement("div");
  render(renderStatusContextChips(opts), host);
  return host;
}

describe("status_chips component rendering and edge cases", () => {
  it("returns nothing when all context inputs are absent, blank, or non-finite", () => {
    expect(renderStatusContextChips(makeOpts())).toBe(nothing);

    const invalidCounts = [
      0,
      -1,
      0.9,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];
    for (const excludedCount of invalidCounts) {
      expect(
        renderStatusContextChips(
          makeOpts({
            excludedCount,
            excludedNames: ["Humidifier"],
          }),
        ),
      ).toBe(nothing);
    }

    expect(
      renderStatusContextChips(
        makeOpts({
          conflictChip: { kind: "   ", icon: "mdi:scale-balance", label: "Conflict", detail: "x" },
          limitedChip: {
            isWarning: false,
            icon: "mdi:tune-variant",
            label: "   ",
            detail: "d",
            count: 1,
          },
          actionHintChip: {
            code: "   ",
            isWarning: true,
            icon: "mdi:window-open-variant",
            label: "Open window",
            moreLabel: "+1",
            detail: "d",
            count: 2,
          },
          timers: [
            {
              kind: "maintenance_pause",
              icon: "mdi:pause-circle-outline",
              label: "Maintenance pause",
              remainingLabel: "   ",
              entityId: "sensor.maint",
            },
            {
              kind: "manual_hold",
              icon: "mdi:hand-back-left-outline",
              label: "   ",
              remainingLabel: "5 min left",
              entityId: "sensor.hold",
            },
            {
              kind: "   " as StatusTimerKind,
              icon: "mdi:timer-outline",
              label: "Timer",
              remainingLabel: "5 min left",
            },
          ],
          excludedCount: Number.NaN,
        }),
      ),
    ).toBe(nothing);

    // Also reject conflict with blank label and action hint with blank label
    expect(
      renderStatusContextChips(
        makeOpts({
          conflictChip: { kind: "cooling_vs_humidifying", icon: "", label: "   ", detail: "" },
          actionHintChip: {
            code: "check_filter",
            isWarning: false,
            icon: "",
            label: "   ",
            moreLabel: null,
            detail: "",
            count: 1,
          },
        }),
      ),
    ).toBe(nothing);
  });

  it("renders conflict chip with trimmed values, fallback icon, truncation class, and whitespace-safe tooltip", () => {
    const host = renderIntoContainer(
      makeOpts({
        variant: "overview",
        conflictChip: {
          kind: "  cooling_vs_humidifying  ",
          icon: "   ",
          label: "  Balance: Cooling ↔ Humidity  ",
          detail: "   ",
        },
      }),
    );

    const chip = host.querySelector<HTMLElement>(
      '[data-climate-conflict="cooling_vs_humidifying"]',
    );
    expect(chip).not.toBeNull();
    expect(chip?.classList.contains("ov-chip")).toBe(true);
    expect(chip?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:scale-balance");
    expect(chip?.querySelector(".kc-chip-truncate")?.textContent).toBe(
      "Balance: Cooling ↔ Humidity",
    );
    expect(chip?.querySelector("kc-tooltip")).toBeNull();

    const withDetail = renderIntoContainer(
      makeOpts({
        conflictChip: {
          kind: "dehumidifying_heat_trap",
          icon: "mdi:thermometer-alert",
          label: "Heat-trap guard",
          detail: "  Dehumidifier paused  ",
        },
      }),
    );
    const tip = withDetail.querySelector<HTMLElement>("[data-climate-conflict] kc-tooltip");
    expect(tip?.getAttribute("label")).toBe("Heat-trap guard");
    expect(tip?.getAttribute("text")).toBe("Dehumidifier paused");
  });

  it("renders clickable and static limited-settings chips across info/warning tones, missing details, and fallback icons", () => {
    const onOpenLimited = vi.fn();

    // 1) Clickable warning with empty detail & fallback icon -> omits tooltip, uses open_settings title
    const clickableWarn = renderIntoContainer(
      makeOpts({
        limitedChip: {
          isWarning: true,
          icon: "   ",
          label: "  Safety purge limited  ",
          detail: "   ",
          count: 1,
        },
        onOpenLimitedSettings: onOpenLimited,
      }),
    );
    const warnChip = clickableWarn.querySelector<HTMLElement>(
      'span[data-limited-settings="warning"]',
    );
    const warnBtn = warnChip?.querySelector<HTMLButtonElement>("button.kc-ctx-hint-link");
    expect(warnChip).not.toBeNull();
    expect(warnBtn).not.toBeNull();
    expect(warnChip?.classList.contains("is-warning")).toBe(true);
    expect(warnChip?.classList.contains("kind-limited_warning")).toBe(true);
    expect(warnBtn?.getAttribute("title")).toBe(EN_LABELS.open_settings);
    expect(warnBtn?.querySelector("ha-icon")?.getAttribute("icon")).toBe(
      "mdi:alert-circle-outline",
    );
    expect(warnBtn?.querySelector(".kc-chip-truncate")?.textContent).toBe("Safety purge limited");
    expect(warnChip?.querySelector("kc-tooltip")).toBeNull();
    warnBtn?.click();
    expect(onOpenLimited).toHaveBeenCalledTimes(1);

    // 2) Clickable info with detail and embedded <kc-tooltip> inside chip span (sibling of <button>)
    const clickableInfo = renderIntoContainer(
      makeOpts({
        limitedChip: {
          isWarning: false,
          icon: "",
          label: "Limited by your settings",
          detail: "Exhaust: 40% (target 85%)",
          count: 1,
        },
        onOpenLimitedSettings: onOpenLimited,
      }),
    );
    const infoChip = clickableInfo.querySelector<HTMLElement>('span[data-limited-settings="info"]');
    const infoBtn = infoChip?.querySelector<HTMLButtonElement>("button.kc-ctx-hint-link");
    expect(infoChip?.classList.contains("has-tip")).toBe(true);
    expect(infoChip?.classList.contains("is-interactive")).toBe(true);
    expect(infoBtn?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:tune-variant");
    expect(infoBtn?.querySelector("kc-tooltip")).toBeNull();
    expect(infoBtn?.getAttribute("title")).toBe(
      `Exhaust: 40% (target 85%) · ${EN_LABELS.open_settings}`,
    );
    const infoTip = infoChip?.querySelector<HTMLElement>("kc-tooltip");
    expect(infoTip?.getAttribute("text")).toBe("Exhaust: 40% (target 85%)");

    // 3) Clickable with empty detail AND blank open_settings -> omits empty title=""
    const noTitle = renderIntoContainer(
      makeOpts({
        labels: { ...EN_LABELS, open_settings: "   " },
        limitedChip: {
          isWarning: false,
          icon: "mdi:tune-variant",
          label: "Limited",
          detail: "",
          count: 1,
        },
        onOpenLimitedSettings: onOpenLimited,
      }),
    );
    expect(
      noTitle
        .querySelector<HTMLButtonElement>("[data-limited-settings] button")
        ?.hasAttribute("title"),
    ).toBe(false);

    // 4) Static warning without detail -> omits tooltip cleanly
    const staticWarn = renderIntoContainer(
      makeOpts({
        limitedChip: {
          isWarning: true,
          icon: "mdi:alert-circle-outline",
          label: "Safety purge limited",
          detail: "",
          count: 1,
        },
      }),
    );
    const staticSpan = staticWarn.querySelector<HTMLElement>(
      'span[data-limited-settings="warning"]',
    );
    expect(staticSpan).not.toBeNull();
    expect(staticSpan?.querySelector("kc-tooltip")).toBeNull();
  });

  it("renders navigable and static action hints with overflow badges, busy aria state, and safe empty-title omission", () => {
    const onNavigate = vi.fn();
    const onAction = vi.fn();

    // 1) Navigable warning hint with +2 overflow badge, fallback icon, detail tooltip, and active actions
    const navHost = renderIntoContainer(
      makeOpts({
        actionHintChip: {
          code: "  check_filter  ",
          isWarning: true,
          icon: "   ",
          label: "  Check carbon filter  ",
          moreLabel: "  +2  ",
          detail: "  92% wear  ",
          count: 3,
        },
        actionHintNav: {
          title: "  Open Run & journal  ",
          onNavigate,
        },
        hintActions: {
          busy: false,
          onAction,
        },
      }),
    );

    const chip = navHost.querySelector<HTMLElement>('[data-action-hint="check_filter"]');
    expect(chip).not.toBeNull();
    const navBtn = chip?.querySelector<HTMLButtonElement>('button[data-action="navigate-hint"]');
    expect(navBtn).not.toBeNull();
    expect(navBtn?.getAttribute("title")).toBe("Open Run & journal");
    expect(navBtn?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:lightbulb-on-outline");
    expect(navBtn?.querySelector(".kc-ctx-hint-more")?.textContent).toBe("+2");
    expect(navBtn?.querySelector("kc-tooltip")).toBeNull();
    expect(chip?.querySelector("kc-tooltip")?.getAttribute("text")).toBe("92% wear");

    navBtn?.click();
    expect(onNavigate).toHaveBeenCalledTimes(1);

    const snoozeBtn = chip?.querySelector<HTMLButtonElement>('button[data-action="snooze-hint"]');
    const dismissBtn = chip?.querySelector<HTMLButtonElement>('button[data-action="dismiss-hint"]');
    expect(snoozeBtn?.hasAttribute("aria-busy")).toBe(false);
    expect(snoozeBtn?.getAttribute("aria-label")).toBe(
      `${EN_LABELS.action_hint_snooze}: Check carbon filter`,
    );
    expect(dismissBtn?.getAttribute("aria-label")).toBe(
      `${EN_LABELS.action_hint_dismiss}: Check carbon filter`,
    );

    snoozeBtn?.click();
    dismissBtn?.click();
    expect(onAction).toHaveBeenNthCalledWith(1, expect.any(Event), "check_filter", false);
    expect(onAction).toHaveBeenNthCalledWith(2, expect.any(Event), "check_filter", true);

    // 2) Busy state + blank nav/action titles -> disabled + aria-busy="true", no empty title=""
    const busyAction = vi.fn();
    const busyHost = renderIntoContainer(
      makeOpts({
        labels: {
          ...EN_LABELS,
          action_hint_snooze: "   ",
          action_hint_dismiss: "   ",
        },
        actionHintChip: {
          code: "open_window_dry",
          isWarning: false,
          icon: "mdi:window-open-variant",
          label: "Open window",
          moreLabel: "   ",
          detail: "   ",
          count: 1,
        },
        actionHintNav: {
          title: "   ",
          onNavigate,
        },
        hintActions: {
          busy: true,
          onAction: busyAction,
        },
      }),
    );

    const busyChip = busyHost.querySelector<HTMLElement>('[data-action-hint="open_window_dry"]');
    expect(busyChip?.classList.contains("kind-action_hint_info")).toBe(true);
    expect(busyChip?.querySelector(".kc-ctx-hint-more")).toBeNull();
    expect(busyChip?.querySelector("kc-tooltip")).toBeNull();
    expect(
      busyChip
        ?.querySelector<HTMLButtonElement>('[data-action="navigate-hint"]')
        ?.hasAttribute("title"),
    ).toBe(false);

    const busySnooze = busyChip?.querySelector<HTMLButtonElement>('[data-action="snooze-hint"]');
    const busyDismiss = busyChip?.querySelector<HTMLButtonElement>('[data-action="dismiss-hint"]');
    expect(busySnooze?.disabled).toBe(true);
    expect(busySnooze?.getAttribute("aria-busy")).toBe("true");
    expect(busySnooze?.hasAttribute("title")).toBe(false);
    expect(busySnooze?.getAttribute("aria-label")).toBe("Open window");
    expect(busyDismiss?.disabled).toBe(true);
    expect(busyDismiss?.getAttribute("aria-busy")).toBe("true");
    expect(busyDismiss?.hasAttribute("title")).toBe(false);
    expect(busyDismiss?.getAttribute("aria-label")).toBe("Open window");
    busySnooze?.click();
    busyDismiss?.click();
    expect(busyAction).not.toHaveBeenCalled();

    // 3) Static info hint without hintActions or nav
    const staticHost = renderIntoContainer(
      makeOpts({
        actionHintChip: {
          code: "raise_light",
          isWarning: false,
          icon: "mdi:arrow-up-bold-box-outline",
          label: "Raise light",
          moreLabel: null,
          detail: "",
          count: 1,
        },
      }),
    );
    expect(staticHost.querySelector('[data-action="navigate-hint"]')).toBeNull();
    expect(staticHost.querySelector(".kc-ctx-hint-actions")).toBeNull();
  });

  it("renders timers with trimmed entityId, sanitized class tokens, fallback icon, and non-empty title guards", () => {
    const onOpenEntity = vi.fn();
    const host = renderIntoContainer(
      makeOpts({
        openDetailsTitle: "   ",
        onOpenEntity,
        timers: [
          {
            kind: "maintenance_pause",
            icon: "   ",
            label: "  Maintenance pause  ",
            remainingLabel: "  12 min left  ",
            entityId: "  sensor.tent_pause_ends  ",
          },
          {
            kind: "manual_hold",
            icon: "mdi:hand-back-left-outline",
            label: "Manual hold",
            remainingLabel: "4 min left",
            entityId: "   ",
          },
          {
            kind: "bad kind!" as StatusTimerKind,
            icon: "mdi:timer-outline",
            label: "Custom timer",
            remainingLabel: "< 1 min",
          },
        ],
      }),
    );

    const clickable = host.querySelector<HTMLButtonElement>(
      'button[data-timer-kind="maintenance_pause"]',
    );
    expect(clickable).not.toBeNull();
    expect(clickable?.hasAttribute("title")).toBe(false);
    expect(clickable?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:timer-outline");
    expect(clickable?.querySelector(".kc-chip-truncate")?.textContent).toBe("Maintenance pause");
    expect(clickable?.querySelector(".kc-ctx-timer-rem")?.textContent).toBe("12 min left");
    clickable?.click();
    expect(onOpenEntity).toHaveBeenCalledWith("sensor.tent_pause_ends");

    // Whitespace-only entityId downgrades cleanly to static <span>
    expect(host.querySelector('button[data-timer-kind="manual_hold"]')).toBeNull();
    expect(host.querySelector('span[data-timer-kind="manual_hold"]')).not.toBeNull();

    // Unsafe kind string does not inject arbitrary CSS class names
    const customSpan = host.querySelector<HTMLElement>('span[data-timer-kind="bad kind!"]');
    expect(customSpan).not.toBeNull();
    expect(Array.from(customSpan?.classList ?? []).some((cls) => cls.startsWith("kind-"))).toBe(
      false,
    );
  });

  it("renders clickable and static paused-devices chips with floored counts, filtered names, and title/label fallbacks", () => {
    const onOpenPaused = vi.fn();

    // 1) Clickable with fractional count (floored to 2) and whitespace-only names -> omits tooltip, clean title
    const clickableNoNames = renderIntoContainer(
      makeOpts({
        excludedCount: 2.9,
        excludedNames: ["   ", ""],
        onOpenPausedDevices: onOpenPaused,
      }),
    );
    const chip1 = clickableNoNames.querySelector<HTMLElement>('span[data-paused-count="2"]');
    const btn1 = chip1?.querySelector<HTMLButtonElement>("button.kc-ctx-hint-link");
    expect(chip1).not.toBeNull();
    expect(btn1).not.toBeNull();
    expect(btn1?.querySelector(".kc-chip-truncate")?.textContent).toBe("2 paused");
    expect(btn1?.getAttribute("title")).toBe(EN_LABELS.open_devices);
    expect(chip1?.querySelector("kc-tooltip")).toBeNull();
    btn1?.click();
    expect(onOpenPaused).toHaveBeenCalledTimes(1);

    // 2) Clickable with mixed names and blank open_devices / paused_devices / paused_devices_label fallbacks
    const clickableCustom = renderIntoContainer(
      makeOpts({
        excludedCount: 3,
        excludedNames: ["  Humidifier  ", "", "  Fan "],
        labels: {
          ...EN_LABELS,
          paused_devices: "   ",
          paused_devices_label: "   ",
          open_devices: "   ",
        },
        onOpenPausedDevices: onOpenPaused,
      }),
    );
    const chip2 = clickableCustom.querySelector<HTMLElement>('span[data-paused-count="3"]');
    const btn2 = chip2?.querySelector<HTMLButtonElement>("button.kc-ctx-hint-link");
    expect(chip2?.classList.contains("has-tip")).toBe(true);
    expect(chip2?.classList.contains("is-interactive")).toBe(true);
    expect(btn2?.querySelector(".kc-chip-truncate")?.textContent).toBe("3");
    expect(btn2?.getAttribute("title")).toBe("Humidifier, Fan");
    const tip2 = chip2?.querySelector<HTMLElement>("kc-tooltip");
    expect(tip2?.getAttribute("label")).toBe("3");
    expect(tip2?.getAttribute("text")).toBe("Humidifier, Fan");

    // 3) Clickable with no names AND blank open_devices -> omits empty title=""
    const clickableNoTitle = renderIntoContainer(
      makeOpts({
        excludedCount: 1,
        excludedNames: [],
        labels: { ...EN_LABELS, open_devices: "   " },
        onOpenPausedDevices: onOpenPaused,
      }),
    );
    expect(
      clickableNoTitle
        .querySelector<HTMLButtonElement>('[data-paused-count="1"] button')
        ?.hasAttribute("title"),
    ).toBe(false);

    // 4) Static paused chip with filtered names mounts sibling <kc-tooltip> inside span
    const staticHost = renderIntoContainer(
      makeOpts({
        excludedCount: 1,
        excludedNames: [" ", "Heater"],
      }),
    );
    const staticChip = staticHost.querySelector<HTMLElement>('span[data-paused-count="1"]');
    expect(staticChip).not.toBeNull();
    expect(staticChip?.querySelector("kc-tooltip")?.getAttribute("text")).toBe("Heater");
    expect(staticChip?.querySelector("kc-tooltip")?.getAttribute("label")).toBe(
      EN_LABELS.paused_devices_label,
    );
  });

  it("renders calm startup-grace chip in English and German when startupGraceActive is true", () => {
    const enHost = renderIntoContainer(
      makeOpts({
        startupGraceActive: true,
        lang: "en",
      }),
    );
    const enChip = enHost.querySelector<HTMLElement>('[data-startup-grace="true"]');
    expect(enChip).not.toBeNull();
    expect(enChip?.classList.contains("kind-startup_grace")).toBe(true);
    expect(enChip?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:clock-start");
    expect(enChip?.querySelector(".kc-chip-truncate")?.textContent).toBe("Startup grace");
    expect(enChip?.querySelector("kc-tooltip")?.getAttribute("text")).toContain(
      "initializing after startup",
    );

    const deHost = renderIntoContainer(
      makeOpts({
        variant: "overview",
        startupGraceActive: true,
        lang: "de-DE",
      }),
    );
    const deChip = deHost.querySelector<HTMLElement>('[data-startup-grace="true"]');
    expect(deChip?.classList.contains("ov-chip")).toBe(true);
    expect(deChip?.querySelector(".kc-chip-truncate")?.textContent).toBe("Anlaufphase");
    expect(deChip?.querySelector("kc-tooltip")?.getAttribute("text")).toContain("Sensoren");

    expect(renderStatusContextChips(makeOpts({ startupGraceActive: false }))).toBe(nothing);
  });

  it("exposes borderless Material 3 tonal fills, symmetric padding, text-box trim, Forced Colors, and reduced-motion styles", () => {
    const cssText = KC_STATUS_CHIPS_STYLES.cssText;
    expect(cssText).toContain("min-width: 0");
    expect(cssText).toContain(".kc-ctx-chip > kc-tooltip");
    expect(cssText).not.toContain(".kc-ctx-chip-wrap");
    expect(cssText).toContain(".kc-ctx-timer-rem");
    expect(cssText).toContain("background: var(--kc-tint-warn)");
    expect(cssText).toContain("background: var(--kc-tint-info)");
    expect(cssText).toContain("--kc-ctx-icon: var(--kc-warn-accent)");
    expect(cssText).toContain("--kc-ctx-icon: var(--kc-info-accent)");
    expect(cssText).toContain("padding-block: 3px");
    expect(cssText).toContain("@supports (text-box: trim-both cap alphabetic)");
    expect(cssText).toContain("@media (forced-colors: active)");
    expect(cssText).toContain("prefers-reduced-motion: reduce");
  });
});
