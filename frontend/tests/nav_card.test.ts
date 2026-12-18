import assert from "node:assert/strict";
import { test, vi } from "vitest";

import type { NavCardConfig } from "../src/cards/nav-card.ts";
import type { HomeAssistant, NavSummaryPayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlNavCard,
  formatDevicesNavSubtitle,
  formatJournalNavSubtitle,
  resolveNavigationPath,
} = await import("../src/cards/nav-card.ts");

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

test("formatJournalNavSubtitle & formatDevicesNavSubtitle format singular/plural and camera state", () => {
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
    labels: {
      day_count: "Tag {count}",
      photo_singular: "{count} Foto",
      photo_plural: "{count} Fotos",
      note_singular: "{count} Notiz",
      note_plural: "{count} Notizen",
      active_count: "{count} aktiv",
      paused_count: "{count} pausiert",
      no_devices: "Offsets & Feintuning",
    },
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
  assert.equal(formatDevicesNavSubtitle(base), "3 aktiv · 1 pausiert");
  assert.equal(formatDevicesNavSubtitle({ ...base, devices_total: 0 }), "Offsets & Feintuning");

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
    "2 active · 1 paused",
  );
  assert.equal(formatDevicesNavSubtitle({ found: true, language: "en" }), "Offsets & tuning");
});

test("KrautControlNavCard renders live counters, amber pause badge, navigates cleanly, and refreshes on state change", async () => {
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
        labels: {
          journal_title: "Tagebuch & Verlauf",
          devices_title: "Geräte & Regelung",
          day_count: "Tag {count}",
          photo_singular: "{count} Foto",
          photo_plural: "{count} Fotos",
          note_singular: "{count} Notiz",
          note_plural: "{count} Notizen",
          active_count: "{count} aktiv",
          paused_count: "{count} pausiert",
          paused_badge: "{count} pausiert",
          fault_badge: "{count} Störung",
        },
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
    const txt1 = el.shadowRoot!.textContent || "";
    assert.match(txt1, /Tagebuch & Verlauf/);
    assert.match(txt1, /Tag 9 · 8 Fotos · 2 Notizen/);
    assert.match(txt1, /Geräte & Regelung/);
    assert.match(txt1, /3 aktiv · 0 pausiert/);
    assert.equal(el.shadowRoot!.querySelector(".nav-badge"), null);

    // Click Journal navigation row -> dispatches HA location-changed event
    const journalBtn = el.shadowRoot!.querySelector(
      'button[data-nav="journal"]',
    ) as HTMLButtonElement | null;
    assert.ok(journalBtn);
    journalBtn.click();
    assert.equal(locationChangedEvents, 1);
    assert.match(pushedUrl, /growbox-andi-journal$/);

    // Pause count changes in HA state -> reactive WS refresh shows amber badge without F5
    pausedCount = 1;
    el.hass = buildHass(1);
    await settle(el);
    assert.equal(wsCalls, 2);
    const warnBadge = el.shadowRoot!.querySelector(".nav-badge.is-warn");
    assert.ok(warnBadge, "expected amber paused badge");
    assert.match(warnBadge.textContent || "", /1 pausiert/);
  } finally {
    window.removeEventListener("location-changed", onLocationChanged);
    window.history.pushState = origPushState;
    el.remove();
  }
});

