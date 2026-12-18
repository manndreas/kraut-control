import assert from "node:assert/strict";
import { test } from "vitest";

import {
  buildBurpJournalNote,
  computeJarGauge,
  equilibriumIcon,
  equilibriumTone,
  formatCompactNum,
  formatDecimal,
  formatPercent,
  formatTemp,
  jarStatusIcon,
  jarStatusLabelKey,
  jarStatusTone,
  KrautControlCuringCard,
} from "../src/cards/curing-card.ts";
import { CURING_CARD_I18N } from "../src/generated/card_i18n.ts";
import type {
  CuringContainerPayload,
  CuringDryingPayload,
  CuringOverviewPayload,
  HomeAssistant,
} from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

function makeContainer(overrides: Partial<CuringContainerPayload> = {}): CuringContainerPayload {
  return {
    container_id: "jar1",
    name: "Jar 1 — Top Colas",
    humidity_pct: 65.2,
    temperature_c: 19.4,
    has_temp_sensor: true,
    target_rh_band: [58, 62],
    burp_alert_rh_pct: 64.0,
    burp_needed: true,
    rh_status: "burp_needed",
    entities: {
      humidity: "sensor.jar_1_jar_humidity",
      burp_needed: "binary_sensor.jar_1_burp_jar_needed",
      temperature: "sensor.demo_jar_1_temperature",
    },
    ...overrides,
  };
}

function makeDrying(overrides: Partial<CuringDryingPayload> = {}): CuringDryingPayload {
  return {
    is_drying_phase: true,
    drying_day: 4,
    typical_days_band: [10, 14],
    equilibrium_hours: 14.5,
    equilibrium_target_hours: 24.0,
    equilibrium_pct: 60.4,
    equilibrium_ready: false,
    equilibrium_state: "holding",
    equilibrium_rh_band: [58, 62],
    active_moisture_intervention: false,
    canopy_rh_pct: 59.5,
    temp_check: {
      value: 19.2,
      band: [18, 20],
      unit: "°C",
      status: "ok",
      entity_id: "sensor.drying_tent_canopy_temperature",
    },
    rh_check: {
      value: 59.5,
      band: [55, 60],
      unit: "%",
      status: "ok",
      entity_id: "sensor.drying_tent_canopy_humidity",
    },
    equilibrium_entity_id: "binary_sensor.drying_tent_drying_equilibrium_reached",
    ...overrides,
  };
}

function makePayload(overrides: Partial<CuringOverviewPayload> = {}): CuringOverviewPayload {
  return {
    found: true,
    language: "en",
    entry_id: "entry_dry_1",
    growbox: "Drying Tent 60/60",
    phase: "drying",
    phase_label: "Drying (60/60)",
    phase_day: 4,
    operating_mode: "autopilot",
    status_entity_id: "sensor.drying_tent_status",
    server_now_utc: "2026-12-18T20:00:00+00:00",
    drying: makeDrying(),
    containers: [
      makeContainer(),
      makeContainer({
        container_id: "jar2",
        name: "Jar 2 — Mid Buds",
        humidity_pct: 60.4,
        temperature_c: null,
        has_temp_sensor: false,
        burp_needed: false,
        rh_status: "in_band",
        entities: {
          humidity: "sensor.jar_2_jar_humidity",
          burp_needed: "binary_sensor.jar_2_burp_jar_needed",
          temperature: null,
        },
      }),
      makeContainer({
        container_id: "jar3",
        name: "Grove Bag A",
        humidity_pct: 53.8,
        temperature_c: null,
        has_temp_sensor: false,
        burp_needed: false,
        rh_status: "too_dry",
        entities: {
          humidity: "sensor.jar_3_jar_humidity",
          burp_needed: "binary_sensor.jar_3_burp_jar_needed",
          temperature: null,
        },
      }),
    ],
    burp_needed_count: 1,
    ...overrides,
  };
}

