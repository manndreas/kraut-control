import assert from "node:assert/strict";
import { test, vi } from "vitest";

import type { NavCardConfig } from "../src/cards/nav/nav-card.ts";
import type { HomeAssistant, NavSummaryPayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlNavCard,
  formatDevicesNavSubtitle,
  formatFaultBadgeLabel,
  formatJournalNavSubtitle,
} = await import("../src/cards/nav/nav-card.ts");
const { resolveNavigationPath } = await import("../src/cards/shared.ts");

test("resolveNavigationPath resolves relative and absolute Lovelace subview paths", () => {
  assert.equal(
    resolveNavigationPath("/kraut-control/growbox-andi", "growbox-andi-journal"),
    "/kraut-control/growbox-andi-journal",
  );
  assert.equal(
    resolveNavigationPath("/kraut-control/growbox-andi/", "growbox-andi-devices"),
    "/kraut-control/growbox-andi-devices",
  );
  assert.equal(
    resolveNavigationPath("/kraut-control", "growbox-andi-journal"),
    "/kraut-control/growbox-andi-journal",
  );
  assert.equal(
    resolveNavigationPath("/kraut-control/growbox-andi", "/custom-dash/journal"),
    "/custom-dash/journal",
  );
  assert.equal(resolveNavigationPath("/", "growbox-andi-journal"), "/growbox-andi-journal");
  assert.equal(resolveNavigationPath("", "growbox-andi-journal"), "/growbox-andi-journal");
  assert.equal(resolveNavigationPath("/kraut-control/tent", "   "), "/kraut-control/tent");
  assert.equal(resolveNavigationPath("", ""), "/");
  // Protocol-relative targets are collapsed to single leading slash
  assert.equal(resolveNavigationPath("/kraut-control/tent", "//evil.example/x"), "/evil.example/x");
  assert.equal(resolveNavigationPath("/kraut-control/tent", "///sub/view"), "/sub/view");
});

test("formatJournalNavSubtitle, formatDevicesNavSubtitle, and formatFaultBadgeLabel handle singular/plural, deduplication, and camera state", () => {
  const base: NavSummaryPayload = {
    found: true,
    language: "de",
    run_day: 9,
    snapshot_count: 8,
    journal_count: 1,
    has_camera: true,
    devices_total: 4,
    devices_active: 3,
    devices_paused: 1,
    devices_fault: 0,
  };
  assert.equal(formatJournalNavSubtitle(base), "Tag 9 · 8 Fotos · 1 Notiz");
  assert.equal(
    formatJournalNavSubtitle({ ...base, has_camera: false, snapshot_count: 0, journal_count: 2 }),
    "Tag 9 · 2 Notizen",
  );
  assert.equal(
    formatJournalNavSubtitle({ ...base, has_camera: false, snapshot_count: 1, journal_count: 1 }),
    "Tag 9 · 1 Foto · 1 Notiz",
  );
  // Calm & paused-only: omits `paused` from subtitle to avoid duplicating the right-hand pause badge
  assert.equal(formatDevicesNavSubtitle({ ...base, devices_paused: 0 }), "3 / 4 aktiv");
  assert.equal(formatDevicesNavSubtitle(base), "3 / 4 aktiv");
  // Simultaneous fault + paused: fault occupies right badge slot so paused is preserved in subtitle
  assert.equal(
    formatDevicesNavSubtitle({ ...base, devices_total: 5, devices_active: 2, devices_fault: 2 }),
    "2 / 5 aktiv · 1 pausiert",
  );
  assert.equal(
    formatDevicesNavSubtitle({ ...base, devices_paused: 0, devices_fault: 1 }),
    "3 / 4 aktiv",
  );
  assert.equal(formatDevicesNavSubtitle({ ...base, devices_total: 0 }), "Klimasensoren");
  assert.equal(
    formatDevicesNavSubtitle({ ...base, devices_total: 0, sensors_total: 2 }),
    "Klimasensoren",
  );
  assert.equal(
    formatDevicesNavSubtitle({ ...base, devices_total: 0, sensors_total: 0 }),
    "Keine Geräte",
  );

  // Fault badge grammar (DE & EN singular/plural)
  assert.equal(formatFaultBadgeLabel(1, base), "1 Störung");
  assert.equal(formatFaultBadgeLabel(2, base), "2 Störungen");
  assert.equal(formatFaultBadgeLabel(1, null, "en"), "1 fault");
  assert.equal(formatFaultBadgeLabel(3, null, "en"), "3 faults");

  // Default English fallback labels when labels are omitted
  assert.equal(
    formatJournalNavSubtitle({
      found: true,
      language: "en",
      run_day: 1,
      snapshot_count: 1,
      journal_count: 1,
      has_camera: false,
    }),
    "Day 1 · 1 photo · 1 note",
  );
  assert.equal(
    formatJournalNavSubtitle({
      found: true,
      language: "en",
      run_day: 5,
      snapshot_count: 0,
      journal_count: 3,
      has_camera: true,
    }),
    "Day 5 · 0 photos · 3 notes",
  );
  assert.equal(formatJournalNavSubtitle({ found: true, language: "en" }), "Day 1 · 0 notes");
  assert.equal(
    formatDevicesNavSubtitle({
      found: true,
      language: "en",
      devices_total: 3,
      devices_active: 2,
      devices_paused: 1,
    }),
    "2 / 3 active",
  );
  assert.equal(
    formatDevicesNavSubtitle({
      found: true,
      language: "en",
      devices_total: 3,
      devices_active: 1,
      devices_paused: 1,
      devices_fault: 1,
    }),
    "1 / 3 active · 1 paused",
  );
  assert.equal(formatDevicesNavSubtitle({ found: true, language: "en" }), "Climate sensors");
  assert.equal(
    formatDevicesNavSubtitle({ found: true, language: "en", devices_total: 0, sensors_total: 0 }),
    "No devices",
  );
});