test("KrautControlNavCard handles sizing, devices navigation, fault badges, empty/error states, and stale-seq guard", async () => {
  assert.deepEqual(KrautControlNavCard.getStubConfig(), {
    type: "custom:kraut-control-nav-card",
    journal_path: "growbox-journal",
    devices_path: "growbox-devices",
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

    // 1. Missing callWS returns early and renders Loading… placeholders
    el.setConfig({
      journal_path: "tent-journal",
      devices_path: "tent-devices",
    });
    const noWsHass = { locale: { language: "en" } } as unknown as HomeAssistant;
    el.hass = noWsHass;
    assert.equal(el.hass, noWsHass);
    await settle(el);
    assert.ok(el.shadowRoot!.textContent!.includes("Loading…"));

    // 2. setConfig after hass passes entity_id and renders fault badge (takes precedence over paused)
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
    assert.ok(faultBadge.textContent!.includes("2 fault"));
    assert.ok(root.textContent!.includes("Journal & History"));
    assert.ok(root.textContent!.includes("Devices & Control"));

    // Clicking Devices row navigates to devices_path
    const devicesBtn = root.querySelector('button[data-nav="devices"]') as HTMLButtonElement;
    assert.ok(devicesBtn);
    devicesBtn.click();
    assert.equal(locationEvents, 1);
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

    // 3. Hiding devices row via show_devices: false and omitting journal_path
    el.setConfig({
      entity: "sensor.cfg_status",
      devices_path: "tent-devices",
      show_devices: false,
    });
    await settle(el);
    assert.equal(root.querySelector('button[data-nav="journal"]'), null);
    assert.equal(root.querySelector('button[data-nav="devices"]'), null);

    // 4. Empty / not-found states (custom message and fallback message)
    currentPayload = {
      found: false,
      language: "en",
      empty_message: "No tent configured yet.",
    };
    el.setConfig({ journal_path: "tent-journal" });
    await settle(el);
    assert.ok(root.querySelector(".nav-empty")?.textContent?.includes("No tent configured yet."));

    currentPayload = { found: false, language: "en" };
    el.setConfig({ journal_path: "tent-journal" });
    await settle(el);
    assert.ok(
      root
        .querySelector(".nav-empty")
        ?.textContent?.includes("No active KrautControl growbox found."),
    );

    // 5. Error handling & cooldown (fresh element so _data starts null)
    const errEl = document.createElement("kraut-control-nav-card") as InstanceType<
      typeof KrautControlNavCard
    >;
    document.body.appendChild(errEl);
    try {
      let errCalls = 0;
      const errHass: HomeAssistant = {
        locale: { language: "en" },
        callWS: async <T>(): Promise<T> => {
          errCalls += 1;
          throw { code: "unknown_error", message: "Nav backend offline" };
        },
      };
      errEl.setConfig(undefined as unknown as NavCardConfig);
      errEl.hass = errHass;
      await settle(errEl);
      assert.equal(errCalls, 1);
      assert.ok(
        errEl
          .shadowRoot!.querySelector(".kc-alert.is-error")
          ?.textContent?.includes("Nav backend offline"),
      );

      // Immediate same-key hass update is suppressed by retry cooldown
      errEl.hass = errHass;
      await settle(errEl);
      assert.equal(errCalls, 1);
    } finally {
      errEl.remove();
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
      assert.equal(staleEl.shadowRoot!.querySelector(".nav-empty") !== null, false);

      staleEl.setConfig({ growbox: "C", journal_path: "j-c" });
      assert.equal(pending.length, 3);
      // Stale #2 rejects -> ignored
      pending[1].reject(new Error("stale err"));
      await settle(staleEl);
      assert.equal(staleEl.shadowRoot!.querySelector(".kc-alert.is-error") !== null, false);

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

test("KrautControlNavCard subscribes via push updates and surfaces subscription error fallback", async () => {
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

    // Push live payload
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
    assert.ok(el.shadowRoot!.textContent!.includes("3 active · 0 paused"));

    // Push updated payload with paused badge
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

    // Subscription failure + callWS fallback failure triggers onError handler
    el.setConfig({ growbox: "Broken Tent", journal_path: "j" });
    el.hass = {
      locale: { language: "en" },
      states: {},
      connection: {
        subscribeMessage: async () => {
          throw new Error("subscribe unsupported");
        },
      },
      callWS: async () => {
        throw { code: "not_found", message: "Push fallback failed" };
      },
    };
    await settle(el);
    assert.ok(unsubCalled >= 1);
    assert.ok(
      el
        .shadowRoot!.querySelector(".kc-alert.is-error")
        ?.textContent?.includes("Push fallback failed"),
    );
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