test("pure curing helpers compute gauge geometry, icons, tones, formatting, and journal notes", () => {
  const gNormal = computeJarGauge(60.4, [58, 62], 64, "in_band");
  assert.equal(gNormal.scaleMin, 45);
  assert.equal(gNormal.scaleMax, 75);
  assert.ok(
    gNormal.needlePct !== null &&
      gNormal.needlePct > gNormal.lowPct &&
      gNormal.needlePct < gNormal.highPct,
  );
  assert.ok(gNormal.burpPct > gNormal.highPct);

  // Extreme values expand dynamically and clamp within 0..100
  const gExtreme = computeJarGauge(82, [58, 62], 70, "burp_needed");
  assert.equal(gExtreme.scaleMax, 85);
  assert.ok(gExtreme.needlePct !== null && gExtreme.needlePct > gExtreme.burpPct);

  const gUnavail = computeJarGauge(null, null, Number.NaN, "unavailable");
  assert.equal(gUnavail.needlePct, null);
  assert.equal(gUnavail.targetLow, 58);
  assert.equal(gUnavail.burpThreshold, 64);

  // Equilibrium icons & tones
  assert.equal(equilibriumIcon("ready"), "mdi:check-decagram-outline");
  assert.equal(equilibriumTone("ready"), "ok");
  assert.equal(equilibriumIcon("holding"), "mdi:timer-sand");
  assert.equal(equilibriumTone("holding"), "info");
  assert.equal(equilibriumIcon("paused_intervention"), "mdi:pause-circle-outline");
  assert.equal(equilibriumTone("paused_intervention"), "warn");
  assert.equal(equilibriumIcon("waiting_rh"), "mdi:water-sync");
  assert.equal(equilibriumTone("waiting_rh"), "warn");
  assert.equal(equilibriumIcon("unavailable"), "mdi:help-circle-outline");
  assert.equal(equilibriumTone("unavailable"), "muted");

  // Jar status icons, tones, and i18n keys
  for (const [st, icon, tone, key] of [
    ["burp_needed", "mdi:alert-outline", "error", "status_burp_needed"],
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

  // Formatting EN & DE
  assert.equal(formatDecimal(14.5, 1, "en"), "14.5");
  assert.equal(formatDecimal(14.5, 1, "de"), "14,5");
  assert.equal(formatDecimal(Number.NaN, 1, "en"), "—");
  assert.equal(formatCompactNum(24.0, "de"), "24");
  assert.equal(formatCompactNum(14.5, "de"), "14,5");
  assert.equal(formatCompactNum(Number.NaN, "en"), "—");
  assert.equal(formatPercent(65.2, 1, "en"), "65.2%");
  assert.equal(formatPercent(65.2, 1, "de"), "65,2 %");
  assert.equal(formatPercent(Number.NaN, 1, "en"), "—");
  assert.equal(formatTemp(19.4, "en"), "19.4 °C");
  assert.equal(formatTemp(19.4, "de"), "19,4 °C");
  assert.equal(formatTemp(Number.NaN, "en"), "—");

  // Burp note prioritizes jars needing burping when present
  const dueNoteEn = buildBurpJournalNote(makePayload().containers, "en", CURING_CARD_I18N.en);
  assert.equal(dueNoteEn, "Burped Jar 1 — Top Colas (65.2% RH)");

  // Otherwise logs all jars with DE localization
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
  assert.equal(allNoteDe, "Curing-Gläser gelüftet (Jar 1 — Top Colas: 60,5 % LF, Glas 2: —)");
  assert.equal(buildBurpJournalNote([], "en", CURING_CARD_I18N.en), "Burped curing jars");
});

test("curing-card renders drying 60/60 equilibrium block, curing jars, more-info drill-downs, and 1-tap burp log", async () => {
  const payload = makePayload();
  const serviceCalls: Array<{ domain: string; service: string; data: unknown; target: unknown }> =
    [];
  const moreInfoEvents: string[] = [];

  const card = new KrautControlCuringCard();
  assert.equal(KrautControlCuringCard.getStubConfig().type, "custom:kraut-control-curing-card");
  assert.equal(card.getGridOptions().columns, "full");
  card.setConfig({ growbox: "Drying Tent 60/60", show_header: true });
  card.addEventListener("hass-more-info", (ev) => {
    const detail = (ev as CustomEvent<{ entityId?: string }>).detail;
    if (detail?.entityId) moreInfoEvents.push(detail.entityId);
  });

  document.body.appendChild(card);
  try {
    card.hass = {
      language: "en",
      states: {
        "binary_sensor.drying_tent_drying_equilibrium_reached": { state: "off" },
        "sensor.jar_1_jar_humidity": { state: "65.2" },
      },
      callWS: async <T>() => payload as unknown as T,
      callService: async (domain, service, data, target) => {
        serviceCalls.push({ domain, service, data, target });
      },
    };
    await settle(card);

    const root = card.shadowRoot!;
    assert.ok(card.getCardSize() >= 4);
    assert.ok(root.querySelector(".kc-card-header"));
    assert.ok(root.querySelector('[data-drying-block="true"]'));
    assert.ok((root.textContent || "").includes("Day 4"));
    assert.ok((root.textContent || "").includes("14.5 / 24 h"));
    assert.ok((root.textContent || "").includes("19.2 °C"));
    assert.ok((root.textContent || "").includes("59.5%"));

    // 3 jar rows rendered with burp badge, temp button, and too-dry hint
    const jars = root.querySelectorAll(".cur-jar");
    assert.equal(jars.length, 3);
    assert.ok(root.querySelector('[data-jar-id="jar1"] .cur-status-pill.is-error'));
    assert.ok(root.querySelector('[data-jar-temp="jar1"]'));
    assert.ok(root.querySelector('[data-jar-id="jar3"] .cur-jar-hint'));

    // Clickable drill-downs emit hass-more-info
    (root.querySelector('[data-drying-eq-btn="true"]') as HTMLButtonElement).click();
    (root.querySelector('[data-climate-check="temp"]') as HTMLButtonElement).click();
    (root.querySelector('[data-jar-status-pill="jar1"]') as HTMLButtonElement).click();
    (root.querySelector('[data-jar-temp="jar1"]') as HTMLButtonElement).click();
    assert.deepEqual(moreInfoEvents, [
      "binary_sensor.drying_tent_drying_equilibrium_reached",
      "sensor.drying_tent_canopy_temperature",
      "binary_sensor.jar_1_burp_jar_needed",
      "sensor.demo_jar_1_temperature",
    ]);

    // 1-tap Log burp calls kraut_control.add_journal_entry with RH snapshot
    const logBtn = root.querySelector('[data-log-burp="true"]') as HTMLButtonElement;
    assert.ok(logBtn);
    assert.ok((logBtn.textContent || "").includes("Log burp (1)"));
    logBtn.click();
    await settle(card);

    assert.equal(serviceCalls.length, 1);
    assert.equal(serviceCalls[0].domain, "kraut_control");
    assert.equal(serviceCalls[0].service, "add_journal_entry");
    assert.deepEqual(serviceCalls[0].target, { entity_id: "sensor.drying_tent_status" });
    assert.deepEqual(serviceCalls[0].data, {
      text: "Burped Jar 1 — Top Colas (65.2% RH)",
      category: "note",
    });
  } finally {
    card.remove();
  }
});

test("curing-card handles push updates, ready/paused/waiting states, empty states, and error recovery", async () => {
  const pushRef: { cb: ((payload: CuringOverviewPayload) => void) | null } = { cb: null };
  let failNext = true;

  const card = new KrautControlCuringCard();
  card.setConfig({ growbox: "Dry Box", show_header: false, language: "de" });
  document.body.appendChild(card);

  try {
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
          pushRef.cb(
            makePayload({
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
            }),
          );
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
    // Initial error alert + Retry button
    const retryBtn = card.shadowRoot?.querySelector(
      '[data-retry="true"]',
    ) as HTMLButtonElement | null;
    assert.ok(retryBtn);
    retryBtn.click();
    await settle(card);

    // Ready drying block rendered in DE without header
    assert.equal(card.shadowRoot?.querySelector(".kc-card-header"), null);
    assert.ok((card.shadowRoot?.textContent || "").includes("Bereit"));
    assert.ok((card.shadowRoot?.textContent || "").includes("Gleichgewicht erreicht"));

    // Push paused_intervention & waiting_rh & unavailable drying states
    pushRef.cb?.(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "paused_intervention",
          active_moisture_intervention: true,
        }),
        containers: [],
      }),
    );
    await settle(card);
    assert.ok((card.shadowRoot?.textContent || "").includes("Pausiert"));

    pushRef.cb?.(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "waiting_rh",
          canopy_rh_pct: 66.4,
        }),
        containers: [],
      }),
    );
    await settle(card);
    assert.ok((card.shadowRoot?.textContent || "").includes("66,4 %"));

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

    // Push empty curing phase state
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
    assert.ok(card.shadowRoot?.querySelector('[data-empty-curing="true"]'));
    assert.ok((card.shadowRoot?.textContent || "").includes("Tag 9"));

    // Push not-found state
    pushRef.cb?.({ found: false, language: "de", containers: [], empty_message: "Nicht gefunden" });
    await settle(card);
    assert.ok((card.shadowRoot?.textContent || "").includes("Nicht gefunden"));

    // Push container + verify callWS fallback error alert on Log burp
    pushRef.cb?.(
      makePayload({
        language: "de",
        drying: null,
        containers: [
          makeContainer({ burp_needed: false, rh_status: "in_band", humidity_pct: 60.0 }),
        ],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    const logBtn = card.shadowRoot?.querySelector('[data-log-burp="true"]') as HTMLButtonElement;
    logBtn.click();
    await settle(card);
    assert.ok(
      (card.shadowRoot?.querySelector('[role="alert"]')?.textContent || "").includes(
        "journal_write_failed",
      ),
    );
  } finally {
    card.remove();
  }
});