test("KrautControlNavCard renders live counters, WCAG AA icon badges, navigates cleanly, and refreshes on state change", async () => {
  assert.ok(customElements.get("kraut-control-nav-card"));

  let wsCalls = 0;
  let pausedCount = 0;
  let pushedUrl = "";
  let locationChangedEvents = 0;

  const origPushState = window.history.pushState;
  window.history.pushState = (_data: unknown, _unused: string, url?: string | URL | null) => {
    pushedUrl = String(url ?? "");
  };
  const onLocationChanged = () => {
    locationChangedEvents += 1;
  };
  window.addEventListener("location-changed", onLocationChanged);

  const buildHass = (excluded: number): HomeAssistant => ({
    language: "de",
    states: {
      "sensor.growbox_status": {
        state: excluded > 0 ? "manual_override" : "optimal",
        attributes: { excluded_actuators_count: excluded },
        last_updated: `2026-12-17T12:0${excluded}:00Z`,
      },
      "sensor.growbox_run_day": { state: "9" },
      "fan.exhaust": { state: "on" },
    },
    callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
      wsCalls += 1;
      assert.equal(msg.type, "kraut_control/nav_summary");
      return {
        found: true,
        entry_id: "e1",
        growbox: "Growbox Andi",
        language: "de",
        status_entity_id: "sensor.growbox_status",
        run_day_entity_id: "sensor.growbox_run_day",
        run_day: 9,
        snapshot_count: 8,
        journal_count: 2,
        has_camera: true,
        devices_total: 4,
        devices_active: 3,
        devices_paused: pausedCount,
        devices_fault: 0,
        actuator_entity_ids: ["fan.exhaust"],
      } as T;
    },
  });

  const el = document.createElement("kraut-control-nav-card") as InstanceType<
    typeof KrautControlNavCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({
      growbox: "Growbox Andi",
      journal_path: "growbox-andi-journal",
      devices_path: "growbox-andi-devices",
    });
    el.hass = buildHass(0);
    await settle(el);

    assert.equal(wsCalls, 1);
    const navLandmark = el.shadowRoot!.querySelector("nav.nav-list");
    assert.ok(navLandmark, "expected semantic <nav> landmark");
    const txt1 = el.shadowRoot!.textContent || "";
    assert.match(txt1, /Durchgang & Tagebuch/);
    assert.match(txt1, /Tag 9 · 8 Fotos · 2 Notizen/);
    assert.match(txt1, /Geräte & Regelung/);
    assert.match(txt1, /3 \/ 4 aktiv/);
    assert.doesNotMatch(txt1, /0 pausiert/);
    assert.equal(el.shadowRoot!.querySelector(".nav-badge"), null);

    const journalBtn = el.shadowRoot!.querySelector(
      'button[data-nav="journal"]',
    ) as HTMLButtonElement | null;
    assert.ok(journalBtn);
    journalBtn.click();
    assert.equal(locationChangedEvents, 1);
    assert.match(pushedUrl, /growbox-andi-journal$/);

    // Pause count changes in HA state -> reactive WS refresh shows WCAG AA icon badge without F5
    pausedCount = 1;
    el.hass = buildHass(1);
    await settle(el);
    assert.equal(wsCalls, 2);
    const warnBadge = el.shadowRoot!.querySelector(".nav-badge.is-warn");
    assert.ok(warnBadge, "expected amber paused badge");
    assert.equal(
      warnBadge.querySelector("ha-icon")?.getAttribute("icon"),
      "mdi:pause-circle-outline",
    );
    assert.match(warnBadge.textContent || "", /1 pausiert/);
    // Subtitle does not duplicate the pause badge
    const devSub = el.shadowRoot!.querySelector('button[data-nav="devices"] .nav-sub');
    assert.equal(devSub?.textContent?.trim(), "3 / 4 aktiv");
  } finally {
    window.removeEventListener("location-changed", onLocationChanged);
    window.history.pushState = origPushState;
    el.remove();
  }
});

