/**
 * Deep behavioral, security, prototype-safety, numeric-guard, concurrency,
 * accessibility, and lifecycle test suite for `frontend/src/cards/curing/curing-card.ts`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { KrautControlCuringCard } from "../src/cards/curing/curing-card.ts";
import type { CuringCardConfig } from "../src/cards/curing/helpers.ts";
import { cardMeta } from "../src/cards/meta.ts";
import {
  ACTIVE_GROWBOX_STORAGE_KEY,
  consumeRunHandoff,
  RUN_HANDOFF_STORAGE_KEY,
} from "../src/shared/nav_handoff.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type {
  CuringContainerEntities,
  CuringMetricCheckStatus,
  CuringOverviewPayload,
  NumberBand,
} from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makeCuringContainer, makeCuringDrying, makeCuringPayload } from "./fixtures/payloads.ts";

afterEach(() => {
  cleanupDom();
  dismissFallbackToast();
  window.sessionStorage.removeItem(RUN_HANDOFF_STORAGE_KEY);
  window.sessionStorage.removeItem(ACTIVE_GROWBOX_STORAGE_KEY);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function requireEl<T extends Element>(root: ShadowRoot | null, selector: string): T {
  const el = root?.querySelector<T>(selector) ?? null;
  expect(el, `Expected element matching "${selector}"`).not.toBeNull();
  return el as T;
}

describe("curing-card metadata, config normalization, language fallback, and sizing", () => {
  it("exposes stub config, config form, grid options, and bounded dynamic card sizes", async () => {
    const meta = cardMeta("kraut-control-curing-card");
    expect(KrautControlCuringCard.getStubConfig()).toEqual(meta.stubConfig());
    expect(KrautControlCuringCard.getStubConfig()).not.toBe(KrautControlCuringCard.getStubConfig());

    const form = KrautControlCuringCard.getConfigForm() as {
      schema?: Array<{ name: string }>;
      computeLabel?: (field: { name: string }) => string;
    };
    expect(Array.isArray(form.schema)).toBe(true);
    expect(form.schema?.some((f) => f.name === "journal_path")).toBe(true);
    expect(typeof form.computeLabel).toBe("function");

    const card = new KrautControlCuringCard();
    expect(card.getGridOptions()).toEqual(meta.gridOptions);
    expect(card.getCardSize()).toBe(meta.cardSize);

    const { hass, pushEvent } = createMockHass<CuringOverviewPayload>({
      subscribe: true,
      payload: makeCuringPayload({
        found: false,
        containers: [],
        drying: makeCuringDrying(),
      }),
    });
    await mountCard(card, { config: { growbox: "Dry Box" }, hass });
    expect(card.getCardSize()).toBe(2);

    // Non-array containers payload still stays safe and computes minimum size
    pushEvent(
      makeCuringPayload({
        found: true,
        drying: null,
        containers: null as unknown as CuringOverviewPayload["containers"],
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(2);

    // Many containers clamp getCardSize to 8
    pushEvent(
      makeCuringPayload({
        drying: makeCuringDrying(),
        containers: Array.from({ length: 8 }, (_, idx) =>
          makeCuringContainer({ container_id: `jar_${idx}`, name: `Jar ${idx}` }),
        ),
      }),
    );
    await settle(card);
    expect(card.getCardSize()).toBe(8);
  });

  it("normalizes invalid configs, ignores whitespace-only target edits, and resolves language fallbacks cleanly", async () => {
    let subCount = 0;
    const seenLanguages: string[] = [];
    const card = await mountCard(KrautControlCuringCard, { settle: false });

    // Defensive null / array configs never throw
    card.setConfig(null as unknown as CuringCardConfig);
    card.setConfig([] as unknown as CuringCardConfig);
    card.setConfig({ growbox: "Dry Box", entity: "sensor.dry_status" });

    const { hass, pushEvent } = createMockHass<CuringOverviewPayload>({
      language: undefined,
      locale: undefined,
      subscribe: {
        subscribeMessage: async (cb, msg) => {
          subCount += 1;
          seenLanguages.push(String(msg.language ?? ""));
          (cb as (p: CuringOverviewPayload) => void)(
            makeCuringPayload({
              language: "de",
              containers: [makeCuringContainer()],
            }),
          );
          return () => {};
        },
      },
      callService: async () => {
        throw new Error("save_failed");
      },
    });

    card.hass = hass;
    await settle(card);
    // Falls back to payload.language ("de") when hass has neither locale nor language
    expect(card.shadowRoot?.querySelector(".kc-card-title")?.textContent?.trim()).toBe(
      "Trocknung & Curing",
    );

    // Trigger an action error so we can verify language change clears stale error copy
    requireEl<HTMLButtonElement>(card.shadowRoot, '[data-log-burp="true"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(card.shadowRoot, '[data-burp-confirm="true"]').click();
    await settle(card);
    expect(card.shadowRoot?.querySelector('[role="alert"]')).not.toBeNull();

    // Whitespace-padded growbox/entity is treated as the same target (no resync or reset)
    const subsBeforeTrim = subCount;
    card.setConfig({ growbox: "  Dry Box  ", entity: "  sensor.dry_status  " });
    await settle(card);
    expect(subCount).toBe(subsBeforeTrim);
    expect(card.shadowRoot?.querySelector('[role="alert"]')).not.toBeNull();

    // Blank config.language + blank hass.locale.language falls through to hass.language
    card.hass = { ...hass, locale: { language: "   " }, language: "de" };
    card.setConfig({ growbox: "Dry Box", entity: "sensor.dry_status", language: "   " });
    await settle(card);
    expect(card.shadowRoot?.querySelector(".kc-card-title")?.textContent?.trim()).toBe(
      "Trocknung & Curing",
    );

    // Switching language explicitly clears stale action error and resyncs
    card.setConfig({ growbox: "Dry Box", entity: "sensor.dry_status", language: "en" });
    await settle(card);
    expect(card.shadowRoot?.querySelector('[role="alert"]')).toBeNull();
    expect(seenLanguages.at(-1)).toBe("en");

    // Changing only entity target resets picker and resyncs
    const subsBeforeEntity = subCount;
    card.setConfig({ growbox: "Dry Box", entity: "sensor.other_status", language: "en" });
    await settle(card);
    expect(subCount).toBeGreaterThan(subsBeforeEntity);

    // Blank data.language with no hass/config language falls back to "en"
    const fallbackCard = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box" },
      hass: createMockHass<CuringOverviewPayload>({
        language: undefined,
        locale: undefined,
        payload: makeCuringPayload({ language: "   " }),
      }).hass,
    });
    expect(fallbackCard.shadowRoot?.querySelector(".kc-card-title")?.textContent?.trim()).toBe(
      "Drying & curing",
    );
    void pushEvent;
  });
});

describe("curing-card prototype safety for optimistic burps and entity watch keys", () => {
  it("handles Object.prototype container IDs safely across logging, reconciliation, and removal", async () => {
    const serverBase = "2026-12-18T20:00:00.000Z";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(serverBase));

    const protoJars = [
      makeCuringContainer({
        container_id: "__proto__",
        name: "Proto Jar",
        burp_needed: true,
        rh_status: "burp_needed",
        humidity_pct: 66.0,
        last_burped_at: null,
      }),
      makeCuringContainer({
        container_id: "toString",
        name: "ToString Jar",
        burp_needed: true,
        rh_status: "burp_needed",
        humidity_pct: 65.5,
        last_burped_at: null,
      }),
      makeCuringContainer({
        container_id: "constructor",
        name: "Constructor Jar",
        burp_needed: false,
        rh_status: "in_band",
        humidity_pct: 60.0,
        last_burped_at: null,
      }),
    ];

    const { hass, pushEvent, serviceCalls } = createMockHass<CuringOverviewPayload>({
      subscribe: true,
      payload: makeCuringPayload({
        server_now_utc: serverBase,
        containers: protoJars,
        burp_needed_count: 2,
      }),
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      settle: false,
    });
    card.hass = hass;
    await settle(card);

    // Before logging: prototype keys never leak fake burp timestamps
    expect(card.shadowRoot?.querySelector('[data-jar-last-burped="__proto__"]')).toBeNull();
    expect(card.shadowRoot?.querySelector('[data-jar-last-burped="toString"]')).toBeNull();
    expect(card.shadowRoot?.querySelector('[data-jar-last-burped="constructor"]')).toBeNull();

    // Log burp for the two due prototype-key jars ("__proto__" and "toString")
    requireEl<HTMLButtonElement>(card.shadowRoot, '[data-log-burp="true"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(card.shadowRoot, '[data-burp-confirm="true"]').click();
    await settle(card);

    expect(serviceCalls).toHaveLength(1);
    expect(serviceCalls[0].serviceData?.curing_container_ids).toEqual(["__proto__", "toString"]);
    expect(Object.hasOwn(Object.prototype, "__proto__")).toBe(true);
    expect(
      card.shadowRoot?.querySelector('[data-jar-last-burped="__proto__"]')?.textContent,
    ).toContain("just now");
    expect(
      card.shadowRoot?.querySelector('[data-jar-last-burped="toString"]')?.textContent,
    ).toContain("just now");
    expect(card.shadowRoot?.querySelector('[data-jar-last-burped="constructor"]')).toBeNull();

    // Push older server timestamp for "__proto__" and invalid timestamp for "toString":
    // both keep their newer optimistic "just now" timestamp
    pushEvent(
      makeCuringPayload({
        server_now_utc: serverBase,
        containers: [
          { ...protoJars[0], last_burped_at: "2026-12-18T17:00:00.000Z" },
          { ...protoJars[1], last_burped_at: "not-a-timestamp" },
          protoJars[2],
        ],
      }),
    );
    await settle(card);
    expect(
      card.shadowRoot?.querySelector('[data-jar-last-burped="__proto__"]')?.textContent,
    ).toContain("just now");
    expect(
      card.shadowRoot?.querySelector('[data-jar-last-burped="toString"]')?.textContent,
    ).toContain("just now");

    // Push removing "__proto__" and confirming "toString" within 5s grace window:
    // both optimistic entries are pruned cleanly
    pushEvent(
      makeCuringPayload({
        server_now_utc: serverBase,
        containers: [{ ...protoJars[1], last_burped_at: "2026-12-18T19:59:58.000Z" }, protoJars[2]],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-jar-last-burped="__proto__"]')).toBeNull();
    expect(
      card.shadowRoot?.querySelector('[data-jar-last-burped="toString"]')?.textContent,
    ).toContain("just now");

    // Subsequent journal delete clears server-confirmed "toString" completely
    pushEvent(
      makeCuringPayload({
        server_now_utc: serverBase,
        containers: [{ ...protoJars[1], last_burped_at: null }, protoJars[2]],
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-jar-last-burped="toString"]')).toBeNull();
  });

  it("ignores prototype keys in hass.states watch-key lookup and tolerates missing jar.entities", async () => {
    const wsPayload = makeCuringPayload({
      status_entity_id: "toString",
      drying: makeCuringDrying({
        equilibrium_entity_id: "constructor",
        temp_check: {
          value: 19.0,
          band: [18, 20],
          unit: "°C",
          status: "ok",
          entity_id: "   ",
        },
        rh_check: {
          value: 58.0,
          band: [55, 60],
          unit: "%",
          status: "ok",
          entity_id: "sensor.real_rh",
        },
      }),
      containers: [
        makeCuringContainer({
          container_id: "j_no_ent",
          entities: undefined as unknown as CuringContainerEntities,
        }),
      ],
    });
    const mock = createMockHass<CuringOverviewPayload>({
      payload: wsPayload,
      states: { "sensor.real_rh": { state: "58.0" } },
    });
    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", entity: "sensor.real_rh" },
      hass: mock.hass,
    });
    const callsAfterMount = mock.wsCalls.length;

    // Unrelated entity state update does not trigger a fallback refresh
    card.hass = {
      ...mock.hass,
      states: { "sensor.real_rh": { state: "58.0" }, "sensor.unrelated": { state: "1" } },
    };
    await settle(card);
    expect(mock.wsCalls.length).toBe(callsAfterMount);

    // Watched entity change DOES trigger fallback refresh
    card.hass = {
      ...mock.hass,
      states: { "sensor.real_rh": { state: "59.1" } },
    };
    await settle(card);
    expect(mock.wsCalls.length).toBeGreaterThan(callsAfterMount);
  });
});

describe("curing-card finite numeric guards and unavailable RH parity", () => {
  it("sanitizes non-finite drying metrics, inverted bands, invalid climate check values, and unknown statuses", async () => {
    const payload = makeCuringPayload({
      drying: makeCuringDrying({
        drying_day: Number.NaN,
        typical_days_band: [14, 10],
        planned_drying_is_custom: true,
        planned_drying_days: Number.POSITIVE_INFINITY,
        equilibrium_hours: Number.NaN,
        equilibrium_target_hours: Number.POSITIVE_INFINITY,
        equilibrium_pct: Number.NaN,
        equilibrium_ready: false,
        equilibrium_state: "paused_intervention",
        equilibrium_rh_band: [Number.NaN, 62] as NumberBand,
        equilibrium_entity_id: "   ",
        temp_check: {
          value: Number.NaN,
          band: [20, 18],
          unit: "   ",
          status: "ok",
          entity_id: "   ",
        },
        rh_check: {
          value: 58.2,
          band: [Number.NaN, 60] as NumberBand,
          unit: "",
          status: "unavailable",
          entity_id: null,
        },
      }),
      containers: [],
      burp_needed_count: 0,
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({ payload }).hass,
    });
    const root = card.shadowRoot;

    // Day falls back to Day 1; inverted typical_days_band normalizes to 10–14 d (never Infinity)
    expect(requireEl(root, ".cur-day-val").textContent?.trim()).toBe("Day 1");
    expect(requireEl(root, ".cur-day-ref").textContent?.trim()).toBe("10–14 d");

    // Equilibrium progress bar clamps NaN to 0%, never renders NaN in ARIA or CSS
    const bar = requireEl(root, '[role="progressbar"]');
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    expect(bar.getAttribute("aria-valuetext")).toBe("— / 24 h");
    expect(requireEl(root, ".cur-eq-fill").getAttribute("style")).toBe("width: 0.0%");

    // Paused intervention with non-finite hours renders zero-hour copy
    expect(requireEl(root, ".cur-drying-sub").textContent).toContain("Paused at 0 h");

    // Blank equilibrium_entity_id disables drill button and omits drill icon & "Open details"
    const eqBtn = requireEl<HTMLButtonElement>(root, '[data-drying-eq-btn="true"]');
    expect(eqBtn.disabled).toBe(true);
    expect(eqBtn.getAttribute("title")).toBeNull();
    expect(eqBtn.getAttribute("aria-label")).toBe("60/60 equilibrium");
    expect(eqBtn.querySelector(".cur-drill-icon")).toBeNull();

    // Non-finite temp_check downgrades from "ok" to "unavailable" with normalized 18–20 °C band
    const tempChip = requireEl<HTMLButtonElement>(root, '[data-climate-check="temp"]');
    expect(tempChip.disabled).toBe(true);
    expect(tempChip.classList.contains("is-unavailable")).toBe(true);
    expect(tempChip.classList.contains("is-ok")).toBe(false);
    expect(tempChip.textContent).toContain("Unavailable");
    expect(tempChip.textContent).toContain("18–20 °C");
    expect(tempChip.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:help-circle-outline");

    // Stale numeric value on unavailable rh_check renders "Unavailable" (not 58.2%) and fallback 55–60%
    const rhChip = requireEl<HTMLButtonElement>(root, '[data-climate-check="rh"]');
    expect(rhChip.classList.contains("is-unavailable")).toBe(true);
    expect(rhChip.textContent).toContain("Unavailable");
    expect(rhChip.textContent).not.toContain("58.2");
    expect(rhChip.textContent).toContain("55–60%");
  });

  it("clamps negative/overflowing equilibrium_pct, clamps negative hours, rejects unknown check status, and handles DE empty units", async () => {
    const { hass, pushEvent } = createMockHass<CuringOverviewPayload>({
      subscribe: true,
      payload: makeCuringPayload({
        language: "de",
        drying: makeCuringDrying({
          drying_day: 3.9,
          typical_days_band: [Number.NaN, 14] as NumberBand,
          planned_drying_is_custom: true,
          planned_drying_days: 0.3,
          equilibrium_hours: -2.5,
          equilibrium_target_hours: 0,
          equilibrium_pct: 145,
          equilibrium_state: "holding",
          equilibrium_rh_band: [120, -10],
          temp_check: {
            value: 19.5,
            band: [18, 20],
            unit: "",
            status: "bogus_status" as unknown as CuringMetricCheckStatus,
            entity_id: null,
          },
          rh_check: {
            value: 57.5,
            band: [60, 55],
            unit: "",
            status: "ok",
            entity_id: null,
          },
        }),
        containers: [],
      }),
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "de" },
      hass,
    });
    const root = card.shadowRoot;
    expect(requireEl(root, ".cur-day-val").textContent?.trim()).toBe("Tag 3");
    expect(requireEl(root, ".cur-day-ref").textContent?.trim()).toBe("10–14 Tage");
    expect(requireEl(root, '[role="progressbar"]').getAttribute("aria-valuenow")).toBe("100");
    expect(requireEl(root, ".cur-eq-fill").getAttribute("style")).toBe("width: 100.0%");
    expect(requireEl(root, ".cur-eq-hours").textContent?.trim()).toBe("0 / 24\u00a0Std.");
    expect(requireEl(root, ".cur-drying-sub").textContent).toContain("0–100\u00a0%");

    // Unknown check status downgrades safely to is-unavailable without class injection
    const tempChip = requireEl(root, '[data-climate-check="temp"]');
    expect(tempChip.classList.contains("is-unavailable")).toBe(true);
    expect(tempChip.textContent).toContain("Nicht verf.");

    // Inverted rh band normalizes to 55–60 with DE NBSP unit
    const rhChip = requireEl(root, '[data-climate-check="rh"]');
    expect(rhChip.classList.contains("is-ok")).toBe(true);
    expect(rhChip.textContent).toContain("55–60\u00a0%");

    // Negative equilibrium_pct clamps to 0
    pushEvent(
      makeCuringPayload({
        language: "de",
        drying: makeCuringDrying({ equilibrium_pct: -25 }),
        containers: [],
      }),
    );
    await settle(card);
    expect(requireEl(root, '[role="progressbar"]').getAttribute("aria-valuenow")).toBe("0");
  });

  it("enforces rh_status !== unavailable parity, finite jar temp/target guards, zero-width band, and blank name fallback", async () => {
    const payload = makeCuringPayload({
      phase: "curing",
      phase_day: Number.NaN,
      drying: null,
      containers: [
        makeCuringContainer({
          container_id: "jar_stale_offline",
          name: "   ",
          humidity_pct: 66.8,
          temperature_c: Number.POSITIVE_INFINITY,
          has_temp_sensor: true,
          target_rh_band: [Number.NaN, 62] as NumberBand,
          burp_alert_rh_pct: 57,
          burp_needed: true,
          rh_status: "unavailable",
          entities: {
            humidity: "   ",
            burp_needed: "   ",
            temperature: "sensor.stale_temp",
          },
        }),
        makeCuringContainer({
          container_id: "jar_live_readonly_temp",
          name: "Live Jar",
          humidity_pct: 60.2,
          temperature_c: 19.6,
          has_temp_sensor: true,
          target_rh_band: [62, 58],
          burp_alert_rh_pct: 64,
          burp_needed: false,
          rh_status: "in_band",
          entities: {
            humidity: "sensor.live_rh",
            burp_needed: null,
            temperature: null,
          },
        }),
      ],
      burp_needed_count: 1,
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Curing Box", language: "en" },
      hass: createMockHass({ payload }).hass,
    });
    const root = card.shadowRoot;

    // Stale offline jar must NOT trigger burp banner, burp alert badge, or numeric RH display
    expect(root?.querySelector('[data-burp-banner="true"]')).toBeNull();
    expect(requireEl(root, '[data-log-burp="true"]').textContent).toContain("Log burp");
    expect(requireEl(root, '[data-log-burp="true"]').textContent).not.toContain("(1)");

    const staleRow = requireEl(root, '[data-jar-id="jar_stale_offline"]');
    expect(staleRow.classList.contains("is-burp-needed")).toBe(false);
    expect(requireEl(root, '[data-jar-id="jar_stale_offline"] .cur-jar-name').textContent).toBe(
      "jar_stale_offline",
    );
    const staleRhBtn = requireEl<HTMLButtonElement>(root, '[data-jar-rh="jar_stale_offline"]');
    expect(staleRhBtn.disabled).toBe(true);
    expect(staleRhBtn.classList.contains("is-muted")).toBe(true);
    expect(staleRhBtn.textContent?.trim()).toBe("—");
    expect(staleRhBtn.textContent).not.toContain("66.8");

    // Non-finite temperature_c renders as unavailable with dashed chip styling and honest title
    const staleTempBtn = requireEl<HTMLButtonElement>(root, '[data-jar-temp="jar_stale_offline"]');
    expect(staleTempBtn.classList.contains("is-unavailable")).toBe(true);
    expect(staleTempBtn.textContent?.trim()).toBe("—");
    expect(staleTempBtn.getAttribute("title")).toBe("Temperature sensor unavailable");
    expect(staleTempBtn.getAttribute("aria-label")).toContain(
      "jar_stale_offline: Temperature sensor unavailable",
    );

    // Gauge with burp threshold <= targetLow (57 <= 58) omits the green target band cleanly
    expect(staleRow.querySelector(".kc-gauge-band")).toBeNull();
    expect(staleRow.querySelector(".kc-gauge-needle")).toBeNull();

    // Whitespace burp_needed entity renders non-interactive span pill instead of broken button
    expect(requireEl(root, '[data-jar-status-pill="jar_stale_offline"]').tagName).toBe("SPAN");

    // Live jar with valid temp and null temperature entity uses readonly ARIA label & omits title
    const liveTempBtn = requireEl<HTMLButtonElement>(
      root,
      '[data-jar-temp="jar_live_readonly_temp"]',
    );
    expect(liveTempBtn.disabled).toBe(true);
    expect(liveTempBtn.getAttribute("title")).toBeNull();
    expect(liveTempBtn.getAttribute("aria-label")).toBe("Live Jar temperature 19.6 °C");

    // Legend & curing context normalize malformed containers[0].target_rh_band to 58–62%
    expect(requireEl(root, '[data-gauge-legend="true"]').textContent).toContain("58–62% optimal");
    expect(requireEl(root, '[data-curing-context="true"] .cur-day-val').textContent?.trim()).toBe(
      "Day 1",
    );

    // Opening burp picker skips stale offline jar and pre-selects only the live jar
    requireEl<HTMLButtonElement>(root, '[data-log-burp="true"]').click();
    await settle(card);
    const stalePick = requireEl<HTMLButtonElement>(root, '[data-burp-pick="jar_stale_offline"]');
    const livePick = requireEl<HTMLButtonElement>(
      root,
      '[data-burp-pick="jar_live_readonly_temp"]',
    );
    expect(stalePick.getAttribute("aria-pressed")).toBe("false");
    expect(livePick.getAttribute("aria-pressed")).toBe("true");
    // Dead .is-selected class is never emitted; styling relies on [aria-pressed="true"]
    expect(livePick.classList.contains("is-selected")).toBe(false);
    expect(stalePick.classList.contains("is-selected")).toBe(false);
    expect(stalePick.textContent?.trim()).toBe("jar_stale_offline");
  });
});

describe("curing-card burp concurrency, aria-busy, focus restoration, ARIA/RTL, and toast host", () => {
  it("exposes loading skeleton role/aria-busy, picker ARIA relationships, and deselect-all preview hiding", async () => {
    let resolveFetch!: (p: CuringOverviewPayload) => void;
    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass<CuringOverviewPayload>({
        callWS: () =>
          new Promise<CuringOverviewPayload>((resolve) => {
            resolveFetch = resolve;
          }),
      }).hass,
      settle: false,
    });
    await settle(card);

    const skel = requireEl(card.shadowRoot, ".kc-skeleton");
    expect(skel.getAttribute("role")).toBe("status");
    expect(skel.getAttribute("aria-busy")).toBe("true");
    expect(skel.getAttribute("aria-label")).toBe("Loading drying & curing status…");

    resolveFetch(makeCuringPayload());
    await settle(card);

    const liveRegion = requireEl(card.shadowRoot, ".kc-live-region");
    expect(liveRegion.getAttribute("role")).toBe("status");
    expect(liveRegion.getAttribute("aria-live")).toBe("polite");
    expect(liveRegion.getAttribute("aria-atomic")).toBe("true");

    const logBtn = requireEl<HTMLButtonElement>(card.shadowRoot, '[data-log-burp="true"]');
    expect(logBtn.getAttribute("aria-expanded")).toBe("false");
    expect(logBtn.getAttribute("aria-controls")).toBeNull();
    expect(logBtn.getAttribute("aria-busy")).toBeNull();

    logBtn.click();
    await settle(card);

    expect(logBtn.getAttribute("aria-expanded")).toBe("true");
    expect(logBtn.getAttribute("aria-controls")).toBe("cur-burp-panel");

    const panel = requireEl(card.shadowRoot, '[data-burp-panel="true"]');
    expect(panel.id).toBe("cur-burp-panel");
    expect(panel.getAttribute("role")).toBe("region");
    expect(panel.getAttribute("aria-labelledby")).toBe("cur-burp-panel-title");
    expect(panel.getAttribute("aria-busy")).toBeNull();

    const picksGroup = requireEl(card.shadowRoot, ".cur-burp-picks");
    expect(picksGroup.getAttribute("role")).toBe("group");
    expect(picksGroup.getAttribute("aria-labelledby")).toBe("cur-burp-panel-title");

    // Deselecting all jars hides preview, disables Confirm, and blocks rapid pre-render confirm click
    const jar1Chip = requireEl<HTMLButtonElement>(card.shadowRoot, '[data-burp-pick="jar1"]');
    const confirmBtn = requireEl<HTMLButtonElement>(card.shadowRoot, '[data-burp-confirm="true"]');
    jar1Chip.click();
    confirmBtn.click();
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-burp-preview="true"]')).toBeNull();
    expect(confirmBtn.disabled).toBe(true);
    expect(card.shadowRoot?.querySelector('[data-burp-panel="true"]')).not.toBeNull();

    // Shadow-DOM Escape on <ha-card> closes picker and restores focus to trigger button
    requireEl(card.shadowRoot, "ha-card").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-burp-panel="true"]')).toBeNull();
    expect(card.shadowRoot?.activeElement).toBe(logBtn);
  });

  it("sets aria-busy during save, blocks concurrent actions, restores focus in unsubscribed mode, and dispatches toast from host", async () => {
    let resolveService!: () => void;
    let resolveRefresh!: (p: CuringOverviewPayload) => void;
    let wsCalls = 0;
    const payload = makeCuringPayload({
      containers: [
        makeCuringContainer({ container_id: "jar1", name: "Jar 1", burp_needed: true }),
        makeCuringContainer({
          container_id: "jar2",
          name: "Jar 2",
          burp_needed: false,
          rh_status: "in_band",
          humidity_pct: 60.0,
        }),
      ],
      burp_needed_count: 1,
    });

    const mock = createMockHass<CuringOverviewPayload>({
      callWS: () => {
        wsCalls += 1;
        if (wsCalls === 1) return payload;
        return new Promise<CuringOverviewPayload>((resolve) => {
          resolveRefresh = resolve;
        });
      },
      callService: () =>
        new Promise<void>((resolve) => {
          resolveService = resolve;
        }),
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: mock.hass,
    });

    const toastEvents: Array<{ target: EventTarget | null; message: string; composed: boolean }> =
      [];
    card.addEventListener("hass-notification", (ev) => {
      const ce = ev as CustomEvent<{ message: string }>;
      toastEvents.push({
        target: ev.target,
        message: ce.detail.message,
        composed: ev.composed,
      });
    });

    const root = card.shadowRoot;
    const logBtn = requireEl<HTMLButtonElement>(root, '[data-log-burp="true"]');
    logBtn.click();
    await settle(card);

    const confirmBtn = requireEl<HTMLButtonElement>(root, '[data-burp-confirm="true"]');
    const jar2Chip = requireEl<HTMLButtonElement>(root, '[data-burp-pick="jar2"]');
    // Rapid synchronous clicks before Lit applies `disabled` exercise the JS concurrency guards
    confirmBtn.click();
    confirmBtn.click();
    logBtn.click();
    jar2Chip.click();
    await settle(card);

    // Busy state sets aria-busy="true" and disables all burp controls
    expect(logBtn.disabled).toBe(true);
    expect(logBtn.getAttribute("aria-busy")).toBe("true");
    expect(confirmBtn.disabled).toBe(true);
    expect(confirmBtn.getAttribute("aria-busy")).toBe("true");
    expect(requireEl(root, '[data-burp-panel="true"]').getAttribute("aria-busy")).toBe("true");
    expect(requireEl<HTMLButtonElement>(root, '[data-burp-cancel="true"]').disabled).toBe(true);

    // Escape while busy is also ignored and only one service call fired
    requireEl(root, "ha-card").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(1);
    expect(jar2Chip.getAttribute("aria-pressed")).toBe("false");
    expect(root?.querySelector('[data-burp-panel="true"]')).not.toBeNull();

    // Resolving callService immediately clears busy, closes picker, restores focus to logBtn
    // (even while fallback refresh WS is still pending), and fires toast from { host: card }
    resolveService();
    await settle(card);

    expect(root?.querySelector('[data-burp-panel="true"]')).toBeNull();
    expect(logBtn.disabled).toBe(false);
    expect(logBtn.getAttribute("aria-busy")).toBeNull();
    expect(root?.activeElement).toBe(logBtn);
    expect(toastEvents).toHaveLength(1);
    expect(toastEvents[0]).toEqual({
      target: card,
      message: "Burp logged to grow journal.",
      composed: true,
    });
    expect(wsCalls).toBe(2);

    resolveRefresh(payload);
    await settle(card);
  });

  it("ignores stale rejection after config switch and supports RTL dir host rendering", async () => {
    let rejectService!: (err: Error) => void;
    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Box A", language: "en" },
      hass: createMockHass({
        payload: makeCuringPayload({ growbox: "Box A" }),
        callService: () =>
          new Promise<void>((_resolve, reject) => {
            rejectService = reject;
          }),
      }).hass,
    });
    card.dir = "rtl";
    await settle(card);

    requireEl<HTMLButtonElement>(card.shadowRoot, '[data-log-burp="true"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(card.shadowRoot, '[data-burp-confirm="true"]').click();
    await settle(card);

    card.setConfig({ growbox: "Box B", language: "en" });
    await settle(card);
    rejectService(new Error("stale_box_a_error"));
    await settle(card);
    expect(card.shadowRoot?.querySelector(".cur-action-error")).toBeNull();
  });
});

describe("curing-card safe navigation paths, interval cleanup, and empty/edge states", () => {
  it("fails closed on unsafe config or payload journal_path values without writing run handoff", async () => {
    const pushSpy = vi.spyOn(window.history, "pushState").mockImplementation(() => {});
    const unsafePaths: readonly unknown[] = [
      "javascript:alert(1)",
      "JAVASCRIPT:void(0)",
      "https://evil.example/phish",
      "//evil.example/redirect",
      "/kraut-control/bad\\path",
      "/kraut-control/has space",
      "/kraut-control/ctrl\u0007char",
      "/kraut-control/del\u007fchar",
      "   ",
    ];

    const readyDrying = makeCuringDrying({
      equilibrium_ready: true,
      equilibrium_state: "ready",
      equilibrium_hours: 24,
      equilibrium_pct: 100,
    });

    for (const badPath of unsafePaths) {
      const card = await mountCard(KrautControlCuringCard, {
        config: {
          growbox: "Dry Box",
          language: "en",
          journal_path: badPath as string,
        },
        hass: createMockHass({
          payload: makeCuringPayload({
            drying: readyDrying,
            journal_path: "/kraut-control/valid-journal",
          }),
        }).hass,
      });
      expect(
        card.shadowRoot?.querySelector('[data-open-run="true"]'),
        `Unsafe config journal_path ${JSON.stringify(badPath)} must not render CTA`,
      ).toBeNull();
      card.remove();
    }

    // Unsafe payload journal_path also fails closed
    const badPayloadCard = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({
        payload: makeCuringPayload({
          drying: readyDrying,
          journal_path: "javascript:alert(1)",
        }),
      }).hass,
    });
    expect(badPayloadCard.shadowRoot?.querySelector('[data-open-run="true"]')).toBeNull();

    // Valid relative path with blank entry_id navigates cleanly without writing empty entryId
    const validCard = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({
        payload: makeCuringPayload({
          entry_id: "   ",
          drying: readyDrying,
          journal_path: "dry-journal",
        }),
      }).hass,
    });
    requireEl<HTMLButtonElement>(validCard.shadowRoot, '[data-open-run="true"]').click();
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(consumeRunHandoff()).toEqual({ tab: "overview", scrollTo: "lifecycle" });
  });

  it("runs the 60s age interval only while mounted with hass and visible timestamps, and stops on hass detach or empty push", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    const t0 = Date.parse("2026-12-18T20:00:00.000Z");
    vi.setSystemTime(t0);

    const withTimestamp = makeCuringPayload({
      server_now_utc: "2026-12-18T20:00:00.000Z",
      containers: [
        makeCuringContainer({
          container_id: "jar1",
          last_burped_at: "2026-12-18T19:50:00.000Z",
        }),
      ],
    });
    const { hass, pushEvent } = createMockHass<CuringOverviewPayload>({
      subscribe: true,
      payload: withTimestamp,
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      settle: false,
    });
    card.hass = hass;
    await settle(card);
    expect(requireEl(card.shadowRoot, '[data-jar-last-burped="jar1"]').textContent).toContain(
      "10 min ago",
    );

    // 60s interval tick updates rendered relative age
    vi.advanceTimersByTime(60_000);
    await settle(card);
    expect(requireEl(card.shadowRoot, '[data-jar-last-burped="jar1"]').textContent).toContain(
      "11 min ago",
    );

    // Clearing hass stops the background age timer immediately
    expect(vi.getTimerCount()).toBe(1);
    card.hass = null;
    await settle(card);
    expect(vi.getTimerCount()).toBe(0);

    // Reattaching hass restarts the timer cleanly
    card.hass = hass;
    await settle(card);
    expect(vi.getTimerCount()).toBe(1);

    // Pushing containers without timestamps (and no status_entity_id) stops the timer
    pushEvent(
      makeCuringPayload({
        status_entity_id: null,
        containers: [makeCuringContainer({ container_id: "jar1", last_burped_at: null })],
      }),
    );
    await settle(card);
    expect(vi.getTimerCount()).toBe(0);

    // Re-enable timer and verify disconnect cleans up timer handle
    pushEvent(withTimestamp);
    await settle(card);
    expect(vi.getTimerCount()).toBe(1);
    card.remove();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("handles blank not_found messages, drying+curing 0-container admin rows, and non-drying 0-container hide branches", async () => {
    const { hass, pushEvent } = createMockHass<CuringOverviewPayload>({
      subscribe: true,
      user: { is_admin: true },
      payload: {
        found: false,
        language: "en",
        containers: [],
        empty_message: "   ",
      },
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      settle: false,
    });
    card.hass = hass;
    await settle(card);
    expect(card.shadowRoot?.textContent).toContain("Growbox not found");

    // Empty curing phase with undefined phase_day defaults to Day 1 / Week 1
    pushEvent(
      makeCuringPayload({
        phase: "curing",
        phase_day: undefined,
        drying: null,
        containers: [],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    expect(requireEl(card.shadowRoot, ".cur-day-val").textContent?.trim()).toBe("Day 1");

    // Edge payload: drying block still present while phase already switched to curing with 0 jars
    pushEvent(
      makeCuringPayload({
        phase: "curing",
        drying: makeCuringDrying(),
        containers: [],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-empty-drying-containers="true"]')).not.toBeNull();

    // Edge payload: drying block present in non-drying/non-curing phase omits empty-drying-containers row
    pushEvent(
      makeCuringPayload({
        phase: "late_flower",
        drying: makeCuringDrying(),
        containers: [],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    expect(card.shadowRoot?.querySelector('[data-empty-drying-containers="true"]')).toBeNull();

    // Curing phase with containers and undefined phase_day renders curing context at Day 1
    pushEvent(
      makeCuringPayload({
        phase: "curing",
        phase_day: undefined,
        drying: null,
        containers: [makeCuringContainer({ burp_needed: false, rh_status: "in_band" })],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    expect(
      requireEl(card.shadowRoot, '[data-curing-context="true"] .cur-day-val').textContent,
    ).toBe("Day 1");
  });
});
