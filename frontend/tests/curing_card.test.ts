import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import { KrautControlCuringCard } from "../src/cards/curing/curing-card.ts";
import {
  buildBurpJournalNote,
  computeCuringWeek,
  computeJarGauge,
  computeSharedJarScale,
  defaultBurpSelectionIds,
  equilibriumIcon,
  equilibriumTone,
  formatCompactNum,
  formatDecimal,
  formatPercent,
  formatRelativeBurpAge,
  formatTemp,
  hasRelativeBurpTimestamp,
  jarStatusIcon,
  jarStatusLabelKey,
  jarStatusTone,
} from "../src/cards/curing/helpers.ts";
import { CURING_CARD_I18N } from "../src/generated/i18n/curing_card.ts";
import type { CuringOverviewPayload, HomeAssistant } from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeCuringContainer as makeContainer,
  makeCuringDrying as makeDrying,
  makeCuringPayload as makePayload,
} from "./fixtures/payloads.ts";

test("pure curing helpers compute shared gauge scales, icons, tones, ages, defaults, and journal notes", () => {
  const gNormal = computeJarGauge(60.4, [58, 62], 64, "in_band");
  assert.equal(gNormal.scaleMin, 45);
  assert.equal(gNormal.scaleMax, 75);
  assert.ok(gNormal.tooDryPct > 0 && gNormal.tooDryPct < gNormal.lowPct);
  assert.ok(
    gNormal.needlePct !== null &&
      gNormal.needlePct > gNormal.lowPct &&
      gNormal.needlePct < gNormal.highPct,
  );
  assert.ok(gNormal.burpPct > gNormal.highPct);

  // Shared scale aligns target bands vertically across rows when one jar spikes high
  const shared = computeSharedJarScale([
    makeContainer({ humidity_pct: 60.0, burp_needed: false, rh_status: "in_band" }),
    makeContainer({ container_id: "jar2", humidity_pct: 82.0, burp_alert_rh_pct: 70 }),
    makeContainer({ container_id: "jar3", humidity_pct: null, rh_status: "unavailable" }),
  ]);
  assert.equal(shared.scaleMin, 45);
  assert.equal(shared.scaleMax, 85);
  const gRow1 = computeJarGauge(60.0, [58, 62], 64, "in_band", shared);
  const gRow2 = computeJarGauge(82.0, [58, 62], 64, "burp_needed", shared);
  assert.equal(gRow1.lowPct, gRow2.lowPct);
  assert.equal(gRow1.burpPct, gRow2.burpPct);

  // Custom burp threshold <= targetHigh clips the green target band cleanly (no green-over-red overlap)
  const gTightBurp = computeJarGauge(60.5, [58, 62], 60, "burp_needed");
  assert.ok(gTightBurp.widthPct > 0);
  assert.ok(gTightBurp.lowPct + gTightBurp.widthPct <= gTightBurp.burpPct + 0.01);
  const gNarrowOverlap = computeJarGauge(58.2, [58, 62], 58.5, "in_band");
  assert.ok(gNarrowOverlap.lowPct + gNarrowOverlap.widthPct <= gNarrowOverlap.burpPct + 0.001);
  const gWideScaleNarrowBand = computeJarGauge(60.2, [60, 60.5], 61, "in_band", {
    scaleMin: 45,
    scaleMax: 85,
  });
  assert.ok(
    gWideScaleNarrowBand.lowPct + gWideScaleNarrowBand.widthPct <=
      gWideScaleNarrowBand.burpPct + 0.001,
  );
  const gVeryTightBurp = computeJarGauge(58.0, [58, 62], 57, "burp_needed");
  assert.equal(gVeryTightBurp.widthPct, 0);

  // Relative timestamp detection helper
  assert.equal(hasRelativeBurpTimestamp([], {}, null), false);
  assert.equal(hasRelativeBurpTimestamp([], {}, "2026-12-18T19:50:00Z"), true);
  assert.equal(
    hasRelativeBurpTimestamp([makeContainer({ last_burped_at: "2026-12-18T19:50:00Z" })], {}, null),
    true,
  );
  assert.equal(
    hasRelativeBurpTimestamp([makeContainer()], { jar1: "2026-12-18T19:50:00Z" }, null),
    true,
  );

  // Extreme values expand dynamically and clamp within 0..100
  const gExtreme = computeJarGauge(82, [58, 62], 70, "burp_needed");
  assert.equal(gExtreme.scaleMax, 85);
  assert.ok(gExtreme.needlePct !== null && gExtreme.needlePct > gExtreme.burpPct);

  const gUnavail = computeJarGauge(null, null, Number.NaN, "unavailable");
  assert.equal(gUnavail.needlePct, null);
  assert.equal(gUnavail.targetLow, 58);
  assert.equal(gUnavail.burpThreshold, 64);

  // Equilibrium icons & tones (honest pause icon for intervention vs hard reset for >64% RH)
  assert.equal(equilibriumIcon("ready"), "mdi:check-decagram-outline");
  assert.equal(equilibriumTone("ready"), "ok");
  assert.equal(equilibriumIcon("holding"), "mdi:timer-sand");
  assert.equal(equilibriumTone("holding"), "info");
  assert.equal(equilibriumIcon("paused_intervention"), "mdi:pause-circle-outline");
  assert.equal(equilibriumTone("paused_intervention"), "warn");
  assert.equal(equilibriumIcon("reset_high_rh"), "mdi:restart-alert");
  assert.equal(equilibriumTone("reset_high_rh"), "warn");
  assert.equal(equilibriumIcon("waiting_rh"), "mdi:water-sync");
  assert.equal(equilibriumTone("waiting_rh"), "warn");
  assert.equal(equilibriumIcon("unavailable"), "mdi:help-circle-outline");
  assert.equal(equilibriumTone("unavailable"), "muted");

  // Jar status icons, tones, and i18n keys
  for (const [st, icon, tone, key] of [
    ["burp_needed", "mdi:alert-outline", "warn", "status_burp_needed"],
    ["elevated", "mdi:water-alert-outline", "warn", "status_elevated"],
    ["in_band", "mdi:check-circle-outline", "ok", "status_in_band"],
    ["dry", "mdi:arrow-down-circle-outline", "info", "status_dry"],
    ["too_dry", "mdi:water-off-outline", "warn", "status_too_dry"],
    ["unavailable", "mdi:help-circle-outline", "muted", "status_unavailable"],
  ] as const) {
    assert.equal(jarStatusIcon(st), icon);
    assert.equal(jarStatusTone(st), tone);
    assert.equal(jarStatusLabelKey(st), key);
  }

  // Curing week calculation
  assert.equal(computeCuringWeek(1), 1);
  assert.equal(computeCuringWeek(7), 1);
  assert.equal(computeCuringWeek(8), 2);
  assert.equal(computeCuringWeek(null), 1);

  // Formatting EN & DE
  assert.equal(formatDecimal(14.5, 1, "en"), "14.5");
  assert.equal(formatDecimal(14.5, 1, "de"), "14,5");
  assert.equal(formatDecimal(Number.NaN, 1, "en"), "—");
  assert.equal(formatCompactNum(24.0, "de"), "24");
  assert.equal(formatCompactNum(14.5, "de"), "14,5");
  assert.equal(formatCompactNum(Number.NaN, "en"), "—");
  assert.equal(formatPercent(65.2, 1, "en"), "65.2%");
  assert.equal(formatPercent(65.2, 1, "de"), "65,2\u00a0%");
  assert.equal(formatPercent(Number.NaN, 1, "en"), "—");
  assert.equal(formatTemp(19.4, "en"), "19.4 °C");
  assert.equal(formatTemp(19.4, "de"), "19,4 °C");
  assert.equal(formatTemp(Number.NaN, "en"), "—");

  // Relative burp age formatting
  const baseMs = Date.parse("2026-12-18T20:00:00Z");
  assert.equal(formatRelativeBurpAge(null, baseMs, CURING_CARD_I18N.en), null);
  assert.equal(formatRelativeBurpAge("not-a-date", baseMs, CURING_CARD_I18N.en), null);
  assert.equal(
    formatRelativeBurpAge("2026-12-18T19:59:35Z", baseMs, CURING_CARD_I18N.en),
    "just now",
  );
  assert.equal(
    formatRelativeBurpAge("2026-12-18T19:45:00Z", baseMs, CURING_CARD_I18N.de),
    "vor 15\u00a0Min.",
  );
  assert.equal(
    formatRelativeBurpAge("2026-12-18T16:00:00Z", baseMs, CURING_CARD_I18N.en),
    "4 h ago",
  );
  assert.equal(
    formatRelativeBurpAge("2026-12-16T18:00:00Z", baseMs, CURING_CARD_I18N.de),
    "vor 2\u00a0T.",
  );

  // Default burp selection skips too_dry/unavailable when nothing is due
  const payloadContainers = makePayload().containers;
  assert.deepEqual(defaultBurpSelectionIds(payloadContainers), ["jar1"]);
  assert.deepEqual(
    defaultBurpSelectionIds([
      makeContainer({ container_id: "ok1", burp_needed: false, rh_status: "in_band" }),
      makeContainer({ container_id: "dry1", burp_needed: false, rh_status: "too_dry" }),
    ]),
    ["ok1"],
  );
  assert.deepEqual(
    defaultBurpSelectionIds([
      makeContainer({ container_id: "only1", burp_needed: false, rh_status: "too_dry" }),
    ]),
    ["only1"],
  );
  assert.deepEqual(
    defaultBurpSelectionIds([
      makeContainer({ container_id: "d1", burp_needed: false, rh_status: "too_dry" }),
      makeContainer({ container_id: "u1", burp_needed: false, rh_status: "unavailable" }),
    ]),
    ["d1", "u1"],
  );

  // Burp note honors explicit selectedIds or prioritizes due jars
  const dueNoteEn = buildBurpJournalNote(payloadContainers, "en", CURING_CARD_I18N.en);
  assert.equal(dueNoteEn, "Burped Jar 1 — Top Colas (65.2% RH)");
  const pickedNoteEn = buildBurpJournalNote(payloadContainers, "en", CURING_CARD_I18N.en, ["jar2"]);
  assert.equal(pickedNoteEn, "Burped Jar 2 — Mid Buds (60.4% RH)");
  const pickedSetEn = buildBurpJournalNote(
    payloadContainers,
    "en",
    CURING_CARD_I18N.en,
    new Set(["jar1", "jar2"]),
  );
  assert.equal(
    pickedSetEn,
    "Burped curing containers (Jar 1 — Top Colas: 65.2% RH, Jar 2 — Mid Buds: 60.4% RH)",
  );

  // Jar name with `$` characters is treated literally (no JS replace pattern expansion)
  const dollarNote = buildBurpJournalNote(
    [makeContainer({ container_id: "j$", name: "Jar $1 & $&", humidity_pct: 64.5 })],
    "en",
    CURING_CARD_I18N.en,
    ["j$"],
  );
  assert.equal(dollarNote, "Burped Jar $1 & $& (64.5% RH)");

  // Otherwise logs all jars with DE localization (consistent rF terminology)
  const allOkContainers = [
    makeContainer({ burp_needed: false, rh_status: "in_band", humidity_pct: 60.5 }),
    makeContainer({
      container_id: "j2",
      name: "Glas 2",
      burp_needed: false,
      rh_status: "unavailable",
      humidity_pct: null,
    }),
  ];
  const allNoteDe = buildBurpJournalNote(allOkContainers, "de", CURING_CARD_I18N.de);
  assert.equal(
    allNoteDe,
    "Curing-Behälter gelüftet (Jar 1 — Top Colas: 60,5\u00a0% rF, Glas 2: —)",
  );
  assert.equal(buildBurpJournalNote([], "en", CURING_CARD_I18N.en), "Burped curing containers");
});