test("KrautControlNavCard handles inline loading skeletons, fault badges, empty/no-links states, retry recovery, and stale-seq guard", async () => {
  assert.deepEqual(KrautControlNavCard.getStubConfig(), {
    type: "custom:kraut-control-nav-card",
  });

  let pushedUrl = "";
  let locationEvents = 0;
  const origPushState = window.history.pushState;
  window.history.pushState = (_data: unknown, _unused: string, url?: string | URL | null) => {
    pushedUrl = String(url ?? "");
  };
  const onLocationChanged = () => {
    locationEvents += 1;
  };
  window.addEventListener("location-changed", onLocationChanged);

  const el = document.createElement("kraut-control-nav-card") as InstanceType<
    typeof KrautControlNavCard
  >;
  document.body.appendChild(el);

  try {
    assert.equal(el.getCardSize(), 2);
    assert.deepEqual(el.getGridOptions(), { columns: "full", rows: "auto" });
    assert.equal(el.hass, null);

    // 1. Missing callWS renders clickable rows with inline subtitle skeletons (zero CLS)
    el.setConfig({
      journal_path: "tent-journal",
      devices_path: "tent-devices",
    });
    const noWsHass = { locale: { language: "en" } } as unknown as HomeAssistant;
    el.hass = noWsHass;
    assert.equal(el.hass, noWsHass);
    await settle(el);
    const skels = el.shadowRoot!.querySelectorAll(".nav-sub-skel.kc-skel-box");
    assert.equal(skels.length, 2, "expected inline subtitle skeletons on both rows");
    assert.equal(skels[0].getAttribute("aria-busy"), "true");
    // Navigation works immediately even while loading
    (el.shadowRoot!.querySelector('button[data-nav="journal"]') as HTMLButtonElement).click();
    assert.equal(locationEvents, 1);
    assert.match(pushedUrl, /tent-journal$/);

    // 2. setConfig after hass sends entity_id; fault badge takes precedence with plural grammar & icon
    const wsMsgs: Array<Record<string, unknown>> = [];
    let currentPayload: NavSummaryPayload = {
      found: true,
      language: "en",
      phase_entity_id: "select.tent_phase",
      run_day: 12,
      snapshot_count: 3,
      journal_count: 1,
      has_camera: true,
      devices_total: 4,
      devices_active: 2,
      devices_paused: 1,
      devices_fault: 2,
      actuator_entity_ids: ["fan.exhaust"],
    };
    const makeHass = (
      phaseState: string,
      fanState: string,
      statusState = "optimal",
    ): HomeAssistant => ({
      locale: { language: "en" },
      states: {
        "sensor.cfg_status": { state: statusState, attributes: {} },
        "select.tent_phase": { state: phaseState },
        "fan.exhaust": { state: fanState },
      },
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        wsMsgs.push(msg);
        return currentPayload as T;
      },
    });

    el.hass = makeHass("early_veg", "on");
    el.setConfig({
      entity: "sensor.cfg_status",
      journal_path: "tent-journal",
      devices_path: "tent-devices",
    });
    await settle(el);

    assert.ok(wsMsgs.some((m) => m.entity_id === "sensor.cfg_status"));
    const root = el.shadowRoot!;
    assert.ok(root.querySelector(".nav-icon-wrap.is-danger"));
    const faultBadge = root.querySelector(".nav-badge.is-danger");
    assert.ok(faultBadge);
    assert.equal(
      faultBadge.querySelector("ha-icon")?.getAttribute("icon"),
      "mdi:alert-circle-outline",
    );
    assert.ok(faultBadge.textContent!.includes("2 faults"));
    assert.ok(root.textContent!.includes("2 / 4 active · 1 paused"));
    assert.ok(root.textContent!.includes("Run & Journal"));
    assert.ok(root.textContent!.includes("Devices & Control"));

    const devicesBtn = root.querySelector('button[data-nav="devices"]') as HTMLButtonElement;
    assert.ok(devicesBtn);
    devicesBtn.click();
    assert.equal(locationEvents, 2);
    assert.match(pushedUrl, /tent-devices$/);

    // Unchanged watch key skips duplicate WS call
    const callsBeforeUnchanged = wsMsgs.length;
    el.hass = makeHass("early_veg", "on");
    await settle(el);
    assert.equal(wsMsgs.length, callsBeforeUnchanged);

    // Changing phase or actuator state triggers live refresh
    el.hass = makeHass("early_flower", "off");
    await settle(el);
    assert.equal(wsMsgs.length, callsBeforeUnchanged + 1);

    // 3. Hiding devices row via show_devices: false and omitting journal_path renders calm no-links state
    el.setConfig({
      entity: "sensor.cfg_status",
      devices_path: "tent-devices",
      show_devices: false,
    });
    await settle(el);
    assert.equal(root.querySelector('button[data-nav="journal"]'), null);
    assert.equal(root.querySelector('button[data-nav="devices"]'), null);
    assert.ok(
      root.querySelector(".kc-empty-state")?.textContent?.includes("No subview links configured."),
    );

    // 4. Empty / not-found states (custom message and fallback message)
    currentPayload = {
      found: false,
      language: "en",
      empty_message: "No tent configured yet.",
    };
    el.setConfig({ journal_path: "tent-journal" });
    await settle(el);
    assert.ok(
      root.querySelector(".kc-empty-state")?.textContent?.includes("No tent configured yet."),
    );

    currentPayload = { found: false, language: "en" };
    el.setConfig({ growbox: "Other Tent", journal_path: "tent-journal" });
    await settle(el);
    assert.ok(
      root
        .querySelector(".kc-empty-state")
        ?.textContent?.includes("No active KrautControl growbox found."),
    );

    // 5. Error handling, cooldown, still-clickable rows, and explicit Retry button
    const errEl = document.createElement("kraut-control-nav-card") as InstanceType<
      typeof KrautControlNavCard
    >;
    document.body.appendChild(errEl);
    try {
      let errCalls = 0;
      let shouldFail = true;
      const errHass: HomeAssistant = {
        locale: { language: "en" },
        callWS: async <T>(): Promise<T> => {
          errCalls += 1;
          if (shouldFail) {
            throw { code: "unknown_error", message: "Nav backend offline" };
          }
          return {
            found: true,
            language: "en",
            run_day: 6,
            journal_count: 1,
            snapshot_count: 0,
            has_camera: false,
            devices_total: 2,
            devices_active: 2,
            devices_paused: 0,
            devices_fault: 0,
          } as T;
        },
      };
      errEl.setConfig({
        journal_path: "err-journal",
        devices_path: "err-devices",
      });
      errEl.hass = errHass;
      await settle(errEl);
      assert.equal(errCalls, 1);
      // With configured links, shows calm footer notice (no alarming red error box)
      assert.equal(errEl.shadowRoot!.querySelector(".kc-error-box"), null);
      const fallbackFooter = errEl.shadowRoot!.querySelector(".nav-counter-fallback");
      assert.ok(fallbackFooter, "expected calm counter-unavailable footer");
      assert.ok(fallbackFooter.textContent?.includes("Live counters unavailable"));
      assert.equal(
        fallbackFooter.querySelector(".nav-counter-msg")?.getAttribute("title"),
        "Nav backend offline",
      );
      // Navigation rows stay clickable above the footer and omit loading skeletons
      assert.equal(errEl.shadowRoot!.querySelector(".nav-sub-skel"), null);
      const errJournalBtn = errEl.shadowRoot!.querySelector(
        'button[data-nav="journal"]',
      ) as HTMLButtonElement | null;
      assert.ok(errJournalBtn, "navigation must stay accessible during counter error");
      errJournalBtn.click();
      assert.match(pushedUrl, /err-journal$/);

      // Immediate same-key hass update is suppressed by retry cooldown
      errEl.hass = errHass;
      await settle(errEl);
      assert.equal(errCalls, 1);

      // Clicking Refresh bypasses cooldown and recovers live counters
      shouldFail = false;
      const retryBtn = errEl.shadowRoot!.querySelector(".kc-retry-btn") as HTMLButtonElement | null;
      assert.ok(retryBtn, "expected Refresh button inside footer");
      retryBtn.click();
      await settle(errEl);
      assert.equal(errCalls, 2);
      assert.equal(errEl.shadowRoot!.querySelector(".nav-counter-fallback"), null);
      assert.ok(errEl.shadowRoot!.textContent!.includes("Day 6 · 1 note"));
      assert.ok(errEl.shadowRoot!.textContent!.includes("2 / 2 active"));
    } finally {
      errEl.remove();
    }

    // 5b. Error state with undefined config (no rows configured) renders standalone error box
    const bareErrEl = document.createElement("kraut-control-nav-card") as InstanceType<
      typeof KrautControlNavCard
    >;
    document.body.appendChild(bareErrEl);
    try {
      bareErrEl.setConfig(undefined as unknown as NavCardConfig);
      bareErrEl.hass = {
        locale: { language: "en" },
        callWS: async () => {
          throw new Error("Offline");
        },
      };
      await settle(bareErrEl);
      assert.ok(bareErrEl.shadowRoot!.querySelector(".kc-error-box"));
      assert.equal(bareErrEl.shadowRoot!.querySelector(".nav-list"), null);
    } finally {
      bareErrEl.remove();
    }

    // 6. Stale sequence guard on both resolve and reject (fresh element)
    const staleEl = document.createElement("kraut-control-nav-card") as InstanceType<
      typeof KrautControlNavCard
    >;
    document.body.appendChild(staleEl);
    try {
      const pending: Array<{
        resolve: (v: NavSummaryPayload) => void;
        reject: (e: unknown) => void;
      }> = [];
      const deferredHass: HomeAssistant = {
        locale: { language: "en" },
        states: {},
        callWS: <T>(): Promise<T> =>
          new Promise<T>((resolve, reject) => {
            pending.push({ resolve: (v) => resolve(v as T), reject });
          }),
      };
      staleEl.setConfig({ growbox: "A", journal_path: "j-a" });
      staleEl.hass = deferredHass;
      assert.equal(pending.length, 1);
      staleEl.setConfig({ growbox: "B", journal_path: "j-b" });
      assert.equal(pending.length, 2);
      // Stale #1 resolves -> ignored
      pending[0].resolve({ found: false, language: "en", empty_message: "STALE" });
      await settle(staleEl);
      assert.equal(staleEl.shadowRoot!.querySelector(".kc-empty-state") !== null, false);

      staleEl.setConfig({ growbox: "C", journal_path: "j-c" });
      assert.equal(pending.length, 3);
      // Stale #2 rejects -> ignored
      pending[1].reject(new Error("stale err"));
      await settle(staleEl);
      assert.equal(staleEl.shadowRoot!.querySelector(".nav-counter-fallback") !== null, false);

      // Fresh #3 resolves -> rendered
      pending[2].resolve({
        found: true,
        language: "en",
        run_day: 4,
        journal_count: 2,
        snapshot_count: 0,
        has_camera: false,
      });
      await settle(staleEl);
      assert.ok(staleEl.shadowRoot!.textContent!.includes("Day 4 · 2 notes"));
    } finally {
      staleEl.remove();
    }

    el.hass = null;
    assert.equal(el.hass, null);
  } finally {
    window.removeEventListener("location-changed", onLocationChanged);
    window.history.pushState = origPushState;
    el.remove();
  }
});

