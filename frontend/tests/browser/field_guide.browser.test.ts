/**
 * Real-Chromium Vitest Browser Mode tests for `custom:kraut-control-field-guide-card`:
 * responsive container layouts, botanical SVGs and interactive charts, multi-tent switching,
 * direct-tab CSS adoption, admin-gated Setup Reset, multi-turn AI Grow Check with Save-to-Journal,
 * horizontal scroll-strip LTR/RTL chevrons, keyboard navigation, `<ha-card lang>`, and a11y.
 */

import { describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import { KrautControlFieldGuideCard } from "../../src/cards/field_guide/field-guide-card.ts";
import { createMockHass } from "../fixtures/payloads.ts";
import {
  assertZeroOverflow,
  installFieldGuideLocaleFetchMock,
  mountInWrapper,
  nextFrame,
  setupBrowserSuite,
  tipHitbox,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

type ElementCtor<T extends Element> = abstract new (...args: never[]) => T;

function requireShadowRoot(card: KrautControlFieldGuideCard): ShadowRoot {
  const root = card.shadowRoot;
  expect(root, "Expected Field Guide shadowRoot to be attached").not.toBeNull();
  if (!root) {
    throw new Error("Expected Field Guide shadowRoot to be attached");
  }
  return root;
}

function requireSelector<T extends Element>(
  root: ParentNode,
  selector: string,
  ctor: ElementCtor<T>,
): T {
  const el = root.querySelector(selector);
  expect(el, `Expected element matching "${selector}"`).not.toBeNull();
  if (!(el instanceof ctor)) {
    throw new Error(`Expected "${selector}" to match ${ctor.name}`);
  }
  return el;
}

function requireById<T extends HTMLElement>(root: ShadowRoot, id: string, ctor: ElementCtor<T>): T {
  const el = root.getElementById(id);
  expect(el, `Expected element #${id}`).not.toBeNull();
  if (!(el instanceof ctor)) {
    throw new Error(`Expected #${id} to be an instance of ${ctor.name}`);
  }
  return el;
}

async function waitUntil(
  host: KrautControlFieldGuideCard,
  predicate: () => boolean,
  description: string,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = performance.now() + Math.max(0, timeoutMs);
  for (;;) {
    await nextFrame(host);
    if (predicate()) {
      return;
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      break;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(16, remaining)));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${description}`);
}

async function mountResponsiveFieldGuide(localeBase = "/__browser_fg_locale", widthPx = 820) {
  const restoreFetch = installFieldGuideLocaleFetchMock(`${localeBase}/`);
  const card = new KrautControlFieldGuideCard();
  const { wrapper, cleanup } = mountInWrapper(widthPx, card);
  try {
    card.setConfig({
      type: "custom:kraut-control-field-guide-card",
      language: "en",
      available_locales: ["en", "de"],
      locale_base_url: localeBase,
      tent_contexts: [
        {
          entry_id: "fg-e1",
          name: "Browser Flower Tent",
          phase: "early_flower",
          genetics: "photoperiod",
          is_lights_on: true,
          ai_task_entity: "ai_task.local",
          targets: {
            day_temp_c: [24, 25],
            night_temp_c: [20, 21],
            rh_pct: [48, 52],
            max_rh_pct: 58,
            vpd_kpa: [1.2, 1.4],
            dli: [40, 50],
            dp_spread_c: 3.0,
            hours_on: 12,
          },
          entities: {
            status: "sensor.fg_status",
            temp: "sensor.fg_temp",
            rh: "sensor.fg_rh",
            vpd: "sensor.fg_vpd",
            dp_spread: "sensor.fg_dp",
            condensation_risk: "binary_sensor.fg_cond",
            dli: "sensor.fg_dli",
          },
        },
        {
          entry_id: "fg-e2",
          name: "Browser Dry Tent",
          phase: "drying",
          genetics: "photoperiod",
          is_lights_on: false,
        },
      ],
      setup_advisor: [
        {
          growbox: "Browser Flower Tent",
          setup_stage: "precision",
          observed_hours: 96,
          warmup_hours: 72,
          warmup_complete: true,
          i18n: {
            en: {
              setup_stage_label: "Precision Autopilot",
              capabilities: [
                {
                  subsystem: "light",
                  label: "Grow light",
                  tier: "variable",
                  tier_code: "T4",
                  tier_label: "Variable / Loop",
                  importance: "core",
                  importance_label: "Core",
                  advisor_status: "",
                  detail: "0 W power relay, PPFD sensor",
                },
                {
                  subsystem: "dehumidification",
                  label: "Dehumidification",
                  tier: "none",
                  tier_code: "T0",
                  tier_label: "Not configured",
                  importance: "high",
                  importance_label: "High",
                  advisor_status: "bottleneck",
                  recommendation_code: "add_dehumidifier",
                  detail: "",
                },
                {
                  subsystem: "heating",
                  label: "Heating",
                  tier: "none",
                  tier_code: "T0",
                  tier_label: "Not configured",
                  importance: "situational",
                  importance_label: "Situational",
                  advisor_status: "room_ok",
                  advisor_status_label: "Not needed for your room",
                  detail: "",
                },
                {
                  subsystem: "cooling",
                  label: "Cooling",
                  tier: "none",
                  tier_code: "T0",
                  tier_label: "Not configured",
                  importance: "situational",
                  importance_label: "Situational",
                  advisor_status: "",
                  detail: "",
                },
              ],
              recommendations: [
                {
                  code: "add_dehumidifier",
                  priority: "P1",
                  title: "Dehumidifier (Lung Room)",
                  reason: "Humidity exceeded target for 18.4% of the last 96 h.",
                },
              ],
            },
          },
        },
        {
          growbox: "Browser Dry Tent",
          setup_stage: "full",
          observed_hours: 120,
          warmup_hours: 72,
          warmup_complete: true,
          i18n: {
            en: {
              setup_stage_label: "Full Autopilot",
              capabilities: [
                {
                  subsystem: "light",
                  label: "Grow light",
                  tier: "none",
                  tier_code: "T0",
                  tier_label: "Not configured",
                  importance: "not_needed",
                  importance_label: "Not needed",
                  advisor_status: "not_needed",
                  advisor_status_label: "Not needed for this phase",
                  detail: "",
                },
              ],
              recommendations: [],
            },
          },
        },
      ],
    });
    card.hass = createMockHass({
      language: "en",
      states: {
        "sensor.fg_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.fg_temp": { state: "24.5" },
        "sensor.fg_rh": { state: "63" },
        "sensor.fg_vpd": { state: "1.28" },
        "sensor.fg_dp": { state: "1.4" },
        "binary_sensor.fg_cond": { state: "on" },
        "sensor.fg_dli": { state: "42.0" },
      },
      callWS: () => ({
        response: {
          camera_attached: false,
          analysis:
            "Check [a](https://a.de/onclick=alert(1)//) [b](https://b.de/\u0000TOK0\u0000) and **VPD**.",
        },
      }),
    }).hass;
    await waitForShadow(card, ".diag-workspace");
    const root = requireShadowRoot(card);
    const haCard = requireSelector(root, "ha-card", HTMLElement);
    return {
      card,
      root,
      wrapper,
      haCard,
      cleanupAll: () => {
        cleanup();
        restoreFetch();
      },
    };
  } catch (err) {
    cleanup();
    restoreFetch();
    throw err;
  }
}

describe("kraut-control-field-guide-card responsive @container layout, SVGs, and Markdown XSS", () => {
  test("renders shell, Diagnostics SVGs, and Calculators across 820px, 560px, and 360px widths", async () => {
    const { card, root, wrapper, haCard, cleanupAll } = await mountResponsiveFieldGuide();
    try {
      expect(haCard.getAttribute("lang")).toBe("en");
      expect(getComputedStyle(haCard).overflow).toBe("visible");
      assertZeroOverflow(haCard);
      expect(root.querySelector(".lang-switch")).toBeNull();
      expect(root.querySelector(".subtitle")).toBeNull();
      expect(
        root.querySelector('.kc-icon-badge.is-ok ha-icon[icon="mdi:book-open-variant"]'),
      ).not.toBeNull();
      expect(root.querySelector("h2.kc-card-title")).not.toBeNull();
      const tabWrap = requireSelector(root, ".fg-tab-bar-wrap", HTMLElement);
      expect(tabWrap.classList.contains("can-scroll-right")).toBe(false);

      // Text inside tab panels stays selectable even when an ancestor host sets user-select: none
      wrapper.style.userSelect = "none";
      await nextFrame(card);
      const tabPanel = requireSelector(root, ".fg-tabpanel", HTMLElement);
      const diagDetail = requireSelector(root, ".diag-detail", HTMLElement);
      expect(getComputedStyle(tabPanel).userSelect).toBe("text");
      expect(getComputedStyle(diagDetail).userSelect).toBe("text");
      wrapper.style.userSelect = "";

      // Footer external link icons align cleanly with preceding label text
      const footerLinks = Array.from(
        root.querySelectorAll<HTMLAnchorElement>(".card-footer .kc-ext-link.footer-link"),
      );
      expect(footerLinks.length).toBe(2);
      for (const link of footerLinks) {
        const tail = requireSelector(link, ".kc-ext-link-tail", HTMLElement);
        const icon = requireSelector(link, ".kc-ext-link-icon", HTMLElement);
        const tailRect = tail.getBoundingClientRect();
        const iconRect = icon.getBoundingClientRect();
        const tailMidY = tailRect.top + tailRect.height / 2;
        const iconMidY = iconRect.top + iconRect.height / 2;
        expect(Math.abs(iconMidY - tailMidY)).toBeLessThanOrEqual(3);
      }

      // Tab 1 (Diagnostics): 820px renders 2-column Master-Detail split with mini botanical SVGs
      const diagWorkspace = requireSelector(root, ".diag-workspace", HTMLElement);
      expect(getComputedStyle(diagWorkspace).gridTemplateColumns.split(" ").length).toBe(2);
      expect(root.querySelectorAll(".diag-sym-thumb svg").length).toBeGreaterThanOrEqual(4);
      const symWrap = requireSelector(root, ".diag-sym-strip-wrap", HTMLElement);
      expect(symWrap.classList.contains("can-scroll-right")).toBe(false);

      // Select Flowers -> Botrytis with active condensation risk and check 360px zero-overflow + wrapping pill chips
      requireSelector(root, '[data-zone="flowers"]', HTMLButtonElement).click();
      await nextFrame(card);
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      const zoneSeg = requireSelector(root, ".diag-zone-seg", HTMLElement);
      expect(getComputedStyle(zoneSeg).backgroundColor).toBe("rgba(0, 0, 0, 0)");
      expect(symWrap.classList.contains("can-scroll-right")).toBe(true);
      assertZeroOverflow(root.querySelector<HTMLElement>(".result-box"));
      const diagLiveChips = Array.from(root.querySelectorAll<HTMLElement>(".diag-live-chip"));
      expect(diagLiveChips.length).toBe(3);
      for (const chip of diagLiveChips) {
        assertZeroOverflow(chip);
      }

      wrapper.style.width = "820px";
      await nextFrame(card);
      requireById(root, "tab-calculators", HTMLButtonElement).click();
      await waitForShadow(card, ".calc-subnav");
      await nextFrame(card);
      expect(root.querySelector(".panel-card")).toBeNull();
      const calcSubnav = requireSelector(root, ".calc-subnav", HTMLElement);
      expect(getComputedStyle(calcSubnav).gridTemplateColumns.split(" ").length).toBe(5);
      const calcSplit = requireSelector(root, ".calc-split", HTMLElement);
      expect(getComputedStyle(calcSplit).gridTemplateColumns.split(" ").length).toBe(2);
      const dliSvg = requireSelector(root, '[data-chart-slot="dli"] svg', SVGSVGElement);
      expect(dliSvg.getBoundingClientRect().width).toBeGreaterThan(200);

      // 560px crosses @container (max-width: 680px) -> collapses to 1 column & 2x2 calculator subnav
      wrapper.style.width = "560px";
      await nextFrame(card);
      expect(getComputedStyle(calcSplit).gridTemplateColumns.split(" ").length).toBe(1);
      expect(getComputedStyle(calcSubnav).gridTemplateColumns.split(" ").length).toBe(2);
      assertZeroOverflow(haCard);

      // 360px mobile: zero overflow, zero-CLS live-bar simulation/reset, and real chart geometry
      wrapper.style.width = "360px";
      await nextFrame(card);
      const liveBar = requireSelector(root, "[data-calc-live-bar]", HTMLElement);
      const syncedHeight = liveBar.getBoundingClientRect().height;
      expect(syncedHeight).toBeGreaterThan(0);
      expect(root.getElementById("btn-reset-live")).toBeNull();

      const ppfdSlider = requireById(root, "in-ppfd", HTMLInputElement);
      ppfdSlider.value = "940";
      ppfdSlider.dispatchEvent(new Event("input"));
      await nextFrame(card);
      const resetLiveBtn = requireById(root, "btn-reset-live", HTMLButtonElement);
      const simHeight = liveBar.getBoundingClientRect().height;
      expect(Math.abs(simHeight - syncedHeight)).toBeLessThanOrEqual(2);
      resetLiveBtn.click();
      await nextFrame(card);
      expect(root.getElementById("btn-reset-live")).toBeNull();

      for (const kind of ["dli", "vpd", "night", "ec"] as const) {
        requireSelector(root, `[data-calc="${kind}"]`, HTMLButtonElement).click();
        await nextFrame(card);
        assertZeroOverflow(haCard);
        const haRight = haCard.getBoundingClientRect().right;
        const pills = Array.from(root.querySelectorAll<HTMLElement>(".calc-status-pill"));
        expect(pills.length).toBeGreaterThanOrEqual(1);
        for (const pill of pills) {
          expect(pill.getBoundingClientRect().right).toBeLessThanOrEqual(haRight + 1);
        }
        if (kind === "ec") {
          const mixBar = requireSelector(root, ".mix-ratio-bar", HTMLElement);
          const mixRect = mixBar.getBoundingClientRect();
          expect(mixRect.width).toBeGreaterThan(100);
          expect(mixRect.right).toBeLessThanOrEqual(haRight + 1);
        } else {
          const chartSvg = requireSelector(root, `[data-chart-slot="${kind}"] svg`, SVGSVGElement);
          const chartRect = chartSvg.getBoundingClientRect();
          expect(chartRect.width).toBeGreaterThan(100);
          expect(chartRect.height).toBeGreaterThan(40);
          expect(chartRect.right).toBeLessThanOrEqual(haRight + 1);
        }
      }
      // Calibration / Salt Test sub-tab renders cleanly with zero overflow at 360px
      requireSelector(root, '[data-calc="calibration"]', HTMLButtonElement).click();
      await nextFrame(card);
      expect(root.querySelector('[data-calc-panel="calibration"]')).not.toBeNull();
      expect(root.querySelector("kc-salt-test-assistant")).not.toBeNull();
      assertZeroOverflow(haCard);
      // At 360px, underline tab bar stays single-row and exposes right scroll cue
      const tabBar = requireSelector(root, ".tab-bar", HTMLElement);
      expect(tabBar.getBoundingClientRect().height).toBeLessThanOrEqual(46);
      expect(tabWrap.classList.contains("can-scroll-right")).toBe(true);
    } finally {
      cleanupAll();
    }
  });

  test("blocks Markdown XSS in AI Check and renders responsive Targets tables and charts", async () => {
    const { card, root, wrapper, haCard, cleanupAll } = await mountResponsiveFieldGuide();
    try {
      // AI Check tab: full-width multiline textarea, in-flow inline sources drawer (zero clipping),
      // and NUL-sentinel Markdown XSS safety across desktop (820px) and mobile (360px)
      requireById(root, "tab-ai_check", HTMLButtonElement).click();
      await waitForShadow(card, "#btn-ai-sources");
      await nextFrame(card);
      const sourcesBtn = requireById(root, "btn-ai-sources", HTMLButtonElement);
      sourcesBtn.click();
      await nextFrame(card);
      const sourcesDrawer = requireById(root, "ai-sources-drawer", HTMLElement);
      const sourcesGrid = requireSelector(root, ".ai-sources-grid", HTMLElement);
      expect(getComputedStyle(sourcesGrid).gridTemplateColumns.split(" ").length).toBe(2);
      expect(sourcesDrawer.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        haCard.getBoundingClientRect().bottom + 1,
      );

      wrapper.style.width = "360px";
      await nextFrame(card);
      const focusTextarea = requireById(root, "in-ai-focus", HTMLTextAreaElement);
      expect(focusTextarea.getBoundingClientRect().width).toBeGreaterThanOrEqual(300);
      expect(getComputedStyle(sourcesGrid).gridTemplateColumns.split(" ").length).toBe(1);
      assertZeroOverflow(haCard);

      wrapper.style.width = "820px";
      await nextFrame(card);
      await card._runAiCheck();
      await nextFrame(card);
      const anchors = Array.from(root.querySelectorAll<HTMLAnchorElement>(".ai-md a"));
      expect(anchors.length).toBe(2);
      for (const a of anchors) {
        expect(a.hasAttribute("onclick")).toBe(false);
        expect(a.getAttribute("href")?.startsWith("https://")).toBe(true);
      }
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);

      // Targets tab: zero-clipping desktop tables (820px), Temperature header with sun/moon icons,
      // interactive phase-chart metrics & genetics, responsive stacked rows (360px), VWC corridors, and checklist
      wrapper.style.width = "820px";
      requireById(root, "tab-targets", HTMLButtonElement).click();
      await waitForShadow(card, "details.targets-checklist");
      await nextFrame(card);
      assertZeroOverflow(haCard);
      const tempHeader = Array.from(
        root.querySelectorAll<HTMLTableCellElement>(".targets-phase-table thead th"),
      )[2];
      expect(tempHeader?.textContent?.trim()).toBe("Temperature");
      expect(
        root.querySelector('.targets-phase-table ha-icon[icon="mdi:weather-sunny"]'),
      ).not.toBeNull();
      expect(
        root.querySelector('.targets-phase-table ha-icon[icon="mdi:weather-night"]'),
      ).not.toBeNull();
      const desktopTableWraps = Array.from(
        root.querySelectorAll<HTMLElement>(".targets-table-wrap"),
      );
      expect(desktopTableWraps.length).toBeGreaterThanOrEqual(2);
      for (const tw of desktopTableWraps) {
        assertZeroOverflow(tw);
      }
      const targetsChecklist = requireSelector(
        root,
        "details.targets-checklist",
        HTMLDetailsElement,
      );
      expect(targetsChecklist.open).toBe(false);

      let targetsMoreInfo = "";
      card.addEventListener("hass-more-info", (ev) => {
        if (ev instanceof CustomEvent) {
          const detail = ev.detail as { entityId?: unknown } | null;
          if (typeof detail?.entityId === "string") {
            targetsMoreInfo = detail.entityId;
          }
        }
      });
      requireSelector(root, "tr.row-active button.live-inline", HTMLButtonElement).click();
      expect(targetsMoreInfo).toMatch(/^sensor\.fg_/);

      for (const metric of ["vpd", "temp", "rh", "dli"] as const) {
        const metricBtn = requireSelector(
          root,
          `[data-chart-metric="${metric}"]`,
          HTMLButtonElement,
        );
        metricBtn.click();
        await nextFrame(card);
        expect(metricBtn.getAttribute("aria-pressed")).toBe("true");
        const phaseSvg = requireSelector(root, ".phase-chart-box svg", SVGSVGElement);
        expect(phaseSvg.getBoundingClientRect().width).toBeGreaterThan(200);
        expect(phaseSvg.getBoundingClientRect().height).toBeGreaterThan(80);
      }
      const autoBtn = requireSelector(root, '[data-genetics="autoflower"]', HTMLButtonElement);
      autoBtn.click();
      await nextFrame(card);
      expect(autoBtn.getAttribute("aria-pressed")).toBe("true");
      requireSelector(root, '[data-genetics="photoperiod"]', HTMLButtonElement).click();
      await nextFrame(card);

      // 360px mobile: 1-line key-value rows with hidden thead & empty "—" metrics, zero table scroll
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      const phaseThead = requireSelector(root, ".targets-phase-table thead", HTMLElement);
      expect(getComputedStyle(phaseThead).display).toBe("none");
      const activeRow = requireSelector(
        root,
        ".targets-phase-table tbody tr.row-active",
        HTMLElement,
      );
      expect(getComputedStyle(activeRow).display).toBe("flex");
      expect(getComputedStyle(activeRow).flexDirection).toBe("column");
      const metricCell = requireSelector(activeRow, "td.targets-cell-metric", HTMLElement);
      expect(getComputedStyle(metricCell).flexDirection).toBe("row");
      const emptyMetricCell = requireSelector(
        root,
        ".targets-phase-table td.is-empty",
        HTMLElement,
      );
      expect(getComputedStyle(emptyMetricCell).display).toBe("none");
      const mobileTableWraps = Array.from(
        root.querySelectorAll<HTMLElement>(".targets-table-wrap"),
      );
      expect(mobileTableWraps.length).toBeGreaterThanOrEqual(2);
      for (const tw of mobileTableWraps) {
        assertZeroOverflow(tw);
      }
      const vwcBox = requireSelector(root, ".vwc-chart-box", HTMLElement);
      assertZeroOverflow(vwcBox);
      const vwcSvg = requireSelector(vwcBox, "svg", SVGSVGElement);
      expect(vwcSvg.getBoundingClientRect().width).toBeGreaterThan(150);
    } finally {
      cleanupAll();
    }
  });

  test("renders responsive Setup Advisor multi-tent views and Chapters/Glossary controls at 820px and 360px", async () => {
    const { card, root, wrapper, haCard, cleanupAll } = await mountResponsiveFieldGuide();
    try {
      // Setup tab: follows #sel-tent, top-first recommendations, zero-scroll 820px & 360px layout,
      // and wrap-safe All-Good banner (no badge overflow at 360px)
      requireById(root, "tab-setup", HTMLButtonElement).click();
      await waitForShadow(card, ".setup-table-wrap");
      await nextFrame(card);
      expect(root.querySelectorAll(".setup-report").length).toBe(1);
      expect(requireSelector(root, ".setup-report-title", HTMLElement).textContent).toContain(
        "Browser Flower Tent",
      );
      assertZeroOverflow(haCard);
      const setupWrap = requireSelector(root, ".setup-table-wrap", HTMLElement);
      assertZeroOverflow(setupWrap);
      const recBoxEl = requireSelector(root, ".setup-rec-box", HTMLElement);
      const setupTableEl = requireSelector(root, ".setup-table", HTMLElement);
      expect(recBoxEl.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        setupTableEl.getBoundingClientRect().top + 1,
      );

      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      assertZeroOverflow(setupWrap);
      const setupThead = requireSelector(root, ".setup-table thead", HTMLElement);
      expect(getComputedStyle(setupThead).display).toBe("none");
      const firstSetupRow = requireSelector(root, ".setup-table tbody tr", HTMLElement);
      expect(getComputedStyle(firstSetupRow).display).toBe("grid");
      const emptySetupDetail = requireSelector(
        root,
        ".setup-table td.setup-detail-cell.is-empty",
        HTMLElement,
      );
      expect(getComputedStyle(emptySetupDetail).display).toBe("none");
      const setupLinkTail = requireSelector(root, ".setup-link-tail", HTMLElement);
      expect(getComputedStyle(setupLinkTail).whiteSpace).toBe("nowrap");

      // Switch #sel-tent to Browser Dry Tent -> All-Good banner fits 360px with zero overflow
      const tentSelect = requireById(root, "sel-tent", HTMLSelectElement);
      tentSelect.value = "1";
      tentSelect.dispatchEvent(new Event("change"));
      await nextFrame(card);
      expect(root.querySelector(".setup-ok-box")).not.toBeNull();
      assertZeroOverflow(haCard);

      // Chapters & Glossary tab: single-row 40px desktop toolbar (820px), zero raw arrows,
      // single-row scrollable mobile category strip & below-content chapter links (360px)
      wrapper.style.width = "820px";
      requireById(root, "tab-chapters", HTMLButtonElement).click();
      await waitForShadow(card, ".hb-mode-seg");
      await nextFrame(card);
      assertZeroOverflow(haCard);
      const hbSeg = requireSelector(root, ".hb-mode-seg", HTMLElement);
      const hbSearch = requireById(root, "in-search", HTMLInputElement);
      expect(Math.round(hbSearch.getBoundingClientRect().height)).toBe(40);
      expect(
        Math.abs(hbSeg.getBoundingClientRect().top - hbSearch.getBoundingClientRect().top),
      ).toBeLessThanOrEqual(2);
      const firstChTitle = requireSelector(root, ".chapter-title", HTMLElement);
      const firstChLink = requireSelector(root, ".chapter-link", HTMLElement);
      expect(
        Math.abs(
          firstChTitle.getBoundingClientRect().top - firstChLink.getBoundingClientRect().top,
        ),
      ).toBeLessThanOrEqual(6);

      // Switch to Glossary at 360px: toolbar stacks, category chips stay single-row & scrollable,
      // and empty-state reset clears filters cleanly with zero horizontal overflow
      wrapper.style.width = "360px";
      await nextFrame(card);
      const firstChPoints = requireSelector(root, ".chapter-points", HTMLElement);
      expect(firstChLink.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        firstChPoints.getBoundingClientRect().bottom - 1,
      );
      assertZeroOverflow(haCard);

      requireSelector(root, '[data-hbmode="glossary"]', HTMLButtonElement).click();
      await nextFrame(card);
      expect(hbSearch.getBoundingClientRect().top).toBeGreaterThan(
        hbSeg.getBoundingClientRect().bottom,
      );
      const catStrip = requireSelector(root, ".glossary-cat-pills", HTMLElement);
      const catWrap = requireSelector(root, ".hb-cat-strip-wrap", HTMLElement);
      expect(catStrip.getBoundingClientRect().height).toBeLessThanOrEqual(44);
      expect(catWrap.classList.contains("can-scroll-right")).toBe(true);
      assertZeroOverflow(haCard);

      // Headline-first glossary search ranks exact/prefix term matches before definition matches
      hbSearch.value = "vpd";
      hbSearch.dispatchEvent(new Event("input"));
      await nextFrame(card);
      const rankedTerms = Array.from(
        root.querySelectorAll<HTMLElement>("[data-glossary-term]"),
      ).map((el) => el.getAttribute("data-glossary-term") ?? "");
      expect(rankedTerms.length).toBeGreaterThanOrEqual(2);
      expect(rankedTerms[0].toLowerCase()).toContain("vpd");

      // Empty search shows clear & reset buttons; reset restores the full glossary term list
      hbSearch.value = "";
      hbSearch.dispatchEvent(new Event("input"));
      await nextFrame(card);
      const initialGlossaryCount = root.querySelectorAll("[data-glossary-term]").length;
      expect(initialGlossaryCount).toBeGreaterThanOrEqual(100);
      hbSearch.value = "zzz_no_match";
      hbSearch.dispatchEvent(new Event("input"));
      await nextFrame(card);
      expect(root.querySelectorAll("[data-glossary-term]").length).toBe(0);
      const resetBtn = requireSelector(root, "[data-search-reset]", HTMLButtonElement);
      resetBtn.click();
      await nextFrame(card);
      expect(root.querySelectorAll("[data-glossary-term]").length).toBe(initialGlossaryCount);
      assertZeroOverflow(haCard);
    } finally {
      cleanupAll();
    }
  });
});

test("kraut-control-field-guide-card styles Targets, Calculators, and Setup tabs cleanly on direct initial_tab load without visiting Diagnostics first", async () => {
  const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_direct/");

  const baseConfig = {
    type: "custom:kraut-control-field-guide-card" as const,
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/__browser_fg_direct",
    docs_base_url: "https://example.com/docs/guide",
    hardware_recipes_url: "https://example.com/recipes",
    tent_contexts: [
      {
        entry_id: "fg-direct-1",
        name: "Direct Tent",
        phase: "early_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        targets: {
          day_temp_c: [24, 25] as [number, number],
          night_temp_c: [20, 21] as [number, number],
          rh_pct: [48, 52] as [number, number],
          max_rh_pct: 58,
          vpd_kpa: [1.2, 1.4] as [number, number],
          dli: [40, 50] as [number, number],
          dp_spread_c: 3.0,
          hours_on: 12,
        },
        entities: {
          status: "sensor.fg_status",
          temp: "sensor.fg_temp",
          rh: "sensor.fg_rh",
          vpd: "sensor.fg_vpd",
          dp_spread: "sensor.fg_dp",
          condensation_risk: "binary_sensor.fg_cond",
          dli: "sensor.fg_dli",
        },
      },
    ],
    setup_advisor: [
      {
        growbox: "Direct Tent",
        setup_stage: "precision",
        observed_hours: 96,
        warmup_hours: 72,
        warmup_complete: true,
        i18n: {
          en: {
            setup_stage_label: "Precision",
            capabilities: [],
            recommendations: [],
          },
        },
      },
    ],
  };
  const liveHass = createMockHass({
    language: "en",
    states: {
      "sensor.fg_temp": { state: "24.5" },
      "sensor.fg_rh": { state: "50" },
      "sensor.fg_vpd": { state: "1.30" },
      "sensor.fg_dp": { state: "7.2" },
      "binary_sensor.fg_cond": { state: "off" },
      "sensor.fg_dli": { state: "42" },
    },
  }).hass;

  const cleanups: Array<() => void> = [];
  const mountTab = async (tab: "targets" | "calculators" | "setup", readySelector: string) => {
    const card = new KrautControlFieldGuideCard();
    card.setConfig({ ...baseConfig, initial_tab: tab });
    card.hass = liveHass;
    const { cleanup } = mountInWrapper(820, card);
    cleanups.push(cleanup);
    await waitForShadow(card, readySelector);
    await nextFrame(card);
    return requireShadowRoot(card);
  };

  try {
    // 1) Targets direct load: .diag-live-chips & .diag-live-chip must be styled (shell CSS)
    const targetsRoot = await mountTab("targets", ".diag-live-chips");
    const liveChips = requireSelector(targetsRoot, ".diag-live-chips", HTMLElement);
    const liveChip = requireSelector(targetsRoot, ".diag-live-chip", HTMLElement);
    expect(getComputedStyle(liveChips).display).toBe("flex");
    // CSS blockifies inline-flex children of a flex container to "flex" (unstyled <button> is "inline-block").
    expect(getComputedStyle(liveChip).display).toBe("flex");
    expect(getComputedStyle(liveChip).minHeight).toBe("30px");

    // 2) Calculators direct load: .status-row must be styled (calculators CSS)
    const calcRoot = await mountTab("calculators", ".status-row");
    const statusRow = requireSelector(calcRoot, ".status-row", HTMLElement);
    expect(getComputedStyle(statusRow).display).toBe("flex");

    // 3) Setup direct load: .result-footer must be flex + space-between (setup CSS)
    const setupRoot = await mountTab("setup", ".result-footer");
    const resultFooter = requireSelector(setupRoot, ".result-footer", HTMLElement);
    expect(getComputedStyle(resultFooter).display).toBe("flex");
    expect(getComputedStyle(resultFooter).justifyContent).toBe("space-between");
  } finally {
    for (const fn of cleanups) {
      fn();
    }
    restoreFetch();
  }
});

test("kraut-control-field-guide-card Setup admin-gated Reset recommendations confirms inline and refreshes with zero 360px overflow", async () => {
  const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_setup_reset_locale/");
  const wsCalls: Array<Record<string, unknown>> = [];

  const card = new KrautControlFieldGuideCard();
  card.setConfig({
    language: "en",
    initial_tab: "setup",
    available_locales: ["en", "de"],
    locale_base_url: "/__browser_fg_setup_reset_locale",
    settings_view_path: "/kraut-control/settings",
    tent_contexts: [
      {
        entry_id: "tent_browser_setup",
        name: "Browser Tent",
        phase: "early_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        targets: {},
        entities: {},
      },
    ],
    setup_advisor: [
      {
        entry_id: "tent_browser_setup",
        growbox: "Browser Tent",
        setup_stage: "precision",
        observed_hours: 80,
        warmup_hours: 72,
        warmup_complete: true,
        i18n: {
          en: {
            setup_stage_label: "Precision Autopilot",
            capabilities: [
              {
                subsystem: "exhaust",
                label: "Exhaust fan",
                tier: "variable",
                tier_code: "T4",
                tier_label: "Variable / Loop",
                importance: "core",
                importance_label: "Core",
                detail: "fan.exhaust",
              },
            ],
            recommendations: [
              {
                code: "add_dehum",
                priority: "P1",
                title: "Dehumidifier",
                reason: "High night humidity",
              },
            ],
          },
        },
      },
    ],
  });
  const { cleanup } = mountInWrapper(360, card);

  try {
    card.hass = createMockHass({
      language: "en",
      user: { is_admin: true },
      callWS: (msg) => {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/reset_setup_recommendations") {
          return { ok: true, entry_id: "tent_browser_setup", cleared_roles: ["dehumidifier"] };
        }
        if (msg.type === "kraut_control/field_guide_config") {
          return {
            setup_advisor: [
              {
                entry_id: "tent_browser_setup",
                growbox: "Browser Tent",
                setup_stage: "precision",
                observed_hours: 0,
                warmup_hours: 72,
                warmup_complete: false,
                i18n: {
                  en: {
                    setup_stage_label: "Precision Autopilot",
                    capabilities: [],
                    recommendations: [],
                  },
                },
              },
            ],
          };
        }
        return {};
      },
    }).hass;
    const resetBtn = await waitForShadow<HTMLButtonElement>(card, "[data-setup-reset-btn]");
    const root = requireShadowRoot(card);
    const haCard = requireSelector(root, "ha-card", HTMLElement);
    expect(root.querySelector(".setup-where-box")).toBeNull();
    expect(root.querySelector(".setup-devices-hint")).toBeNull();
    expect(root.querySelector("footer.setup-footer [data-open-settings-hub]")).not.toBeNull();
    assertZeroOverflow(haCard);

    // Open inline confirmation bar at 360px and verify zero overflow
    resetBtn.click();
    await waitForShadow(card, "[data-setup-reset-confirm-bar]");
    await nextFrame(card);
    assertZeroOverflow(haCard);

    // Confirm reset -> invokes WS reset + backend refresh and clears recommendation box
    requireSelector(root, "[data-setup-reset-confirm]", HTMLButtonElement).click();
    await waitUntil(
      card,
      () =>
        root.querySelector("[data-setup-reset-confirm-bar]") === null &&
        root.querySelector(".setup-rec-box") === null,
      "setup reset confirmation and backend refresh",
    );
    expect(wsCalls).toContainEqual(
      expect.objectContaining({
        type: "kraut_control/reset_setup_recommendations",
        entry_id: "tent_browser_setup",
      }),
    );
    assertZeroOverflow(haCard);
  } finally {
    restoreFetch();
    cleanup();
  }
});

test("kraut-control-field-guide-card AI multi-turn conversation and Save-to-Journal panel work with zero overflow at 360px", async () => {
  const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_ai_multi/");
  const wsCalls: Array<Record<string, unknown>> = [];
  let aiCallCount = 0;

  const card = new KrautControlFieldGuideCard();
  card.setConfig({
    type: "custom:kraut-control-field-guide-card",
    language: "en",
    initial_tab: "ai_check",
    available_locales: ["en", "de"],
    locale_base_url: "/__browser_fg_ai_multi",
    tent_contexts: [
      {
        entry_id: "fg-ai-multi",
        name: "AI Multi Tent",
        phase: "late_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        ai_task_entity: "ai_task.local",
        camera_count: 1,
        entities: {
          status: "sensor.ai_multi_status",
          temp: "sensor.ai_multi_temp",
          rh: "sensor.ai_multi_rh",
          vpd: "sensor.ai_multi_vpd",
        },
      },
    ],
  });
  const { wrapper, cleanup } = mountInWrapper(820, card);

  try {
    card.hass = createMockHass({
      language: "en",
      states: {
        "sensor.ai_multi_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.ai_multi_temp": { state: "23.5" },
        "sensor.ai_multi_rh": { state: "46.0" },
        "sensor.ai_multi_vpd": { state: "1.42" },
      },
      callWS: (msg) => {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/save_ai_check_to_journal") {
          return {
            entry_id: "j_ai_saved_1",
            run_id: "run_001",
            snapshot_attached: false,
            uploaded_photos_saved: 0,
          };
        }
        aiCallCount += 1;
        return {
          response: {
            analysis:
              aiCallCount === 1
                ? "Initial assessment: **VPD 1.42 kPa** is ideal for late flower."
                : "Follow-up: Hold RH below **48%** through dark period.",
            frozen_context: "Growbox: AI Multi Tent | Phase: late_flower",
            camera_attached: false,
            ai_task_entity: "ai_task.local",
            language: "en",
          },
        };
      },
    }).hass;

    await waitForShadow(card, "#in-ai-focus");
    const root = requireShadowRoot(card);
    await card._runAiCheck();
    const thread = await waitForShadow<HTMLElement>(card, '[data-ai-thread="true"]');
    expect(thread.textContent).toContain("VPD 1.42 kPa");

    // Send a follow-up question via the inline follow-up composer
    const followupInput = await waitForShadow<HTMLTextAreaElement>(card, "#in-ai-followup");
    followupInput.value = "Should I lower night RH further?";
    followupInput.dispatchEvent(new Event("input"));
    await nextFrame(card);
    const sendBtn = requireSelector(root, "[data-ai-followup-send]", HTMLButtonElement);
    expect(sendBtn.disabled).toBe(false);
    sendBtn.click();
    await waitForShadow<HTMLElement>(card, '[data-ai-thread="true"] .ai-bubble:nth-of-type(4)');
    await nextFrame(card);
    expect(root.querySelectorAll('[data-ai-msg-role="assistant"]').length).toBe(2);
    expect(thread.textContent).toContain("Hold RH below");

    // Open Save-to-Journal panel, switch scope to full thread, set title, verify 360px zero-overflow
    requireSelector(root, "[data-ai-save-open]", HTMLButtonElement).click();
    const savePanel = await waitForShadow<HTMLElement>(card, '[data-ai-save-panel="true"]');
    const threadModeBtn = requireSelector(
      savePanel,
      '[data-ai-save-mode="thread"]',
      HTMLButtonElement,
    );
    threadModeBtn.click();
    await nextFrame(card);
    expect(threadModeBtn.getAttribute("aria-pressed")).toBe("true");

    const titleInput = requireSelector(savePanel, "#in-ai-save-title", HTMLInputElement);
    titleInput.value = "Late-flower VPD & RH consultation";
    titleInput.dispatchEvent(new Event("input"));
    await nextFrame(card);

    wrapper.style.width = "360px";
    await nextFrame(card);
    const haCard = requireSelector(root, "ha-card", HTMLElement);
    assertZeroOverflow(haCard);

    // Confirm Save-to-Journal and verify saved confirmation banner & WS payload
    requireSelector(savePanel, "[data-ai-save-confirm]", HTMLButtonElement).click();
    await waitForShadow<HTMLElement>(card, '[data-ai-last-saved="true"]');
    await nextFrame(card);
    expect(wsCalls).toContainEqual(
      expect.objectContaining({
        type: "kraut_control/save_ai_check_to_journal",
        title: "Late-flower VPD & RH consultation",
        growbox: "fg-ai-multi",
      }),
    );
    assertZeroOverflow(haCard);
  } finally {
    restoreFetch();
    cleanup();
  }
});

test("kraut-control-field-guide-card enforces >= 24px touch targets, 0px tooltip clearance, valid ARIA, and unclipped summary focus rings in Chromium", async () => {
  const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_a11y/");
  const card = new KrautControlFieldGuideCard();
  card.setConfig({
    type: "custom:kraut-control-field-guide-card",
    language: "en",
    initial_tab: "calculators",
    available_locales: ["en", "de"],
    locale_base_url: "/__browser_fg_a11y",
    tent_contexts: [
      {
        entry_id: "fg-a11y-1",
        name: "A11y Tent",
        phase: "late_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        ai_task_entity: "ai_task.local",
        journal_view_path: "/kraut-control/a11y-journal",
        last_ai_check: {
          entry_id: "j1",
          timestamp_utc: new Date().toISOString(),
          run_day: 42,
          title: "Recent AI check",
          content: "Canopy looks healthy.",
        },
        targets: {
          day_temp_c: [22, 24],
          night_temp_c: [18, 20],
          rh_pct: [42, 48],
          vpd_kpa: [1.3, 1.6],
          dli: [35, 45],
        },
        entities: {
          status: "sensor.a11y_status",
          temp: "sensor.a11y_temp",
          rh: "sensor.a11y_rh",
          vpd: "sensor.a11y_vpd",
        },
      },
    ],
    setup_advisor: [
      {
        entry_id: "fg-a11y-1",
        growbox: "A11y Tent",
        setup_stage: "starter",
        observed_hours: 20,
        warmup_hours: 72,
        warmup_complete: false,
        i18n: { en: { setup_stage_label: "Starter", capabilities: [], recommendations: [] } },
      },
    ],
  });
  const { cleanup } = mountInWrapper(360, card);
  try {
    card.hass = createMockHass({
      language: "en",
      states: {
        "sensor.a11y_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.a11y_temp": { state: "23.0" },
        "sensor.a11y_rh": { state: "46" },
        "sensor.a11y_vpd": { state: "1.35" },
      },
    }).hass;

    // 1. Calculators (VPD & Night): tooltip clearance (>= 0px gap from label & slider hitbox) and >= 24px edit button
    await waitForShadow(card, ".calc-subnav");
    const root = requireShadowRoot(card);
    requireSelector(root, '[data-calc="vpd"]', HTMLButtonElement).click();
    await nextFrame(card);
    const tipHost = requireSelector(root, ".slider-row.has-tooltip kc-tooltip", HTMLElement);
    const leafLabel = requireSelector(root, 'label[for="in-leaf-offset"]', HTMLElement);
    const leafRange = requireById(root, "in-leaf-offset", HTMLInputElement);
    const tipBounds = tipHitbox(tipHost);
    const labelRect = leafLabel.getBoundingClientRect();
    const rangeRect = leafRange.getBoundingClientRect();
    expect(tipBounds.left).toBeGreaterThanOrEqual(labelRect.right - 0.5);
    expect(tipBounds.bottom).toBeLessThanOrEqual(rangeRect.top + 0.5);

    requireSelector(root, '[data-calc="night"]', HTMLButtonElement).click();
    await nextFrame(card);
    const basisEditBtn = requireSelector(root, ".calc-basis-edit", HTMLButtonElement);
    expect(basisEditBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

    // 2. Active-only aria-controls on tablist
    expect(
      requireById(root, "tab-calculators", HTMLButtonElement).getAttribute("aria-controls"),
    ).toBe("panel-calculators");
    expect(
      requireById(root, "tab-targets", HTMLButtonElement).getAttribute("aria-controls"),
    ).toBeNull();

    // 3. Diagnostics search: valid [role="listitem"] > button (never button[role="listitem"])
    requireById(root, "tab-diagnostics", HTMLButtonElement).click();
    const diagSearch = await waitForShadow<HTMLInputElement>(card, "#in-diag-search");
    diagSearch.value = "yellow";
    diagSearch.dispatchEvent(new Event("input"));
    await nextFrame(card);
    expect(root.querySelector('button[role="listitem"]')).toBeNull();
    expect(root.querySelector('[role="listitem"] > button.diag-search-hit')).not.toBeNull();

    // 4. Targets: compact live chips >= 24px tall & checklist summary inset focus ring inside overflow:hidden disclosure
    requireById(root, "tab-targets", HTMLButtonElement).click();
    const liveBtn = await waitForShadow<HTMLButtonElement>(card, "button.fg-live-chip-compact");
    expect(liveBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    const checklist = requireSelector(root, "details.targets-checklist", HTMLDetailsElement);
    const checklistSummary = requireSelector(
      checklist,
      "summary.fg-disclosure-summary",
      HTMLElement,
    );
    expect(getComputedStyle(checklist).overflow).toBe("hidden");
    // Real keyboard navigation activates :focus-visible on <summary> in Chromium.
    liveBtn.focus();
    let summaryFocused = false;
    for (let step = 0; step < 30; step += 1) {
      await userEvent.keyboard("{Tab}");
      if (root.activeElement === checklistSummary) {
        summaryFocused = true;
        break;
      }
    }
    expect(summaryFocused).toBe(true);
    await nextFrame(card);
    const summaryStyle = getComputedStyle(checklistSummary);
    expect(summaryStyle.outlineStyle).not.toBe("none");
    expect(Number.parseFloat(summaryStyle.outlineOffset)).toBeLessThanOrEqual(-2);

    // 5. AI Check: open-journal link >= 24px, conditional aria-controls on #btn-ai-sources
    requireById(root, "tab-ai_check", HTMLButtonElement).click();
    const openJournalBtn = await waitForShadow<HTMLButtonElement>(card, "[data-ai-open-journal]");
    expect(openJournalBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    const sourcesBtn = requireById(root, "btn-ai-sources", HTMLButtonElement);
    const sourcesBtnText = sourcesBtn.textContent?.trim() ?? "";
    expect(sourcesBtnText.length).toBeGreaterThan(0);
    expect(sourcesBtn.getAttribute("aria-controls")).toBeNull();
    expect(sourcesBtn.getAttribute("aria-expanded")).toBe("false");
    expect(sourcesBtn.getAttribute("aria-label")).toContain(sourcesBtnText);
    sourcesBtn.click();
    await nextFrame(card);
    expect(sourcesBtn.getAttribute("aria-expanded")).toBe("true");
    expect(sourcesBtn.getAttribute("aria-controls")).toBe("ai-sources-drawer");

    // 6. Setup: named progressbar and no aria-label on generic .tier-legend div
    requireById(root, "tab-setup", HTMLButtonElement).click();
    const pb = await waitForShadow<HTMLElement>(card, '[role="progressbar"]');
    expect(pb.getAttribute("aria-label")).toBeTruthy();
    expect(
      requireSelector(root, ".tier-legend", HTMLElement).getAttribute("aria-label"),
    ).toBeNull();
  } finally {
    restoreFetch();
    cleanup();
  }
});

test("kraut-control-field-guide-card sets and updates <ha-card lang> from config and Home Assistant locale", async () => {
  const { card, haCard, cleanupAll } = await mountResponsiveFieldGuide("/__browser_fg_lang");
  try {
    expect(haCard.getAttribute("lang")).toBe("en");

    // Live HA language update switches <ha-card lang> once the new locale loads
    card.hass = createMockHass({ language: "de" }).hass;
    await waitUntil(card, () => haCard.getAttribute("lang") === "de", '<ha-card lang="de">');
    expect(haCard.getAttribute("lang")).toBe("de");
  } finally {
    cleanupAll();
  }

  // Regional locale tag (de-DE) normalizes to available primary subtag ("de") on <ha-card lang>
  const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_lang_regional/");
  const regionalCard = new KrautControlFieldGuideCard();
  const { cleanup } = mountInWrapper(820, regionalCard);
  try {
    regionalCard.setConfig({
      type: "custom:kraut-control-field-guide-card",
      available_locales: ["en", "de"],
      locale_base_url: "/__browser_fg_lang_regional",
    });
    regionalCard.hass = createMockHass({
      language: "de-DE",
      locale: { language: "de-DE" },
    }).hass;
    await waitForShadow(regionalCard, ".diag-workspace");
    const regionalRoot = requireShadowRoot(regionalCard);
    const regionalHaCard = requireSelector(regionalRoot, "ha-card", HTMLElement);
    expect(regionalHaCard.getAttribute("lang")).toBe("de");
  } finally {
    cleanup();
    restoreFetch();
  }
});

test("kraut-control-field-guide-card supports LTR/RTL scroll-strip chevrons, roving tab keys, and RTL phase-chart centering at 360px", async () => {
  const { card, root, wrapper, haCard, cleanupAll } = await mountResponsiveFieldGuide(
    "/__browser_fg_rtl",
    360,
  );
  try {
    const tabWrap = requireSelector(root, ".fg-tab-bar-wrap", HTMLElement);
    const tabBar = requireSelector(root, ".tab-bar", HTMLElement);
    const scrollLeftBtn = requireSelector(root, ".fg-tab-scroll-left", HTMLButtonElement);
    const scrollRightBtn = requireSelector(root, ".fg-tab-scroll-right", HTMLButtonElement);

    // 1. LTR at 360px: right scroll hint active; clicking right/left chevrons scrolls tab bar cleanly
    expect(tabBar.scrollWidth).toBeGreaterThan(tabBar.clientWidth + 2);
    expect(tabWrap.classList.contains("can-scroll-right")).toBe(true);
    expect(tabWrap.classList.contains("can-scroll-left")).toBe(false);

    scrollRightBtn.click();
    await waitUntil(
      card,
      () => tabBar.scrollLeft > 2 && tabWrap.classList.contains("can-scroll-left"),
      "LTR tab bar scroll right",
    );
    expect(tabBar.scrollLeft).toBeGreaterThan(2);
    expect(tabWrap.classList.contains("can-scroll-left")).toBe(true);

    scrollLeftBtn.click();
    await waitUntil(
      card,
      () => tabBar.scrollLeft <= 2 && !tabWrap.classList.contains("can-scroll-left"),
      "LTR tab bar scroll back to start",
    );
    expect(tabWrap.classList.contains("can-scroll-left")).toBe(false);

    // 2. Keyboard roving tabindex on role="tablist" (ArrowRight, End, Home)
    const diagTab = requireById(root, "tab-diagnostics", HTMLButtonElement);
    const aiTab = requireById(root, "tab-ai_check", HTMLButtonElement);
    const chaptersTab = requireById(root, "tab-chapters", HTMLButtonElement);
    diagTab.focus();
    diagTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await waitUntil(card, () => root.activeElement === aiTab, "ArrowRight focus on AI Check tab");
    expect(aiTab.getAttribute("aria-selected")).toBe("true");
    expect(aiTab.getAttribute("aria-controls")).toBe("panel-ai_check");
    expect(diagTab.getAttribute("aria-controls")).toBeNull();

    aiTab.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await waitUntil(card, () => root.activeElement === chaptersTab, "End focus on Chapters tab");
    expect(chaptersTab.getAttribute("aria-selected")).toBe("true");

    chaptersTab.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    await waitUntil(card, () => root.activeElement === diagTab, "Home focus on Diagnostics tab");
    expect(diagTab.getAttribute("aria-selected")).toBe("true");

    // 3. RTL scoped to wrapper (no documentElement leak): mirrored scroll hints, chevron alignment,
    // negative Chromium scrollLeft on physical-left click, and RTL phase-chart centering
    wrapper.dir = "rtl";
    tabBar.scrollLeft = 0;
    tabBar.dispatchEvent(new Event("scroll"));
    await nextFrame(card);

    expect(getComputedStyle(tabBar).direction).toBe("rtl");
    expect(tabWrap.classList.contains("can-scroll-left")).toBe(true);
    expect(tabWrap.classList.contains("can-scroll-right")).toBe(false);
    // Physical left/right chevrons stay anchored to their outer card-side edges (<= 6px inset) in RTL.
    const leftBtnRect = scrollLeftBtn.getBoundingClientRect();
    const rightBtnRect = scrollRightBtn.getBoundingClientRect();
    expect(leftBtnRect.width).toBeGreaterThanOrEqual(24);
    expect(rightBtnRect.width).toBeGreaterThanOrEqual(24);
    const leftIconRect = requireSelector(
      scrollLeftBtn,
      "ha-icon",
      HTMLElement,
    ).getBoundingClientRect();
    const rightIconRect = requireSelector(
      scrollRightBtn,
      "ha-icon",
      HTMLElement,
    ).getBoundingClientRect();
    expect(leftIconRect.left - leftBtnRect.left).toBeLessThanOrEqual(6);
    expect(rightBtnRect.right - rightIconRect.right).toBeLessThanOrEqual(6);
    assertZeroOverflow(haCard);

    scrollLeftBtn.click();
    await waitUntil(
      card,
      () => tabBar.scrollLeft < -2 && tabWrap.classList.contains("can-scroll-right"),
      "RTL tab bar physical-left scroll",
    );
    expect(tabBar.scrollLeft).toBeLessThan(-2);
    expect(tabWrap.classList.contains("can-scroll-right")).toBe(true);

    // Targets tab in RTL at 360px centers active phase column with non-positive RTL scrollLeft
    requireById(root, "tab-targets", HTMLButtonElement).click();
    const chartScroller = await waitForShadow<HTMLElement>(card, ".targets-chart-scroll");
    await nextFrame(card);
    expect(getComputedStyle(chartScroller).direction).toBe("rtl");
    expect(chartScroller.scrollLeft).toBeLessThanOrEqual(0);
    assertZeroOverflow(haCard);
  } finally {
    cleanupAll();
  }
});
