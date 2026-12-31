/**
 * Comprehensive unit, accessibility, security, concurrency, equality-parity,
 * prototype-safety, and lifecycle tests for `frontend/src/cards/settings/settings-card.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { navTabDomId } from "../src/cards/settings/render_navigation.ts";
import { KrautControlSettingsCard } from "../src/cards/settings/settings-card.ts";
import {
  consumeSettingsHandoff,
  rememberActiveGrowbox,
  requestSettingsHandoff,
  saveSettingsViewState,
} from "../src/shared/nav_handoff.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type {
  HomeAssistant,
  SettingsCatalogPayload,
  SettingsGroupPayload,
  SettingsRowItem,
  SettingsUpdateResultPayload,
} from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeSettingsCatalogPayload,
  makeSettingsGroup,
  makeSettingsGrowbox,
  makeSettingsRow,
} from "./fixtures/payloads.ts";

function makeSharedLrGroup(overrides: Partial<SettingsGroupPayload> = {}): SettingsGroupPayload {
  return makeSettingsGroup({
    key: "lung_room",
    title: "Lung Room",
    icon: "mdi:home-thermometer-outline",
    room_key: "main_room",
    shared_tents: ["Tent Alpha", "Tent Beta"],
    rows: [
      makeSettingsRow({
        id: "lr:identity",
        key: "lung_room_identity",
        group: "lung_room",
        label: "Room",
        value_display: "Main Room",
      }),
      makeSettingsRow({
        id: "lr:max_temp",
        key: "lung_room_max_temp",
        group: "lung_room",
        label: "Room max temp",
        value_display: "26 °C",
        is_active_limit: true,
      }),
    ],
    ...overrides,
  });
}

function assertCleanCardAria(root: ShadowRoot): void {
  const seenIds = new Set<string>();
  for (const el of root.querySelectorAll("[id]")) {
    expect(el.id.length).toBeGreaterThan(0);
    expect(el.id).not.toMatch(/\s/);
    expect(seenIds.has(el.id), `Duplicate DOM id "${el.id}"`).toBe(false);
    seenIds.add(el.id);
  }
  for (const attr of ["aria-labelledby", "aria-describedby"] as const) {
    for (const el of root.querySelectorAll(`[${attr}]`)) {
      const tokens = (el.getAttribute(attr) ?? "").trim().split(/\s+/).filter(Boolean);
      expect(tokens.length).toBeGreaterThan(0);
      for (const token of tokens) {
        expect(root.getElementById(token), `Dangling ${attr}="${token}"`).not.toBeNull();
      }
    }
  }
}

describe("KrautControlSettingsCard audit suite", () => {
  const pushedPaths: string[] = [];

  beforeEach(() => {
    window.sessionStorage.clear();
    dismissFallbackToast();
    pushedPaths.length = 0;
    vi.spyOn(window.history, "pushState").mockImplementation((_data, _unused, url) => {
      pushedPaths.push(String(url));
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    dismissFallbackToast();
  });

  it("exposes static metadata, card sizes across all states, and tolerates malformed configs", async () => {
    const stub = KrautControlSettingsCard.getStubConfig();
    expect(stub.type).toBe("custom:kraut-control-settings-card");
    const form = KrautControlSettingsCard.getConfigForm();
    expect(Array.isArray(form.schema)).toBe(true);

    const card = new KrautControlSettingsCard();
    expect(card.getGridOptions()).toMatchObject({ columns: "full", rows: "auto" });
    expect(card.hass).toBeUndefined();
    expect(card.getCardSize()).toBe(6);

    // Malformed configs (null, array, non-string fields) normalize cleanly without throwing
    card.setConfig(null as unknown as Record<string, unknown>);
    card.setConfig(["invalid"] as unknown as Record<string, unknown>);
    card.setConfig({
      scope: 42 as unknown as string,
      growbox: "   ",
      language: 99 as unknown as string,
    });

    // Waiting state before hass arrives
    await mountCard(card, { settle: true });
    expect(card.shadowRoot!.querySelector(".kc-empty-state")).not.toBeNull();

    // Loading skeleton while WS call is pending
    let resolveWs!: (v: SettingsCatalogPayload) => void;
    let rejectWs!: (e: Error) => void;
    const loadingMock = createMockHass({
      user: { is_admin: true },
      callWS: () =>
        new Promise<SettingsCatalogPayload>((res, rej) => {
          resolveWs = res;
          rejectWs = rej;
        }),
    });
    card.hass = loadingMock.hass;
    await card.updateComplete;
    expect(card.shadowRoot!.querySelector('.sh-skel-rows[aria-busy="true"]')).not.toBeNull();
    // Blank growbox must be omitted from WS params
    expect(loadingMock.wsCalls[0]).toEqual({
      type: "kraut_control/settings_catalog",
      language: "en",
      scope: "all",
    });

    // Error state -> getCardSize drops to 2
    rejectWs(new Error("boom"));
    await settle(card);
    expect(card.getCardSize()).toBe(2);

    // Not found without empty_message falls back to localized empty_growbox text
    card.setConfig({ scope: "all", growbox: "  Tent A  ", language: "en" });
    const notFoundMock = createMockHass({
      user: { is_admin: true },
      payload: {
        found: false,
        language: "en",
        scope: "all",
        integration_url: "/config/integrations/integration/kraut_control",
        growboxes: [],
      },
    });
    card.hass = notFoundMock.hass;
    await settle(card);
    expect(card.getCardSize()).toBe(2);
    expect(card.shadowRoot!.querySelector(".kc-empty-state")).not.toBeNull();
    expect(notFoundMock.wsCalls[0]).toMatchObject({ growbox: "Tent A" });

    // Global scope -> getCardSize 4; full scope -> getCardSize 8
    card.setConfig({ scope: "global", language: "en" });
    card.hass = createMockHass({
      user: { is_admin: true },
      payload: makeSettingsCatalogPayload({ scope: "global", growboxes: [] }),
    }).hass;
    await settle(card);
    expect(card.getCardSize()).toBe(4);
    expect(card.shadowRoot!.querySelector('[data-tier-section="global"]')).not.toBeNull();

    // Language-only setConfig clears stale actionError and updates blocked lang when non-admin
    card.setConfig({ scope: "all", language: "en" });
    card.hass = createMockHass({
      user: { is_admin: true },
      payload: makeSettingsCatalogPayload(),
    }).hass;
    await settle(card);
    expect(card.getCardSize()).toBe(8);

    // Trigger an action error then switch language via setConfig -> clears stale localized error
    (card as unknown as { _actionError: string | null })._actionError = "stale EN error";
    await card.updateComplete;
    expect(card.shadowRoot!.querySelector(".kc-alert.is-error")).not.toBeNull();
    card.setConfig({ scope: "all", language: "de" });
    await settle(card);
    expect(card.shadowRoot!.querySelector(".kc-alert.is-error")).toBeNull();

    // While non-admin, changing config language updates _lastBlockedLang without firing WS
    let blockedWsCount = 0;
    card.hass = {
      language: "en",
      user: { is_admin: false },
      callWS: async <T>() => {
        blockedWsCount += 1;
        return {} as T;
      },
    };
    await settle(card);
    card.setConfig({ scope: "all", language: "en" });
    await settle(card);
    expect(blockedWsCount).toBe(0);
    expect(card.shadowRoot!.textContent).toContain("Administrator access required");
    // Suppress unused ref lint on deferred resolver
    expect(typeof resolveWs).toBe("function");
  });

  it("syncs #sh-detail-panel aria-labelledby via navTabDomId for reserved & non-ASCII keys and computes hideLimitsBanner from activeNavId", async () => {
    const reservedGroups: SettingsGroupPayload[] = [
      makeSettingsGroup({
        key: "limits",
        title: "Custom Limits Group",
        rows: [
          makeSettingsRow({
            id: "box1:lim_row",
            key: "lim_row",
            group: "limits",
            label: "Lim Row",
            is_active_limit: true,
          }),
        ],
      }),
      makeSettingsGroup({
        key: "changed",
        title: "Custom Changed Group",
        rows: [
          makeSettingsRow({
            id: "box1:chg_row",
            key: "chg_row",
            group: "changed",
            label: "Chg Row",
          }),
        ],
      }),
      makeSettingsGroup({
        key: "klima/vpd & äöü",
        title: "Klima Spezial",
        rows: [
          makeSettingsRow({
            id: "box1:spec_row",
            key: "spec_row",
            group: "klima/vpd & äöü",
            label: "Spezial",
          }),
        ],
      }),
    ];

    const catalog = makeSettingsCatalogPayload({
      global_group: makeSettingsGroup({
        key: "global",
        title: "Global",
        rows: [
          makeSettingsRow({
            id: "global:lim_global",
            key: "lim_global",
            group: "global",
            label: "Global Limit",
            is_active_limit: true,
          }),
        ],
      }),
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "box1",
          name: "Box One",
          groups: reservedGroups,
        }),
      ],
    });

    // Restore saved view state with navKey="limits" on global scope -> top banner MUST remain visible!
    saveSettingsViewState({ scopeId: "global", navKey: "limits", showExpert: false });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    const root = card.shadowRoot!;
    expect(root.querySelector('[data-tier-section="global"]')).not.toBeNull();
    expect(root.querySelector("[data-active-limits-banner]")).not.toBeNull();

    // Switch to box1 -> verify reserved group:limits, group:changed, and non-ASCII tab IDs
    const scopeSel = root.querySelector<HTMLSelectElement>("[data-scope-select]")!;
    scopeSel.value = "box1";
    scopeSel.dispatchEvent(new Event("change"));
    await settle(card);

    for (const navId of [
      "limits",
      "changed",
      "group:limits",
      "group:changed",
      "group:klima/vpd & äöü",
    ]) {
      const tab = root.querySelector<HTMLButtonElement>(`[data-nav-tab="${CSS.escape(navId)}"]`);
      expect(tab, `Tab missing for ${navId}`).not.toBeNull();
      tab!.click();
      await settle(card);

      const expectedDomId = navTabDomId(navId);
      const panel = root.getElementById("sh-detail-panel");
      expect(panel?.getAttribute("aria-labelledby")).toBe(expectedDomId);
      expect(root.getElementById(expectedDomId)).toBe(tab);
      assertCleanCardAria(root);

      // Banner hides ONLY when activeNavId === "limits" (never on "group:limits"!)
      if (navId === "limits") {
        expect(root.querySelector("[data-active-limits-banner]")).toBeNull();
      } else {
        expect(root.querySelector("[data-active-limits-banner]")).not.toBeNull();
      }
    }

    // Empty "changed" smart view renders empty-smart-view notice
    root.querySelector<HTMLButtonElement>('[data-nav-tab="changed"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-empty-smart-view="changed"]')).not.toBeNull();
  });

  it("resyncs both scope and mobile category <select> values in updated() when options shrink", async () => {
    const pushCbs: Array<(payload: SettingsCatalogPayload) => void> = [];
    const baseCatalog = makeSettingsCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "box_a",
          name: "Box A",
          groups: [
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust",
              rows: [
                makeSettingsRow({
                  id: "box_a:max_exh",
                  key: "max_exh",
                  group: "exhaust",
                  label: "Max exhaust",
                  is_active_limit: true,
                }),
              ],
            }),
          ],
        }),
        makeSettingsGrowbox({
          entry_id: "box_b",
          name: "Box B",
          groups: [
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust",
              rows: [makeSettingsRow({ id: "box_b:max_exh", key: "max_exh", group: "exhaust" })],
            }),
          ],
        }),
      ],
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: baseCatalog,
        subscribe: {
          subscribeMessage: async (cb) => {
            const fn = cb as (p: SettingsCatalogPayload) => void;
            pushCbs.push(fn);
            fn(baseCatalog);
            return () => {};
          },
        },
      }).hass,
    });
    const root = card.shadowRoot!;

    // Select "limits" on mobile category select, then push payload with 0 active limits so <option value="limits"> vanishes
    const mobileSel = root.querySelector<HTMLSelectElement>("[data-mobile-category-select]")!;
    mobileSel.value = "limits";
    mobileSel.dispatchEvent(new Event("change"));
    await settle(card);
    expect(mobileSel.value).toBe("limits");

    const noLimitsCatalog: SettingsCatalogPayload = {
      ...baseCatalog,
      growboxes: baseCatalog.growboxes.map((b) => ({
        ...b,
        groups: b.groups.map((g) => ({
          ...g,
          rows: g.rows.map((r) => ({ ...r, is_active_limit: false })),
        })),
      })),
    };
    pushCbs[0](noLimitsCatalog);
    await settle(card);
    // updated() snaps mobileSel to fallback "group:exhaust" after <option value="limits"> was removed
    expect(mobileSel.value).toBe("group:exhaust");

    // Select box_b, then push catalog where both growboxes disappear and only global remains (options shrink from 3 -> 1)
    const scopeSel = root.querySelector<HTMLSelectElement>("[data-scope-select]")!;
    scopeSel.value = "box_b";
    scopeSel.dispatchEvent(new Event("change"));
    await settle(card);

    // Push catalog with only box_a + global (box_b removed), while forcing scope fallback to global
    const globalOnlyBoxCatalog: SettingsCatalogPayload = {
      ...noLimitsCatalog,
      growboxes: [],
    };
    pushCbs[0](globalOnlyBoxCatalog);
    await settle(card);
    expect(root.querySelector('[data-tier-section="global"]')).not.toBeNull();

    // Push catalog with found: true, 0 growboxes, and global_group: null -> empty_growbox fallback
    pushCbs[0]({
      ...globalOnlyBoxCatalog,
      global_group: null,
    });
    await settle(card);
    expect(root.querySelector(".kc-empty-state")).not.toBeNull();

    // Growbox with 0 configured groups (only unconfigured modules) renders standalone pane without rail
    pushCbs[0]({
      ...baseCatalog,
      global_group: null,
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "box_empty",
          name: "Empty Box",
          groups: [
            makeSettingsGroup({
              key: "curing",
              title: "Curing",
              configured: false,
              rows: [],
            }),
          ],
        }),
      ],
    });
    await settle(card);
    expect(root.querySelector(".sh-rail")).toBeNull();
    expect(root.querySelector('[data-unconfigured-group="curing"]')).not.toBeNull();

    // Single growbox with global_group: null shows .sh-context-scope (scopeOptions.length < 2)
    pushCbs[0]({
      ...baseCatalog,
      global_group: null,
      growboxes: [baseCatalog.growboxes[0]],
    });
    await settle(card);
    expect(root.querySelector(".sh-context-scope")?.textContent).toContain("Box A");
  });

  it("fail-closed sanitizes view_path, lung_rooms_path, and deep-link clicks", async () => {
    const sharedLr = makeSharedLrGroup();
    const unsafePaths = [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "https://evil.example/steal",
      "//evil.example/open-redirect",
      "/\\evil.example",
      "/kraut-control/space path",
      "/kraut-control/ctrl\u0000byte",
      "/kraut-control/del\u007fchar",
      "/kraut-control/c1\u0085char",
      "relative-without-slash",
      "   ",
    ];

    const pushCbs: Array<(p: SettingsCatalogPayload) => void> = [];
    const firstCatalog = makeSettingsCatalogPayload({
      lung_rooms_path: unsafePaths[0],
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "b1",
          name: "Tent Alpha",
          view_path: unsafePaths[0],
          groups: [makeSettingsGroup({ key: "exhaust", title: "Exhaust" }), sharedLr],
        }),
        makeSettingsGrowbox({
          entry_id: "b2",
          name: "Tent Beta",
          view_path: unsafePaths[0],
          groups: [sharedLr],
        }),
      ],
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: firstCatalog,
        subscribe: {
          subscribeMessage: async (cb) => {
            const fn = cb as (p: SettingsCatalogPayload) => void;
            pushCbs.push(fn);
            fn(firstCatalog);
            return () => {};
          },
        },
      }).hass,
    });

    for (const bad of unsafePaths) {
      const catalog = makeSettingsCatalogPayload({
        lung_rooms_path: bad,
        growboxes: [
          makeSettingsGrowbox({
            entry_id: "b1",
            name: "Tent Alpha",
            view_path: bad,
            groups: [makeSettingsGroup({ key: "exhaust", title: "Exhaust" }), sharedLr],
          }),
          makeSettingsGrowbox({
            entry_id: "b2",
            name: "Tent Beta",
            view_path: bad,
            groups: [sharedLr],
          }),
        ],
      });
      pushCbs[0](catalog);
      await settle(card);
      const scopeSel = card.shadowRoot!.querySelector<HTMLSelectElement>("[data-scope-select]")!;
      scopeSel.value = "b1";
      scopeSel.dispatchEvent(new Event("change"));
      await settle(card);
      expect(card.shadowRoot!.querySelector('[data-open-operational="growbox"]')).toBeNull();

      // Switch to shared lung room scope -> unsafe lung_rooms_path hides button
      scopeSel.value = "lung_room:main_room";
      scopeSel.dispatchEvent(new Event("change"));
      await settle(card);
      expect(card.shadowRoot!.querySelector('[data-open-operational="lung_rooms"]')).toBeNull();
    }

    // Valid root-relative paths render buttons and invoke navigateToLovelacePath
    const safeCatalog = makeSettingsCatalogPayload({
      lung_rooms_path: "  /kraut-control/lung-rooms  ",
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "b1",
          name: "Tent Alpha",
          view_path: "  /kraut-control/tent-alpha  ",
          groups: [
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust",
              rows: [
                makeSettingsRow({
                  id: "b1:hw",
                  key: "hw_fan",
                  group: "exhaust",
                  deep_link: "/config/integrations/integration/kraut_control",
                }),
              ],
            }),
            sharedLr,
          ],
        }),
        makeSettingsGrowbox({
          entry_id: "b2",
          name: "Tent Beta",
          view_path: "/kraut-control/tent-beta",
          groups: [sharedLr],
        }),
      ],
    });
    pushCbs[0](safeCatalog);
    await settle(card);
    const root = card.shadowRoot!;

    // On lung_room:main_room right now -> click Open Lung Rooms
    const lrBtn = root.querySelector<HTMLButtonElement>('[data-open-operational="lung_rooms"]')!;
    expect(lrBtn).not.toBeNull();
    lrBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/lung-rooms");

    // Switch to Tent Alpha -> click Open Tent Alpha
    const scopeSel = root.querySelector<HTMLSelectElement>("[data-scope-select]")!;
    scopeSel.value = "b1";
    scopeSel.dispatchEvent(new Event("change"));
    await settle(card);
    const boxBtn = root.querySelector<HTMLButtonElement>('[data-open-operational="growbox"]')!;
    expect(boxBtn).not.toBeNull();
    boxBtn.click();
    expect(pushedPaths.at(-1)).toBe("/kraut-control/tent-alpha");

    // Modifier clicks and non-primary button on deep links allow native browser action (do not pushState)
    const link = root.querySelector<HTMLAnchorElement>('[data-deep-link="hw_fan"]')!;
    const countBefore = pushedPaths.length;
    const ctrlEv = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      button: 0,
    });
    link.dispatchEvent(ctrlEv);
    expect(ctrlEv.defaultPrevented).toBe(false);
    expect(pushedPaths).toHaveLength(countBefore);

    const midEv = new MouseEvent("click", { bubbles: true, cancelable: true, button: 1 });
    link.dispatchEvent(midEv);
    expect(midEv.defaultPrevented).toBe(false);
    expect(pushedPaths).toHaveLength(countBefore);

    // Direct _handleDeepLinkClick with unsafe URL prevents default and blocks pushState
    const badEv = new MouseEvent("click", { cancelable: true, button: 0 });
    (
      card as unknown as { _handleDeepLinkClick: (ev: MouseEvent, path: string) => void }
    )._handleDeepLinkClick(badEv, "javascript:alert(1)");
    expect(badEv.defaultPrevented).toBe(true);
    expect(pushedPaths).toHaveLength(countBefore);
  });

  it("enforces 1e-6 float tolerance, normalized HH:MM & select equality, strict === true resets, and toast { host: this }", async () => {
    const pushCbs: Array<(p: SettingsCatalogPayload) => void> = [];
    let updateResp: SettingsUpdateResultPayload | null = {
      ok: true,
      entry_id: "e_eq",
      key: "k",
      value: 1,
      reloaded: false,
    };
    let failNextWs = false;
    const hostToasts: string[] = [];

    const makeEqCatalog = (overrides?: {
      floatRaw?: unknown;
      timeRaw?: unknown;
      selectRaw?: unknown;
    }): SettingsCatalogPayload =>
      makeSettingsCatalogPayload({
        global_group: makeSettingsGroup({
          key: "global",
          title: "Global",
          rows: [
            makeSettingsRow({
              id: "global:global_opt",
              key: "global_opt",
              group: "global",
              label: "Global Option",
              entry_id: "",
              can_reset: true,
              option_control: {
                value_type: "bool",
                raw_value: false,
                default_value: true,
                mid_run_risky: false,
                scope: "global",
              },
            }),
          ],
        }),
        growboxes: [
          makeSettingsGrowbox({
            entry_id: "e_eq",
            name: "Eq Tent",
            status_entity_id: "sensor.eq_status",
            groups: [
              makeSettingsGroup({
                key: "light_photoperiod",
                title: "Light & Photoperiod",
                rows: [
                  makeSettingsRow({
                    id: "e_eq:lux_factor",
                    key: "lux_factor",
                    group: "light_photoperiod",
                    label: "Lux factor",
                    value_display: "0.0185",
                    default_display: "",
                    entry_id: "e_eq",
                    can_reset: true,
                    option_control: {
                      value_type: "number",
                      raw_value: (overrides?.floatRaw ?? 0.0185) as number,
                      default_value: 0.0185,
                      min: 0.001,
                      max: 0.1,
                      step: 0.0005,
                      mid_run_risky: true,
                      scope: "growbox",
                    },
                  }),
                  makeSettingsRow({
                    id: "e_eq:quiet_start",
                    key: "quiet_start",
                    group: "light_photoperiod",
                    label: "Quiet start",
                    value_display: "22:00",
                    default_display: "22:00",
                    entry_id: "e_eq",
                    can_reset: true,
                    option_control: {
                      value_type: "time",
                      raw_value: (overrides?.timeRaw ?? "22:00:00") as string,
                      default_value: "22:00",
                      mid_run_risky: true,
                      scope: "growbox",
                    },
                  }),
                  makeSettingsRow({
                    id: "e_eq:snap_count",
                    key: "snap_count",
                    group: "light_photoperiod",
                    label: "Snapshots per day",
                    value_display: "2/day",
                    default_display: "0",
                    entry_id: "e_eq",
                    can_reset: true,
                    option_control: {
                      value_type: "select",
                      raw_value: (overrides && "selectRaw" in overrides
                        ? overrides.selectRaw
                        : 2) as number,
                      default_value: 0,
                      options: [
                        { value: "0", label: "Off" },
                        { value: "2", label: "2/day" },
                        { value: "4", label: "4/day" },
                      ],
                      mid_run_risky: true,
                      scope: "growbox",
                    },
                  }),
                  makeSettingsRow({
                    id: "e_eq:safe_num",
                    key: "safe_num",
                    group: "light_photoperiod",
                    label: "Safe num",
                    value_display: "0",
                    entry_id: "e_eq",
                    option_control: {
                      value_type: "number",
                      raw_value: 0,
                      default_value: 0,
                      min: -5,
                      max: 5,
                      step: 1,
                      mid_run_risky: false,
                      scope: "growbox",
                    },
                  }),
                  makeSettingsRow({
                    id: "e_eq:sw_true",
                    key: "sw_true",
                    group: "light_photoperiod",
                    label: "Switch True Default",
                    can_reset: true,
                    entity_control: {
                      entity_id: "switch.eq_true",
                      domain: "switch",
                      disabled_in_registry: false,
                      default_value: true,
                    },
                  }),
                  makeSettingsRow({
                    id: "e_eq:sw_str_false",
                    key: "sw_str_false",
                    group: "light_photoperiod",
                    label: "Switch String False Default",
                    can_reset: true,
                    entity_control: {
                      entity_id: "switch.eq_str_false",
                      domain: "switch",
                      disabled_in_registry: false,
                      default_value: "false" as unknown as boolean,
                    },
                  }),
                  makeSettingsRow({
                    id: "e_eq:sel_valid",
                    key: "sel_valid",
                    group: "light_photoperiod",
                    label: "Select Entity",
                    can_reset: true,
                    entity_control: {
                      entity_id: "select.eq_mode",
                      domain: "select",
                      disabled_in_registry: false,
                      default_value: 0 as unknown as string,
                      options: [
                        { value: "0", label: "Zero" },
                        { value: "1", label: "One" },
                      ],
                    },
                  }),
                  makeSettingsRow({
                    id: "e_eq:num_ent",
                    key: "num_ent",
                    group: "light_photoperiod",
                    label: "Num Entity",
                    can_reset: true,
                    entity_control: {
                      entity_id: "number.eq_num",
                      domain: "number",
                      min: -5,
                      max: 5,
                      step: 1,
                      disabled_in_registry: false,
                      default_value: "2.5" as unknown as number,
                    },
                  }),
                ],
              }),
            ],
          }),
        ],
      });

    const initialCatalog = makeEqCatalog();
    const mock = createMockHass({
      user: { is_admin: true },
      states: {
        "switch.eq_true": { state: "off" },
        "switch.eq_str_false": { state: "on" },
        "select.eq_mode": { state: "1" },
        "number.eq_num": { state: "1" },
      },
      subscribe: {
        subscribeMessage: async (cb) => {
          const fn = cb as (p: SettingsCatalogPayload) => void;
          pushCbs.push(fn);
          fn(initialCatalog);
          return () => {};
        },
      },
      callWS: (msg) => {
        if (msg.type === "kraut_control/update_setting") {
          if (failNextWs) {
            failNextWs = false;
            throw new Error("ws write error");
          }
          return updateResp;
        }
        return initialCatalog;
      },
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: mock.hass,
    });
    // Listen DIRECTLY on the card host to verify showToast passes { host: this }!
    card.addEventListener("hass-notification", (ev) => {
      hostToasts.push((ev as CustomEvent<{ message: string }>).detail.message);
    });
    const root = card.shadowRoot!;
    const internals = card as unknown as {
      _requestOptionChange: (
        row: SettingsRowItem,
        ctrl: NonNullable<SettingsRowItem["option_control"]>,
        nextValue: number | boolean | string,
        reset?: boolean,
      ) => void;
      _resetEntityRow: (row: SettingsRowItem) => void;
      _commitNumber: (row: SettingsRowItem, value: number) => void;
      _callEntityControl: (
        row: SettingsRowItem,
        domain: string,
        service: string,
        data: Record<string, unknown>,
      ) => Promise<void>;
    };

    const rows = initialCatalog.growboxes[0].groups[0].rows;
    const luxRow = rows[0];
    const timeRow = rows[1];
    const snapRow = rows[2];
    const safeNumRow = rows[3];

    // 1. Float tolerance: opening confirm on 0.019, WS push within 1e-6 keeps confirm open, reverting within 1e-6 closes it!
    internals._requestOptionChange(luxRow, luxRow.option_control!, 0.019, false);
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="lux_factor"]')).not.toBeNull();

    pushCbs[0](makeEqCatalog({ floatRaw: 0.0185004 }));
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="lux_factor"]')).not.toBeNull();

    // Revert within 1e-6 tolerance closes confirm cleanly
    internals._requestOptionChange(luxRow, luxRow.option_control!, 0.018500000000000003, false);
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="lux_factor"]')).toBeNull();

    // No-op when confirm is NOT open (matchesCurrent === true) does not open confirm bar
    internals._requestOptionChange(luxRow, luxRow.option_control!, 0.0185005, false);
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="lux_factor"]')).toBeNull();

    // Reset with empty default_display falls back to formatOptionCandidateDisplay
    internals._requestOptionChange(luxRow, luxRow.option_control!, 0.0185, true);
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="lux_factor"]')?.textContent).toContain("0.0185");
    // Real WS change (> 1e-6) reconciles and closes confirm bar
    pushCbs[0](makeEqCatalog({ floatRaw: 0.025 }));
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="lux_factor"]')).toBeNull();

    // 2. Normalized HH:MM equality: raw_value "22:00:00" vs "22:00" / " 22:00\t"
    pushCbs[0](initialCatalog);
    await settle(card);
    const timeIn = root.querySelector<HTMLInputElement>('[data-option-time="quiet_start"]')!;
    timeIn.value = "23:00";
    timeIn.dispatchEvent(new Event("change"));
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="quiet_start"]')).not.toBeNull();

    // Push " 22:00\t" keeps confirm bar open (equivalent to "22:00:00")
    pushCbs[0](makeEqCatalog({ timeRaw: " 22:00\t" }));
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="quiet_start"]')).not.toBeNull();

    // Reverting input to "22:00" cancels confirm bar cleanly!
    timeIn.value = "22:00";
    timeIn.dispatchEvent(new Event("change"));
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="quiet_start"]')).toBeNull();

    // Push invalid time (trailing newline or non-string) closes open confirm bar
    internals._requestOptionChange(timeRow, timeRow.option_control!, "23:15", false);
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="quiet_start"]')).not.toBeNull();
    pushCbs[0](makeEqCatalog({ timeRaw: "22:00\n" }));
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="quiet_start"]')).toBeNull();

    // 3. Select equality with integer raw_value (2 vs "2") & invalid non-string/number values
    pushCbs[0](initialCatalog);
    await settle(card);
    internals._requestOptionChange(snapRow, snapRow.option_control!, "4", false);
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="snap_count"]')).not.toBeNull();
    // Reverting to "2" matches raw_value: 2 and closes confirm cleanly
    internals._requestOptionChange(snapRow, snapRow.option_control!, "2", false);
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="snap_count"]')).toBeNull();
    // Reopen and push raw_value: null -> _stringifySelectValue returns null -> closes confirm bar
    internals._requestOptionChange(snapRow, snapRow.option_control!, "4", false);
    await settle(card);
    pushCbs[0](makeEqCatalog({ selectRaw: null }));
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="snap_count"]')).toBeNull();

    // 4. Non-confirm option guards: invalid bool/time/number rejected, no-op (-0 vs 0) skipped, global omits entry_id
    const wsBefore = mock.wsCalls.length;
    internals._requestOptionChange(
      initialCatalog.global_group!.rows[0],
      initialCatalog.global_group!.rows[0].option_control!,
      "true" as unknown as boolean,
      false,
    );
    internals._requestOptionChange(timeRow, timeRow.option_control!, "25:99", false);
    internals._requestOptionChange(
      timeRow,
      timeRow.option_control!,
      123 as unknown as string,
      false,
    );
    internals._requestOptionChange(safeNumRow, safeNumRow.option_control!, Number.NaN, false);
    internals._requestOptionChange(
      safeNumRow,
      safeNumRow.option_control!,
      "bad" as unknown as number,
      false,
    );
    internals._requestOptionChange(
      safeNumRow,
      safeNumRow.option_control!,
      "" as unknown as number,
      false,
    );
    internals._requestOptionChange(
      safeNumRow,
      safeNumRow.option_control!,
      "1e500" as unknown as number,
      false,
    );
    internals._requestOptionChange(
      safeNumRow,
      safeNumRow.option_control!,
      "-0" as unknown as number,
      false,
    );
    internals._requestOptionChange(
      safeNumRow,
      safeNumRow.option_control!,
      true as unknown as number,
      false,
    );
    internals._requestOptionChange(safeNumRow, safeNumRow.option_control!, -0, false);
    await settle(card);
    expect(mock.wsCalls).toHaveLength(wsBefore);

    // Growbox-scoped option row with empty entry_id falls back to "" and omits entry_id in WS payload
    const noEntryRow = makeSettingsRow({
      id: "no_entry:safe_num",
      key: "safe_num",
      entry_id: "",
      option_control: {
        value_type: "number",
        raw_value: 1,
        default_value: 1,
        min: 0,
        max: 10,
        step: 1,
        mid_run_risky: false,
        scope: "growbox",
      },
    });
    internals._requestOptionChange(noEntryRow, noEntryRow.option_control!, 4, false);
    await settle(card);
    expect(mock.wsCalls.at(-1)).toEqual({
      type: "kraut_control/update_setting",
      key: "safe_num",
      reset: false,
      value: 4,
    });

    // Non-strict reloaded ("true") does NOT trigger reload toast, and null WS response still fires normal toast on host
    updateResp = {
      ok: true,
      entry_id: "global",
      key: "global_opt",
      value: true,
      reloaded: "true" as unknown as boolean,
    };
    internals._requestOptionChange(
      initialCatalog.global_group!.rows[0],
      initialCatalog.global_group!.rows[0].option_control!,
      true,
      false,
    );
    await settle(card);
    expect(mock.wsCalls.at(-1)).toEqual({
      type: "kraut_control/update_setting",
      key: "global_opt",
      reset: false,
      value: true,
    });
    expect(hostToasts.at(-1)).toContain("Updated Global Option");
    expect(hostToasts.at(-1)).not.toContain("reloading");

    // Null WS response + WS error path
    updateResp = null;
    internals._requestOptionChange(
      safeNumRow,
      safeNumRow.option_control!,
      "2" as unknown as number,
      false,
    );
    await settle(card);
    expect(hostToasts.at(-1)).toContain("Updated Safe num");

    failNextWs = true;
    internals._requestOptionChange(safeNumRow, safeNumRow.option_control!, 3, false);
    await settle(card);
    expect(root.querySelector(".kc-alert.is-error")?.textContent).toContain("ws write error");

    // 5. Strict _resetEntityRow & _commitNumber
    const swTrueRow = rows[4];
    const swStrFalseRow = rows[5];
    const selValidRow = rows[6];
    const numEntRow = rows[7];

    internals._resetEntityRow(swTrueRow);
    await settle(card);
    expect(mock.serviceCalls.at(-1)).toMatchObject({ domain: "switch", service: "turn_on" });
    expect(hostToasts.at(-1)).toContain("Reset");

    // String "false" MUST call turn_off (strict === true!)
    internals._resetEntityRow(swStrFalseRow);
    await settle(card);
    expect(mock.serviceCalls.at(-1)).toMatchObject({ domain: "switch", service: "turn_off" });

    // Select reset with numeric 0 matches option "0"
    internals._resetEntityRow(selValidRow);
    await settle(card);
    expect(mock.serviceCalls.at(-1)).toMatchObject({
      domain: "select",
      service: "select_option",
      serviceData: { entity_id: "select.eq_mode", option: "0" },
    });

    // Number reset parses decimal string "2.5" and fires host toast
    internals._resetEntityRow(numEntRow);
    await settle(card);
    expect(mock.serviceCalls.at(-1)).toMatchObject({
      domain: "number",
      service: "set_value",
      serviceData: { entity_id: "number.eq_num", value: 2.5 },
    });

    // _commitNumber ignores NaN and canonicalizes -0 -> 0
    const svcCountBefore = mock.serviceCalls.length;
    internals._commitNumber(numEntRow, Number.NaN);
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(svcCountBefore);
    internals._commitNumber(numEntRow, -0);
    await settle(card);
    expect(Object.is(mock.serviceCalls.at(-1)?.serviceData?.value, 0)).toBe(true);

    // Invalid _resetEntityRow defaults (missing, out-of-list select, empty select, boolean/blank/NaN number, unknown domain, disabled entity) are ignored
    const svcBeforeInvalid = mock.serviceCalls.length;
    internals._resetEntityRow(makeSettingsRow({ entity_control: undefined }));
    internals._resetEntityRow(
      makeSettingsRow({
        entity_control: {
          entity_id: "number.x",
          domain: "number",
          disabled_in_registry: false,
          default_value: null,
        },
      }),
    );
    internals._resetEntityRow(
      makeSettingsRow({
        entity_control: {
          entity_id: "select.x",
          domain: "select",
          disabled_in_registry: false,
          default_value: "",
          options: [{ value: "a", label: "A" }],
        },
      }),
    );
    internals._resetEntityRow(
      makeSettingsRow({
        entity_control: {
          entity_id: "select.x",
          domain: "select",
          disabled_in_registry: false,
          default_value: "not_in_list",
          options: [{ value: "a", label: "A" }],
        },
      }),
    );
    internals._resetEntityRow(
      makeSettingsRow({
        entity_control: {
          entity_id: "sensor.x",
          domain: "sensor" as unknown as "number",
          disabled_in_registry: false,
          default_value: 1,
        },
      }),
    );
    for (const badNum of ["", "   ", false, true, "abc", Number.NaN, Number.POSITIVE_INFINITY]) {
      internals._resetEntityRow(
        makeSettingsRow({
          entity_control: {
            entity_id: "number.x",
            domain: "number",
            disabled_in_registry: false,
            default_value: badNum as unknown as number,
          },
        }),
      );
    }
    await internals._callEntityControl(
      makeSettingsRow({
        entity_control: { entity_id: "number.x", domain: "number", disabled_in_registry: true },
      }),
      "number",
      "set_value",
      { value: 1 },
    );
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(svcBeforeInvalid);

    // Reconcile closes confirm bar when row disappears from pushed catalog
    internals._requestOptionChange(luxRow, luxRow.option_control!, 0.02, false);
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="lux_factor"]')).not.toBeNull();
    pushCbs[0]({ ...initialCatalog, found: false, growboxes: [] });
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="lux_factor"]')).toBeNull();
  });

  it("uses Object.hasOwn in _computeWatchKey for prototype safety across states, attributes, shift attrs, and global rows", async () => {
    const inheritedShift = Object.create({
      current_time: "06:00",
      target_time: "09:00",
      completed_steps: 2,
      max_minutes_per_day: 30,
      total_steps: 6,
    }) as Record<string, unknown>;
    inheritedShift.current_time = "07:00";
    inheritedShift.target_time = null;

    const catalog = makeSettingsCatalogPayload({
      global_group: makeSettingsGroup({
        key: "global",
        title: "Global",
        rows: [
          makeSettingsRow({
            id: "global:g_ent",
            key: "g_ent",
            group: "global",
            entity_control: {
              entity_id: "switch.global_ctrl",
              domain: "switch",
              disabled_in_registry: false,
            },
          }),
        ],
      }),
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "proto_box",
          name: "Proto Box",
          status_entity_id: "constructor",
          groups: [
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust",
              rows: [
                makeSettingsRow({
                  id: "proto_box:r1",
                  key: "r1",
                  group: "exhaust",
                  entity_control: {
                    entity_id: "toString",
                    domain: "switch",
                    disabled_in_registry: false,
                  },
                }),
              ],
            }),
          ],
        }),
        makeSettingsGrowbox({
          entry_id: "shift_box",
          name: "Shift Box",
          status_entity_id: "sensor.shift_box_status",
          groups: [],
        }),
      ],
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: catalog,
        states: {
          "switch.global_ctrl": { state: "on" },
          "sensor.shift_box_status": {
            state: "optimal",
            attributes: { lights_on_shift: inheritedShift },
          },
        },
      }).hass,
    });

    const computeWatchKey = () =>
      (card as unknown as { _computeWatchKey: () => string })._computeWatchKey();
    const key1 = computeWatchKey();
    // Prototype properties on hass.states ("constructor"/"toString") and inherited shift keys must NOT leak!
    expect(key1).toBe(
      "switch.global_ctrl=on|constructor=:|toString=|sensor.shift_box_status=optimal:07:00::::",
    );

    // Non-object attributes (null / primitive) and missing states handle safely
    card.hass = {
      ...card.hass!,
      states: {
        "sensor.shift_box_status": {
          state: "optimal",
          attributes: { lights_on_shift: "not-an-object" },
        },
      },
    };
    expect(computeWatchKey()).toBe(
      "switch.global_ctrl=|constructor=:|toString=|sensor.shift_box_status=optimal:",
    );
  });

  it("cleans up on hass = null, disconnect, reconnect, and prevents stale async races from corrupting busy flags", async () => {
    const entityResolvers: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];
    const optionResolvers: Array<{
      resolve: (v: SettingsUpdateResultPayload) => void;
      reject: (e: Error) => void;
    }> = [];
    const shiftResolvers: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];
    const hostToasts: string[] = [];

    const catalog = makeSettingsCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "race_box",
          name: "Race Tent",
          status_entity_id: "sensor.race_status",
          active_lights_on_shift: {
            start_time: "06:00",
            current_time: "06:30",
            target_time: "08:00",
            max_minutes_per_day: 30,
            direction: "later",
            completed_steps: 1,
            total_steps: 4,
          },
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Light & Photoperiod",
              rows: [
                makeSettingsRow({
                  id: "race_box:lights_on_time",
                  key: "lights_on_time",
                  group: "light_photoperiod",
                  label: "Lights-on time",
                  value_display: "06:30",
                  entry_id: "race_box",
                }),
                makeSettingsRow({
                  id: "race_box:sw_race",
                  key: "sw_race",
                  group: "light_photoperiod",
                  label: "Race switch",
                  entry_id: "race_box",
                  entity_control: {
                    entity_id: "switch.race_sw",
                    domain: "switch",
                    disabled_in_registry: false,
                  },
                }),
                makeSettingsRow({
                  id: "race_box:opt_race",
                  key: "opt_race",
                  group: "light_photoperiod",
                  label: "Race option",
                  entry_id: "race_box",
                  option_control: {
                    value_type: "bool",
                    raw_value: false,
                    default_value: false,
                    mid_run_risky: false,
                    scope: "growbox",
                  },
                }),
              ],
            }),
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust",
              rows: [
                makeSettingsRow({
                  id: "race_box:exh_opt",
                  key: "exh_opt",
                  group: "exhaust",
                  label: "Exhaust opt",
                  entry_id: "race_box",
                }),
              ],
            }),
          ],
        }),
      ],
    });

    const mock = createMockHass({
      user: { is_admin: true },
      states: { "switch.race_sw": { state: "off" } },
      payload: catalog,
      callService: (domain, service) => {
        if (domain === "kraut_control" && service === "shift_lights_on_time") {
          return new Promise<void>((resolve, reject) => {
            shiftResolvers.push({ resolve, reject });
          });
        }
        return new Promise<void>((resolve, reject) => {
          entityResolvers.push({ resolve, reject });
        });
      },
      callWS: (msg) => {
        if (msg.type === "kraut_control/update_setting") {
          return new Promise<SettingsUpdateResultPayload>((resolve, reject) => {
            optionResolvers.push({ resolve, reject });
          });
        }
        return catalog;
      },
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: mock.hass,
    });
    card.addEventListener("hass-notification", (ev) => {
      hostToasts.push((ev as CustomEvent<{ message: string }>).detail.message);
    });
    const root = card.shadowRoot!;

    // 1. Start entity control + option update, disconnect & reconnect, start second pair -> stale first promises MUST NOT clear second busy flags or toast!
    root.querySelector<HTMLButtonElement>('[data-inline-switch="switch.race_sw"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-option-switch="opt_race"]')!.click();
    await card.updateComplete;
    expect(
      root.querySelector<HTMLButtonElement>('[data-inline-switch="switch.race_sw"]')!.disabled,
    ).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-option-switch="opt_race"]')!.disabled).toBe(
      true,
    );

    // Calling _requestOptionChange while row is busy is ignored
    (
      card as unknown as {
        _requestOptionChange: (
          r: SettingsRowItem,
          c: NonNullable<SettingsRowItem["option_control"]>,
          v: boolean,
        ) => void;
      }
    )._requestOptionChange(
      catalog.growboxes[0].groups[0].rows[2],
      catalog.growboxes[0].groups[0].rows[2].option_control!,
      true,
    );
    expect(optionResolvers).toHaveLength(1);

    // Disconnect clears busy flags & bumps _actionGen
    card.remove();
    document.body.appendChild(card);
    await settle(card);
    expect(
      root.querySelector<HTMLButtonElement>('[data-inline-switch="switch.race_sw"]')!.disabled,
    ).toBe(false);
    expect(root.querySelector<HTMLButtonElement>('[data-option-switch="opt_race"]')!.disabled).toBe(
      false,
    );

    // Start second pair of writes
    root.querySelector<HTMLButtonElement>('[data-inline-switch="switch.race_sw"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-option-switch="opt_race"]')!.click();
    await card.updateComplete;
    expect(entityResolvers).toHaveLength(2);
    expect(optionResolvers).toHaveLength(2);

    // Stale #1 settles (resolve + reject) -> MUST NOT toast, error, or clear #2's busy state!
    entityResolvers[0].resolve();
    optionResolvers[0].reject(new Error("stale option fail"));
    await settle(card);
    expect(hostToasts).toHaveLength(0);
    expect(root.querySelector(".kc-alert.is-error")).toBeNull();
    expect(
      root.querySelector<HTMLButtonElement>('[data-inline-switch="switch.race_sw"]')!.disabled,
    ).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-option-switch="opt_race"]')!.disabled).toBe(
      true,
    );

    // Stale option resolve & entity reject also ignored when hass becomes null
    const settingsEl: KrautControlSettingsCard = card;
    settingsEl.hass = null;
    await settle(card);
    expect(settingsEl.hass).toBeUndefined();
    // Repeated hass = null when already null is safe
    settingsEl.hass = undefined;
    await settle(card);
    entityResolvers[1].reject(new Error("after hass null"));
    optionResolvers[1].resolve({
      ok: true,
      entry_id: "race_box",
      key: "opt_race",
      value: true,
      reloaded: false,
    });
    await settle(card);
    expect(hostToasts).toHaveLength(0);
    expect(root.querySelector(".kc-alert.is-error")).toBeNull();

    // 2. Restore hass -> test shift race across nav tab switch (bumping _shiftActionGen)
    card.hass = mock.hass;
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    const timeIn = root.querySelector<HTMLInputElement>('[data-shift-target-time="true"]')!;
    timeIn.value = "09:00";
    timeIn.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-confirm-yes="true"]')!.click();
    await card.updateComplete;
    expect(shiftResolvers).toHaveLength(1);

    // Switch nav tab -> resets shift state & bumps _shiftActionGen, then return and start another shift
    root.querySelector<HTMLButtonElement>('[data-nav-tab="group:exhaust"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-nav-tab="group:light_photoperiod"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-cancel-confirm-yes="true"]')!.click();
    await card.updateComplete;
    expect(shiftResolvers).toHaveLength(2);

    // Stale shift #1 rejects -> MUST NOT set error or clear shift #2's busy state!
    shiftResolvers[0].reject(new Error("stale shift err"));
    await settle(card);
    expect(root.querySelector(".kc-alert.is-error")).toBeNull();
    expect(
      root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.disabled,
    ).toBe(true);

    // Shift #2 resolves cleanly -> fires host toast & refreshes non-subscribed widget!
    const wsBeforeRefresh = mock.wsCalls.length;
    shiftResolvers[1].resolve();
    await settle(card);
    expect(hostToasts.at(-1)).toContain("canceled");
    expect(mock.wsCalls.length).toBeGreaterThan(wsBeforeRefresh);

    // Also test stale schedule resolve + stale cancel reject when disconnected
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    const timeIn2 = root.querySelector<HTMLInputElement>('[data-shift-target-time="true"]')!;
    timeIn2.value = "09:30";
    timeIn2.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-confirm-yes="true"]')!.click();
    await card.updateComplete;
    card.remove();
    shiftResolvers[2].resolve();
    await settle(card);
    expect(hostToasts).toHaveLength(1);

    // Reattach & test non-subscribed schedule success refresh + portability onAfterImportApplied refresh
    document.body.appendChild(card);
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    const timeIn3 = root.querySelector<HTMLInputElement>('[data-shift-target-time="true"]')!;
    timeIn3.value = "09:45";
    timeIn3.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-confirm-yes="true"]')!.click();
    await card.updateComplete;
    shiftResolvers[3].resolve();
    await settle(card);
    expect(hostToasts.at(-1)).toContain("09:45");

    // Stale cancel resolve + reject after disconnect
    root.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-cancel-confirm-yes="true"]')!.click();
    await card.updateComplete;
    card.remove();
    shiftResolvers[4].resolve();
    await settle(card);

    document.body.appendChild(card);
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-cancel-confirm-yes="true"]')!.click();
    await card.updateComplete;
    card.remove();
    shiftResolvers[5].reject(new Error("stale cancel reject"));
    await settle(card);
    expect(root.querySelector(".kc-alert.is-error")).toBeNull();

    // Non-admin reconnect MUST NOT consume pending settings handoff!
    document.body.appendChild(card);
    card.hass = { ...mock.hass, user: { is_admin: false } };
    await settle(card);
    card.remove();
    requestSettingsHandoff({ scopeId: "race_box", groupKey: "exhaust" });
    document.body.appendChild(card);
    await settle(card);
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "race_box", groupKey: "exhaust" });

    // Admin reconnect DOES consume pending settings handoff!
    card.hass = mock.hass;
    await settle(card);
    card.remove();
    requestSettingsHandoff({ scopeId: "race_box", groupKey: "exhaust" });
    document.body.appendChild(card);
    await settle(card);
    expect(consumeSettingsHandoff()).toBeNull();
    expect(root.querySelector('[data-group-key="exhaust"]')).not.toBeNull();

    // Direct calls while detached are guarded no-ops
    card.remove();
    const internals = card as unknown as {
      _applyOptionUpdate: (p: {
        rowId: string;
        entryId: string;
        key: string;
        label: string;
        value: boolean;
        reset: boolean;
      }) => Promise<void>;
      _lightsOnShift: {
        executeShift: (
          box: SettingsCatalogPayload["growboxes"][number],
          targetTime: string,
          stepMinutes: number,
          currentTime: string,
        ) => Promise<void>;
        cancelShift: (box: SettingsCatalogPayload["growboxes"][number]) => Promise<void>;
      };
    };
    const beforeDetachedWs = mock.wsCalls.length;
    await internals._applyOptionUpdate({
      rowId: "race_box:opt_race",
      entryId: "race_box",
      key: "opt_race",
      label: "Race option",
      value: true,
      reset: false,
    });
    await internals._lightsOnShift.executeShift(catalog.growboxes[0], "09:00", 30, "06:30");
    await internals._lightsOnShift.cancelShift(catalog.growboxes[0]);
    expect(mock.wsCalls).toHaveLength(beforeDetachedWs);
  });

  it("handles shift UI callbacks, busy guards, Escape modifiers/IME, reconciliation, and fallback selectors", async () => {
    const pushCbs: Array<(p: SettingsCatalogPayload) => void> = [];
    const makeShiftCatalog = (opts?: {
      found?: boolean;
      entryId?: string;
      statusEntityId?: string | null;
      hasActiveShift?: boolean;
    }): SettingsCatalogPayload =>
      makeSettingsCatalogPayload({
        found: opts?.found ?? true,
        growboxes: [
          makeSettingsGrowbox({
            entry_id: opts?.entryId ?? "s_box",
            name: "Shift Box",
            status_entity_id:
              opts?.statusEntityId === null
                ? undefined
                : (opts?.statusEntityId ?? "sensor.s_status"),
            active_lights_on_shift:
              opts?.hasActiveShift === false
                ? null
                : {
                    start_time: "06:00",
                    current_time: "06:30",
                    target_time: "08:00",
                    max_minutes_per_day: 30,
                    direction: "later",
                    completed_steps: 1,
                    total_steps: 4,
                  },
            groups: [
              makeSettingsGroup({
                key: "light_photoperiod",
                title: "Light & Photoperiod",
                rows: [
                  makeSettingsRow({
                    id: "s_box:lights_on_time",
                    key: "lights_on_time",
                    group: "light_photoperiod",
                    label: "Lights-on time",
                    value_display: "06:30",
                    entry_id: opts?.entryId ?? "s_box",
                  }),
                ],
              }),
            ],
          }),
        ],
      });

    const initial = makeShiftCatalog();
    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: initial,
        subscribe: {
          subscribeMessage: async (cb) => {
            const fn = cb as (p: SettingsCatalogPayload) => void;
            pushCbs.push(fn);
            fn(initial);
            return () => {};
          },
        },
      }).hass,
    });
    const root = card.shadowRoot!;
    const haCard = root.querySelector("ha-card")!;

    // Open shift panel -> change target & step while schedule confirm is open -> editing closes confirm bar
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    const timeIn = root.querySelector<HTMLInputElement>('[data-shift-target-time="true"]')!;
    const stepIn = root.querySelector<HTMLInputElement>('[data-shift-step-minutes="true"]')!;
    timeIn.value = "09:00";
    timeIn.dispatchEvent(new Event("input"));
    await settle(card);

    root.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-shift-confirm-bar="true"]')).not.toBeNull();
    // Clicking Cancel button exercises onCancelConfirm
    root.querySelector<HTMLButtonElement>('[data-shift-confirm-cancel="true"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-shift-confirm-bar="true"]')).toBeNull();

    // Open schedule confirm -> edit targetTime -> closes schedule confirm
    root.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!.click();
    await settle(card);
    timeIn.value = "09:15";
    timeIn.dispatchEvent(new Event("input"));
    await settle(card);
    expect(root.querySelector('[data-shift-confirm-bar="true"]')).toBeNull();

    // Open schedule confirm -> edit stepMinutes -> closes schedule confirm
    root.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!.click();
    await settle(card);
    stepIn.value = "20";
    stepIn.dispatchEvent(new Event("input"));
    await settle(card);
    expect(root.querySelector('[data-shift-confirm-bar="true"]')).toBeNull();

    // Open schedule confirm -> click toggle button to close panel AND schedule confirm
    root.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();
    expect(root.querySelector('[data-shift-confirm-bar="true"]')).toBeNull();

    // Reopen panel -> toggle close without schedule confirm open
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();

    // Cancel active shift confirm -> click Cancel button exercises onDismissCancelConfirm
    root.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-shift-cancel-confirm-bar="true"]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-shift-cancel-confirm-cancel="true"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-shift-cancel-confirm-bar="true"]')).toBeNull();

    // Escape handling on ha-card: ignores IME composing, modifier keys, defaultPrevented; dismisses on plain Escape
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    const composingEv = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    haCard.dispatchEvent(composingEv);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).not.toBeNull();

    const metaEv = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
      metaKey: true,
    });
    haCard.dispatchEvent(metaEv);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).not.toBeNull();

    // Plain Escape closes shift panel
    const plainEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    haCard.dispatchEvent(plainEsc);
    await settle(card);
    expect(plainEsc.defaultPrevented).toBe(true);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();

    // Escape on ha-card while shiftConfirm is open dismisses shiftConfirm cleanly
    root.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!.click();
    await settle(card);
    haCard.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await settle(card);
    expect(root.querySelector('[data-shift-cancel-confirm-bar="true"]')).toBeNull();

    // Reconcile shiftConfirm: keeps cancel confirm open while active shift exists, closes when active shift disappears
    root.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!.click();
    await settle(card);
    pushCbs[0](makeShiftCatalog({ hasActiveShift: true }));
    await settle(card);
    expect(root.querySelector('[data-shift-cancel-confirm-bar="true"]')).not.toBeNull();
    pushCbs[0](makeShiftCatalog({ hasActiveShift: false }));
    await settle(card);
    expect(root.querySelector('[data-shift-cancel-confirm-bar="true"]')).toBeNull();

    // Reconcile shiftConfirm when schedule confirm is open -> stays open while box has status_entity_id, closes when status_entity_id disappears or found: false
    pushCbs[0](makeShiftCatalog({ hasActiveShift: true }));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    const tIn = root.querySelector<HTMLInputElement>('[data-shift-target-time="true"]')!;
    tIn.value = "09:00";
    tIn.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-shift-schedule-btn="true"]')!.click();
    await settle(card);
    pushCbs[0](makeShiftCatalog({ hasActiveShift: true }));
    await settle(card);
    expect(root.querySelector('[data-shift-confirm-bar="true"]')).not.toBeNull();

    // Removing status_entity_id closes both _shiftOpen and _shiftConfirm!
    pushCbs[0](makeShiftCatalog({ statusEntityId: null }));
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();
    expect(root.querySelector('[data-shift-confirm-bar="true"]')).toBeNull();

    // Reconcile cancel confirm when status_entity_id removed or found: false
    pushCbs[0](makeShiftCatalog({ hasActiveShift: true }));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!.click();
    await settle(card);
    pushCbs[0](makeShiftCatalog({ statusEntityId: null }));
    await settle(card);
    expect(root.querySelector('[data-shift-cancel-confirm-bar="true"]')).toBeNull();

    pushCbs[0](makeShiftCatalog({ hasActiveShift: true }));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!.click();
    await settle(card);
    pushCbs[0](makeShiftCatalog({ found: false }));
    await settle(card);
    expect(root.querySelector('[data-shift-cancel-confirm-bar="true"]')).toBeNull();

    // Open panel then push found: false closes _shiftOpen
    pushCbs[0](makeShiftCatalog({ hasActiveShift: true }));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
    await settle(card);
    pushCbs[0](makeShiftCatalog({ found: false }));
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();

    // Busy guards on _buildLightsOnShiftContext callbacks + empty entry_id selector fallback + getLightsOnShift unknown entryId
    pushCbs[0](makeShiftCatalog({ hasActiveShift: true }));
    await settle(card);
    const internals = card as unknown as {
      _lightsOnShift: {
        busy: boolean;
        buildContext: (
          b: SettingsCatalogPayload["growboxes"][number] | null,
        ) => NonNullable<ReturnType<typeof Object>> | null;
        shiftToggleSelector: (id: string | null) => string;
      };
      _rowRenderContext: (
        d: SettingsCatalogPayload,
        b: SettingsCatalogPayload["growboxes"][number] | null,
      ) => { getLightsOnShift?: (id: string) => unknown };
    };
    expect(internals._lightsOnShift.shiftToggleSelector(null)).toBe(
      '[data-settings-shift-toggle="true"]',
    );
    expect(
      internals._rowRenderContext(initial, null).getLightsOnShift?.("unknown_entry"),
    ).toBeNull();

    internals._lightsOnShift.busy = true;
    const shiftCtx = internals._lightsOnShift.buildContext(initial.growboxes[0]) as {
      onToggleOpen: (t: string, s: number) => void;
      onTargetTimeChange: (v: string) => void;
      onStepMinutesChange: (v: string) => void;
      onRequestConfirm: () => void;
      onRequestCancelActiveShift: () => void;
    };
    shiftCtx.onToggleOpen("09:00", 30);
    shiftCtx.onTargetTimeChange("10:00");
    shiftCtx.onStepMinutesChange("15");
    shiftCtx.onRequestConfirm();
    shiftCtx.onRequestCancelActiveShift();
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();
    expect(root.querySelector('[data-shift-cancel-confirm-bar="true"]')).toBeNull();
    internals._lightsOnShift.busy = false;
  });

  it("covers all handoff paths, _findRowLocation fallbacks, _handleJumpToLimit, highlight timer, details expansion, and disabled-skipping focus", async () => {
    const sharedLr = makeSharedLrGroup();
    const buildMultiCatalog = (opts?: {
      includeSharedLr?: boolean;
      dedicatedBoxB?: boolean;
    }): SettingsCatalogPayload =>
      makeSettingsCatalogPayload({
        lung_rooms_path: "/kraut-control/lung-rooms",
        global_group: makeSettingsGroup({
          key: "global",
          title: "Global",
          rows: [
            makeSettingsRow({
              id: "global:g_row",
              key: "g_row",
              group: "global",
              label: "Global Row",
              is_active_limit: true,
            }),
          ],
        }),
        growboxes: [
          makeSettingsGrowbox({
            entry_id: "box_1",
            name: "Alpha Box",
            groups: [
              makeSettingsGroup({
                key: "exhaust",
                title: "Exhaust",
                rows: [
                  makeSettingsRow({
                    id: "box_1:min_at_floor",
                    key: "min_at_floor",
                    group: "exhaust",
                    label: "Floor number",
                    is_active_limit: true,
                    inactive_group: "manual_targets",
                    entity_control: {
                      entity_id: "number.floor_num",
                      domain: "number",
                      min: 10,
                      max: 100,
                      step: 5,
                      disabled_in_registry: false,
                    },
                  }),
                ],
              }),
              makeSettingsGroup({
                key: "curing",
                title: "Unconfigured Curing",
                configured: false,
                rows: [
                  // Synthetic row in unconfigured group must be skipped by _findRowLocation
                  makeSettingsRow({ id: "box_1:ghost", key: "ghost_row", group: "curing" }),
                ],
              }),
              ...(opts?.includeSharedLr !== false ? [sharedLr] : []),
            ],
          }),
          makeSettingsGrowbox({
            entry_id: "box_2",
            name: "Beta Box",
            groups: [
              makeSettingsGroup({
                key: "circulation",
                title: "Circulation",
                rows: [
                  makeSettingsRow({
                    id: "box_2:circ_row",
                    key: "circ_row",
                    group: "circulation",
                    label: "Circ Row",
                  }),
                  makeSettingsRow({
                    id: "box_2:circ_expert",
                    key: "circ_expert",
                    group: "circulation",
                    label: "Circ Expert",
                    is_expert: true,
                  }),
                ],
              }),
              ...(opts?.includeSharedLr !== false
                ? [sharedLr]
                : opts?.dedicatedBoxB
                  ? [
                      makeSettingsGroup({
                        key: "lung_room",
                        title: "Dedicated LR",
                        room_key: "solo",
                        shared_tents: ["Beta Box"],
                        rows: [
                          makeSettingsRow({ id: "box_2:lr_r", key: "lr_r", group: "lung_room" }),
                        ],
                      }),
                    ]
                  : []),
            ],
          }),
          makeSettingsGrowbox({
            entry_id: "box_3",
            name: "Gamma Box",
            groups: [
              makeSettingsGroup({
                key: "exhaust",
                title: "Exhaust",
                rows: [makeSettingsRow({ id: "box_3:g3", key: "g3", group: "exhaust" })],
              }),
            ],
          }),
        ],
      });

    const catalog = buildMultiCatalog();

    // 1. Handoff with preferredScopeId="global" finds global row and clears _selectedNav
    requestSettingsHandoff({ scopeId: "global", rowKey: "g_row" });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        states: { "number.floor_num": { state: "10" } },
        payload: catalog,
      }).hass,
    });
    expect(card.shadowRoot!.querySelector('[data-tier-section="global"]')).not.toBeNull();
    expect(
      card
        .shadowRoot!.querySelector('[data-row-key="g_row"]')
        ?.classList.contains("is-highlighted"),
    ).toBe(true);

    // 2. Handoff with preferredScopeId=sharedLungRoom finds shared LR row; also preferredScopeId=box_1 finds shared LR row via checkGrowbox
    const apply = (p: SettingsCatalogPayload) =>
      (
        card as unknown as { _applyHandoffOrRestoreState: (p: SettingsCatalogPayload) => void }
      )._applyHandoffOrRestoreState(p);

    requestSettingsHandoff({ scopeId: "lung_room:main_room", rowKey: "lung_room_max_temp" });
    apply(catalog);
    await settle(card);
    expect(
      card.shadowRoot!.querySelector('[data-tier-section="lung_room:main_room"]'),
    ).not.toBeNull();

    // Clicking active-limit chip inside shared Lung Room sets _selectedNav = null and jumps smoothly
    card
      .shadowRoot!.querySelector<HTMLButtonElement>('[data-jump-limit="lung_room_max_temp"]')!
      .click();
    await settle(card);
    expect(
      card.shadowRoot!.querySelector('[data-tier-section="lung_room:main_room"]'),
    ).not.toBeNull();

    // Clicking global active-limit chip from global scope sets _selectedNav = null
    const scopeSel = card.shadowRoot!.querySelector<HTMLSelectElement>("[data-scope-select]")!;
    scopeSel.value = "global";
    scopeSel.dispatchEvent(new Event("change"));
    await settle(card);
    card.shadowRoot!.querySelector<HTMLButtonElement>('[data-jump-limit="g_row"]')!.click();
    await settle(card);
    expect(card.shadowRoot!.querySelector('[data-tier-section="global"]')).not.toBeNull();

    // Handoff from preferredScopeId="box_1" to shared LR row via checkGrowbox
    requestSettingsHandoff({ scopeId: "box_1", rowKey: "lung_room_max_temp" });
    apply(catalog);
    await settle(card);
    expect(
      card.shadowRoot!.querySelector('[data-tier-section="lung_room:main_room"]'),
    ).not.toBeNull();

    // Handoff with preferredScopeId="global" missing in global -> falls through to growboxes; preferredScopeId=sharedLr missing -> falls through; missing row with global_group=null
    requestSettingsHandoff({ scopeId: "global", rowKey: "circ_row" });
    apply(catalog);
    await settle(card);
    expect(card.shadowRoot!.querySelector('[data-tier-section="box_2"]')).not.toBeNull();

    requestSettingsHandoff({ scopeId: "lung_room:main_room", rowKey: "circ_expert" });
    apply(catalog);
    await settle(card);
    expect(card.shadowRoot!.querySelector('[data-tier-section="box_2"]')).not.toBeNull();
    expect(card.shadowRoot!.querySelector('[data-row-key="circ_expert"]')).not.toBeNull();

    requestSettingsHandoff({ scopeId: "invalid_scope", groupKey: "exhaust" });
    apply(catalog);
    await settle(card);

    // Same-scope scope-only handoff preserves nav cleanly
    requestSettingsHandoff({ scopeId: "box_2" });
    apply(catalog);
    await settle(card);
    expect(card.shadowRoot!.querySelector('[data-tier-section="box_2"]')).not.toBeNull();

    // Missing row on catalog without global_group returns null cleanly
    requestSettingsHandoff({ rowKey: "completely_missing" });
    apply({ ...catalog, global_group: null });
    await settle(card);

    // Fresh card: rowKey handoff without scopeId (preferredScopeId === null) and lung_room handoff without scopeId (falls back to growboxes[0] sharedLr!)
    window.sessionStorage.clear();
    requestSettingsHandoff({ rowKey: "circ_row" });
    const cardNoPref = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    expect(cardNoPref.shadowRoot!.querySelector('[data-tier-section="box_2"]')).not.toBeNull();

    window.sessionStorage.clear();
    requestSettingsHandoff({ groupKey: "lung_room" });
    const cardDefaultLr = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    expect(
      cardDefaultLr.shadowRoot!.querySelector('[data-tier-section="lung_room:main_room"]'),
    ).not.toBeNull();

    // Handoff with preferredScopeId="box_1" searching for row in box_2 (fallback loop) & row in global (fallback global) & missing/unconfigured row (returns null)
    requestSettingsHandoff({ scopeId: "box_1", rowKey: "circ_row" });
    apply(catalog);
    await settle(card);
    expect(card.shadowRoot!.querySelector('[data-tier-section="box_2"]')).not.toBeNull();

    requestSettingsHandoff({ scopeId: "box_1", rowKey: "g_row" });
    apply(catalog);
    await settle(card);
    expect(card.shadowRoot!.querySelector('[data-tier-section="global"]')).not.toBeNull();

    requestSettingsHandoff({ scopeId: "box_1", rowKey: "ghost_row" });
    apply(catalog);
    await settle(card);
    // Ghost row in unconfigured group is not found -> not highlighted
    expect(card.shadowRoot!.querySelector(".is-highlighted")).toBeNull();

    // 3. groupKey: "group:lung_room" when target box (box_3) has NO lung room falls back to sharedLungRooms[0]
    requestSettingsHandoff({ scopeId: "box_3", groupKey: "group:lung_room" });
    apply(catalog);
    await settle(card);
    expect(
      card.shadowRoot!.querySelector('[data-tier-section="lung_room:main_room"]'),
    ).not.toBeNull();

    // groupKey: "lung_room" when NO shared lung rooms AND no configured lung_room on box falls back to "group:lung_room"
    const noLrCatalog = buildMultiCatalog({ includeSharedLr: false, dedicatedBoxB: false });
    requestSettingsHandoff({ scopeId: "box_3", groupKey: "lung_room" });
    apply(noLrCatalog);
    await settle(card);

    // groupKey with "group:" prefix + scope-only handoff clearing nav + openLimits with rowKey
    requestSettingsHandoff({ scopeId: "box_2", groupKey: "group:circulation" });
    apply(catalog);
    await settle(card);
    expect(card.shadowRoot!.querySelector('[data-group-key="circulation"]')).not.toBeNull();

    requestSettingsHandoff({ scopeId: "box_1" });
    apply(catalog);
    await settle(card);
    expect(card.shadowRoot!.querySelector('[data-tier-section="box_1"]')).not.toBeNull();

    requestSettingsHandoff({ scopeId: "box_1", openLimits: true, rowKey: "min_at_floor" });
    apply(catalog);
    await settle(card);
    expect(card.shadowRoot!.querySelector('[data-smart-view="limits"]')).not.toBeNull();

    // 4. _highlightAndScrollToRow: opens enclosing <details>, respects reduced-motion, skips disabled dec button to focus enabled <input>, and auto-clears after 2200ms!
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("matchMedia", () => ({ matches: true }));

    // Jump to min_at_floor inside box_1 (closed inactive <details> + disabled "-" button at min=10!)
    requestSettingsHandoff({ scopeId: "box_1", groupKey: "exhaust" });
    apply(catalog);
    await settle(card);

    const rowEl = card.shadowRoot!.querySelector<HTMLElement>('[data-row-key="min_at_floor"]')!;
    const detailsEl = rowEl.closest<HTMLDetailsElement>("details")!;
    detailsEl.open = false;
    const scrollCalls: Array<ScrollIntoViewOptions | undefined> = [];
    rowEl.scrollIntoView = (arg?: boolean | ScrollIntoViewOptions) => {
      scrollCalls.push(typeof arg === "object" ? arg : undefined);
    };
    const numInput = rowEl.querySelector<HTMLInputElement>(
      '[data-inline-number="number.floor_num"]',
    )!;
    let inputFocused = false;
    numInput.focus = () => {
      inputFocused = true;
    };

    (
      card as unknown as {
        _highlightScroll: { highlightAndScroll: (key: string, focus?: boolean) => void };
      }
    )._highlightScroll.highlightAndScroll("min_at_floor", true);
    await settle(card);
    expect(detailsEl.open).toBe(true);
    expect(scrollCalls.at(-1)?.behavior).toBe("auto");
    expect(inputFocused).toBe(true);
    expect(rowEl.classList.contains("is-highlighted")).toBe(true);

    // Timer expires after 2200ms and clears highlight
    vi.advanceTimersByTime(2200);
    await card.updateComplete;
    expect(rowEl.classList.contains("is-highlighted")).toBe(false);

    // Missing rowEl, disconnected before updateComplete, and rejected updateComplete all handle cleanly
    (
      card as unknown as {
        _highlightScroll: { highlightAndScroll: (key: string, focus?: boolean) => void };
      }
    )._highlightScroll.highlightAndScroll("nonexistent_row", true);
    await settle(card);

    // Superseded scroll sequence (calling twice back-to-back)
    (
      card as unknown as {
        _highlightScroll: { highlightAndScroll: (key: string, focus?: boolean) => void };
      }
    )._highlightScroll.highlightAndScroll("min_at_floor", false);
    card.remove();
    await settle(card);

    // Rejected updateComplete handler swallows rejection without unhandledRejection
    document.body.appendChild(card);
    const origDesc = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(Object.getPrototypeOf(card)),
      "updateComplete",
    );
    Object.defineProperty(card, "updateComplete", {
      configurable: true,
      get: () => Promise.reject(new Error("update aborted")),
    });
    (
      card as unknown as {
        _highlightScroll: { highlightAndScroll: (key: string, focus?: boolean) => void };
      }
    )._highlightScroll.highlightAndScroll("min_at_floor", false);
    await Promise.resolve();
    await Promise.resolve();
    if (origDesc) {
      Object.defineProperty(card, "updateComplete", origDesc);
    } else {
      delete (card as unknown as Record<string, unknown>).updateComplete;
    }
    vi.useRealTimers();

    // 5. Fresh card with saved view state having only partial fields (invalid scopeId, no navKey, no showExpert change)
    window.sessionStorage.clear();
    saveSettingsViewState({ scopeId: "nonexistent_scope", navKey: null, showExpert: false });
    const cardSaved = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    expect(cardSaved.shadowRoot!.querySelector('[data-tier-section="box_1"]')).not.toBeNull();

    // Saved view state with missing showExpert (raw JSON without showExpert boolean)
    window.sessionStorage.clear();
    window.sessionStorage.setItem(
      "kraut_control_settings_state_v1",
      JSON.stringify({ scopeId: "box_2" }),
    );
    const cardPartialSaved = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    expect(
      cardPartialSaved.shadowRoot!.querySelector('[data-tier-section="box_2"]'),
    ).not.toBeNull();

    // 6. Fresh card with readLastActiveGrowbox matching by entryId directly AND by name (case-insensitive) when entryId differs
    window.sessionStorage.clear();
    rememberActiveGrowbox("box_2", "Beta Box");
    const cardById = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    expect(cardById.shadowRoot!.querySelector('[data-tier-section="box_2"]')).not.toBeNull();

    window.sessionStorage.clear();
    rememberActiveGrowbox("old_deleted_id", "  beta box  ");
    const cardByName = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    expect(cardByName.shadowRoot!.querySelector('[data-tier-section="box_2"]')).not.toBeNull();

    // Unmatched lastActive falls back to first growbox cleanly
    window.sessionStorage.clear();
    rememberActiveGrowbox("unknown_id", "No Such Tent");
    const cardUnmatched = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: catalog }).hass,
    });
    expect(cardUnmatched.shadowRoot!.querySelector('[data-tier-section="box_1"]')).not.toBeNull();

    // Re-running _applyHandoffOrRestoreState when already hydrated without new handoff is a clean no-op
    (
      cardUnmatched as unknown as {
        _applyHandoffOrRestoreState: (p: SettingsCatalogPayload) => void;
      }
    )._applyHandoffOrRestoreState(catalog);

    // Non-subscribed import apply triggers onAfterImportApplied refresh!
    const nonSubMock = createMockHass({
      user: { is_admin: true },
      callWS: (msg) => {
        if (msg.type === "kraut_control/export_settings") {
          return {
            schema_version: 1,
            exported_at_utc: "2026-06-15T12:00:00+00:00",
            growbox: "Alpha Box",
            entry_id: "box_1",
            diff_count: 0,
            diff: {},
            all_settings: {},
          };
        }
        if (msg.type === "kraut_control/import_settings") {
          return {
            ok: true,
            dry_run: Boolean(msg.dry_run),
            entry_id: "box_1",
            applied_count: msg.dry_run ? 0 : 1,
            skipped_keys: [],
            invalid_keys: {},
            changes: [
              {
                key: "quiet_hours_start",
                label: "Quiet start",
                current_display: "22:00",
                next_display: "21:00",
                mid_run_risky: false,
                requires_reload: false,
              },
            ],
            requires_reload: false,
            has_mid_run_risky: false,
          };
        }
        return catalog;
      },
    });
    const importCard = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: nonSubMock.hass,
    });
    const iRoot = importCard.shadowRoot!;
    iRoot.querySelector<HTMLButtonElement>('[data-portability-toggle="box_1"]')!.click();
    await settle(importCard);
    const ta = iRoot.querySelector<HTMLTextAreaElement>("[data-import-textarea]")!;
    ta.value = JSON.stringify({ quiet_hours_start: "21:00" });
    ta.dispatchEvent(new Event("input"));
    await importCard.updateComplete;
    iRoot.querySelector<HTMLButtonElement>("[data-import-preview-btn]")!.click();
    await settle(importCard);
    const catalogCallsBefore = nonSubMock.wsCalls.filter(
      (c) => c.type === "kraut_control/settings_catalog",
    ).length;
    iRoot.querySelector<HTMLButtonElement>("[data-import-apply-btn]")!.click();
    await settle(importCard);
    expect(
      nonSubMock.wsCalls.filter((c) => c.type === "kraut_control/settings_catalog").length,
    ).toBeGreaterThan(catalogCallsBefore);
  });

  it("handles standalone scope fallback when growboxes is empty and closes confirm/portability on nav/scope/jump transitions", async () => {
    const sharedLr = makeSharedLrGroup();
    const catalog = makeSettingsCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "t1",
          name: "Tent Alpha",
          groups: [
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust",
              rows: [
                makeSettingsRow({
                  id: "t1:risky_opt",
                  key: "risky_opt",
                  group: "exhaust",
                  label: "Risky opt",
                  entry_id: "t1",
                  option_control: {
                    value_type: "bool",
                    raw_value: false,
                    default_value: false,
                    mid_run_risky: true,
                    scope: "growbox",
                  },
                }),
              ],
            }),
            makeSettingsGroup({
              key: "circulation",
              title: "Circulation",
              rows: [
                makeSettingsRow({
                  id: "t1:circ",
                  key: "circ",
                  group: "circulation",
                  label: "Circ",
                  is_active_limit: true,
                }),
              ],
            }),
            sharedLr,
          ],
        }),
        makeSettingsGrowbox({
          entry_id: "t2",
          name: "Tent Beta",
          groups: [sharedLr],
        }),
      ],
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { scope: "all", language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: catalog,
        callWS: (msg) => {
          if (msg.type === "kraut_control/export_settings") {
            return {
              schema_version: 1,
              exported_at_utc: "2026-06-15T12:00:00+00:00",
              growbox: "Tent Alpha",
              entry_id: "t1",
              diff_count: 0,
              diff: {},
              all_settings: {},
            };
          }
          return catalog;
        },
      }).hass,
    });
    const root = card.shadowRoot!;

    // Open confirm bar AND portability drawer, then switch nav -> closes confirm bar
    root.querySelector<HTMLButtonElement>('[data-option-switch="risky_opt"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-portability-toggle="t1"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="risky_opt"]')).not.toBeNull();
    expect(root.querySelector('[data-portability-drawer="t1"]')).not.toBeNull();

    root.querySelector<HTMLButtonElement>('[data-nav-tab="group:circulation"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="risky_opt"]')).toBeNull();

    // Jump to shared lung room via rail button -> closes portability drawer too!
    root.querySelector<HTMLButtonElement>('[data-jump-scope="lung_room:main_room"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-portability-drawer="t1"]')).toBeNull();

    // Tent Beta has ONLY shared lung room -> falls back to "changed" smart view
    const scopeSel = root.querySelector<HTMLSelectElement>("[data-scope-select]")!;
    scopeSel.value = "t2";
    scopeSel.dispatchEvent(new Event("change"));
    await settle(card);
    expect(root.querySelector('[data-empty-smart-view="changed"]')).not.toBeNull();

    // Standalone topic scope with 0 growboxes resolves safely to empty state
    card.setConfig({ scope: "exhaust", language: "en" });
    card.hass = createMockHass({
      user: { is_admin: true },
      payload: makeSettingsCatalogPayload({
        scope: "exhaust",
        global_group: null,
        growboxes: [],
      }),
    }).hass;
    await settle(card);
    expect(root.querySelector(".kc-empty-state")).not.toBeNull();

    // Test subscribed portability apply (does NOT call manual refresh), Escape on portability confirm bar, cross-scope limit jump resetting portability drawer, and non-admin -> admin transition
    window.sessionStorage.clear();
    const subMock = createMockHass({
      user: { is_admin: false },
      payload: catalog,
      subscribe: true,
      callWS: (msg) => {
        if (msg.type === "kraut_control/export_settings") {
          return {
            schema_version: 1,
            exported_at_utc: "2026-06-15T12:00:00+00:00",
            growbox: "Tent Alpha",
            entry_id: "t1",
            diff_count: 1,
            diff: { quiet_hours_start: "21:00" },
            all_settings: { quiet_hours_start: "21:00" },
          };
        }
        if (msg.type === "kraut_control/import_settings") {
          const isRisky = Boolean(
            (msg.settings as Record<string, unknown>)?.risky_opt !== undefined,
          );
          return {
            ok: true,
            dry_run: Boolean(msg.dry_run),
            entry_id: "t1",
            applied_count: msg.dry_run ? 0 : 1,
            skipped_keys: [],
            invalid_keys: {},
            changes: [
              {
                key: isRisky ? "risky_opt" : "quiet_hours_start",
                label: isRisky ? "Risky opt" : "Quiet start",
                current_display: "Off",
                next_display: "On",
                mid_run_risky: isRisky,
                requires_reload: false,
              },
            ],
            requires_reload: false,
            has_mid_run_risky: isRisky,
          };
        }
        return catalog;
      },
    });
    card.setConfig({ scope: "all", language: "en" });
    card.hass = subMock.hass;
    await settle(card);
    expect(root.querySelector("[data-admin-blocked]")).not.toBeNull();

    card.hass = { ...subMock.hass, user: { is_admin: true } } as HomeAssistant;
    await settle(card);
    expect(root.querySelector("[data-admin-blocked]")).toBeNull();
    expect(root.querySelector('[data-tier-section="t1"]')).not.toBeNull();

    // Open portability drawer on subscribed card -> risky import confirm dismissed via card keydown Escape -> safe import apply skips manual refresh
    root.querySelector<HTMLButtonElement>('[data-portability-toggle="t1"]')!.click();
    await settle(card);
    const ta = root.querySelector<HTMLTextAreaElement>("[data-import-textarea]")!;
    ta.value = JSON.stringify({ risky_opt: true });
    ta.dispatchEvent(new Event("input"));
    await card.updateComplete;
    root.querySelector<HTMLButtonElement>("[data-import-preview-btn]")!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>("[data-import-apply-btn]")!.click();
    await settle(card);
    expect(root.querySelector("[data-import-confirm-bar]")).not.toBeNull();

    // Card-level Escape routes to portability.handleKeydown() first and returns early
    root
      .querySelector("ha-card")!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    await settle(card);
    expect(root.querySelector("[data-import-confirm-bar]")).toBeNull();

    // Non-risky import on subscribed card hits onAfterImportApplied without triggering fallback callWS refresh
    const catalogWsBefore = subMock.wsCalls.filter(
      (c) => c.type === "kraut_control/settings_catalog",
    ).length;
    ta.value = JSON.stringify({ quiet_hours_start: "21:00" });
    ta.dispatchEvent(new Event("input"));
    await card.updateComplete;
    root.querySelector<HTMLButtonElement>("[data-import-preview-btn]")!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>("[data-import-apply-btn]")!.click();
    await settle(card);
    expect(subMock.wsCalls.filter((c) => c.type === "kraut_control/settings_catalog")).toHaveLength(
      catalogWsBefore,
    );

    // Search while portability drawer is open -> click cross-scope active-limit jump chip -> resets portability drawer!
    const search = root.querySelector<HTMLInputElement>("[data-settings-search]")!;
    search.value = "room";
    search.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-jump-limit="lung_room_max_temp"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-portability-drawer="t1"]')).toBeNull();
    expect(root.querySelector('[data-tier-section="lung_room:main_room"]')).not.toBeNull();
  });
});