test("KrautControlNavCard subscribes via push updates and recovers cleanly on Retry after subscription error", async () => {
  const el = document.createElement("kraut-control-nav-card") as InstanceType<
    typeof KrautControlNavCard
  >;
  document.body.appendChild(el);

  try {
    const sub: {
      pushCb?: (payload: NavSummaryPayload) => void;
      msg?: Record<string, unknown>;
    } = {};
    let unsubCalled = 0;
    let wsFallbackCalled = 0;

    el.setConfig({
      growbox: "Push Tent",
      entity: "sensor.push_status",
      journal_path: "push-journal",
      devices_path: "push-devices",
    });

    el.hass = {
      locale: { language: "en" },
      states: {},
      connection: {
        subscribeMessage: async <T>(
          cb: (ev: T) => void,
          msg: Record<string, unknown>,
        ): Promise<() => void> => {
          sub.pushCb = cb as (payload: NavSummaryPayload) => void;
          sub.msg = msg;
          return () => {
            unsubCalled += 1;
          };
        },
      },
      callWS: async <T>(): Promise<T> => {
        wsFallbackCalled += 1;
        return {} as T;
      },
    };
    await settle(el);

    assert.equal(wsFallbackCalled, 0);
    assert.deepEqual(sub.msg, {
      type: "kraut_control/subscribe_nav_summary",
      language: "en",
      growbox: "Push Tent",
      entity_id: "sensor.push_status",
    });
    assert.ok(sub.pushCb);

    sub.pushCb({
      found: true,
      language: "en",
      run_day: 7,
      snapshot_count: 2,
      journal_count: 4,
      has_camera: true,
      devices_total: 3,
      devices_active: 3,
      devices_paused: 0,
      devices_fault: 0,
    });
    await settle(el);
    assert.ok(el.shadowRoot!.textContent!.includes("Day 7 · 2 photos · 4 notes"));
    assert.ok(el.shadowRoot!.textContent!.includes("3 / 3 active"));

    sub.pushCb({
      found: true,
      language: "en",
      run_day: 7,
      snapshot_count: 2,
      journal_count: 4,
      has_camera: true,
      devices_total: 3,
      devices_active: 1,
      devices_paused: 2,
      devices_fault: 0,
    });
    await settle(el);
    assert.ok(
      el.shadowRoot!.querySelector(".nav-badge.is-warn")?.textContent?.includes("2 paused"),
    );

    // Carbon filter wear escalation surfaces right-hand badge on Run & Journal row
    sub.pushCb({
      found: true,
      language: "en",
      run_day: 7,
      snapshot_count: 2,
      journal_count: 4,
      has_camera: true,
      carbon_filter_status: "warning",
      carbon_filter_wear_pct: 84.6,
      carbon_filter_entity_id: "sensor.push_akf",
      devices_total: 3,
      devices_active: 3,
      devices_paused: 0,
      devices_fault: 0,
    });
    await settle(el);
    const warnAkf = el.shadowRoot!.querySelector('[data-nav-akf="warning"]');
    assert.ok(warnAkf);
    assert.ok(warnAkf.textContent?.includes("Filter 84%"));
    assert.ok(el.shadowRoot!.querySelector('button[data-nav="journal"] .nav-icon-wrap.is-journal'));

    sub.pushCb({
      found: true,
      language: "de",
      run_day: 7,
      snapshot_count: 2,
      journal_count: 4,
      has_camera: true,
      carbon_filter_status: "replace",
      carbon_filter_wear_pct: 96.4,
      carbon_filter_entity_id: "sensor.push_akf",
      devices_total: 3,
      devices_active: 3,
      devices_paused: 0,
      devices_fault: 0,
    });
    await settle(el);
    const replaceAkf = el.shadowRoot!.querySelector('[data-nav-akf="replace"]');
    assert.ok(replaceAkf);
    assert.ok(replaceAkf.textContent?.includes("Filter due"));
    assert.ok(el.shadowRoot!.querySelector('button[data-nav="journal"] .nav-icon-wrap.is-danger'));

    // Subscription failure + callWS fallback failure triggers onError handler; Retry clears cooldown
    let subAttempts = 0;
    let shouldFail = true;
    el.setConfig({ growbox: "Broken Tent", journal_path: "j" });
    el.hass = {
      locale: { language: "en" },
      states: {},
      connection: {
        subscribeMessage: async <T>(cb: (ev: T) => void) => {
          subAttempts += 1;
          if (shouldFail) {
            throw new Error("subscribe unsupported");
          }
          cb({
            found: true,
            language: "en",
            run_day: 10,
            journal_count: 1,
            snapshot_count: 0,
            has_camera: false,
          } as T);
          return () => {
            unsubCalled += 1;
          };
        },
      },
      callWS: async () => {
        throw { code: "not_found", message: "Push fallback failed" };
      },
    };
    await settle(el);
    assert.ok(unsubCalled >= 1);
    assert.equal(subAttempts, 1);
    const pushFooter = el.shadowRoot!.querySelector(".nav-counter-fallback");
    assert.ok(pushFooter?.textContent?.includes("Live counters unavailable"));
    assert.equal(
      pushFooter?.querySelector(".nav-counter-msg")?.getAttribute("title"),
      "Push fallback failed",
    );

    // Explicit Refresh resets WsSubscriptionController fallback cooldown and re-subscribes immediately
    shouldFail = false;
    (el.shadowRoot!.querySelector(".kc-retry-btn") as HTMLButtonElement).click();
    await settle(el);
    assert.equal(subAttempts, 2);
    assert.equal(el.shadowRoot!.querySelector(".nav-counter-fallback"), null);
    assert.ok(el.shadowRoot!.textContent!.includes("Day 10 · 1 note"));
  } finally {
    el.remove();
  }
});

