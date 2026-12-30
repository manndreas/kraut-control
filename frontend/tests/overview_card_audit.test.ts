/**
 * Comprehensive security, numeric-guard, dark-period camera safety, lifecycle,
 * ARIA/keyboard/RTL, and coverage verification suite for
 * `frontend/src/cards/overview/overview-card.ts`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { cardMeta } from "../src/cards/meta.ts";
import type { OverviewCardConfig } from "../src/cards/overview/helpers.ts";
import {
  isSafeOverviewMediaUrl,
  KrautControlOverviewCard,
  sanitizeOverviewNavPath,
} from "../src/cards/overview/overview-card.ts";
import { OVERVIEW_CARD_STYLES } from "../src/cards/overview/styles.ts";
import {
  consumeRunHandoff,
  consumeSettingsHandoff,
  RUN_HANDOFF_STORAGE_KEY,
  SETTINGS_HANDOFF_STORAGE_KEY,
} from "../src/shared/nav_handoff.ts";
import type {
  GrowboxOverviewPayload,
  HomeAssistant,
  OverviewAlertItem,
  OverviewMetricStatus,
  OverviewTimerItem,
} from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle, stubObjectUrls } from "./dom_helper.ts";
import { makeOverviewPayload } from "./fixtures/payloads.ts";

afterEach(() => {
  cleanupDom();
  vi.restoreAllMocks();
  vi.useRealTimers();
  try {
    window.sessionStorage?.removeItem(RUN_HANDOFF_STORAGE_KEY);
    window.sessionStorage?.removeItem(SETTINGS_HANDOFF_STORAGE_KEY);
  } catch {
    // Ignore restricted storage environments.
  }
});

describe("overview-card navigation sanitization and fail-closed routing", () => {
  it("sanitizes valid Lovelace paths and rejects schemes, protocol-relative, backslash, whitespace, and control chars", () => {
    expect(sanitizeOverviewNavPath("flower_tent_1")).toBe("flower_tent_1");
    expect(sanitizeOverviewNavPath("  /kraut-control/flower_tent_1  ")).toBe(
      "/kraut-control/flower_tent_1",
    );
    expect(sanitizeOverviewNavPath("/kraut-control/tent?tab=overview#akf")).toBe(
      "/kraut-control/tent?tab=overview#akf",
    );

    const rejected: readonly unknown[] = [
      undefined,
      null,
      42,
      {},
      "",
      "   ",
      "//evil.example/phish",
      "///triple/slash",
      "/\\evil.example/x",
      "\\/evil.example/x",
      "\\\\evil.example/x",
      "javascript:alert(1)",
      "JaVaScRiPt:void(0)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "https://evil.example/login",
      "http://evil.example",
      "blob:https://evil.example/id",
      "/kraut-control/a\x00b",
      "/kraut-control/a\x1fb",
      "/kraut-control/a\nb",
      "/kraut-control/a\rb",
      "/kraut-control/a\tb",
      "/kraut-control/a\x7fb",
      "/kraut-control/a\u0085b",
      "/kraut-control/a\u009fb",
      "/kraut-control/has space",
      "/kraut-control/a\u00a0b",
    ];
    for (const bad of rejected) {
      expect(
        sanitizeOverviewNavPath(bad),
        `expected rejection for ${JSON.stringify(bad)}`,
      ).toBeUndefined();
    }
  });

  it("fails closed on unsafe config/payload navigation_path, settings_path, and field_guide_path", async () => {
    const pushed: string[] = [];
    vi.spyOn(window.history, "pushState").mockImplementation((_s, _t, url) => {
      pushed.push(String(url ?? ""));
    });
    const moreInfoIds: string[] = [];

    const card = await mountCard(KrautControlOverviewCard, {
      config: {
        growbox: "Safe Tent",
        navigation_path: "javascript:alert(1)",
        field_guide_path: "javascript:alert(2)",
        show_camera: false,
        language: "en",
      },
      hass: createMockHass({
        user: { is_admin: true },
        payload: makeOverviewPayload({
          growbox: "Safe Tent",
          navigation_path: "/kraut-control/safe_tent",
          settings_path: "https://evil.example/settings",
          camera_entity_id: null,
          alerts: [],
          status: {
            state: "dehumidifying",
            label: "Dehumidifying",
            reason: "RH high",
            priority: "P2",
            excluded_actuators_count: 0,
            excluded_actuator_names: [],
            timers: [],
            limited_actuators: [
              {
                actuator_id: "fan.exh",
                role: "exhaust_fan",
                role_label: "Exhaust",
                kind: "user_max",
                unconstrained_pct: 100,
                applied_pct: 60,
              },
            ],
          },
        }),
      }).hass,
    });
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });

    const root = card.shadowRoot!;
    // Explicit unsafe config.navigation_path fails closed to status more-info (never redirects to data.navigation_path).
    const headBtn = root.querySelector<HTMLButtonElement>('[data-action="open-growbox"]')!;
    expect(headBtn.disabled).toBe(false);
    expect(headBtn.title).toBe("Open details");
    expect(headBtn.querySelector(".ov-chevron")?.getAttribute("icon")).toBe("mdi:open-in-new");
    expect(headBtn.querySelector(".ov-chevron.is-more-info")).not.toBeNull();
    headBtn.click();
    expect(pushed).toEqual([]);
    expect(moreInfoIds).toEqual(["sensor.flower_tent_1_status"]);

    // Unsafe settings_path renders Limited chip as non-clickable <span> even for admins.
    expect(root.querySelector("button[data-limited-settings]")).toBeNull();
    expect(root.querySelector('span[data-limited-settings="info"]')).not.toBeNull();
    expect(consumeSettingsHandoff()).toBeNull();

    // Unsafe field_guide_path fails closed to undefined on <kc-priority-badge>.
    const badge = root.querySelector("kc-priority-badge") as HTMLElement & {
      fieldGuidePath?: string | null;
    };
    expect(badge.fieldGuidePath).toBeUndefined();

    // Explicit field_guide_path: null preserves external GitHub link mode; blank string normalizes to null.
    card.setConfig({ growbox: "Safe Tent", field_guide_path: null, show_camera: false });
    await settle(card);
    expect(badge.fieldGuidePath).toBeNull();

    card.setConfig({ growbox: "Safe Tent", field_guide_path: "   ", show_camera: false });
    await settle(card);
    expect(badge.fieldGuidePath).toBeNull();

    // Unsafe backend navigation_path without config override also fails closed.
    card.setConfig({ growbox: "Untrusted Backend", show_camera: false, language: "en" });
    card.hass = createMockHass({
      user: { is_admin: true },
      payload: makeOverviewPayload({
        growbox: "Untrusted Backend",
        entry_id: "",
        navigation_path: "//evil.example/tent",
        settings_path: "/kraut-control/settings",
        camera_entity_id: null,
        alerts: [],
        entities: { status: "   ", stability_score: null },
        status: {
          state: "dehumidifying",
          label: "Dehumidifying",
          reason: "",
          priority: null,
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [],
          limited_actuators: [
            {
              actuator_id: "fan.exh",
              role: "exhaust_fan",
              role_label: "Exhaust",
              kind: "user_max",
              unconstrained_pct: 100,
              applied_pct: 60,
            },
          ],
        },
      }),
    }).hass;
    await settle(card);

    // Header disabled cleanly when both navigation_path and status entity are invalid/blank.
    const disabledHead = root.querySelector<HTMLButtonElement>('[data-action="open-growbox"]')!;
    expect(disabledHead.disabled).toBe(true);
    expect(disabledHead.getAttribute("title")).toBeNull();
    expect(root.querySelector("kc-priority-badge")).toBeNull();

    // Admin with safe settings_path and blank entry_id still navigates and queues unscoped handoff.
    const limBtn = root.querySelector<HTMLButtonElement>('[data-limited-settings="info"] button');
    expect(limBtn).not.toBeNull();
    limBtn!.click();
    expect(pushed).toEqual(["/kraut-control/settings"]);
    expect(consumeSettingsHandoff()).toEqual({ openLimits: true });

    // Admin with safe settings_path and non-empty entry_id queues scoped settings handoff.
    card.setConfig({ growbox: "Scoped Settings Tent", show_camera: false, language: "en" });
    card.hass = createMockHass({
      user: { is_admin: true },
      payload: makeOverviewPayload({
        entry_id: "entry_scoped",
        growbox: "Scoped Settings Tent",
        settings_path: "/kraut-control/settings",
        camera_entity_id: null,
        alerts: [],
        status: {
          state: "dehumidifying",
          label: "Dehumidifying",
          reason: "",
          priority: "P2",
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [],
          limited_actuators: [
            {
              actuator_id: "fan.exh",
              role: "exhaust_fan",
              role_label: "Exhaust",
              kind: "user_max",
              unconstrained_pct: 100,
              applied_pct: 60,
            },
          ],
        },
      }),
    }).hass;
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-limited-settings="info"] button')!.click();
    expect(pushed).toEqual(["/kraut-control/settings", "/kraut-control/settings"]);
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "entry_scoped", openLimits: true });
  });

  it("keeps header and alert tooltips truthful across blank growbox names, fallback navigation, and AKF handoffs", async () => {
    const pushed: string[] = [];
    vi.spyOn(window.history, "pushState").mockImplementation((_s, _t, url) => {
      pushed.push(String(url ?? ""));
    });

    const card = await mountCard(KrautControlOverviewCard, {
      config: { show_camera: false, language: "en" },
      hass: createMockHass({
        payload: makeOverviewPayload({
          entry_id: "   ",
          growbox: "   ",
          navigation_path: "/kraut-control/nameless",
          camera_entity_id: null,
          alerts: [
            {
              kind: "lung_room_mold_risk",
              severity: "error",
              title: "Room mold risk",
              detail: "",
              navigation_path: "/kraut-control/lung-rooms",
            },
            {
              kind: "carbon_filter_replace",
              severity: "warning",
              title: "Replace filter",
              detail: "",
              navigation_path: "/kraut-control/nameless-journal",
            },
            {
              kind: "carbon_filter_replace",
              severity: "warning",
              title: "Filter fallback",
              detail: "",
              entity_id: null,
              navigation_path: null,
            },
          ],
        }),
      }).hass,
    });

    const root = card.shadowRoot!;
    // Blank growbox name falls back to "Open details" instead of broken "Open ".
    expect(root.querySelector<HTMLButtonElement>('[data-action="open-growbox"]')?.title).toBe(
      "Open details",
    );

    // Primary lung room alert with alert-specific navPath gets dedicated "Open Lung Rooms view" title.
    const primaryAlertBtn = root.querySelector<HTMLButtonElement>(
      '[data-alert-primary="lung_room_mold_risk"] .ov-alert-main',
    )!;
    expect(primaryAlertBtn.title).toBe("Open Lung Rooms view");

    // Expand overflow alerts.
    root.querySelector<HTMLButtonElement>(".ov-alert-more")!.click();
    await settle(card);

    const overflowBtns = root.querySelectorAll<HTMLButtonElement>(
      "#ov-alert-overflow .ov-alert-main",
    );
    expect(overflowBtns).toHaveLength(2);
    // Overflow 0: explicit alert navigation_path -> "Open Run & journal" + queues AKF handoff (without entryId).
    expect(overflowBtns[0].title).toBe("Open Run & journal");
    overflowBtns[0].click();
    expect(pushed.at(-1)).toBe("/kraut-control/nameless-journal");
    expect(consumeRunHandoff()).toEqual({ tab: "overview", scrollTo: "akf" });

    // Overflow 1: no alertNavPath, falls back to growbox navPath -> title says "Open details" (not journal) and does NOT queue AKF handoff.
    expect(overflowBtns[1].title).toBe("Open details");
    overflowBtns[1].click();
    expect(pushed.at(-1)).toBe("/kraut-control/nameless");
    expect(consumeRunHandoff()).toBeNull();

    // With non-blank growbox name, fallback alert title says "Open Named Tent".
    card.setConfig({ growbox: "Named Tent", show_camera: false, language: "en" });
    card.hass = createMockHass({
      payload: makeOverviewPayload({
        growbox: "Named Tent",
        navigation_path: "/kraut-control/named",
        camera_entity_id: null,
        alerts: [
          {
            kind: "device_fault",
            severity: "error",
            title: "Fan fault",
            detail: "",
            entity_id: null,
            navigation_path: null,
          },
        ],
      }),
    }).hass;
    await settle(card);
    expect(root.querySelector<HTMLButtonElement>(".ov-alert-main")?.title).toBe("Open Named Tent");
  });
});

describe("overview-card media URL validation, Object.hasOwn guards, and dark-period snapshot protection", () => {
  it("validates safe root-relative and blob: media URLs and rejects traversal, schemes, and control chars", () => {
    expect(isSafeOverviewMediaUrl("/api/kraut_control/snapshot/e1/latest.jpg")).toBe(true);
    expect(isSafeOverviewMediaUrl("  /api/kraut_control/snapshot/e1/latest.jpg?authSig=ok  ")).toBe(
      true,
    );
    expect(isSafeOverviewMediaUrl("blob:https://ha.local/550e8400-e29b")).toBe(true);
    expect(isSafeOverviewMediaUrl("blob:test-1")).toBe(true);

    const rejected: readonly unknown[] = [
      undefined,
      null,
      123,
      "",
      "   ",
      "/",
      "/?authSig=ok",
      "/#frag",
      "//evil.example/img.jpg",
      "https://evil.example/img.jpg",
      "http://evil.example/img.jpg",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "vbscript:msgbox(1)",
      "blob:",
      "blob:javascript:alert(1)",
      "blob:data:text/html,x",
      "blob:vbscript:msgbox(1)",
      "/api/kraut_control/a b.jpg",
      "/api/kraut_control/a\\b.jpg",
      '/api/kraut_control/a"b.jpg',
      "/api/kraut_control/a<b.jpg",
      "/api/kraut_control/a\x00b.jpg",
      "/api/kraut_control/a\x7fb.jpg",
      "/api/kraut_control/a\u0085b.jpg",
      "/api/kraut_control/%E0%A4%A/bad.jpg",
      "/api/kraut_control/%00/bad.jpg",
      "/api/kraut_control/%7f/bad.jpg",
      "/api/kraut_control/./bad.jpg",
      "/api/kraut_control/../secret.jpg",
      "/api/kraut_control/%2e%2e/secret.jpg",
      "/api/kraut_control/a%2f../secret.jpg",
      "/api/kraut_control/a%5c../secret.jpg",
      "toString",
      "constructor",
    ];
    for (const bad of rejected) {
      expect(isSafeOverviewMediaUrl(bad), `expected rejection for ${JSON.stringify(bad)}`).toBe(
        false,
      );
    }
  });

  it("fails closed on unsafe last_snapshot_url, tampered _mediaUrls, and prototype snapshot keys without loading camera_proxy", async () => {
    const signedCalls: string[] = [];
    let resolveSign: ((v: { path: string }) => void) | null = null;
    const mock = createMockHass<GrowboxOverviewPayload>({
      language: "en",
      subscribe: "manual",
      states: {
        "camera.hops_tent": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.hops_tent?token=forbidden" },
        },
      },
      callWS: (msg) => {
        if (msg.type === "auth/sign_path") {
          signedCalls.push(String(msg.path));
          return new Promise<{ path: string }>((resolve) => {
            resolveSign = resolve;
          });
        }
        return makeOverviewPayload();
      },
    });
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Dark Tent", show_camera: true, language: "en" },
      hass: mock.hass,
      settle: false,
    });
    await settle(card);

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Dark Tent",
        navigation_path: null,
        is_dark_period: true,
        dark_period_light_leak_guard: true,
        last_snapshot_url: "/api/kraut_control/../etc/passwd",
      }),
    );
    await settle(card);

    const root = card.shadowRoot!;
    expect(signedCalls).toEqual([]);
    expect(root.querySelector(".ov-camera-dark-placeholder")).not.toBeNull();
    expect(root.querySelector("img")).toBeNull();

    // Prototype keys like "toString" or external schemes also fail closed to dark placeholder.
    for (const unsafeSnap of ["toString", "javascript:alert(1)", "https://evil.example/snap.jpg"]) {
      mock.pushEvent(
        makeOverviewPayload({
          growbox: "",
          navigation_path: "/kraut-control/dark-tent",
          is_dark_period: true,
          dark_period_light_leak_guard: true,
          last_snapshot_url: unsafeSnap,
        }),
      );
      await settle(card);
      const placeholder = root.querySelector<HTMLButtonElement>(".ov-camera-dark-placeholder")!;
      expect(placeholder).not.toBeNull();
      expect(placeholder.title).toBe("Open details");
      expect(placeholder.getAttribute("aria-label")).toContain("Open details");
      expect(root.querySelector("img")).toBeNull();
    }

    // Tampered _mediaUrls holding an unsafe URL for a valid snapshotPath fails closed to placeholder (never <img src="javascript:...">).
    const validSnap = "/api/kraut_control/snapshot/e1/latest.jpg";
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Dark Tent",
        navigation_path: null,
        is_dark_period: true,
        dark_period_light_leak_guard: true,
        last_snapshot_url: validSnap,
      }),
    );
    await settle(card);

    // While auth/sign_path is pending, dark preview shows aria-busy skeleton (never camera_proxy).
    const pendingBtn = root.querySelector<HTMLButtonElement>(
      '[data-camera-preview="dark-protected"]',
    )!;
    expect(pendingBtn.getAttribute("aria-busy")).toBe("true");
    expect(pendingBtn.querySelector(".kc-skel-box.ov-camera-img")).not.toBeNull();

    // Injecting an unsafe URL directly into _mediaUrls fails closed cleanly to placeholder.
    (card as unknown as { _mediaUrls: Record<string, string> })._mediaUrls = {
      [validSnap]: "javascript:alert(1)",
    };
    await settle(card);
    expect(root.querySelector(".ov-camera-dark-placeholder")).not.toBeNull();
    expect(root.querySelector("img")).toBeNull();

    // Resolving the pending sign call updates cleanly to the safe signed URL.
    expect(resolveSign).not.toBeNull();
    resolveSign!({ path: `${validSnap}?authSig=safe` });
    await settle(card);
    const img = root.querySelector<HTMLImageElement>(".ov-camera-img.is-dark-snapshot");
    expect(img?.src).toContain("authSig=safe");
    expect(img?.getAttribute("decoding")).toBe("async");
  });

  it("loads dark snapshots via fetchWithAuth Blob URLs, resets retry state on new snapshot URL, and pins active snapshot across LRU eviction", async () => {
    const blobs = stubObjectUrls("blob:dark-");
    const mock = createMockHass<GrowboxOverviewPayload>({
      language: "en",
      subscribe: "manual",
      fetchWithAuth: async () =>
        new Response(new Blob(["img"], { type: "image/jpeg" }), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
    });

    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Blob Tent", show_camera: true, language: "en" },
      hass: mock.hass,
      settle: false,
    });
    await settle(card);

    const snap1 = "/api/kraut_control/snapshot/e1/snap1.jpg";
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Blob Tent",
        is_dark_period: true,
        dark_period_light_leak_guard: true,
        last_snapshot_url: snap1,
      }),
    );
    await settle(card);
    expect(blobs.created).toEqual(["blob:dark-1"]);
    const img = card.shadowRoot!.querySelector<HTMLImageElement>(".ov-camera-img.is-dark-snapshot");
    expect(img?.src).toBe("blob:dark-1");

    // Failing snap1 twice marks it failed; pushing a new snap2 clears failure/retry state and loads snap2.
    img!.dispatchEvent(new Event("error"));
    await settle(card);
    card
      .shadowRoot!.querySelector<HTMLImageElement>(".ov-camera-img")
      ?.dispatchEvent(new Event("error"));
    await settle(card);
    expect(card.shadowRoot!.querySelector(".ov-camera-dark-placeholder")).not.toBeNull();

    const snap2 = "/api/kraut_control/snapshot/e1/snap2.jpg";
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Blob Tent",
        is_dark_period: true,
        dark_period_light_leak_guard: true,
        last_snapshot_url: snap2,
      }),
    );
    await settle(card);
    expect(
      card.shadowRoot!.querySelector<HTMLImageElement>(".ov-camera-img.is-dark-snapshot")?.src,
    ).toBe("blob:dark-3");

    // Push 65 more distinct snapshots to exercise LRU eviction and getProtectedPath pinning.
    for (let i = 3; i <= 68; i += 1) {
      mock.pushEvent(
        makeOverviewPayload({
          growbox: "Blob Tent",
          is_dark_period: true,
          dark_period_light_leak_guard: true,
          last_snapshot_url: `/api/kraut_control/snapshot/e1/snap${i}.jpg`,
        }),
      );
      await settle(card);
    }
    expect(blobs.revoked.length).toBeGreaterThan(0);
    expect(
      card.shadowRoot!.querySelector<HTMLImageElement>(".ov-camera-img.is-dark-snapshot"),
    ).not.toBeNull();

    // Setting hass = undefined revokes remaining Blob URLs and tears down media cleanly.
    const revokedBeforeNull = blobs.revoked.length;
    const clearableCard: KrautControlOverviewCard = card;
    clearableCard.hass = undefined;
    await settle(card);
    expect(blobs.revoked.length).toBeGreaterThan(revokedBeforeNull);
    expect(card.shadowRoot!.querySelector(".ov-camera-dark-placeholder")).not.toBeNull();
  });
});

describe("overview-card hasReadings consistency and finite numeric guards", () => {
  it("keeps curing tone consistent with rhRange when min_rh_pct is null/NaN and guards container/burp counts", async () => {
    const moreInfoIds: string[] = [];
    const mock = createMockHass<GrowboxOverviewPayload>({
      language: "en",
      subscribe: "manual",
    });
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Curing Audit", show_camera: false, language: "en" },
      hass: mock.hass,
      settle: false,
    });
    await settle(card);
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Curing Audit",
        phase: "curing",
        light: null,
        drying: null,
        camera_entity_id: null,
        curing: {
          container_count: 2,
          burp_needed_count: 0,
          min_rh_pct: null,
          max_rh_pct: 62.0,
          entity_id: "sensor.jar_rh",
        },
      }),
    );
    await settle(card);

    const root = card.shadowRoot!;
    // min_rh_pct null -> rhRange null -> MUST render .is-unavail (never .is-ok without a reading).
    let curingBtn = root.querySelector<HTMLButtonElement>('[data-meta="curing"]')!;
    expect(curingBtn.classList.contains("is-unavail")).toBe(true);
    expect(curingBtn.classList.contains("is-ok")).toBe(false);
    expect(curingBtn.textContent?.trim()).toBe("2 jars");
    curingBtn.click();
    expect(moreInfoIds).toEqual(["sensor.jar_rh"]);

    // NaN readings also render .is-unavail; blank entity_id disables button cleanly.
    mock.pushEvent(
      makeOverviewPayload({
        phase: "curing",
        light: null,
        drying: null,
        camera_entity_id: null,
        curing: {
          container_count: 2,
          burp_needed_count: Number.NaN,
          min_rh_pct: Number.NaN,
          max_rh_pct: Number.POSITIVE_INFINITY,
          entity_id: "   ",
        },
      }),
    );
    await settle(card);
    curingBtn = root.querySelector<HTMLButtonElement>('[data-meta="curing"]')!;
    expect(curingBtn.classList.contains("is-unavail")).toBe(true);
    expect(curingBtn.disabled).toBe(true);
    expect(curingBtn.getAttribute("title")).toBeNull();
    expect(curingBtn.querySelector(".ov-drill-icon")).toBeNull();

    // Finite readings outside curing phase (no drying, no light) hit fallback curing footer with .is-ok.
    mock.pushEvent(
      makeOverviewPayload({
        phase: "late_flower",
        light: null,
        drying: null,
        camera_entity_id: null,
        curing: {
          container_count: 3,
          burp_needed_count: 0,
          min_rh_pct: 60.2,
          max_rh_pct: 62.4,
          entity_id: "sensor.jar_rh",
        },
      }),
    );
    await settle(card);
    curingBtn = root.querySelector<HTMLButtonElement>('[data-meta="curing"]')!;
    expect(curingBtn.classList.contains("is-ok")).toBe(true);
    expect(curingBtn.textContent).toContain("3 jars · 60–62%");

    // During curing, if grow light is unexpectedly ON, light warning takes priority over jars.
    mock.pushEvent(
      makeOverviewPayload({
        phase: "curing",
        drying: null,
        camera_entity_id: null,
        light: {
          is_on: true,
          unavailable: false,
          is_dimmable: false,
          level_pct: null,
          entity_id: "light.grow_light",
        },
        curing: {
          container_count: 2,
          burp_needed_count: 0,
          min_rh_pct: 61.0,
          max_rh_pct: 61.0,
          entity_id: "sensor.jar_rh",
        },
      }),
    );
    await settle(card);
    expect(root.querySelector('[data-meta="light"]')).not.toBeNull();
    expect(root.querySelector('[data-meta="curing"]')).toBeNull();

    // Non-positive or NaN container_count omits curing footer cleanly.
    mock.pushEvent(
      makeOverviewPayload({
        phase: "curing",
        light: null,
        drying: null,
        camera_entity_id: null,
        curing: {
          container_count: Number.NaN,
          burp_needed_count: 0,
          min_rh_pct: 60,
          max_rh_pct: 62,
          entity_id: "sensor.jar_rh",
        },
      }),
    );
    await settle(card);
    expect(root.querySelector('[data-meta="curing"]')).toBeNull();
  });

  it("guards level_pct, hard_max, phase_day, drying, stability, metric statuses, modes, and malformed alerts", async () => {
    const mock = createMockHass<GrowboxOverviewPayload>({
      language: "en",
      subscribe: "manual",
    });
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Numeric Audit", show_camera: false, language: "en" },
      hass: mock.hass,
      settle: false,
    });
    await settle(card);

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Numeric Audit",
        phase: "",
        phase_label: "",
        phase_day: Number.NaN,
        operating_mode: "bogus injected" as string,
        operating_mode_label: "",
        camera_entity_id: null,
        stability_current_pct: Number.NaN,
        stability_level: "good",
        alerts: [
          null as unknown as OverviewAlertItem,
          { kind: "device_fault", severity: "error", title: "   ", detail: "" },
          {
            kind: "sensor_degraded",
            severity: "critical_bad" as unknown as OverviewAlertItem["severity"],
            title: "  Degraded probe  ",
            detail: "  ",
            entity_id: "   ",
            navigation_path: "   ",
          },
        ],
        status: {
          state: "optimal",
          label: "   ",
          reason: "",
          priority: "P3",
          excluded_actuators_count: Number.POSITIVE_INFINITY,
          excluded_actuator_names: [123 as unknown as string, "Exhaust"],
          timers: [],
        },
        metrics: {
          temp: {
            value: 24.0,
            unit: "°C",
            target_band: [22.0, 26.0],
            status: "unknown_status bad" as OverviewMetricStatus,
            entity_id: "   ",
          },
          rh: {
            value: 58.0,
            unit: "%",
            target_band: [40.0, 50.0],
            hard_max: Number.NaN,
            status: "above_ceiling",
            entity_id: "sensor.rh",
          },
          vpd: {
            value: Number.NaN,
            unit: "kPa",
            target_band: null,
            status: "toString" as OverviewMetricStatus,
            entity_id: "sensor.vpd",
          },
        },
        light: {
          is_on: true,
          unavailable: false,
          is_dimmable: true,
          level_pct: Number.NaN,
          entity_id: "light.grow_light",
        },
        drying: null,
      }),
    );
    await settle(card);

    const root = card.shadowRoot!;
    // phase_day NaN -> clamped to Day 1; empty phaseLabel omits title attribute.
    expect(root.querySelector(".ov-phase-day")?.textContent).toContain("Day 1");
    expect(root.querySelector(".ov-phase-pill")?.getAttribute("title")).toBeNull();

    // Unknown/injected operating_mode normalizes to standby class and fallback label.
    const modePill = root.querySelector(".ov-mode-pill")!;
    expect(modePill.classList.contains("mode-standby")).toBe(true);
    expect(modePill.getAttribute("data-mode")).toBe("standby");
    expect(modePill.textContent).toContain("standby");

    // Blank status.label falls back to status.state ("optimal").
    expect(root.querySelector(".ov-status-title")?.textContent).toContain("optimal");

    // Malformed alerts filtered, invalid severity normalized via resolveAlertMeta ("warning").
    const alertWraps = root.querySelectorAll(".ov-alert-wrap");
    expect(alertWraps).toHaveLength(1);
    expect(alertWraps[0].classList.contains("sev-warning")).toBe(true);

    // Unknown metric status with finite value -> neutral; with NaN value -> unavailable.
    const tempTile = root.querySelector<HTMLButtonElement>('[data-kpi="temp"]')!;
    expect(tempTile.getAttribute("data-kpi-status")).toBe("neutral");
    expect(tempTile.disabled).toBe(true);
    expect(tempTile.title).toBe("Temp: Monitored");

    // above_ceiling with hard_max: NaN never renders "max —%", falls back cleanly to target band.
    const rhTile = root.querySelector<HTMLButtonElement>('[data-kpi="rh"]')!;
    expect(rhTile.textContent).toContain("40–50%");
    expect(rhTile.textContent).not.toContain("max —");

    const vpdTile = root.querySelector<HTMLButtonElement>('[data-kpi="vpd"]')!;
    expect(vpdTile.getAttribute("data-kpi-status")).toBe("unavailable");
    expect(vpdTile.textContent).toContain("—");

    // Dimmable light with NaN level_pct falls back cleanly to "Light on" (never "Light NaN%").
    expect(root.querySelector('[data-meta="light"]')?.textContent).toContain("Light on");
    expect(root.querySelector('[data-meta="light"]')?.textContent).not.toContain("NaN");

    // Non-finite stability_current_pct forces muted icon even when stability_level says "good".
    expect(root.querySelector(".ov-stab-icon")?.classList.contains("is-muted")).toBe(true);
    expect(root.querySelector('[data-meta="stability"]')?.textContent).toContain("Stability —");

    // Light states: clamped level_pct > 100, unavailable, dark period; drying ready + disabled without entity_id.
    mock.pushEvent(
      makeOverviewPayload({
        phase_day: -5,
        operating_mode: undefined,
        stability_current_pct: 91.2,
        stability_level: null,
        camera_entity_id: null,
        alerts: [],
        status: {
          state: "   ",
          label: "   ",
          reason: "",
          priority: null,
          excluded_actuators_count: 1,
          excluded_actuator_names: "not-an-array" as unknown as string[],
          timers: [],
        },
        metrics: {
          temp: {
            value: 24.0,
            unit: "°C",
            target_band: [22.0, 26.0],
            status: null as unknown as OverviewMetricStatus,
            entity_id: "sensor.temp",
          },
          rh: {
            value: 48.0,
            unit: "%",
            target_band: [40.0, 50.0],
            status: "in_range",
            entity_id: "sensor.rh",
          },
          vpd: {
            value: 1.2,
            unit: "kPa",
            target_band: [1.0, 1.4],
            status: "in_range",
            entity_id: "sensor.vpd",
          },
        },
        light: {
          is_on: true,
          unavailable: false,
          is_dimmable: true,
          level_pct: 145,
          entity_id: "light.grow_light",
        },
      }),
    );
    await settle(card);
    expect(root.querySelector(".ov-phase-day")?.textContent).toContain("Day 1");
    expect(root.querySelector(".ov-mode-pill")?.getAttribute("data-mode")).toBe("standby");
    expect(root.querySelector('[data-kpi="temp"]')?.getAttribute("data-kpi-status")).toBe(
      "neutral",
    );
    expect(root.querySelector(".ov-stab-icon")?.classList.contains("is-muted")).toBe(true);
    expect(root.querySelector('[data-meta="light"]')?.textContent).toContain("Light 100%");

    mock.pushEvent(
      makeOverviewPayload({
        camera_entity_id: null,
        light: {
          is_on: false,
          unavailable: true,
          is_dimmable: true,
          level_pct: null,
          entity_id: "light.grow_light",
        },
      }),
    );
    await settle(card);
    expect(root.querySelector('[data-meta="light"]')?.classList.contains("is-unavail")).toBe(true);
    expect(root.querySelector('[data-meta="light"]')?.textContent).toContain("Light offline");

    mock.pushEvent(
      makeOverviewPayload({
        camera_entity_id: null,
        light: {
          is_on: false,
          scheduled_is_on: false,
          unavailable: false,
          is_dimmable: false,
          level_pct: null,
          entity_id: "light.grow_light",
        },
      }),
    );
    await settle(card);
    expect(root.querySelector('[data-meta="light"]')?.classList.contains("is-dark")).toBe(true);
    expect(root.querySelector('[data-meta="light"]')?.textContent).toContain("Dark period");

    mock.pushEvent(
      makeOverviewPayload({
        camera_entity_id: null,
        light: null,
        drying: {
          equilibrium_hours: Number.NaN,
          equilibrium_target_hours: -10,
          equilibrium_ready: true,
          entity_id: "   ",
        },
      }),
    );
    await settle(card);
    const dryingBtn = root.querySelector<HTMLButtonElement>('[data-meta="drying"]')!;
    expect(dryingBtn.classList.contains("is-ready")).toBe(true);
    expect(dryingBtn.disabled).toBe(true);
    expect(dryingBtn.getAttribute("title")).toBeNull();
    expect(dryingBtn.querySelector(".ov-drill-icon")).toBeNull();
    expect(dryingBtn.textContent).toContain("60/60 ready");

    // Partial/corrupt metrics and whitespace-only empty_message fall back cleanly to not_found empty state.
    mock.pushEvent({
      found: true,
      language: "en",
      empty_message: "   ",
      status: {
        state: "optimal",
        label: "Optimal",
        reason: "",
        excluded_actuators_count: 0,
        excluded_actuator_names: [],
        timers: [],
      },
      metrics: {
        temp: null,
        rh: null,
        vpd: null,
      } as unknown as GrowboxOverviewPayload["metrics"],
    });
    await settle(card);
    expect(root.querySelector(".kc-empty-state")?.textContent).toContain("Growbox not found");
  });
});

describe("overview-card camera polling, Object.hasOwn watch-key, lifecycle cleanup, and retry focus", () => {
  it("skips 30s polling for image.* entities, stops polling on hass=undefined, and resumes cleanly on reconnect", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));
    const mock = createMockHass<GrowboxOverviewPayload>({
      language: "en",
      subscribe: "manual",
      states: {
        "image.tent_snap": {
          state: "2026-06-15T12:00:00Z",
          attributes: { entity_picture: "/api/image_proxy/image.tent_snap?token=img1" },
        },
        "camera.tent_live": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.tent_live?token=cam1" },
        },
      },
    });

    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Poll Tent", show_camera: true, language: "en" },
      hass: mock.hass,
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(0);

    // 1) Static image.* entity renders preview without _kc_ts and never polls.
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "",
        camera_entity_id: "image.tent_snap",
        is_dark_period: false,
        dark_period_light_leak_guard: true,
      }),
    );
    await card.updateComplete;
    const imgEl = () => card.shadowRoot!.querySelector<HTMLImageElement>(".ov-camera-img");
    expect(imgEl()?.src).toContain("token=img1");
    expect(imgEl()?.src).not.toContain("_kc_ts");
    // Empty growbox name uses generic "Open live camera" aria-label.
    expect(
      card.shadowRoot!.querySelector('[data-camera-preview="live"]')?.getAttribute("aria-label"),
    ).toBe("Open live camera");

    await vi.advanceTimersByTimeAsync(60_000);
    await card.updateComplete;
    expect(imgEl()?.src).not.toContain("_kc_ts");

    // 2) Switching to camera.tent_live resets live camera state and starts 30s cache-bust polling.
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "",
        camera_entity_id: "camera.tent_live",
        is_dark_period: false,
        dark_period_light_leak_guard: false,
      }),
    );
    await card.updateComplete;
    await vi.advanceTimersByTimeAsync(30_000);
    await card.updateComplete;
    expect(imgEl()?.src).toContain("_kc_ts=1");

    // 3) Setting hass = undefined stops the interval; advancing time must NOT keep incrementing _camTick.
    const clearableCard: KrautControlOverviewCard = card;
    clearableCard.hass = undefined;
    await vi.advanceTimersByTimeAsync(90_000);
    await card.updateComplete;
    expect(
      card
        .shadowRoot!.querySelector('[data-camera-preview="unavailable"]')
        ?.getAttribute("aria-label"),
    ).toBe("Camera unavailable, Open details");

    // Re-attaching hass resumes tick timer immediately with existing data; tick advances from 1 -> 2 (not 4).
    card.hass = mock.hass;
    await vi.advanceTimersByTimeAsync(30_000);
    await card.updateComplete;
    expect(imgEl()?.src).toContain("_kc_ts=2");

    // 4) Unmounting clears error/stale state and stops interval; remounting recovers cleanly.
    imgEl()!.dispatchEvent(new Event("error"));
    await card.updateComplete;
    expect(card.shadowRoot!.querySelector('[data-camera-preview="unavailable"]')).not.toBeNull();

    card.remove();
    document.body.appendChild(card);
    await vi.advanceTimersByTimeAsync(0);
    await card.updateComplete;
    expect(card.shadowRoot!.querySelector('[data-camera-preview="live"]')).not.toBeNull();
  });

  it("stops timer-only interval once countdown expires and tolerates malformed timer entries", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));
    const mock = createMockHass<GrowboxOverviewPayload>({
      language: "en",
      subscribe: "manual",
    });

    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Timer Tent", show_camera: false, language: "en" },
      hass: mock.hass,
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(0);

    mock.pushEvent(
      makeOverviewPayload({
        growbox: "Timer Tent",
        camera_entity_id: null,
        status: {
          state: "paused_maintenance",
          label: "Paused",
          reason: "",
          priority: "P2",
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [
            null as unknown as OverviewTimerItem,
            { kind: "manual_hold", ends_at_utc: 123 as unknown as string },
            { kind: "maintenance_pause", ends_at_utc: "2026-06-15T12:00:20Z" },
          ],
        },
      }),
    );
    await card.updateComplete;
    expect(card.shadowRoot!.querySelector('[data-timer-kind="maintenance_pause"]')).not.toBeNull();

    // After 30s tick, timer has expired -> chip disappears and interval stops cleanly.
    await vi.advanceTimersByTimeAsync(30_000);
    await card.updateComplete;
    expect(card.shadowRoot!.querySelector('[data-timer-kind="maintenance_pause"]')).toBeNull();
  });

  it("uses Object.hasOwn for hass.states and attributes, normalizes malformed configs, and falls back language cleanly", async () => {
    let wsCalls = 0;
    const statusAttrs = Object.assign(
      Object.create({
        active_priority: "inherited_proto_leak",
        limited_actuators: ["inherited"],
      }),
      {
        status_reason: null,
        active_priority: "P2",
        limited_actuators: [{ actuator_id: "fan.1" }],
        action_hints: "not-an-array",
      },
    ) as Record<string, unknown>;

    const buildFallbackHass = (
      states: HomeAssistant["states"],
      payloadOverride: Partial<GrowboxOverviewPayload> = {},
      langOpts: { language?: string; locale?: { language?: string } } = {
        language: "",
        locale: { language: "   " },
      },
    ): HomeAssistant =>
      createMockHass({
        ...langOpts,
        states,
        callWS: () => {
          wsCalls += 1;
          return makeOverviewPayload({
            language: "de",
            camera_entity_id: "toString",
            entities: {
              status: "sensor.real_status",
              temp: "constructor",
              rh: "valueOf",
              vpd: "sensor.vpd",
            },
            light: {
              is_on: true,
              unavailable: false,
              is_dimmable: true,
              level_pct: 50,
              entity_id: "light.main",
            },
            alerts: [
              null as unknown as OverviewAlertItem,
              {
                kind: "device_fault",
                severity: "error",
                title: "Fault",
                detail: "",
                entity_id: "binary_sensor.fault",
              },
            ],
            status: {
              state: "dehumidifying",
              label: "Entfeuchten",
              reason: "",
              priority: "P2",
              excluded_actuators_count: 0,
              excluded_actuator_names: [],
              timers: [
                {
                  kind: "maintenance_pause",
                  ends_at_utc: "2099-01-01T00:00:00Z",
                  entity_id: "sensor.timer",
                },
              ],
            },
            ...payloadOverride,
          });
        },
      }).hass;

    const card = await mountCard(KrautControlOverviewCard, { settle: false });

    // Malformed / primitive / array / prototype-inherited configs normalize safely.
    card.setConfig(null as unknown as OverviewCardConfig);
    card.setConfig([] as unknown as OverviewCardConfig);
    card.setConfig("invalid" as unknown as OverviewCardConfig);
    const inherited = Object.create({
      growbox: "Proto Box",
      entity: "sensor.proto",
      show_camera: false,
    }) as OverviewCardConfig;
    card.setConfig(inherited);
    card.setConfig({
      type: "custom:kraut-control-overview-card",
      growbox: "  Tent A  ",
      entity: "  sensor.a  ",
      navigation_path: "   ",
      language: 123 as unknown as string,
      show_camera: "false" as unknown as boolean,
      field_guide_path: 42 as unknown as string,
    });

    card.hass = buildFallbackHass({
      "sensor.real_status": { state: "dehumidifying", attributes: statusAttrs },
      "light.main": { state: "on", attributes: { brightness: 0 } },
      "binary_sensor.fault": { state: "on" },
      "sensor.timer": { state: "2099-01-01T00:00:00Z" },
    });
    await settle(card);
    expect(wsCalls).toBe(1);

    // Blank hass.locale.language + hass.language falls back to payload.language ("de").
    expect(card.shadowRoot!.querySelector('[data-kpi="temp"]')?.textContent).toContain("Temp.");
    // Prototype-key camera_entity_id ("toString") never resolves Object.prototype.toString.
    expect(card.shadowRoot!.querySelector('[data-camera-preview="unavailable"]')).not.toBeNull();

    // Whitespace-equivalent config does NOT trigger redundant resync.
    card.setConfig({ growbox: "Tent A", entity: "sensor.a" });
    await settle(card);
    expect(wsCalls).toBe(1);

    // Updating timer entity state triggers fallback watch-key refresh; non-array alerts/timers & undefined states stay safe.
    card.hass = buildFallbackHass(
      {
        "sensor.real_status": { state: "dehumidifying" },
        "light.main": { state: "on", attributes: { brightness: null } },
        "binary_sensor.fault": { state: "off" },
        "sensor.timer": { state: "2099-01-02T00:00:00Z" },
      },
      {
        language: "   ",
        alerts: "not-an-array" as unknown as OverviewAlertItem[],
        status: {
          state: "optimal",
          label: "Optimal",
          reason: "",
          priority: "P3",
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: "not-an-array" as unknown as OverviewTimerItem[],
        },
      },
    );
    await settle(card);
    expect(wsCalls).toBe(2);
    // Blank payload.language falls back cleanly to "en".
    expect(card.shadowRoot!.querySelector('[data-kpi="temp"]')?.textContent).toContain("Temp");

    // Undefined states object still computes watch key cleanly without throwing.
    card.hass = buildFallbackHass(undefined);
    await settle(card);
    expect(wsCalls).toBe(3);

    // Non-found payload resets _lastCameraEntityId cleanly.
    card.hass = createMockHass({
      payload: { found: false, language: "en", camera_entity_id: "camera.ignored" },
    }).hass;
    await settle(card);
    expect(card.getCardSize()).toBe(4);
  });

  it("exposes card metadata, renders camera-less skeleton, and restores keyboard focus after Retry", async () => {
    const meta = cardMeta("kraut-control-overview-card");
    const stub = KrautControlOverviewCard.getStubConfig();
    expect(stub).toEqual(meta.stubConfig());
    expect(stub).not.toBe(KrautControlOverviewCard.getStubConfig());

    const form = KrautControlOverviewCard.getConfigForm() as { schema: Array<{ name: string }> };
    expect(form.schema.map((f) => f.name)).toEqual(
      expect.arrayContaining(["growbox", "show_camera", "navigation_path", "entity"]),
    );

    let resolvePending!: (v: GrowboxOverviewPayload) => void;
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Focus Tent", show_camera: false, language: "en" },
      hass: {
        language: "en",
        states: {},
        callWS: <T>(): Promise<T> =>
          new Promise<T>((resolve) => {
            resolvePending = (v) => resolve(v as T);
          }),
      },
      settle: false,
    });
    await settle(card);
    expect(card.getGridOptions()).toEqual(meta.gridOptions);
    expect(card.getGridOptions()).not.toBe(meta.gridOptions);
    // Skeleton with show_camera: false omits camera placeholder.
    expect(card.shadowRoot!.querySelector("ha-card")?.getAttribute("aria-busy")).toBe("true");
    expect(card.shadowRoot!.querySelector(".ov-camera-skel")).toBeNull();
    resolvePending(makeOverviewPayload({ growbox: "Focus Tent", camera_entity_id: null }));
    await settle(card);

    // Retry re-failure keeps keyboard focus on .kc-retry-btn, then recovery focuses .ov-head-btn.
    let attempt = 0;
    const retryCard = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Retry Tent", show_camera: false, language: "en" },
      hass: createMockHass({
        callWS: () => {
          attempt += 1;
          if (attempt <= 2) {
            throw new Error(`failure ${attempt}`);
          }
          return makeOverviewPayload({ growbox: "Retry Tent", camera_entity_id: null });
        },
      }).hass,
    });
    const retryBtn1 = retryCard.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn")!;
    retryBtn1.click();
    await settle(retryCard);
    expect(retryCard.shadowRoot!.activeElement).toBe(
      retryCard.shadowRoot!.querySelector(".kc-retry-btn"),
    );

    retryCard.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn")!.click();
    await settle(retryCard);
    expect(retryCard.shadowRoot!.activeElement).toBe(
      retryCard.shadowRoot!.querySelector('[data-action="open-growbox"]'),
    );

    // When focus already resides inside shadowRoot on retry completion, updated() must not steal it.
    let failOnce = true;
    const focusedRetryCard = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Focused Retry", show_camera: false, language: "en" },
      hass: createMockHass({
        callWS: () => {
          if (failOnce) {
            failOnce = false;
            throw new Error("first fail");
          }
          throw new Error("second fail");
        },
      }).hass,
    });
    const keptRetryBtn =
      focusedRetryCard.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn")!;
    keptRetryBtn.focus();
    keptRetryBtn.click();
    await settle(focusedRetryCard);
    expect(focusedRetryCard.shadowRoot!.activeElement).toBe(keptRetryBtn);
  });
});

describe("overview-card ARIA, keyboard semantics, and RTL parity", () => {
  it("uses native type=button controls, hides decorative icons, and aligns directional icons with RTL CSS rules", async () => {
    const card = await mountCard(KrautControlOverviewCard, {
      config: {
        growbox: "RTL Tent",
        navigation_path: "rtl_tent",
        show_camera: true,
        language: "en",
      },
      hass: createMockHass({
        callWS: (msg) => {
          if (msg.type === "auth/sign_path") {
            return { path: `${String(msg.path)}?authSig=rtl` };
          }
          return makeOverviewPayload({
            growbox: "RTL Tent",
            navigation_path: "/kraut-control/rtl_tent",
            is_dark_period: true,
            dark_period_light_leak_guard: true,
            last_snapshot_url: "/api/kraut_control/snapshot/e1/rtl.jpg",
            alerts: [
              {
                kind: "lung_room_mold_risk",
                severity: "error",
                title: "Room mold",
                detail: "70% RH",
                navigation_path: "/kraut-control/lung-rooms",
              },
            ],
          });
        },
      }).hass,
    });
    card.dir = "rtl";
    await settle(card);

    const root = card.shadowRoot!;
    const buttons = root.querySelectorAll("button");
    expect(buttons.length).toBeGreaterThanOrEqual(7);
    for (const btn of buttons) {
      expect(btn.type).toBe("button");
      expect(btn.getAttribute("title")).not.toBe("");
    }

    // Every <ha-icon> is either aria-hidden="true" itself or inside an aria-hidden="true" container.
    for (const icon of root.querySelectorAll("ha-icon")) {
      const hidden =
        icon.getAttribute("aria-hidden") === "true" ||
        icon.closest('[aria-hidden="true"]') !== null;
      expect(hidden, `Icon ${icon.getAttribute("icon")} must be hidden from assistive tech`).toBe(
        true,
      );
    }

    // Directional chevrons rendered in the template match the :host(:dir(rtl)) mirroring selectors.
    expect(root.querySelector('.ov-chevron[icon="mdi:chevron-right"]')).not.toBeNull();
    expect(root.querySelector('.ov-alert-affordance[icon="mdi:chevron-right"]')).not.toBeNull();
    expect(root.querySelector('.ov-camera-badge ha-icon[icon="mdi:chevron-right"]')).not.toBeNull();
    expect(OVERVIEW_CARD_STYLES.cssText).toContain(
      ':host(:dir(rtl)) .ov-alert-affordance[icon="mdi:chevron-right"]',
    );
    expect(OVERVIEW_CARD_STYLES.cssText).toContain(
      ':host(:dir(rtl)) .ov-camera-badge ha-icon[icon="mdi:chevron-right"]',
    );
  });

  it("renders circular 36px tinted header badge per tone, localized advisor summary, startup grace chip, and localized HA error codes", async () => {
    const mock = createMockHass<GrowboxOverviewPayload>({
      language: "de",
      subscribe: "manual",
    });
    const card = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "M3 Tent", show_camera: false, language: "de" },
      hass: mock.hass,
      settle: false,
    });
    await settle(card);

    for (const [state, alerts, expectedBadgeCls] of [
      ["optimal", [], "is-ok"],
      ["heating", [], "is-info"],
      ["out_of_range", [], "is-warn"],
      [
        "optimal",
        [
          {
            kind: "device_fault" as const,
            severity: "error" as const,
            title: "Fault",
            detail: "",
          },
        ],
        "is-error",
      ],
      ["standby", [], "is-muted"],
    ] as const) {
      mock.pushEvent(
        makeOverviewPayload({
          growbox: "M3 Tent",
          language: "de",
          camera_entity_id: null,
          alerts: [...alerts],
          status: {
            state,
            label: state,
            reason: "",
            advisor_recommendation: null,
            startup_grace_active: state === "optimal" && alerts.length === 0,
            excluded_actuators_count: 0,
            excluded_actuator_names: [],
            timers: [],
          },
        }),
      );
      await settle(card);
      const badge = card.shadowRoot!.querySelector(".kc-icon-badge.ov-head-badge");
      expect(badge).not.toBeNull();
      expect(badge?.classList.contains(expectedBadgeCls)).toBe(true);
    }

    // Localized advisor_recommendation + startup_grace_active render cleanly in German.
    mock.pushEvent(
      makeOverviewPayload({
        growbox: "M3 Tent",
        language: "de",
        camera_entity_id: null,
        alerts: [],
        status: {
          state: "advisor_observing",
          label: "Berater beobachtet",
          reason: "raw_key",
          advisor_recommendation: "Temperatur leicht senken empfohlen",
          startup_grace_active: true,
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [],
        },
      }),
    );
    await settle(card);
    expect(card.shadowRoot!.querySelector(".ov-status-reason")?.textContent?.trim()).toBe(
      "Temperatur leicht senken empfohlen",
    );
    expect(card.shadowRoot!.querySelector('[data-startup-grace="true"]')?.textContent).toContain(
      "Anlaufphase",
    );

    // Localized HA error codes propagate via WidgetDataController + extractHaErrorMessage(..., lang).
    const errCard = await mountCard(KrautControlOverviewCard, {
      config: { growbox: "Err Tent", show_camera: false, language: "de" },
      hass: createMockHass({
        language: "de",
        callWS: async () => {
          throw { code: "unauthorized" };
        },
      }).hass,
    });
    expect(errCard.shadowRoot!.querySelector(".kc-error-box")?.textContent).toContain(
      "Nicht autorisiert",
    );
  });
});