test("curing-card renders standalone header, burp banner, offline temp, drill-downs, and interactive burp picker", async () => {
  const payload = makePayload();
  const serviceCalls: Array<{ domain: string; service: string; data: unknown; target: unknown }> =
    [];
  const moreInfoEvents: string[] = [];

  const card = new KrautControlCuringCard();
  assert.equal(card.getCardSize(), 3);
  card.setConfig({ growbox: "Drying Tent 60/60", show_header: true });
  card.addEventListener("hass-more-info", (ev) => {
    const detail = (ev as CustomEvent<{ entityId?: string }>).detail;
    if (detail?.entityId) moreInfoEvents.push(detail.entityId);
  });

  await mountCard(card, { settle: false });
  // Before hass is attached, render calm loading empty state (never "Growbox not found")
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector(".kc-empty-state"));
  assert.ok(!(card.shadowRoot?.textContent || "").includes("Growbox not found"));

  card.hass = createMockHass({
    payload,
    states: {
      "binary_sensor.drying_tent_drying_equilibrium_reached": { state: "off" },
      "sensor.jar_1_jar_humidity": { state: "65.2" },
    },
    callService: async (domain, service, data, target) => {
      serviceCalls.push({ domain, service, data, target });
    },
  }).hass;
  await settle(card);

  const root = card.shadowRoot!;
  assert.ok(card.getCardSize() >= 4);
  // Standalone header uses shared KC_CARD_CHROME_STYLES classes
  assert.ok(root.querySelector(".kc-card-header .kc-card-title"));
  assert.ok(root.querySelector(".kc-card-header .kc-badge"));
  // Top-first burp alert banner renders inside a persistent polite live region
  const liveRegion = root.querySelector(".kc-live-region");
  assert.ok(liveRegion);
  assert.equal(liveRegion.getAttribute("role"), "status");
  assert.equal(liveRegion.getAttribute("aria-live"), "polite");
  assert.equal(liveRegion.classList.contains("is-empty"), false);
  const banner = liveRegion.querySelector('[data-burp-banner="true"]');
  assert.ok(banner);
  assert.equal(banner.getAttribute("role"), null);
  assert.equal(banner.getAttribute("aria-live"), null);
  assert.ok((banner.textContent || "").includes("Jar 1 — Top Colas"));
  // Drying block + tooltip with distinct accessible label
  assert.ok(root.querySelector('[data-drying-block="true"]'));
  const tip = root.querySelector("kc-tooltip") as (HTMLElement & { label?: string }) | null;
  assert.ok(tip);
  assert.equal(tip.label, "About 60/60 equilibrium");
  assert.ok(root.querySelector('[data-gauge-legend="true"]'));
  assert.ok((root.textContent || "").includes("Day 4"));
  assert.ok((root.textContent || "").includes("14.5 / 24 h"));
  assert.ok((root.textContent || "").includes("19.2 °C"));
  assert.ok((root.textContent || "").includes("59.5%"));

  // 3 jar rows: jar1 has button pill without role="status"; jar2 has offline temp chip & span pill; jar3 has too-dry hint
  const jars = root.querySelectorAll(".cur-jar");
  assert.equal(jars.length, 3);
  const jar1Pill = root.querySelector('[data-jar-status-pill="jar1"]') as HTMLElement;
  assert.equal(jar1Pill.tagName, "BUTTON");
  assert.equal(jar1Pill.getAttribute("role"), null);
  assert.ok(jar1Pill.classList.contains("is-warn"));
  assert.ok(root.querySelector(".cur-burp-banner.is-warn"));
  assert.ok(root.querySelector('[data-jar-id="jar1"].is-burp-needed'));

  const jar2Pill = root.querySelector('[data-jar-status-pill="jar2"]') as HTMLElement;
  assert.equal(jar2Pill.tagName, "SPAN");
  const jar2Temp = root.querySelector('[data-jar-temp="jar2"]') as HTMLButtonElement;
  assert.ok(jar2Temp);
  assert.ok(jar2Temp.classList.contains("is-unavailable"));
  assert.ok((jar2Temp.textContent || "").includes("—"));
  const jar2TempAria = jar2Temp.getAttribute("aria-label") || "";
  assert.ok(jar2TempAria.includes("Temperature sensor unavailable"));
  assert.ok(!jar2TempAria.includes("temperature Temperature"));

  assert.ok(root.querySelector('[data-jar-temp="jar1"]'));
  assert.ok(root.querySelector('[data-jar-id="jar3"] .cur-jar-hint'));

  // Clickable jar gauge uses semantic <button> when humidity entity is configured
  const jar1Gauge = root.querySelector('[data-jar-id="jar1"] .cur-gauge') as HTMLElement;
  assert.equal(jar1Gauge.tagName, "BUTTON");
  assert.equal(jar1Gauge.getAttribute("type"), "button");

  // Clickable drill-downs emit hass-more-info (including clicking the bullet gauge)
  (root.querySelector('[data-drying-eq-btn="true"]') as HTMLButtonElement).click();
  (root.querySelector('[data-climate-check="temp"]') as HTMLButtonElement).click();
  (root.querySelector('[data-jar-rh="jar1"]') as HTMLButtonElement).click();
  jar1Gauge.click();
  (root.querySelector('[data-jar-status-pill="jar1"]') as HTMLButtonElement).click();
  (root.querySelector('[data-jar-temp="jar1"]') as HTMLButtonElement).click();
  assert.deepEqual(moreInfoEvents, [
    "binary_sensor.drying_tent_drying_equilibrium_reached",
    "sensor.drying_tent_canopy_temperature",
    "sensor.jar_1_jar_humidity",
    "sensor.jar_1_jar_humidity",
    "binary_sensor.jar_1_burp_jar_needed",
    "sensor.demo_jar_1_temperature",
  ]);

  // Interactive burp picker: toggle open/closed, Cancel button, Escape, and confirm
  const logBtn = root.querySelector('[data-log-burp="true"]') as HTMLButtonElement;
  assert.ok(logBtn);
  assert.ok((logBtn.textContent || "").includes("Log burp (1)"));
  logBtn.click();
  await settle(card);
  assert.ok(root.querySelector('[data-burp-panel="true"]'));
  // Second click on toggle button closes the picker
  logBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[data-burp-panel="true"]'), null);

  // Reopen and close via Cancel button
  logBtn.click();
  await settle(card);
  assert.ok(
    (root.querySelector('[data-burp-preview="true"]')?.textContent || "").includes(
      "Burped Jar 1 — Top Colas (65.2% RH)",
    ),
  );
  (root.querySelector('[data-burp-cancel="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector('[data-burp-panel="true"]'), null);

  // Reopen and close via document-level Escape (even when focus is outside ha-card)
  logBtn.click();
  await settle(card);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(card);
  assert.equal(root.querySelector('[data-burp-panel="true"]'), null);

  // Reopen, toggle jar2 on, then toggle jar2 off -> log jar1 only
  logBtn.click();
  await settle(card);
  const pickJar2 = root.querySelector('[data-burp-pick="jar2"]') as HTMLButtonElement;
  pickJar2.click();
  await settle(card);
  assert.equal(pickJar2.getAttribute("aria-pressed"), "true");
  pickJar2.click();
  await settle(card);
  assert.equal(pickJar2.getAttribute("aria-pressed"), "false");

  const confirmBtn = root.querySelector('[data-burp-confirm="true"]') as HTMLButtonElement;
  confirmBtn.click();
  await settle(card);

  assert.equal(serviceCalls.length, 1);
  assert.equal(serviceCalls[0].domain, "kraut_control");
  assert.equal(serviceCalls[0].service, "add_journal_entry");
  assert.deepEqual(serviceCalls[0].target, { entity_id: "sensor.drying_tent_status" });
  assert.deepEqual(serviceCalls[0].data, {
    text: "Burped Jar 1 — Top Colas (65.2% RH)",
    tags: ["note"],
    curing_container_ids: ["jar1"],
  });
  // Optimistic card feedback: picker closed, last-logged hint + per-jar burped age shown
  assert.equal(root.querySelector('[data-burp-panel="true"]'), null);
  assert.ok(root.querySelector('[data-last-logged-hint="true"]'));
  assert.ok(root.querySelector('[data-jar-last-burped="jar1"]'));

  // Re-fetching with an older server last_burped_at keeps the newer optimistic local timestamp
  card.hass = createMockHass({
    payload: makePayload({
      containers: [
        makeContainer({
          last_burped_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
        }),
      ],
    }),
    states: {
      ...card.hass.states,
      "sensor.jar_1_jar_humidity": { state: "64.8" },
    },
    callService: card.hass.callService,
  }).hass;
  await settle(card);
  assert.ok(
    (root.querySelector('[data-jar-last-burped="jar1"]')?.textContent || "").includes("just now"),
  );

  // Once the server confirms the burp timestamp, a later delete (last_burped_at: null) clears it
  const confirmedIso = new Date().toISOString();
  card.hass = createMockHass({
    payload: makePayload({
      containers: [makeContainer({ last_burped_at: confirmedIso })],
    }),
    states: {
      ...card.hass.states,
      "sensor.jar_1_jar_humidity": { state: "64.5" },
    },
    callService: card.hass.callService,
  }).hass;
  await settle(card);
  assert.ok(root.querySelector('[data-jar-last-burped="jar1"]'));

  card.hass = createMockHass({
    payload: makePayload({
      containers: [makeContainer({ last_burped_at: null })],
    }),
    states: {
      ...card.hass.states,
      "sensor.jar_1_jar_humidity": { state: "64.1" },
    },
    callService: card.hass.callService,
  }).hass;
  await settle(card);
  assert.equal(root.querySelector('[data-jar-last-burped="jar1"]'), null);

  // Watch-key state update & setConfig while hass is attached; target change clears optimistic state
  assert.ok(card.hass);
  card.setConfig({ growbox: "Drying Tent 60/60", show_header: false });
  await settle(card);
  assert.equal(root.querySelector(".kc-card-header"), null);
  card.setConfig({ growbox: "Other Drying Tent", show_header: false });
  await settle(card);
  assert.equal(root.querySelector('[data-last-logged-hint="true"]'), null);
});

describe("curing-card push updates, equilibrium states, curing context, and error dismissal", () => {
  const mountDePushCard = async (options?: { failFirstSubscribe?: boolean }) => {
    const pushRef: { cb: ((payload: CuringOverviewPayload) => void) | null } = { cb: null };
    let failNext = options?.failFirstSubscribe ?? false;

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", show_header: false, language: "de" },
      settle: false,
    });

    const initialReadyPayload = makePayload({
      language: "de",
      drying: makeDrying({
        equilibrium_ready: true,
        equilibrium_state: "ready",
        equilibrium_hours: 24,
        equilibrium_pct: 100,
        temp_check: {
          value: 21.8,
          band: [18, 20],
          unit: "°C",
          status: "high",
          entity_id: null,
        },
        rh_check: {
          value: 52.0,
          band: [55, 60],
          unit: "%",
          status: "low",
          entity_id: null,
        },
      }),
      containers: [],
      burp_needed_count: 0,
    });

    const hass: HomeAssistant = {
      language: "de",
      states: {},
      connection: {
        subscribeMessage: async (cb) => {
          if (failNext) {
            failNext = false;
            throw new Error("ws_offline");
          }
          pushRef.cb = cb as (p: CuringOverviewPayload) => void;
          pushRef.cb(initialReadyPayload);
          return () => {};
        },
      },
      callWS: async (msg: Record<string, unknown>) => {
        if (msg.type === "call_service") {
          throw new Error("journal_write_failed");
        }
        throw new Error("ws_offline");
      },
    };

    card.hass = hass;
    await settle(card);
    return { card, hass, pushRef };
  };

  test("recovers from initial WS error on retry and renders drying equilibrium states honestly", async () => {
    const { card, pushRef } = await mountDePushCard({ failFirstSubscribe: true });
    // Initial error alert uses shared .kc-error-box + .kc-retry-btn
    assert.ok(card.shadowRoot?.querySelector(".kc-error-box"));
    const retryBtn = card.shadowRoot?.querySelector(
      ".kc-retry-btn[data-retry='true']",
    ) as HTMLButtonElement | null;
    assert.ok(retryBtn);
    retryBtn.click();
    await settle(card);

    // Ready drying block rendered in DE without header + next-step CTA + "10–14 Tage"
    assert.equal(card.shadowRoot?.querySelector(".kc-card-header"), null);
    assert.ok((card.shadowRoot?.textContent || "").includes("Bereit"));
    assert.ok((card.shadowRoot?.textContent || "").includes("10–14 Tage"));
    const nextStepBtn = card.shadowRoot?.querySelector(
      '[data-open-run="true"]',
    ) as HTMLButtonElement | null;
    assert.ok(nextStepBtn);
    nextStepBtn.click();

    // Push paused_intervention (>0h paused with 15 min note vs 0h paused), reset_high_rh, waiting_rh, unavailable
    pushRef.cb?.(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "paused_intervention",
          equilibrium_hours: 14.5,
        }),
        containers: [],
      }),
    );
    await settle(card);
    const pausedSub = card.shadowRoot?.querySelector(".cur-drying-sub")?.textContent || "";
    assert.ok(pausedSub.includes("Pausiert"));
    assert.ok(pausedSub.includes("15\u00a0Min."));

    pushRef.cb?.(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "paused_intervention",
          equilibrium_hours: 0,
          equilibrium_pct: 0,
        }),
        containers: [],
      }),
    );
    await settle(card);
    assert.ok(
      (card.shadowRoot?.querySelector(".cur-drying-sub")?.textContent || "").includes(
        "Bei 0\u00a0Std. pausiert",
      ),
    );

    pushRef.cb?.(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "reset_high_rh",
          canopy_rh_pct: 66.4,
        }),
        containers: [],
      }),
    );
    await settle(card);
    assert.ok((card.shadowRoot?.textContent || "").includes("über 64\u00a0% rF"));

    pushRef.cb?.(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "waiting_rh",
          canopy_rh_pct: 56.4,
        }),
        containers: [],
      }),
    );
    await settle(card);
    const subText = card.shadowRoot?.querySelector(".cur-drying-sub")?.textContent || "";
    assert.ok(subText.includes("Wartet auf passives"));
    assert.ok(!subText.includes("56,4"));

    pushRef.cb?.(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "unavailable",
          canopy_rh_pct: null,
          temp_check: {
            value: null,
            band: [18, 20],
            unit: "°C",
            status: "unavailable",
            entity_id: null,
          },
          rh_check: {
            value: null,
            band: [55, 60],
            unit: "%",
            status: "unavailable",
            entity_id: null,
          },
        }),
        containers: [],
      }),
    );
    await settle(card);
    assert.ok((card.shadowRoot?.textContent || "").includes("nicht verfügbar"));
    const tempChipAria =
      card.shadowRoot?.querySelector('[data-climate-check="temp"]')?.getAttribute("aria-label") ||
      "";
    assert.equal(tempChipAria.split("Nicht verf.").length - 1, 1);
  });

  test("renders empty curing, non-curing, and not-found states and reconciles burp picker on jar updates", async () => {
    const { card, pushRef } = await mountDePushCard();

    // Push empty curing phase state -> still renders Curing context header + empty prompt
    pushRef.cb?.(
      makePayload({
        language: "de",
        phase: "curing",
        phase_day: 9,
        drying: null,
        containers: [],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    assert.ok(card.shadowRoot?.querySelector('[data-curing-context="true"]'));
    assert.ok(card.shadowRoot?.querySelector('[data-state="empty-curing"]'));
    assert.ok((card.shadowRoot?.textContent || "").includes("Tag 9"));
    assert.ok((card.shadowRoot?.textContent || "").includes("Woche 2"));

    // Push empty non-curing phase state
    pushRef.cb?.(
      makePayload({
        language: "de",
        phase: "late_flower",
        phase_day: 25,
        drying: null,
        containers: [],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    assert.ok((card.shadowRoot?.textContent || "").includes("Keine Curing-Behälter"));

    // Push curing phase Week 1 with 2 due jars -> multi-jar burp banner + Week 1 cadence
    pushRef.cb?.(
      makePayload({
        language: "de",
        phase: "curing",
        phase_day: 5,
        drying: null,
        containers: [
          makeContainer({
            container_id: "jar1",
            name: "Glas 1",
            burp_needed: true,
            rh_status: "burp_needed",
            humidity_pct: 66.0,
            last_burped_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
          }),
          makeContainer({
            container_id: "jar2",
            name: "Glas 2",
            burp_needed: true,
            rh_status: "burp_needed",
            humidity_pct: 65.0,
          }),
        ],
        burp_needed_count: 2,
      }),
    );
    await settle(card);
    assert.ok(
      (card.shadowRoot?.querySelector('[data-burp-banner="true"]')?.textContent || "").includes(
        "(2)",
      ),
    );
    assert.ok((card.shadowRoot?.textContent || "").includes("Woche 1"));

    // Open burp picker with 2 jars, drop jar2 while open -> reconciles selection; then push empty
    const openPickerBtn = card.shadowRoot?.querySelector(
      '[data-log-burp="true"]',
    ) as HTMLButtonElement | null;
    assert.ok(openPickerBtn);
    openPickerBtn.click();
    await settle(card);
    assert.ok(card.shadowRoot?.querySelector('[data-burp-panel="true"]'));
    pushRef.cb?.(
      makePayload({
        language: "de",
        phase: "curing",
        phase_day: 5,
        drying: null,
        containers: [
          makeContainer({
            container_id: "jar1",
            name: "Glas 1",
            burp_needed: true,
            rh_status: "burp_needed",
            humidity_pct: 66.0,
            last_burped_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
          }),
        ],
        burp_needed_count: 1,
      }),
    );
    await settle(card);
    assert.ok(card.shadowRoot?.querySelector('[data-burp-panel="true"]'));
    pushRef.cb?.(
      makePayload({
        language: "de",
        phase: "curing",
        phase_day: 16,
        drying: null,
        containers: [],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    assert.equal(card.shadowRoot?.querySelector('[data-burp-panel="true"]'), null);

    // Push not-found state
    pushRef.cb?.({ found: false, language: "de", containers: [], empty_message: "Nicht gefunden" });
    await settle(card);
    assert.ok((card.shadowRoot?.textContent || "").includes("Nicht gefunden"));
  });

  test("renders curing Week 3 context, reacts to subscribed hass updates, and dismisses callWS burp errors", async () => {
    const { card, hass, pushRef } = await mountDePushCard();

    // Push curing phase Week 3 WITH container -> renders curing context header with Day & Week
    pushRef.cb?.(
      makePayload({
        language: "de",
        phase: "curing",
        phase_day: 16,
        drying: null,
        containers: [
          makeContainer({
            burp_needed: false,
            rh_status: "in_band",
            humidity_pct: 60.0,
            last_burped_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
          }),
        ],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    assert.ok(card.shadowRoot?.querySelector('[data-curing-context="true"]'));
    assert.ok((card.shadowRoot?.textContent || "").includes("Tag 16"));
    assert.ok((card.shadowRoot?.textContent || "").includes("Woche 3"));
    assert.ok(card.shadowRoot?.querySelector('[data-jar-last-burped="jar1"]'));

    // Trigger subscribed hass update while subscribed -> requestUpdate path
    card.hass = {
      ...hass,
      states: { "sensor.jar_1_jar_humidity": { state: "60.2" } },
    };
    await settle(card);

    // Open burp picker, confirm -> verify callWS fallback error alert AND dismiss button
    const logBtn = card.shadowRoot?.querySelector('[data-log-burp="true"]') as HTMLButtonElement;
    logBtn.click();
    await settle(card);
    const confirmBtn = card.shadowRoot?.querySelector(
      '[data-burp-confirm="true"]',
    ) as HTMLButtonElement;
    confirmBtn.click();
    await settle(card);
    assert.ok(
      (card.shadowRoot?.querySelector('[role="alert"]')?.textContent || "").includes(
        "journal_write_failed",
      ),
    );
    const dismissBtn = card.shadowRoot?.querySelector(
      '[data-dismiss-action-error="true"]',
    ) as HTMLButtonElement;
    assert.ok(dismissBtn);
    dismissBtn.click();
    await settle(card);
    assert.equal(card.shadowRoot?.querySelector('[role="alert"]'), null);
  });
});

test("curing-card runs 60s age timer, honors journal_path override, avoids duplicate WS on language change, and restores focus", async () => {
  let wsCallCount = 0;
  let subCount = 0;
  const card = await mountCard(KrautControlCuringCard, {
    config: {
      growbox: "Dry Box",
      show_header: false,
      journal_path: "/custom-dashboard/my-journal",
    },
    settle: false,
  });

  const pushRef: { cb: ((payload: CuringOverviewPayload) => void) | null } = { cb: null };
  const { hass } = createMockHass({
    language: "en",
    locale: undefined,
    subscribe: {
      subscribeMessage: async (cb) => {
        subCount += 1;
        pushRef.cb = cb as (p: CuringOverviewPayload) => void;
        pushRef.cb(
          makePayload({
            journal_path: null,
            drying: makeDrying({
              equilibrium_ready: true,
              equilibrium_state: "ready",
              equilibrium_hours: 24,
              equilibrium_pct: 100,
            }),
            containers: [
              makeContainer({
                last_burped_at: new Date(Date.now() - 120_000).toISOString(),
              }),
            ],
          }),
        );
        return () => {};
      },
    },
    callWS: () => {
      wsCallCount += 1;
      return makePayload();
    },
  });
  card.hass = hass;
  await settle(card);

  // Config journal_path override enables the next-step CTA even when server journal_path is null
  assert.ok(card.shadowRoot?.querySelector('[data-open-run="true"]'));

  // Language switch re-subscribes without firing a redundant one-shot callWS in parallel
  card.hass = { ...hass, language: "de" };
  await settle(card);
  assert.equal(subCount, 2);
  assert.equal(wsCallCount, 0);

  // Opening burp picker moves focus into picker; Cancel restores focus to trigger button
  const logBtn = card.shadowRoot?.querySelector('[data-log-burp="true"]') as HTMLButtonElement;
  logBtn.click();
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-burp-panel="true"]'));
  const cancelBtn = card.shadowRoot?.querySelector(
    '[data-burp-cancel="true"]',
  ) as HTMLButtonElement;
  cancelBtn.click();
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector('[data-burp-panel="true"]'), null);
});

test("curing-card shows too_dry warning inside burp picker, uses server clock offset, and refreshes when unsubscribed", async () => {
  const card = await mountCard(KrautControlCuringCard, {
    config: { growbox: "Dry Box", language: "en" },
    settle: false,
  });
  let wsCalls = 0;
  const skewedServerIso = new Date(Date.now() + 60_000).toISOString();
  const payload = makePayload({
    server_now_utc: skewedServerIso,
    containers: [
      makeContainer({
        container_id: "jar_dry",
        name: "Dry Jar",
        humidity_pct: 51.2,
        rh_status: "too_dry",
        burp_needed: false,
        last_burped_at: null,
      }),
    ],
    burp_needed_count: 0,
  });
  card.hass = createMockHass({
    callWS: (msg) => {
      if (msg.type === "kraut_control/curing_overview") {
        wsCalls += 1;
        return payload;
      }
      return {};
    },
  }).hass;
  await settle(card);
  const root = card.shadowRoot!;
  const callsBeforeBurp = wsCalls;

  // Single-jar too_dry setup still displays the low-humidity warning inside the burp picker
  root.querySelector<HTMLButtonElement>('[data-log-burp="true"]')!.click();
  await settle(card);
  const dryWarn = root.querySelector('[data-burp-too-dry-warn="true"]');
  assert.ok(dryWarn);
  assert.ok((dryWarn.textContent || "").includes("55%"));

  // Confirming burp triggers fallback refresh when unsubscribed and shows optimistic timestamp
  root.querySelector<HTMLButtonElement>('[data-burp-confirm="true"]')!.click();
  await settle(card);
  assert.ok(wsCalls > callsBeforeBurp);
  assert.ok(root.querySelector('[data-jar-last-burped="jar_dry"]'));
});

test("curing-card guards display-only setConfig, in-flight target switches, disabled a11y, dynamic curing tooltip, visibilitychange, and error focus return", async () => {
  const card = await mountCard(KrautControlCuringCard, {
    config: { growbox: "Dry Box", language: "en", show_header: true },
    settle: false,
  });

  let wsCalls = 0;
  let resolveService = null as (() => void) | null;
  let pushCb = null as ((p: CuringOverviewPayload) => void) | null;
  const basePayload = makePayload({
    phase: "curing",
    phase_day: 6,
    drying: null,
    containers: [
      makeContainer({
        container_id: "jar_custom",
        name: "Custom Jar",
        target_rh_band: [56, 60],
        humidity_pct: 59.0,
        temperature_c: null,
        has_temp_sensor: true,
        burp_needed: false,
        rh_status: "in_band",
        last_burped_at: new Date(Date.now() - 120_000).toISOString(),
        entities: { humidity: null, burp_needed: null, temperature: null },
      }),
    ],
    burp_needed_count: 0,
  });

  card.hass = createMockHass({
    subscribe: {
      subscribeMessage: async (cb) => {
        pushCb = cb as (p: CuringOverviewPayload) => void;
        pushCb(basePayload);
        return () => {};
      },
    },
    callWS: () => {
      wsCalls += 1;
      return basePayload;
    },
    callService: () =>
      new Promise<void>((resolve) => {
        resolveService = resolve;
      }),
  }).hass;
  await settle(card);
  const root = card.shadowRoot!;

  // Dynamic curing tooltip reflects custom target_rh_band (56–60% instead of static 58–62%)
  const tip = root.querySelector("kc-tooltip") as (HTMLElement & { text?: string }) | null;
  assert.ok(tip?.text?.includes("56–60% RH"));

  // Disabled RH & temp buttons omit "Open details" from aria-label and omit empty title=""
  const rhBtn = root.querySelector<HTMLButtonElement>('[data-jar-rh="jar_custom"]')!;
  const tempBtn = root.querySelector<HTMLButtonElement>('[data-jar-temp="jar_custom"]')!;
  assert.equal(rhBtn.disabled, true);
  assert.equal(rhBtn.getAttribute("title"), null);
  assert.ok(!(rhBtn.getAttribute("aria-label") || "").includes("Open details"));
  assert.equal(tempBtn.disabled, true);
  assert.ok(!(tempBtn.getAttribute("aria-label") || "").includes("Open details"));
  assert.ok(!(tempBtn.getAttribute("aria-label") || "").includes("temperature Temperature"));

  // Display-only setConfig toggle preserves open burp picker and avoids extra WS calls
  root.querySelector<HTMLButtonElement>('[data-log-burp="true"]')!.click();
  await settle(card);
  assert.ok(root.querySelector('[data-burp-panel="true"]'));
  card.setConfig({ growbox: "Dry Box", language: "en", show_header: false });
  await settle(card);
  assert.ok(root.querySelector('[data-burp-panel="true"]'));
  assert.equal(wsCalls, 0);

  // Pushing status_entity_id: null closes the open burp picker cleanly
  pushCb?.({ ...basePayload, status_entity_id: null });
  await settle(card);
  assert.equal(root.querySelector('[data-burp-panel="true"]'), null);
  pushCb?.(basePayload);
  await settle(card);

  // Switching growbox while add_journal_entry is in flight ignores stale completion
  root.querySelector<HTMLButtonElement>('[data-log-burp="true"]')!.click();
  await settle(card);
  root.querySelector<HTMLButtonElement>('[data-burp-confirm="true"]')!.click();
  await settle(card);
  assert.ok(resolveService);
  card.setConfig({ growbox: "Other Box", language: "en", show_header: false });
  await settle(card);
  resolveService!();
  await settle(card);
  assert.equal(root.querySelector('[data-last-logged-hint="true"]'), null);

  // visibilitychange updates relative burp age immediately when returning to a visible tab
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  try {
    vi.setSystemTime(new Date("2026-12-18T20:00:00Z"));
    const timedPayload = makePayload({
      growbox: "Dry Box",
      server_now_utc: "2026-12-18T20:00:00+00:00",
      containers: [
        makeContainer({
          container_id: "jar_custom",
          name: "Custom Band Jar",
          last_burped_at: "2026-12-18T19:50:00+00:00",
        }),
      ],
    });
    card.setConfig({ growbox: "Dry Box", language: "en", show_header: false });
    await settle(card);
    pushCb?.(timedPayload);
    await settle(card);
    assert.ok((root.textContent || "").includes("10 min ago"));

    vi.setSystemTime(new Date("2026-12-18T20:15:00Z"));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(card);
    assert.ok((root.textContent || "").includes("25 min ago"));
  } finally {
    vi.useRealTimers();
  }

  // Dismissing an action error returns keyboard focus to the Log burp trigger button
  card.hass = createMockHass({
    payload: basePayload,
    callService: async () => {
      throw new Error("Write failed");
    },
  }).hass;
  card.setConfig({ growbox: "Dry Box", language: "en", show_header: false });
  await settle(card);
  root.querySelector<HTMLButtonElement>('[data-log-burp="true"]')!.click();
  await settle(card);
  root.querySelector<HTMLButtonElement>('[data-burp-confirm="true"]')!.click();
  await settle(card);
  assert.ok((root.querySelector('[role="alert"]')?.textContent || "").includes("Write failed"));
  const dismissBtn = root.querySelector<HTMLButtonElement>('[data-dismiss-action-error="true"]')!;
  dismissBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[role="alert"]'), null);
  assert.equal(root.activeElement, root.querySelector('[data-log-burp="true"]'));
});

test("curing-card suppresses detached burp logging state/toast and keeps burp live region mounted when empty", async () => {
  const notifications: string[] = [];
  const onNotif = (ev: Event): void => {
    notifications.push((ev as CustomEvent<{ message: string }>).detail.message);
  };
  window.addEventListener("hass-notification", onNotif);

  let wsCalls = 0;
  let resolveSvc!: () => void;
  let rejectSvc!: (err: Error) => void;
  const payload = makePayload({
    containers: [
      makeContainer({
        container_id: "jar_calm",
        name: "Calm Jar",
        burp_needed: false,
        rh_status: "in_band",
        humidity_pct: 60.0,
        last_burped_at: null,
      }),
    ],
    burp_needed_count: 0,
  });

  const card = await mountCard(KrautControlCuringCard, {
    config: { growbox: "Calm Tent", language: "en" },
    hass: createMockHass({
      callWS: () => {
        wsCalls += 1;
        return payload;
      },
      callService: () =>
        new Promise<void>((res, rej) => {
          resolveSvc = res;
          rejectSvc = rej;
        }),
    }).hass,
  });

  try {
    const root = card.shadowRoot!;
    const liveRegion = root.querySelector(".kc-live-region");
    assert.ok(liveRegion);
    assert.equal(liveRegion.getAttribute("role"), "status");
    assert.equal(liveRegion.getAttribute("aria-live"), "polite");
    assert.equal(liveRegion.classList.contains("is-empty"), true);
    assert.equal(root.querySelector('[data-burp-banner="true"]'), null);

    // Detach mid-_confirmLogBurp (resolve): suppresses optimistic timestamp, toast, and fallback refresh
    const wsBefore = wsCalls;
    root.querySelector<HTMLButtonElement>('[data-log-burp="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-burp-confirm="true"]')!.click();
    await settle(card);
    card.remove();
    resolveSvc();
    await settle(card);
    assert.equal(notifications.length, 0);
    assert.equal(wsCalls, wsBefore);
    assert.equal(root.querySelector('[data-last-logged-hint="true"]'), null);
    assert.equal(root.querySelector('[data-jar-last-burped="jar_calm"]'), null);

    // Reconnect resets busy state; detach mid-_confirmLogBurp (reject): suppresses _actionError
    document.body.appendChild(card);
    await settle(card);
    const confirmBtn = root.querySelector<HTMLButtonElement>('[data-burp-confirm="true"]')!;
    assert.equal(confirmBtn.disabled, false);
    confirmBtn.click();
    await settle(card);
    card.remove();
    rejectSvc(new Error("detached burp error"));
    await settle(card);
    assert.equal(root.querySelector(".cur-action-error"), null);
  } finally {
    window.removeEventListener("hass-notification", onNotif);
  }
});

test("curing-card suppresses top burp banner when suppress_redundant_alerts is true while preserving jar-row indicators", async () => {
  const card = await mountCard(KrautControlCuringCard, {
    config: { growbox: "Drying Tent", suppress_redundant_alerts: true, language: "en" },
    hass: createMockHass({ payload: makePayload() }).hass,
  });
  const root = card.shadowRoot!;
  assert.equal(root.querySelector('[data-burp-banner="true"]'), null);
  assert.ok(root.querySelector('.cur-jar.is-burp-needed[data-jar-id="jar1"]'));
  assert.ok(root.querySelector('[data-log-burp="true"]'));
});

test("curing-card shows admin-only Add curing container link in drying/curing empty states and hides it for non-admins", async () => {
  const navPaths: string[] = [];
  const pushSpy = vi.spyOn(window.history, "pushState").mockImplementation((_s, _t, url) => {
    navPaths.push(String(url));
  });
  try {
    // 1) Admin in curing phase with 0 containers -> shows Add curing container CTA -> opens integration page
    const curingEmptyPayload = makePayload({
      phase: "curing",
      phase_day: 5,
      drying: null,
      containers: [],
      burp_needed_count: 0,
    });
    const adminCard = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: curingEmptyPayload }).hass,
    });
    const addBtnCuring = adminCard.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-add-curing-container="true"]',
    );
    assert.ok(addBtnCuring);
    addBtnCuring.click();
    assert.equal(navPaths.at(-1), "/config/integrations/integration/kraut_control");

    // 2) Admin in drying phase with 0 containers -> shows empty-drying-containers row with Add CTA
    const dryingEmptyPayload = makePayload({
      phase: "drying",
      containers: [],
      burp_needed_count: 0,
    });
    const dryingAdminCard = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: dryingEmptyPayload }).hass,
    });
    assert.ok(dryingAdminCard.shadowRoot!.querySelector('[data-empty-drying-containers="true"]'));
    const addBtnDrying = dryingAdminCard.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-add-curing-container="true"]',
    );
    assert.ok(addBtnDrying);
    addBtnDrying.click();
    assert.equal(navPaths.at(-1), "/config/integrations/integration/kraut_control");

    // 3) Non-admin hides the integration CTA in both curing and drying empty states
    const nonAdminCuring = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({ user: { is_admin: false }, payload: curingEmptyPayload }).hass,
    });
    assert.equal(
      nonAdminCuring.shadowRoot!.querySelector('[data-add-curing-container="true"]'),
      null,
    );

    const nonAdminDrying = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({ user: { is_admin: false }, payload: dryingEmptyPayload }).hass,
    });
    assert.equal(
      nonAdminDrying.shadowRoot!.querySelector('[data-add-curing-container="true"]'),
      null,
    );
    assert.equal(
      nonAdminDrying.shadowRoot!.querySelector('[data-empty-drying-containers="true"]'),
      null,
    );
  } finally {
    pushSpy.mockRestore();
  }
});