test("KrautControlNavCard background refresh interval respects visibility, push state, and disconnect", async () => {
  vi.useFakeTimers();
  const origVisDesc = Object.getOwnPropertyDescriptor(document, "visibilityState");
  let visState: DocumentVisibilityState = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visState,
  });

  const el = document.createElement("kraut-control-nav-card") as InstanceType<
    typeof KrautControlNavCard
  >;
  const subEl = document.createElement("kraut-control-nav-card") as InstanceType<
    typeof KrautControlNavCard
  >;

  try {
    let pollCalls = 0;
    document.body.appendChild(el);
    el.setConfig({ growbox: "Poll Tent", journal_path: "j" });
    el.hass = {
      locale: { language: "en" },
      states: {},
      callWS: async <T>(): Promise<T> => {
        pollCalls += 1;
        return { found: true, language: "en", run_day: pollCalls, journal_count: 0 } as T;
      },
    };
    await vi.advanceTimersByTimeAsync(20);
    assert.equal(pollCalls, 1);

    // Visible tab triggers background refresh after 60s
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(pollCalls, 2);

    // Hidden tab skips background refresh
    visState = "hidden";
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(pollCalls, 2);

    // Disconnect clears interval
    visState = "visible";
    el.remove();
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(pollCalls, 2);

    // Push-subscribed card skips background poll timer and tears down on hass = null
    let subFallbackCalls = 0;
    let subUnsubCalls = 0;
    document.body.appendChild(subEl);
    subEl.setConfig({ growbox: "Sub Tent", journal_path: "j" });
    subEl.hass = {
      locale: { language: "en" },
      states: {},
      connection: {
        subscribeMessage: async () => () => {
          subUnsubCalls += 1;
        },
      },
      callWS: async <T>(): Promise<T> => {
        subFallbackCalls += 1;
        return { found: true, language: "en" } as T;
      },
    };
    await vi.advanceTimersByTimeAsync(20);
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(subFallbackCalls, 0);
    subEl.hass = null;
    assert.equal(subUnsubCalls, 1);
  } finally {
    el.remove();
    subEl.remove();
    if (origVisDesc) {
      Object.defineProperty(document, "visibilityState", origVisDesc);
    }
    vi.useRealTimers();
  }
});

