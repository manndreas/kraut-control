import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

import { cardMeta } from "../src/cards/meta.ts";
import {
  formatDevicesNavSubtitle,
  formatFaultBadgeLabel,
  formatJournalNavSubtitle,
  isCurrentNavigationPath,
  KrautControlNavCard,
  sanitizeNavPath,
} from "../src/cards/nav/nav-card.ts";
import { resolveNavigationPath } from "../src/cards/shared.ts";
import { ACTIVE_GROWBOX_STORAGE_KEY, readLastActiveGrowbox } from "../src/shared/nav_handoff.ts";
import type { HomeAssistant, NavSummaryPayload } from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makeNavSummaryPayload } from "./fixtures/payloads.ts";

const activeCleanups: Array<() => void> = [];

function registerCleanup(fn: () => void): void {
  activeCleanups.push(fn);
}

afterEach(() => {
  while (activeCleanups.length > 0) {
    const fn = activeCleanups.pop();
    fn?.();
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
  window.sessionStorage.removeItem(ACTIVE_GROWBOX_STORAGE_KEY);
});

function requireShadowRoot(el: KrautControlNavCard): ShadowRoot {
  const root = el.shadowRoot;
  assert.ok(root, "expected shadowRoot on mounted KrautControlNavCard");
  return root;
}

function requireElement<T extends Element = HTMLElement>(
  root: ParentNode,
  selector: string,
  message?: string,
): T {
  const node = root.querySelector<T>(selector);
  assert.ok(node, message ?? `expected element matching selector: ${selector}`);
  return node;
}

function requireButton(root: ParentNode, selector: string, message?: string): HTMLButtonElement {
  const btn = requireElement(root, selector, message);
  assert.ok(btn instanceof HTMLButtonElement, `expected <button> for selector: ${selector}`);
  return btn;
}

function rowTitle(root: ShadowRoot, nav: "journal" | "devices"): string {
  return requireElement(root, `button[data-nav="${nav}"] .nav-title`).textContent?.trim() ?? "";
}

function rowSubtitle(root: ShadowRoot, nav: "journal" | "devices"): string {
  return requireElement(root, `button[data-nav="${nav}"] .nav-sub`).textContent?.trim() ?? "";
}

interface NavigationSpy {
  pushedUrls: string[];
  pushArgs: Array<readonly [unknown, string, string | URL | null | undefined]>;
  locationEvents: Array<{ detail: unknown }>;
  lastUrl: () => string;
}

function spyNavigation(options: { syncLocation?: boolean } = {}): NavigationSpy {
  const pushedUrls: string[] = [];
  const pushArgs: Array<readonly [unknown, string, string | URL | null | undefined]> = [];
  const locationEvents: Array<{ detail: unknown }> = [];

  vi.spyOn(window.history, "pushState").mockImplementation((data, unused, url) => {
    const resolved = String(url ?? "");
    pushedUrls.push(resolved);
    pushArgs.push([data, unused, url]);
    if (options.syncLocation && resolved) {
      window.history.replaceState(data, unused, resolved);
    }
  });

  const onLocationChanged = (ev: Event): void => {
    const detail = ev instanceof CustomEvent ? ev.detail : undefined;
    locationEvents.push({ detail });
  };
  window.addEventListener("location-changed", onLocationChanged);
  registerCleanup(() => {
    window.removeEventListener("location-changed", onLocationChanged);
  });

  return {
    pushedUrls,
    pushArgs,
    locationEvents,
    lastUrl: () => pushedUrls[pushedUrls.length - 1] ?? "",
  };
}

function stubDocumentProperty<K extends "visibilityState" | "hidden">(
  prop: K,
  getter: () => Document[K],
): void {
  const origDesc = Object.getOwnPropertyDescriptor(document, prop);
  Object.defineProperty(document, prop, {
    configurable: true,
    get: getter,
  });
  registerCleanup(() => {
    if (origDesc) {
      Object.defineProperty(document, prop, origDesc);
    } else {
      // `visibilityState` and `hidden` live on Document.prototype; delete the own override to restore them.
      Reflect.deleteProperty(document, prop);
    }
  });
}

function createHassWithoutWs(language: string): HomeAssistant {
  const partial: Omit<HomeAssistant, "callWS"> = {
    locale: { language },
    states: {},
  };
  return partial as HomeAssistant;
}

describe("nav-card path and formatting helpers", () => {
  test("resolveNavigationPath resolves relative, absolute, blank, and protocol-relative Lovelace subview paths", () => {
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
    // Protocol-relative targets are collapsed to a single leading slash.
    assert.equal(
      resolveNavigationPath("/kraut-control/tent", "//evil.example/x"),
      "/evil.example/x",
    );
    assert.equal(resolveNavigationPath("/kraut-control/tent", "///sub/view"), "/sub/view");
  });

  test("sanitizeNavPath trims valid paths and rejects schemes, backslashes, whitespace, and control chars", () => {
    assert.equal(sanitizeNavPath("  growbox-andi-journal  "), "growbox-andi-journal");
    assert.equal(
      sanitizeNavPath("/kraut-control/tent-devices?tab=1#top"),
      "/kraut-control/tent-devices?tab=1#top",
    );

    const invalidInputs: readonly unknown[] = [
      undefined,
      null,
      42,
      "",
      "   ",
      "//evil.example/path",
      "/\\evil.example/path",
      "javascript:alert(1)",
      "https://evil.example/login",
      "/kraut-control/has space",
      "/kraut-control/ctrl\x1fchar",
      "/kraut-control/del\x7fchar",
    ];
    for (const value of invalidInputs) {
      assert.equal(
        sanitizeNavPath(value),
        "",
        `expected empty string for ${JSON.stringify(value)}`,
      );
    }
  });

  test("isCurrentNavigationPath matches active routes across relative, trailing-slash, hash, and query paths", () => {
    assert.equal(isCurrentNavigationPath("/kraut-control/tent-journal", "tent-journal"), true);
    assert.equal(
      isCurrentNavigationPath("/kraut-control/tent-journal/", "/kraut-control/tent-journal"),
      true,
    );
    assert.equal(
      isCurrentNavigationPath("/kraut-control/tent-journal", "/kraut-control/tent-journal#top"),
      true,
    );
    assert.equal(isCurrentNavigationPath("", "/"), true);
    assert.equal(isCurrentNavigationPath("/kraut-control/tent-main", "tent-journal"), false);
    assert.equal(
      isCurrentNavigationPath(
        "/kraut-control/tent-journal",
        "/kraut-control/tent-journal?tab=photos",
        "?tab=photos",
      ),
      true,
    );
    assert.equal(
      isCurrentNavigationPath(
        "/kraut-control/tent-journal",
        "/kraut-control/tent-journal?tab=photos",
        "?tab=all",
      ),
      false,
    );
    assert.equal(isCurrentNavigationPath("/kraut-control/tent", "javascript:alert(1)"), false);
  });

  test("formatJournalNavSubtitle, formatDevicesNavSubtitle, and formatFaultBadgeLabel handle EN/DE grammar, deduplication, and defensive numeric bounds", () => {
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
    assert.equal(formatJournalNavSubtitle(base, "en"), "Day 9 · 8 photos · 1 note");
    assert.equal(formatJournalNavSubtitle(base, "  "), "Tag 9 · 8 Fotos · 1 Notiz");
    assert.equal(
      formatJournalNavSubtitle({ ...base, has_camera: false, snapshot_count: 0, journal_count: 2 }),
      "Tag 9 · 2 Notizen",
    );
    assert.equal(
      formatJournalNavSubtitle({ ...base, has_camera: false, snapshot_count: 1, journal_count: 1 }),
      "Tag 9 · 1 Foto · 1 Notiz",
    );

    // Calm and paused-only omit `paused` from subtitle to avoid duplicating the right-hand pause badge.
    assert.equal(formatDevicesNavSubtitle({ ...base, devices_paused: 0 }), "3 / 4 aktiv");
    assert.equal(formatDevicesNavSubtitle(base), "3 / 4 aktiv");
    // Simultaneous fault + paused: fault occupies right badge slot so paused stays visible in subtitle.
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

    // Fault badge grammar (DE & EN singular/plural).
    assert.equal(formatFaultBadgeLabel(1, base), "1 Störung");
    assert.equal(formatFaultBadgeLabel(2, base), "2 Störungen");
    assert.equal(formatFaultBadgeLabel(1, null, "en"), "1 fault");
    assert.equal(formatFaultBadgeLabel(3, null, "en"), "3 faults");
    assert.equal(formatFaultBadgeLabel(Number.NaN, null, "en"), "1 fault");

    // Default English fallback labels and NaN / overflow clamping.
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
    assert.equal(formatDevicesNavSubtitle({ found: true, language: "en" }), "Climate sensors");
    assert.equal(
      formatDevicesNavSubtitle({ found: true, language: "en", devices_total: 0, sensors_total: 0 }),
      "No devices",
    );
  });
});

describe("KrautControlNavCard rendering, EN/DE localization, and alert badges", () => {
  test("registers custom element, exposes Lovelace metadata, renders DE rows/ARIA, and updates reactive pause badges", async () => {
    assert.equal(customElements.get("kraut-control-nav-card"), KrautControlNavCard);

    const meta = cardMeta("kraut-control-nav-card");
    assert.deepEqual(KrautControlNavCard.getStubConfig(), meta.stubConfig());
    const form = KrautControlNavCard.getConfigForm();
    assert.ok(Array.isArray(form.schema), "expected config form schema array");

    let wsCalls = 0;
    let pausedCount = 0;
    const buildHass = (excluded: number): HomeAssistant =>
      createMockHass({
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
        callWS: (msg) => {
          wsCalls += 1;
          assert.equal(msg.type, "kraut_control/nav_summary");
          return makeNavSummaryPayload({
            entry_id: "entry-andi",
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
          });
        },
      }).hass;

    const el = await mountCard(KrautControlNavCard, { settle: false });
    assert.equal(el.getCardSize(), meta.cardSize);
    assert.deepEqual(el.getGridOptions(), meta.gridOptions);
    assert.equal(el.hass, null);

    el.setConfig({
      growbox: "Growbox Andi",
      journal_path: "growbox-andi-journal",
      devices_path: "growbox-andi-devices",
    });
    el.hass = buildHass(0);
    await settle(el);

    assert.equal(wsCalls, 1);
    const root = requireShadowRoot(el);
    const navLandmark = requireElement(root, "nav.nav-list", "expected semantic <nav> landmark");
    assert.equal(navLandmark.getAttribute("aria-label"), "Growbox-Navigation");

    const journalBtn = requireButton(root, 'button[data-nav="journal"]');
    const devicesBtn = requireButton(root, 'button[data-nav="devices"]');
    assert.equal(journalBtn.type, "button");
    assert.equal(devicesBtn.type, "button");
    assert.equal(journalBtn.getAttribute("aria-busy"), null);
    assert.equal(devicesBtn.getAttribute("aria-busy"), null);
    assert.equal(requireElement(journalBtn, ".nav-icon-wrap").getAttribute("aria-hidden"), "true");
    assert.equal(requireElement(journalBtn, ".nav-chevron").getAttribute("aria-hidden"), "true");

    assert.equal(rowTitle(root, "journal"), "Durchgang & Tagebuch");
    assert.equal(rowSubtitle(root, "journal"), "Tag 9 · 8 Fotos · 2 Notizen");
    assert.equal(rowTitle(root, "devices"), "Geräte & Regelung");
    assert.equal(rowSubtitle(root, "devices"), "3 / 4 aktiv");
    assert.equal(root.querySelector(".nav-badge"), null);
    assert.equal(root.querySelector('button[data-nav="devices"] .nav-icon-wrap.is-warn'), null);

    // Pause count change in HA state -> reactive WS refresh renders WCAG AA amber pause badge.
    pausedCount = 1;
    el.hass = buildHass(1);
    await settle(el);
    assert.equal(wsCalls, 2);

    const warnBadge = requireElement(root, ".nav-badge.is-warn", "expected amber paused badge");
    assert.equal(
      requireElement(warnBadge, "ha-icon").getAttribute("icon"),
      "mdi:pause-circle-outline",
    );
    assert.equal(warnBadge.textContent?.trim(), "1 pausiert");
    assert.ok(root.querySelector('button[data-nav="devices"] .nav-icon-wrap.is-warn'));
    // Subtitle does not duplicate the pause badge.
    assert.equal(rowSubtitle(root, "devices"), "3 / 4 aktiv");
  });

  test("renders fault-over-paused precedence and AKF warning/replace badges in EN and DE", async () => {
    let payload: NavSummaryPayload = makeNavSummaryPayload({
      language: "en",
      run_day: 12,
      snapshot_count: 3,
      journal_count: 1,
      has_camera: true,
      carbon_filter_status: "warning",
      carbon_filter_wear_pct: 84.6,
      devices_total: 4,
      devices_active: 2,
      devices_paused: 1,
      devices_fault: 2,
    });
    const mock = createMockHass({
      language: "en",
      callWS: () => payload,
    });

    const el = await mountCard(KrautControlNavCard, {
      config: {
        growbox: "Flower Tent",
        journal_path: "tent-journal",
        devices_path: "tent-devices",
      },
      hass: mock.hass,
    });

    const root = requireShadowRoot(el);
    assert.equal(
      requireElement(root, "nav.nav-list").getAttribute("aria-label"),
      "Growbox navigation",
    );
    assert.equal(rowTitle(root, "journal"), "Run & journal");
    assert.equal(rowSubtitle(root, "journal"), "Day 12 · 3 photos · 1 note");
    assert.equal(rowTitle(root, "devices"), "Devices & control");
    assert.equal(rowSubtitle(root, "devices"), "2 / 4 active · 1 paused");

    // Fault badge takes precedence over paused badge and escalates icon severity to danger.
    assert.ok(root.querySelector('button[data-nav="devices"] .nav-icon-wrap.is-danger'));
    const faultBadge = requireElement(root, 'button[data-nav="devices"] .nav-badge.is-danger');
    assert.equal(
      requireElement(faultBadge, "ha-icon").getAttribute("icon"),
      "mdi:alert-circle-outline",
    );
    assert.equal(faultBadge.textContent?.trim(), "2 faults");

    // AKF warning floors 84.6 -> 84% in EN while keeping journal icon calm.
    const warnAkfEn = requireElement(root, '[data-nav-akf="warning"]');
    assert.equal(requireElement(warnAkfEn, "ha-icon").getAttribute("icon"), "mdi:air-filter");
    assert.equal(warnAkfEn.textContent?.trim(), "Filter 84%");
    assert.ok(root.querySelector('button[data-nav="journal"] .nav-icon-wrap.is-journal'));

    // Language override to DE resyncs WS and renders German titles, DIN 5008 NBSP AKF %, and fault grammar.
    payload = makeNavSummaryPayload({
      language: "de",
      run_day: 42,
      snapshot_count: 5,
      journal_count: 3,
      has_camera: true,
      carbon_filter_status: "warning",
      carbon_filter_wear_pct: 94.6,
      devices_total: 4,
      devices_active: 3,
      devices_paused: 1,
      devices_fault: 1,
    });
    el.setConfig({
      growbox: "Flower Tent",
      language: "de",
      journal_path: "tent-journal",
      devices_path: "tent-devices",
    });
    await settle(el);

    assert.equal(mock.wsCalls.length, 2);
    assert.equal(mock.wsCalls[1].language, "de");
    assert.equal(
      requireElement(root, "nav.nav-list").getAttribute("aria-label"),
      "Growbox-Navigation",
    );
    assert.equal(rowTitle(root, "journal"), "Durchgang & Tagebuch");
    assert.equal(rowTitle(root, "devices"), "Geräte & Regelung");
    assert.equal(
      requireElement(root, '[data-nav-akf="warning"]').textContent?.trim(),
      "AKF 94\u00a0%",
    );
    assert.equal(
      requireElement(root, 'button[data-nav="devices"] .nav-badge.is-danger').textContent?.trim(),
      "1 Störung",
    );

    // AKF replace escalates journal icon to danger in DE ("AKF fällig") and EN ("Filter due").
    payload = makeNavSummaryPayload({
      language: "de",
      carbon_filter_status: "replace",
      carbon_filter_wear_pct: 98.2,
      devices_total: 4,
      devices_active: 4,
      devices_paused: 0,
      devices_fault: 0,
    });
    el.hass = createMockHass({
      language: "de",
      states: { "sensor.trigger": { state: "1" } },
      callWS: () => payload,
    }).hass;
    el.setConfig({
      growbox: "Flower Tent",
      language: "de",
      entity: "sensor.trigger",
      journal_path: "tent-journal",
      devices_path: "tent-devices",
    });
    await settle(el);

    const replaceAkfDe = requireElement(root, '[data-nav-akf="replace"]');
    assert.equal(replaceAkfDe.textContent?.trim(), "AKF fällig");
    assert.ok(root.querySelector('button[data-nav="journal"] .nav-icon-wrap.is-danger'));
    assert.equal(root.querySelector('button[data-nav="devices"] .nav-badge'), null);

    // Warning without a finite wear percentage omits the AKF badge instead of rendering NaN/null.
    payload = makeNavSummaryPayload({
      language: "en",
      carbon_filter_status: "warning",
      carbon_filter_wear_pct: null,
      devices_total: 2,
      devices_active: 2,
      devices_paused: 0,
      devices_fault: 0,
    });
    el.setConfig({
      growbox: "Flower Tent",
      language: "en",
      entity: "sensor.trigger",
      journal_path: "tent-journal",
      devices_path: "tent-devices",
    });
    await settle(el);

    assert.equal(root.querySelector("[data-nav-akf]"), null);
    assert.ok(root.querySelector('button[data-nav="journal"] .nav-icon-wrap.is-journal'));
  });

  test("renders cleanly at compact mobile container width without losing rows, badges, or click targets", async () => {
    const navSpy = spyNavigation();
    const el = await mountCard(KrautControlNavCard, {
      clientWidth: 320,
      config: {
        growbox: "Mobile Tent",
        journal_path: "mobile-journal",
        devices_path: "mobile-devices",
      },
      hass: createMockHass({
        language: "en",
        payload: makeNavSummaryPayload({
          entry_id: "entry-mobile",
          growbox: "Mobile Tent",
          carbon_filter_status: "warning",
          carbon_filter_wear_pct: 88.9,
          devices_total: 4,
          devices_active: 2,
          devices_paused: 2,
          devices_fault: 0,
        }),
      }).hass,
    });

    const root = requireShadowRoot(el);
    assert.equal(el.clientWidth, 320);
    assert.equal(root.querySelectorAll("button.nav-row").length, 2);
    assert.equal(
      requireElement(root, '[data-nav-akf="warning"]').textContent?.trim(),
      "Filter 88%",
    );
    assert.equal(
      requireElement(root, 'button[data-nav="devices"] .nav-badge.is-warn').textContent?.trim(),
      "2 paused",
    );

    requireButton(root, 'button[data-nav="devices"]').click();
    assert.equal(navSpy.lastUrl(), "/mobile-devices");
    assert.deepEqual(readLastActiveGrowbox(), {
      entryId: "entry-mobile",
      growbox: "Mobile Tent",
    });
  });
});

describe("KrautControlNavCard tab selection, navigation dispatch, and tent switching", () => {
  test("dispatches pushState and location-changed, persists active growbox handoff, tracks aria-current='page', and cleans up route listeners on disconnect", async () => {
    window.history.replaceState(null, "", "/kraut-control/growbox-andi");
    const navSpy = spyNavigation({ syncLocation: true });

    const el = await mountCard(KrautControlNavCard, {
      config: {
        growbox: "Growbox Andi",
        journal_path: "growbox-andi-journal",
        devices_path: "growbox-andi-devices",
      },
      hass: createMockHass({
        language: "en",
        payload: makeNavSummaryPayload({
          entry_id: "entry-andi",
          growbox: "Growbox Andi",
        }),
      }).hass,
    });

    const root = requireShadowRoot(el);
    const journalBtn = requireButton(root, 'button[data-nav="journal"]');
    const devicesBtn = requireButton(root, 'button[data-nav="devices"]');

    // On main tab neither subview row is active.
    assert.equal(journalBtn.getAttribute("aria-current"), null);
    assert.equal(devicesBtn.getAttribute("aria-current"), null);

    // Clicking journal dispatches pushState + location-changed and records active growbox handoff.
    journalBtn.click();
    await settle(el);
    assert.deepEqual(navSpy.pushArgs[0], [null, "", "/kraut-control/growbox-andi-journal"]);
    assert.equal(navSpy.locationEvents.length, 1);
    assert.deepEqual(navSpy.locationEvents[0].detail, { replace: false });
    assert.deepEqual(readLastActiveGrowbox(), {
      entryId: "entry-andi",
      growbox: "Growbox Andi",
    });
    assert.equal(journalBtn.getAttribute("aria-current"), "page");
    assert.equal(devicesBtn.getAttribute("aria-current"), null);

    // Clicking devices shifts aria-current to devices row.
    devicesBtn.click();
    await settle(el);
    assert.equal(navSpy.lastUrl(), "/kraut-control/growbox-andi-devices");
    assert.equal(navSpy.locationEvents.length, 2);
    assert.equal(journalBtn.getAttribute("aria-current"), null);
    assert.equal(devicesBtn.getAttribute("aria-current"), "page");

    // Browser history back/forward (`popstate`) updates active tab without extra clicks.
    window.history.replaceState(null, "", "/kraut-control/growbox-andi-journal");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await settle(el);
    assert.equal(journalBtn.getAttribute("aria-current"), "page");
    assert.equal(devicesBtn.getAttribute("aria-current"), null);

    // Disconnecting removes window route listeners so subsequent navigation does not mutate detached card.
    el.remove();
    window.history.replaceState(null, "", "/kraut-control/growbox-andi-devices");
    window.dispatchEvent(new CustomEvent("location-changed"));
    await settle(el);
    assert.equal(journalBtn.getAttribute("aria-current"), "page");
    assert.equal(devicesBtn.getAttribute("aria-current"), null);
  });

  test("switches tents cleanly, filters watch-key refreshes, and skips WS refetches on display-only setConfig", async () => {
    const navSpy = spyNavigation();
    const wsMsgs: Array<Record<string, unknown>> = [];

    const tentPayloads: Record<string, NavSummaryPayload> = {
      "Tent Alpha": makeNavSummaryPayload({
        entry_id: "entry-alpha",
        growbox: "Tent Alpha",
        language: "en",
        status_entity_id: "sensor.alpha_status",
        phase_entity_id: "select.alpha_phase",
        carbon_filter_entity_id: "sensor.alpha_akf",
        run_day: 12,
        snapshot_count: 3,
        journal_count: 1,
        devices_total: 4,
        devices_active: 3,
        devices_paused: 0,
        devices_fault: 0,
        actuator_entity_ids: ["fan.alpha_exhaust"],
      }),
      "Tent Beta": makeNavSummaryPayload({
        entry_id: "entry-beta",
        growbox: "Tent Beta",
        language: "en",
        status_entity_id: "sensor.beta_status",
        run_day: 48,
        snapshot_count: 14,
        journal_count: 6,
        devices_total: 5,
        devices_active: 4,
        devices_paused: 1,
        devices_fault: 0,
      }),
    };

    const buildHass = (opts: {
      phaseState: string;
      fanState: string;
      akfState: string;
      unrelatedState?: string;
    }): HomeAssistant =>
      createMockHass({
        language: "en",
        states: {
          "sensor.alpha_status": { state: "optimal", attributes: {} },
          "select.alpha_phase": { state: opts.phaseState },
          "fan.alpha_exhaust": { state: opts.fanState },
          "sensor.alpha_akf": { state: opts.akfState },
          "sensor.unrelated_kitchen": { state: opts.unrelatedState ?? "21.0" },
        },
        callWS: (msg) => {
          wsMsgs.push(msg);
          const growbox = typeof msg.growbox === "string" ? msg.growbox : "Tent Alpha";
          return tentPayloads[growbox] ?? tentPayloads["Tent Alpha"];
        },
      }).hass;

    const el = await mountCard(KrautControlNavCard, { settle: false });
    el.hass = buildHass({ phaseState: "early_veg", fanState: "on", akfState: "40" });
    el.setConfig({
      growbox: "Tent Alpha",
      entity: "sensor.alpha_status",
      journal_path: "alpha-journal",
      devices_path: "alpha-devices",
    });
    await settle(el);

    const root = requireShadowRoot(el);
    // Assigning hass before setConfig issues an initial fetch, then setConfig resyncs with target params.
    const callsAfterConfig = wsMsgs.length;
    assert.equal(callsAfterConfig, 2);
    assert.equal(wsMsgs[callsAfterConfig - 1].growbox, "Tent Alpha");
    assert.equal(wsMsgs[callsAfterConfig - 1].entity_id, "sensor.alpha_status");
    assert.equal(rowSubtitle(root, "journal"), "Day 12 · 3 photos · 1 note");

    // Unrelated entity state change keeps the watch key identical and triggers 0 extra WS calls.
    el.hass = buildHass({
      phaseState: "early_veg",
      fanState: "on",
      akfState: "40",
      unrelatedState: "22.5",
    });
    await settle(el);
    assert.equal(wsMsgs.length, callsAfterConfig);

    // Phase + actuator change triggers live WS refresh.
    el.hass = buildHass({ phaseState: "early_flower", fanState: "off", akfState: "40" });
    await settle(el);
    assert.equal(wsMsgs.length, callsAfterConfig + 1);

    // Carbon filter entity change also triggers live WS refresh.
    el.hass = buildHass({ phaseState: "early_flower", fanState: "off", akfState: "85" });
    await settle(el);
    assert.equal(wsMsgs.length, callsAfterConfig + 2);

    // Display-only setConfig toggles trigger 0 WS refetches and adjust getCardSize().
    el.setConfig({
      growbox: "Tent Alpha",
      entity: "sensor.alpha_status",
      journal_path: "alpha-journal",
      devices_path: "alpha-devices",
      show_journal: false,
    });
    await settle(el);
    assert.equal(wsMsgs.length, callsAfterConfig + 2);
    assert.equal(root.querySelector('button[data-nav="journal"]'), null);
    assert.ok(root.querySelector('button[data-nav="devices"]'));
    assert.equal(el.getCardSize(), 1);

    // Switching growbox/entity triggers a fresh WS fetch, swaps rendered counters, and updates handoff.
    el.setConfig({
      growbox: "Tent Beta",
      entity: "sensor.beta_status",
      journal_path: "beta-journal",
      devices_path: "beta-devices",
    });
    await settle(el);
    assert.equal(wsMsgs.length, callsAfterConfig + 3);
    assert.equal(wsMsgs[callsAfterConfig + 2].growbox, "Tent Beta");
    assert.equal(wsMsgs[callsAfterConfig + 2].entity_id, "sensor.beta_status");
    assert.equal(el.getCardSize(), 2);
    assert.equal(rowSubtitle(root, "journal"), "Day 48 · 14 photos · 6 notes");
    assert.equal(rowSubtitle(root, "devices"), "4 / 5 active");
    assert.equal(requireElement(root, ".nav-badge.is-warn").textContent?.trim(), "1 paused");

    requireButton(root, 'button[data-nav="journal"]').click();
    assert.equal(navSpy.lastUrl(), "/beta-journal");
    assert.deepEqual(readLastActiveGrowbox(), {
      entryId: "entry-beta",
      growbox: "Tent Beta",
    });

    el.hass = null;
    assert.equal(el.hass, null);
  });

  test("auto-hydrates backend paths from standalone skeleton, fails closed on unsafe paths, and renders empty/no-links states", async () => {
    const navSpy = spyNavigation();
    const el = await mountCard(KrautControlNavCard, { settle: false });

    const pending: Array<(v: NavSummaryPayload) => void> = [];
    const deferredHass = createMockHass({
      language: "de",
      callWS: () =>
        new Promise<NavSummaryPayload>((resolve) => {
          pending.push(resolve);
        }),
    }).hass;

    // 1. Standalone zero-config card renders 2-row skeleton with role="status" and localized aria-label.
    el.setConfig(KrautControlNavCard.getStubConfig());
    el.hass = deferredHass;
    await settle(el);

    const root = requireShadowRoot(el);
    assert.equal(pending.length, 1);
    assert.equal(el.getCardSize(), 2);
    const skelContainer = requireElement(root, '.nav-list[role="status"]');
    assert.equal(skelContainer.getAttribute("aria-busy"), "true");
    assert.equal(skelContainer.getAttribute("aria-label"), "Wird geladen…");
    assert.equal(root.querySelectorAll(".nav-skel-row").length, 2);
    assert.equal(root.querySelector(".kc-empty-state"), null);

    // 2. Hydrating backend paths renders rows, floors AKF % with NBSP, and clamps active > total.
    pending[0]({
      found: true,
      language: "de",
      entry_id: "entry-flower",
      growbox: "Flower Tent",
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
    assert.equal(
      requireElement(root, '[data-nav-akf="warning"]').textContent?.trim(),
      "AKF 94\u00a0%",
    );
    assert.equal(rowSubtitle(root, "devices"), "3 / 3 aktiv");
    requireButton(root, 'button[data-nav="journal"]').click();
    assert.equal(navSpy.lastUrl(), "/kraut-control/flower_tent-journal");

    // 3. Explicit unsafe paths fail closed instead of falling back to backend paths.
    el.setConfig({
      type: "custom:kraut-control-nav-card",
      journal_path: "javascript:alert(1)",
      devices_path: "//evil.example/devices",
    });
    await settle(el);
    assert.equal(pending.length, 1);
    assert.equal(root.querySelectorAll("button.nav-row").length, 0);
    assert.equal(el.getCardSize(), 1);
    assert.equal(
      requireElement(root, ".kc-empty-state").textContent?.trim(),
      "Keine Unteransichten konfiguriert.",
    );

    // 4. Hiding both rows with whitespace-only paths renders calm no-links state with 0 WS refetches.
    el.setConfig({
      type: "custom:kraut-control-nav-card",
      journal_path: "   ",
      devices_path: "   ",
      show_journal: false,
      show_devices: false,
    });
    await settle(el);
    assert.equal(pending.length, 1);
    assert.equal(el.getCardSize(), 1);
    assert.ok(root.querySelector(".kc-empty-state"));

    // 5. Language override to EN resyncs; null backend paths render EN no-links state.
    el.setConfig({ type: "custom:kraut-control-nav-card", language: "en" });
    assert.equal(pending.length, 2);
    pending[1]({
      found: true,
      language: "en",
      journal_path: null,
      devices_path: null,
      run_day: Number.NaN,
      snapshot_count: Number.NaN,
      journal_count: Number.NaN,
    });
    await settle(el);
    assert.equal(el.getCardSize(), 1);
    assert.equal(
      requireElement(root, ".kc-empty-state").textContent?.trim(),
      "No subview links configured.",
    );

    // 6. Not-found payloads render custom empty_message and localized fallback messages.
    el.setConfig({ growbox: "Empty Tent", language: "en", journal_path: "tent-journal" });
    assert.equal(pending.length, 3);
    pending[2]({ found: false, language: "en", empty_message: "No tent configured yet." });
    await settle(el);
    assert.equal(el.getCardSize(), 1);
    assert.equal(
      requireElement(root, ".kc-empty-state").textContent?.trim(),
      "No tent configured yet.",
    );

    el.setConfig({ growbox: "Other Tent", language: "en", journal_path: "tent-journal" });
    assert.equal(pending.length, 4);
    pending[3]({ found: false, language: "en" });
    await settle(el);
    assert.equal(el.getCardSize(), 1);
    assert.equal(
      requireElement(root, ".kc-empty-state").textContent?.trim(),
      "No active KrautControl growbox found.",
    );
  });
});

describe("KrautControlNavCard loading, error recovery, focus management, and stale-response guards", () => {
  test("renders inline loading skeletons when callWS is missing while keeping configured navigation clickable", async () => {
    const navSpy = spyNavigation();
    const el = await mountCard(KrautControlNavCard, { settle: false });

    el.setConfig({
      journal_path: "tent-journal",
      devices_path: "tent-devices",
    });
    const noWsHass = createHassWithoutWs("en");
    el.hass = noWsHass;
    assert.equal(el.hass, noWsHass);
    await settle(el);

    const root = requireShadowRoot(el);
    const skels = root.querySelectorAll(".nav-sub-skel.kc-skel-box");
    assert.equal(skels.length, 2, "expected inline subtitle skeletons on both rows");
    assert.equal(skels[0].getAttribute("aria-busy"), "true");
    assert.equal(skels[1].getAttribute("aria-busy"), "true");

    const journalBtn = requireButton(root, 'button[data-nav="journal"]');
    assert.equal(journalBtn.getAttribute("aria-busy"), "true");

    // Navigation stays immediately clickable even before live counters hydrate.
    journalBtn.click();
    assert.equal(navSpy.locationEvents.length, 1);
    assert.equal(navSpy.lastUrl(), "/tent-journal");
    assert.equal(readLastActiveGrowbox(), null);
  });

  test("keeps rows clickable during counter errors, enforces cooldown, preserves error across display-only setConfig, and restores focus on retry", async () => {
    const navSpy = spyNavigation();
    let calls = 0;
    let shouldFail = true;
    const errHass = createMockHass({
      language: "en",
      callWS: () => {
        calls += 1;
        if (shouldFail) {
          throw { code: "unknown_error", message: "Nav backend offline" };
        }
        return makeNavSummaryPayload({
          language: "en",
          run_day: 6,
          journal_count: 1,
          snapshot_count: 0,
          has_camera: false,
          devices_total: 2,
          devices_active: 2,
          devices_paused: 0,
          devices_fault: 0,
        });
      },
    }).hass;

    const el = await mountCard(KrautControlNavCard, {
      config: {
        journal_path: "err-journal",
        devices_path: "err-devices",
      },
      hass: errHass,
    });

    const root = requireShadowRoot(el);
    assert.equal(calls, 1);
    assert.equal(el.getCardSize(), 3);
    // With configured links, renders calm footer notice instead of alarming red error box.
    assert.equal(root.querySelector(".kc-error-box"), null);
    assert.equal(root.querySelector(".nav-sub-skel"), null);

    const footer = requireElement(root, ".nav-counter-fallback");
    assert.equal(footer.getAttribute("role"), null);
    const msg = requireElement(footer, ".nav-counter-msg");
    assert.equal(msg.getAttribute("role"), "status");
    assert.equal(msg.getAttribute("aria-live"), "polite");
    assert.equal(msg.getAttribute("title"), "Nav backend offline");
    assert.equal(msg.textContent?.trim(), "Live counters unavailable");

    // Navigation rows remain accessible and clear aria-busy while counters are unavailable.
    const journalBtn = requireButton(root, 'button[data-nav="journal"]');
    assert.equal(journalBtn.getAttribute("aria-busy"), null);
    journalBtn.click();
    assert.equal(navSpy.lastUrl(), "/err-journal");

    // Display-only setConfig preserves the active error footer with 0 extra WS calls.
    el.setConfig({
      journal_path: "err-journal",
      devices_path: "err-devices-v2",
    });
    await settle(el);
    assert.equal(calls, 1);
    assert.ok(root.querySelector(".nav-counter-fallback"));

    // Immediate same-key hass update is suppressed by retry cooldown.
    el.hass = errHass;
    await settle(el);
    assert.equal(calls, 1);

    // Retrying while backend is still down bypasses cooldown and keeps focus on the retry button.
    const retryBtn1 = requireButton(root, 'button.kc-retry-btn[data-retry="true"]');
    retryBtn1.click();
    await settle(el);
    assert.equal(calls, 2);
    assert.ok(root.querySelector(".nav-counter-fallback"));
    assert.equal(root.activeElement, requireButton(root, 'button.kc-retry-btn[data-retry="true"]'));

    // Retrying once backend recovers removes the footer and restores focus onto the first nav row.
    shouldFail = false;
    const retryBtn2 = requireButton(root, 'button.kc-retry-btn[data-retry="true"]');
    retryBtn2.focus();
    retryBtn2.click();
    await settle(el);

    assert.equal(calls, 3);
    assert.equal(root.querySelector(".nav-counter-fallback"), null);
    assert.equal(el.getCardSize(), 2);
    assert.equal(rowSubtitle(root, "journal"), "Day 6 · 1 note");
    assert.equal(rowSubtitle(root, "devices"), "2 / 2 active");
    assert.equal(root.activeElement, requireButton(root, 'button[data-nav="journal"]'));
  });

  test("renders standalone error box without rows on unconfigured failure and recovers on Retry", async () => {
    let shouldFail = true;
    let calls = 0;
    const el = await mountCard(KrautControlNavCard, { settle: false });

    // Exercise defensive runtime handling of undefined config without unsafe type assertions.
    Reflect.apply(el.setConfig, el, [undefined]);
    el.hass = createMockHass({
      language: "de",
      callWS: () => {
        calls += 1;
        if (shouldFail) {
          throw new Error("Offline");
        }
        return makeNavSummaryPayload({
          language: "de",
          journal_path: "/kraut-control/recovered-journal",
          devices_path: "/kraut-control/recovered-devices",
          run_day: 3,
          snapshot_count: 0,
          journal_count: 1,
          has_camera: false,
          devices_total: 2,
          devices_active: 2,
          devices_paused: 0,
          devices_fault: 0,
        });
      },
    }).hass;
    await settle(el);

    const root = requireShadowRoot(el);
    assert.equal(calls, 1);
    assert.equal(el.getCardSize(), 1);
    assert.equal(root.querySelector(".nav-list"), null);
    const errBox = requireElement(root, ".kc-error-box");
    assert.match(errBox.textContent ?? "", /Offline/);
    const retryBtn = requireButton(errBox, ".kc-retry-btn");
    assert.equal(retryBtn.textContent?.trim(), "Erneut versuchen");

    shouldFail = false;
    retryBtn.click();
    await settle(el);

    assert.equal(calls, 2);
    assert.equal(root.querySelector(".kc-error-box"), null);
    assert.equal(el.getCardSize(), 2);
    assert.equal(rowSubtitle(root, "journal"), "Tag 3 · 1 Notiz");
    assert.equal(rowSubtitle(root, "devices"), "2 / 2 aktiv");
  });

  test("ignores stale WS resolve and reject responses after rapid config changes", async () => {
    const pending: Array<{
      resolve: (v: NavSummaryPayload) => void;
      reject: (e: unknown) => void;
    }> = [];
    const deferredHass = createMockHass({
      language: "en",
      callWS: () =>
        new Promise<NavSummaryPayload>((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    }).hass;

    const el = await mountCard(KrautControlNavCard, {
      config: { growbox: "A", journal_path: "j-a" },
      hass: deferredHass,
      settle: false,
    });
    const root = requireShadowRoot(el);
    assert.equal(pending.length, 1);

    el.setConfig({ growbox: "B", journal_path: "j-b" });
    assert.equal(pending.length, 2);

    // Stale #1 resolves -> ignored.
    pending[0].resolve({ found: false, language: "en", empty_message: "STALE" });
    await settle(el);
    assert.equal(root.querySelector(".kc-empty-state"), null);

    el.setConfig({ growbox: "C", journal_path: "j-c" });
    assert.equal(pending.length, 3);

    // Stale #2 rejects -> ignored.
    pending[1].reject(new Error("stale err"));
    await settle(el);
    assert.equal(root.querySelector(".nav-counter-fallback"), null);

    // Fresh #3 resolves -> rendered.
    pending[2].resolve({
      found: true,
      language: "en",
      run_day: 4,
      journal_count: 2,
      snapshot_count: 0,
      has_camera: false,
    });
    await settle(el);
    assert.equal(rowSubtitle(root, "journal"), "Day 4 · 2 notes");
  });
});

describe("KrautControlNavCard push subscriptions and visibility-aware background polling", () => {
  test("subscribes via push updates, reacts to live counter/AKF pushes, and recovers on Retry after subscription fallback error", async () => {
    const mock = createMockHass<NavSummaryPayload>({
      language: "en",
      subscribe: "manual",
    });

    const el = await mountCard(KrautControlNavCard, {
      config: {
        growbox: "Push Tent",
        entity: "sensor.push_status",
        journal_path: "push-journal",
        devices_path: "push-devices",
      },
      hass: mock.hass,
    });

    const root = requireShadowRoot(el);
    assert.equal(mock.wsCalls.length, 0);
    assert.equal(mock.subMessages.length, 1);
    assert.deepEqual(mock.subMessages[0], {
      type: "kraut_control/subscribe_nav_summary",
      language: "en",
      growbox: "Push Tent",
      entity_id: "sensor.push_status",
    });

    mock.pushEvent({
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
    assert.equal(rowSubtitle(root, "journal"), "Day 7 · 2 photos · 4 notes");
    assert.equal(rowSubtitle(root, "devices"), "3 / 3 active");
    assert.equal(root.querySelector(".nav-badge"), null);

    mock.pushEvent({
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
    assert.equal(
      requireElement(root, 'button[data-nav="devices"] .nav-badge.is-warn').textContent?.trim(),
      "2 paused",
    );

    // Carbon filter wear escalation surfaces right-hand badge on Run & Journal row.
    mock.pushEvent({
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
    assert.equal(
      requireElement(root, '[data-nav-akf="warning"]').textContent?.trim(),
      "Filter 84%",
    );
    assert.ok(root.querySelector('button[data-nav="journal"] .nav-icon-wrap.is-journal'));

    mock.pushEvent({
      found: true,
      language: "en",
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
    assert.equal(
      requireElement(root, '[data-nav-akf="replace"]').textContent?.trim(),
      "Filter due",
    );
    assert.ok(root.querySelector('button[data-nav="journal"] .nav-icon-wrap.is-danger'));

    // Subscription failure + callWS fallback failure renders footer; explicit Retry resets cooldown.
    let subAttempts = 0;
    let shouldFail = true;
    let fallbackUnsubCalls = 0;
    el.setConfig({ growbox: "Broken Tent", journal_path: "j" });
    el.hass = createMockHass({
      language: "en",
      subscribe: {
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
            fallbackUnsubCalls += 1;
          };
        },
      },
      callWS: () => {
        throw { code: "not_found", message: "Push fallback failed" };
      },
    }).hass;
    await settle(el);

    assert.equal(mock.unsubscribed(), true);
    assert.equal(subAttempts, 1);
    const pushFooter = requireElement(root, ".nav-counter-fallback");
    assert.equal(
      requireElement(pushFooter, ".nav-counter-msg").textContent?.trim(),
      "Live counters unavailable",
    );
    assert.equal(
      requireElement(pushFooter, ".nav-counter-msg").getAttribute("title"),
      "Push fallback failed",
    );

    shouldFail = false;
    requireButton(root, ".kc-retry-btn").click();
    await settle(el);

    assert.equal(subAttempts, 2);
    assert.equal(root.querySelector(".nav-counter-fallback"), null);
    assert.equal(rowSubtitle(root, "journal"), "Day 10 · 1 note");

    el.remove();
    assert.equal(fallbackUnsubCalls, 1);
  });

  test("runs background refresh on 60s interval when visible, refreshes on tab resume, skips when hidden/push-subscribed, and stops on disconnect", async () => {
    vi.useFakeTimers();
    let visState: DocumentVisibilityState = "visible";
    let isHidden = false;
    stubDocumentProperty("visibilityState", () => visState);
    stubDocumentProperty("hidden", () => isHidden);

    let pollCalls = 0;
    const pollEl = await mountCard(KrautControlNavCard, {
      config: { growbox: "Poll Tent", journal_path: "j" },
      hass: createMockHass({
        language: "en",
        callWS: () => {
          pollCalls += 1;
          return { found: true, language: "en", run_day: pollCalls, journal_count: 0 };
        },
      }).hass,
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(20);
    assert.equal(pollCalls, 1);

    // Visible tab triggers background refresh after 60s.
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(pollCalls, 2);

    // Hidden tab skips 60s background poll and does not fetch when becoming hidden.
    visState = "hidden";
    isHidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(pollCalls, 2);

    // Returning to visible triggers an immediate tab-resume refresh.
    visState = "visible";
    isHidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(20);
    assert.equal(pollCalls, 3);

    // Disconnect clears the interval so further elapsed time triggers 0 calls.
    pollEl.remove();
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(pollCalls, 3);

    // Push-subscribed card skips background poll timer and unsubscribes on hass = null.
    const subMock = createMockHass<NavSummaryPayload>({
      language: "en",
      subscribe: "manual",
      payload: { found: true, language: "en" },
    });
    const subEl: KrautControlNavCard = await mountCard(KrautControlNavCard, {
      config: { growbox: "Sub Tent", journal_path: "j" },
      hass: subMock.hass,
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(20);
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(subMock.wsCalls.length, 0);
    subEl.hass = null;
    assert.equal(subMock.unsubscribed(), true);
  });
});