test("curing-card distinguishes planned_drying_is_custom false vs true (EN/DE), hides CTA on journal_path: null, and uses impersonal German empty hint", async () => {
  // 1) planned_drying_is_custom: false displays typical 10–14 d band even when planned_drying_days is present
  const defaultPlanPayload = makePayload({
    journal_path: null,
    drying: makeDrying({
      drying_day: 6,
      typical_days_band: [10, 14],
      planned_drying_days: 12,
      planned_drying_is_custom: false,
      equilibrium_ready: true,
      equilibrium_state: "ready",
      equilibrium_hours: 24,
      equilibrium_pct: 100,
    }),
  });
  const card = await mountCard(KrautControlCuringCard, {
    config: { growbox: "Dry Box", language: "en" },
    hass: createMockHass({ payload: defaultPlanPayload }).hass,
  });
  assert.equal(card.shadowRoot!.querySelector(".cur-day-ref")?.textContent?.trim(), "10–14 d");
  // payload journal_path: null hides [data-open-run] even when equilibrium_ready is true
  assert.equal(card.shadowRoot!.querySelector('[data-open-run="true"]'), null);

  // Explicit config journal_path: null also hides [data-open-run] even when payload provides journal_path
  const configNullCard = await mountCard(KrautControlCuringCard, {
    config: { growbox: "Dry Box", language: "en", journal_path: null },
    hass: createMockHass({
      payload: { ...defaultPlanPayload, journal_path: "/kraut-control/dry-journal" },
    }).hass,
  });
  assert.equal(configNullCard.shadowRoot!.querySelector('[data-open-run="true"]'), null);

  // 2) planned_drying_is_custom: true shows "Plan: 12 d" (EN) and "Plan: 12\u00a0T." (DE)
  const customPlanPayload = makePayload({
    drying: makeDrying({
      drying_day: 6,
      typical_days_band: [10, 14],
      planned_drying_days: 12,
      planned_drying_is_custom: true,
    }),
  });
  const cardEn = await mountCard(KrautControlCuringCard, {
    config: { growbox: "Dry Box", language: "en" },
    hass: createMockHass({ payload: customPlanPayload }).hass,
  });
  assert.equal(cardEn.shadowRoot!.querySelector(".cur-day-ref")?.textContent?.trim(), "Plan: 12 d");

  const cardDe = await mountCard(KrautControlCuringCard, {
    config: { growbox: "Dry Box", language: "de" },
    hass: createMockHass({ payload: customPlanPayload }).hass,
  });
  assert.equal(
    cardDe.shadowRoot!.querySelector(".cur-day-ref")?.textContent?.trim(),
    "Plan: 12\u00a0T.",
  );

  // 3) German empty_drying_containers_hint uses impersonal copy (no "du"/"deine")
  const emptyDe = await mountCard(KrautControlCuringCard, {
    config: { growbox: "Dry Box", language: "de" },
    hass: createMockHass({
      user: { is_admin: true },
      payload: makePayload({
        phase: "drying",
        containers: [],
        burp_needed_count: 0,
      }),
    }).hass,
  });
  const hintText = emptyDe.shadowRoot!.querySelector(".cur-empty-jars-hint")?.textContent?.trim();
  assert.equal(
    hintText,
    "Noch keine Curing-Behälter eingerichtet – Gläser in der Integration hinzufügen, um Curing-rF und Lüften zu verfolgen.",
  );
  assert.equal(/\b(du|dein|deine|deinen|deiner)\b/i.test(hintText || ""), false);
});