test("KrautControlNavCard auto-hydrates standalone paths, guards display-only setConfig, floors AKF %, and restores focus after retry", async () => {
  const el = document.createElement("kraut-control-nav-card") as InstanceType<
    typeof KrautControlNavCard
  >;
  document.body.appendChild(el);

  let pushedUrl = "";
  const origPushState = window.history.pushState;
  window.history.pushState = (_data: unknown, _unused: string, url?: string | URL | null) => {
    pushedUrl = String(url ?? "");
  };

  try {
    // 1. Standalone zero-config card renders 2-row skeleton while loading (getCardSize = 2)
    let resolveInit!: (v: NavSummaryPayload) => void;
    let wsCalls = 0;
    el.setConfig(KrautControlNavCard.getStubConfig());
    el.hass = {
      locale: { language: "de" },
      states: {},
      callWS: <T>(): Promise<T> => {
        wsCalls += 1;
        return new Promise<T>((resolve) => {
          resolveInit = (v) => resolve(v as T);
        });
      },
    };
    await settle(el);
    assert.equal(wsCalls, 1);
    assert.equal(el.getCardSize(), 2);
    assert.equal(el.shadowRoot!.querySelectorAll(".nav-skel-row").length, 2);
    assert.equal(el.shadowRoot!.querySelector(".kc-empty-state"), null);

    // 2. Hydrates backend journal_path & devices_path, floors 94.6% -> 94 % (DIN 5008 NBSP)
    resolveInit({
      found: true,
      language: "de",
      journal_path: "/kraut-control/flower_tent-journal",
      devices_path: "/kraut-control/flower_tent-devices",
      run_day: 42,
      snapshot_count: 5,
      journal_count: 3,
      has_camera: true,
      carbon_filter_status: "warning",
      carbon_filter_wear_pct: 94.6,
      devices_total: 3,
      devices_active: 5,
      devices_paused: 0,
      devices_fault: 0,
    });
    await settle(el);

    assert.equal(el.getCardSize(), 2);
    const warnAkf = el.shadowRoot!.querySelector('[data-nav-akf="warning"]');
    assert.ok(warnAkf);
    assert.equal(warnAkf.textContent?.trim(), "AKF 94\u00a0%");
    // Defensive clamp: active > total is clamped to total
    assert.equal(
      el.shadowRoot!.querySelector('button[data-nav="devices"] .nav-sub')?.textContent?.trim(),
      "3 / 3 aktiv",
    );
    (el.shadowRoot!.querySelector('button[data-nav="journal"]') as HTMLButtonElement).click();
    assert.equal(pushedUrl, "/kraut-control/flower_tent-journal");

    // 3. Display-only setConfig toggles (show_journal / show_devices / paths) trigger 0 WS refetches
    el.setConfig({ type: "custom:kraut-control-nav-card", show_journal: false });
    await settle(el);
    assert.equal(wsCalls, 1);
    assert.equal(el.shadowRoot!.querySelector('button[data-nav="journal"]'), null);
    assert.ok(el.shadowRoot!.querySelector('button[data-nav="devices"]'));
    assert.equal(el.getCardSize(), 1);

    // Whitespace-only paths are trimmed and do not render broken rows when backend paths are absent
    el.setConfig({
      type: "custom:kraut-control-nav-card",
      journal_path: "   ",
      devices_path: "   ",
      show_journal: false,
      show_devices: false,
    });
    await settle(el);
    assert.equal(wsCalls, 1);
    assert.equal(el.getCardSize(), 1);
    assert.ok(el.shadowRoot!.querySelector(".kc-empty-state"));

    // Language override DOES resync cleanly
    el.setConfig({
      type: "custom:kraut-control-nav-card",
      language: "en",
    });
    assert.equal(wsCalls, 2);
    resolveInit({
      found: true,
      language: "en",
      journal_path: null,
      devices_path: null,
      run_day: Number.NaN,
      snapshot_count: Number.NaN,
      journal_count: Number.NaN,
    });
    await settle(el);
    // Sidebar disabled -> backend returns null paths -> calm no-links state
    assert.equal(el.getCardSize(), 1);
    assert.ok(
      el.shadowRoot!.querySelector(".kc-empty-state")?.textContent?.includes("No subview links"),
    );

    // 4. NaN defensive formatting
    assert.equal(
      formatJournalNavSubtitle({
        found: true,
        language: "en",
        run_day: Number.NaN,
        snapshot_count: Number.NaN,
        journal_count: Number.NaN,
        has_camera: true,
      }),
      "Day 1 · 0 photos · 0 notes",
    );
    assert.equal(
      formatDevicesNavSubtitle({
        found: true,
        language: "en",
        devices_total: 2,
        devices_active: 9,
        devices_paused: Number.NaN,
        devices_fault: Number.NaN,
      }),
      "2 / 2 active",
    );
    assert.equal(formatFaultBadgeLabel(Number.NaN, null, "en"), "1 fault");

    // 5. ConfigForm exposes show_journal & show_devices with localized labels
    const origLang = document.documentElement.lang;
    try {
      document.documentElement.lang = "en";
      const formEn = KrautControlNavCard.getConfigForm() as {
        schema: Array<{ name: string }>;
        computeLabel: (f: { name: string }) => string;
      };
      const names = formEn.schema.map((f) => f.name);
      assert.ok(names.includes("show_journal"));
      assert.ok(names.includes("show_devices"));
      assert.equal(formEn.computeLabel({ name: "show_journal" }), "Show Run & Journal row");
      assert.equal(formEn.computeLabel({ name: "show_devices" }), "Show Devices & Control row");

      document.documentElement.lang = "de";
      const formDe = KrautControlNavCard.getConfigForm() as {
        computeLabel: (f: { name: string }) => string;
      };
      assert.equal(
        formDe.computeLabel({ name: "show_journal" }),
        "Durchgang-&-Tagebuch-Zeile anzeigen",
      );
      assert.equal(
        formDe.computeLabel({ name: "show_devices" }),
        "Geräte-&-Regelung-Zeile anzeigen",
      );
    } finally {
      document.documentElement.lang = origLang;
    }
  } finally {
    window.history.pushState = origPushState;
    el.remove();
  }
});

test("KrautControlNavCard preserves error banner across display-only setConfig, obeys ARIA 1.2, refreshes on tab resume, and restores focus after retry", async () => {
  const el = document.createElement("kraut-control-nav-card") as InstanceType<
    typeof KrautControlNavCard
  >;
  document.body.appendChild(el);
  const origHiddenDesc = Object.getOwnPropertyDescriptor(document, "hidden");
  let isHidden = false;
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => isHidden,
  });

  try {
    let calls = 0;
    let shouldFail = true;
    el.setConfig({
      journal_path: "tent-journal",
      devices_path: "tent-devices",
    });
    el.hass = {
      locale: { language: "en" },
      states: {},
      callWS: async <T>(): Promise<T> => {
        calls += 1;
        if (shouldFail) {
          throw new Error("Backend down");
        }
        return {
          found: true,
          language: "en",
          run_day: 3,
          journal_count: 1,
          snapshot_count: 0,
          has_camera: false,
          devices_total: 2,
          devices_active: 1,
          devices_paused: 0,
          devices_fault: 0,
        } as T;
      },
    };
    await settle(el);

    assert.equal(calls, 1);
    assert.equal(el.getCardSize(), 3);
    const footer = el.shadowRoot!.querySelector(".nav-counter-fallback");
    assert.ok(footer);
    assert.equal(footer.getAttribute("role"), null);
    const msg = footer.querySelector(".nav-counter-msg");
    assert.equal(msg?.getAttribute("role"), "status");
    assert.equal(msg?.getAttribute("aria-live"), "polite");
    assert.equal(msg?.getAttribute("title"), "Backend down");

    // Display-only setConfig preserves active error banner and triggers 0 extra WS calls
    el.setConfig({
      journal_path: "tent-journal",
      devices_path: "tent-devices-v2",
    });
    await settle(el);
    assert.equal(calls, 1);
    assert.ok(el.shadowRoot!.querySelector(".nav-counter-fallback"));

    // Clicking Refresh recovers counters and restores keyboard focus onto the first nav row
    shouldFail = false;
    const retryBtn = el.shadowRoot!.querySelector(
      'button.kc-retry-btn[data-retry="true"]',
    ) as HTMLButtonElement | null;
    assert.ok(retryBtn);
    retryBtn.focus();
    retryBtn.click();
    await settle(el);

    assert.equal(calls, 2);
    assert.equal(el.shadowRoot!.querySelector(".nav-counter-fallback"), null);
    assert.equal(el.getCardSize(), 2);
    assert.equal(
      el.shadowRoot!.activeElement,
      el.shadowRoot!.querySelector('button[data-nav="journal"]'),
    );

    // Tab resume (`visibilitychange` hidden -> visible) triggers immediate fallback refresh
    isHidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(el);
    assert.equal(calls, 2);

    isHidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(el);
    assert.equal(calls, 3);
  } finally {
    el.remove();
    if (origHiddenDesc) {
      Object.defineProperty(document, "hidden", origHiddenDesc);
    }
  }
});
