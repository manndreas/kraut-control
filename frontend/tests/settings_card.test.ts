import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { validateLightsOnShiftInput } from "../src/cards/settings/helpers.ts";
import { MAX_IMPORT_FILE_BYTES } from "../src/cards/settings/portability_controller.ts";
import {
  KrautControlSettingsCard,
  UPDATE_SETTING_TIMEOUT_MS,
} from "../src/cards/settings/settings-card.ts";
import {
  consumeSettingsHandoff,
  HANDOFF_TTL_MS,
  readSettingsViewState,
  requestSettingsHandoff,
  saveSettingsViewState,
} from "../src/shared/nav_handoff.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type {
  SettingsCatalogPayload,
  SettingsExportPayload,
  SettingsImportResultPayload,
  SettingsUpdateResultPayload,
} from "../src/types.ts";
import { createMockHass, mountCard, settle, stubObjectUrls } from "./dom_helper.ts";
import {
  makeSettingsCatalogPayload as makeCatalogPayload,
  makeSettingsGroup,
  makeSettingsGrowbox,
  makeSettingsRow,
} from "./fixtures/payloads.ts";

// ---------------------------------------------------------------------------
// Typed DOM, ARIA, clipboard & deferred helpers (zero `!` or unsafe casts)
// ---------------------------------------------------------------------------

type ElementCtor<T extends Element> = abstract new (...args: never[]) => T;

function getRoot(card: KrautControlSettingsCard): ShadowRoot {
  const root = card.shadowRoot;
  if (!root) {
    throw new Error("Expected KrautControlSettingsCard to have an attached shadowRoot.");
  }
  return root;
}

function mustQuery<T extends Element>(
  parent: ParentNode,
  selector: string,
  ctor: ElementCtor<T>,
): T {
  const el = parent.querySelector(selector);
  if (!(el instanceof ctor)) {
    throw new Error(`Expected ${selector} to match an instance of ${ctor.name}.`);
  }
  return el;
}

function mustGetById<T extends HTMLElement>(root: ShadowRoot, id: string, ctor: ElementCtor<T>): T {
  const el = root.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`Expected #${id} to match an instance of ${ctor.name}.`);
  }
  return el;
}

function setSelectValue(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event("change"));
}

function setInputValue(
  input: HTMLInputElement | HTMLTextAreaElement,
  value: string,
  eventType: "input" | "change" = "input",
): void {
  input.value = value;
  input.dispatchEvent(new Event(eventType));
}

interface MockFileEntry {
  readonly size: number;
  readonly name?: string;
  readonly type?: string;
  readonly text: () => Promise<string>;
}

function setFileInputFiles(input: HTMLInputElement, files: readonly MockFileEntry[]): void {
  Object.defineProperty(input, "files", {
    configurable: true,
    value: files,
  });
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T) => void) | undefined;
  let rejectFn: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  if (!resolveFn || !rejectFn) {
    throw new Error("Deferred executor did not initialize synchronously.");
  }
  return { promise, resolve: resolveFn, reject: rejectFn };
}

function assertAriaIntegrity(root: ShadowRoot): void {
  const seenIds = new Set<string>();
  for (const el of root.querySelectorAll("[id]")) {
    expect(el.id.length).toBeGreaterThan(0);
    expect(el.id).not.toMatch(/\s/);
    expect(seenIds.has(el.id), `Duplicate DOM id "${el.id}"`).toBe(false);
    seenIds.add(el.id);
  }
  for (const attr of ["aria-labelledby", "aria-describedby", "aria-controls"] as const) {
    for (const el of root.querySelectorAll(`[${attr}]`)) {
      const tokens = (el.getAttribute(attr) ?? "").trim().split(/\s+/).filter(Boolean);
      expect(tokens.length, `Empty ${attr} attribute`).toBeGreaterThan(0);
      for (const token of tokens) {
        expect(root.getElementById(token), `Dangling ${attr}="${token}"`).not.toBeNull();
      }
    }
  }
}

let clipboardRestore: (() => void) | null = null;

function stubClipboard(writeText: (text: string) => Promise<void>): void {
  if (!clipboardRestore) {
    const hadOwn = Object.hasOwn(navigator, "clipboard");
    const origDesc = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    clipboardRestore = () => {
      if (hadOwn && origDesc) {
        Object.defineProperty(navigator, "clipboard", origDesc);
      } else {
        Reflect.deleteProperty(navigator, "clipboard");
      }
    };
  }
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
}

function toScalarSettingValue(raw: unknown): string | number | boolean {
  if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") {
    return raw;
  }
  return "default";
}

function collectToasts(target: EventTarget): { messages: string[]; stop: () => void } {
  const messages: string[] = [];
  const controller = new AbortController();
  target.addEventListener(
    "hass-notification",
    (ev) => {
      if (ev instanceof CustomEvent && ev.detail && typeof ev.detail.message === "string") {
        messages.push(ev.detail.message);
      }
    },
    { signal: controller.signal },
  );
  return { messages, stop: () => controller.abort() };
}

const INITIAL_URL = window.location.href;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  dismissFallbackToast();
  window.history.replaceState(null, "", INITIAL_URL);
});

afterEach(() => {
  if (clipboardRestore) {
    const restore = clipboardRestore;
    clipboardRestore = null;
    restore();
  }
  window.history.replaceState(null, "", INITIAL_URL);
  window.sessionStorage.clear();
  window.localStorage.clear();
  dismissFallbackToast();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. Admin gating, error recovery & empty states
// ---------------------------------------------------------------------------

describe("Admin gating, error recovery & empty states", () => {
  it("blocks non-admin users without calling WS, guards redundant re-renders, handles Unauthorized, and recovers on elevation", async () => {
    const deBlockedMock = createMockHass({
      language: "de",
      user: { id: "guest", is_admin: false },
      payload: makeCatalogPayload(),
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", language: "de" },
      hass: deBlockedMock.hass,
    });
    const root = getRoot(card);

    expect(deBlockedMock.wsCalls).toHaveLength(0);
    expect(card.getCardSize()).toBe(2);
    const deNotice = mustQuery(root, "[data-admin-blocked]", HTMLElement);
    expect(deNotice.getAttribute("role")).toBe("status");
    expect(deNotice.textContent).toContain("Administratorrechte erforderlich");
    expect(deNotice.textContent).toContain("Home-Assistant-Administratoren");
    // Admin-blocked state must never leak catalog search, scope selector, or portability controls
    expect(root.querySelector("[data-settings-search]")).toBeNull();
    expect(root.querySelector("[data-scope-select]")).toBeNull();
    expect(root.querySelector("[data-portability-toggle]")).toBeNull();

    // Repeated same-language hass ticks while non-admin must not trigger redundant re-renders
    card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all" });
    await settle(card);
    const updateSpy = vi.spyOn(card, "requestUpdate");
    card.hass = { ...deBlockedMock.hass, states: { "sensor.tick": { state: "1" } } };
    card.hass = { ...deBlockedMock.hass, states: { "sensor.tick": { state: "2" } } };
    await card.updateComplete;
    expect(updateSpy).not.toHaveBeenCalled();

    // Switching language on hass triggers exactly one re-render into English
    card.hass = {
      ...deBlockedMock.hass,
      language: "en",
      locale: { language: "en" },
      states: { "sensor.tick": { state: "3" } },
    };
    await card.updateComplete;
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(mustQuery(root, "[data-admin-blocked]", HTMLElement).textContent).toContain(
      "Administrator access required",
    );
    updateSpy.mockRestore();

    // Elevating to admin fetches catalog and unlocks workspace; demoting blocks again without WS calls
    const adminMock = createMockHass({
      language: "en",
      user: { id: "admin", is_admin: true },
      payload: makeCatalogPayload(),
    });
    card.hass = adminMock.hass;
    await settle(card);
    expect(adminMock.wsCalls).toHaveLength(1);
    expect(card.getCardSize()).toBe(8);
    expect(root.querySelector("[data-admin-blocked]")).toBeNull();
    expect(root.querySelector('[data-tier-section="entry_alpha"]')).not.toBeNull();

    card.hass = { ...adminMock.hass, user: { id: "admin", is_admin: false } };
    await settle(card);
    expect(card.getCardSize()).toBe(2);
    expect(adminMock.wsCalls).toHaveLength(1);
    expect(root.querySelector("[data-admin-blocked]")).not.toBeNull();

    // When hass.user is absent, server Unauthorized rejection still renders calm English admin notice
    const unauthMock = createMockHass({
      language: "en",
      callWS: () => {
        throw { code: "unauthorized", message: "Unauthorized" };
      },
    });
    const unauthCard = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", language: "en" },
      hass: unauthMock.hass,
    });
    const unauthRoot = getRoot(unauthCard);
    expect(unauthMock.wsCalls).toHaveLength(1);
    expect(unauthCard.getCardSize()).toBe(2);
    const enNotice = mustQuery(unauthRoot, "[data-admin-blocked]", HTMLElement);
    expect(enNotice.textContent).toContain("Administrator access required");
    expect(enNotice.textContent).toContain("Home Assistant administrators only");
  });

  it("recovers from transient WS load failure via Retry button and renders not-found empty state cleanly", async () => {
    const payload = makeCatalogPayload();
    let wsShouldFail = true;

    const card = new KrautControlSettingsCard();
    expect(card.getCardSize()).toBe(6);

    await mountCard(card, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      settle: false,
    });

    const mock = createMockHass({
      user: { id: "admin", is_admin: true },
      callWS: () => {
        if (wsShouldFail) {
          throw new Error("backend unavailable");
        }
        return payload;
      },
    });
    card.hass = mock.hass;
    await settle(card);

    const root = getRoot(card);
    expect(card.getCardSize()).toBe(2);
    const errBox = mustQuery(root, ".kc-error-box", HTMLElement);
    expect(errBox.textContent).toContain("backend unavailable");

    wsShouldFail = false;
    mustQuery(errBox, "button", HTMLButtonElement).click();
    await settle(card);
    expect(root.querySelector(".kc-error-box")).toBeNull();
    expect(card.getCardSize()).toBe(8);
    expect(root.querySelector('[data-tier-section="entry_alpha"]')).not.toBeNull();

    // Not-found catalog renders empty state without rail or search chrome
    const emptyCard = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", growbox: "Missing" },
      hass: createMockHass({
        user: { is_admin: true },
        payload: {
          found: false,
          language: "en",
          scope: "all",
          integration_url: "/config/integrations/integration/kraut_control",
          growboxes: [],
          empty_message: "No growbox matching Missing.",
        },
      }).hass,
    });
    const emptyRoot = getRoot(emptyCard);
    expect(emptyCard.getCardSize()).toBe(2);
    expect(mustQuery(emptyRoot, ".kc-empty-state", HTMLElement).textContent).toContain(
      "No growbox matching Missing.",
    );
    expect(emptyRoot.querySelector(".sh-rail")).toBeNull();
    expect(emptyRoot.querySelector("[data-settings-search]")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2. Master-Detail navigation, scope switching, Smart Views & ARIA
// ---------------------------------------------------------------------------

describe("Master-Detail navigation, scope switching, Smart Views & ARIA", () => {
  it("renders Master-Detail rail, Expert toggle, scope selector, Smart Views, Active Limits jump, and unconfigured modules", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const payload = makeCatalogPayload();
    const mock = createMockHass({
      user: { id: "admin", is_admin: true },
      states: {
        "number.alpha_max_exhaust": { state: "80" },
        "switch.alpha_quiet": { state: "on" },
        "select.alpha_light_mode": { state: "manual_percent" },
      },
      payload,
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const root = getRoot(card);

    // Opens focused on first growbox with rail, Active Limits banner, and collapsed unconfigured module
    expect(root.querySelector('[data-tier-section="entry_alpha"]')).not.toBeNull();
    expect(root.querySelector('[data-tier-section="global"]')).toBeNull();
    expect(root.querySelector('[data-tier-section="entry_beta"]')).toBeNull();

    const unconfigured = mustQuery(root, '[data-unconfigured-group="curing"]', HTMLElement);
    expect(unconfigured.textContent).toContain("Curing Containers");

    const banner = mustQuery(root, "[data-active-limits-banner]", HTMLElement);
    expect(banner.getAttribute("role")).toBe("region");
    expect(banner.textContent).toContain("Maximum exhaust speed (80%)");

    // Default rail category is `light_photoperiod`: non-expert row visible, expert row hidden
    expect(root.querySelector('[data-row-key="light_intensity_mode"]')).not.toBeNull();
    expect(root.querySelector('[data-row-key="sunrise_ramp_duration"]')).toBeNull();
    // Inline editable row omits redundant menu-path subline
    expect(root.querySelector(".sh-row .sh-menu-path")).toBeNull();
    assertAriaIntegrity(root);

    // Opt-in Expert toggle reveals expert & HA-disabled rows in active category
    const expertBtn = mustQuery(root, "[data-expert-toggle]", HTMLButtonElement);
    expect(expertBtn.getAttribute("aria-pressed")).toBe("false");
    expect(expertBtn.getAttribute("aria-describedby")).toBe("sh-expert-toggle-desc");
    expertBtn.click();
    await card.updateComplete;
    expect(expertBtn.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector('[data-row-key="sunrise_ramp_duration"]')).not.toBeNull();

    // Scope selector switches cleanly between Global, Tent Beta (expert-only notice), and Tent Alpha
    const scopeSel = mustQuery(root, "[data-scope-select]", HTMLSelectElement);
    setSelectValue(scopeSel, "global");
    await card.updateComplete;
    expect(root.querySelector('[data-tier-section="global"]')).not.toBeNull();
    expect(root.querySelector('[data-tier-section="entry_alpha"]')).toBeNull();

    // Disable expert toggle and inspect Tent Beta (expert-only row) -> inline prompt reveals row
    expertBtn.click();
    await card.updateComplete;
    setSelectValue(scopeSel, "entry_beta");
    await card.updateComplete;
    expect(root.querySelector('[data-tier-section="entry_beta"]')).not.toBeNull();
    expect(root.querySelector("[data-expert-only-notice]")).not.toBeNull();
    mustQuery(root, "[data-enable-expert-inline]", HTMLButtonElement).click();
    await card.updateComplete;
    expect(root.querySelector('[data-row-key="manual_hold_minutes"]')).not.toBeNull();

    // Return to Tent Alpha and exercise Smart Views & Irrigation sub-block
    setSelectValue(scopeSel, "entry_alpha");
    await card.updateComplete;

    const limitsTab = mustQuery(root, '[data-nav-tab="limits"]', HTMLButtonElement);
    limitsTab.click();
    await card.updateComplete;
    expect(limitsTab.getAttribute("aria-selected")).toBe("true");
    expect(root.querySelector('[data-smart-view="limits"]')).not.toBeNull();
    expect(root.querySelectorAll(".sh-row")).toHaveLength(1);
    expect(root.querySelector('[data-row-key="max_exhaust_speed"]')).not.toBeNull();
    // Banner hides itself while already viewing Active limits Smart View
    expect(root.querySelector("[data-active-limits-banner]")).toBeNull();

    const changedTab = mustQuery(root, '[data-nav-tab="changed"]', HTMLButtonElement);
    changedTab.click();
    await card.updateComplete;
    expect(changedTab.getAttribute("aria-selected")).toBe("true");
    expect(root.querySelector('[data-smart-view="changed"]')).not.toBeNull();
    expect(root.querySelectorAll(".sh-row")).toHaveLength(2);
    expect(
      mustQuery(root, '[data-row-key="max_exhaust_speed"] [data-default-caption]', HTMLElement)
        .textContent,
    ).toContain("100%");

    mustQuery(root, '[data-nav-tab="group:irrigation"]', HTMLButtonElement).click();
    await card.updateComplete;
    const subblock = mustQuery(root, '[data-subblock="z1"]', HTMLElement);
    expect(subblock.textContent).toContain("Coco Zone 1");

    // Active Limits banner 1-click jump switches directly to Exhaust group, highlights row, and auto-clears highlight
    mustQuery(root, '[data-jump-limit="max_exhaust_speed"]', HTMLButtonElement).click();
    await settle(card);
    expect(root.querySelector('[data-group-key="exhaust"]')).not.toBeNull();
    expect(root.querySelector("[data-hardware-section]")).not.toBeNull();
    const jumpedRow = mustQuery(root, '[data-row-key="max_exhaust_speed"]', HTMLElement);
    expect(jumpedRow.classList.contains("is-highlighted")).toBe(true);
    vi.advanceTimersByTime(2200);
    await card.updateComplete;
    expect(jumpedRow.classList.contains("is-highlighted")).toBe(false);
    assertAriaIntegrity(root);
  });

  it("supports vertical rail keyboard navigation, tabpanel ARIA linkage, and display-only setConfig without WS refetch", async () => {
    const catalog = makeCatalogPayload();
    const mock = createMockHass<SettingsCatalogPayload>({
      user: { is_admin: true },
      states: {
        "number.alpha_max_exhaust": { state: "80" },
        "switch.alpha_quiet": { state: "on" },
        "select.alpha_light_mode": { state: "manual_percent" },
      },
      payload: catalog,
      subscribe: true,
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const root = getRoot(card);

    const tablist = mustQuery(root, '[role="tablist"]', HTMLElement);
    expect(tablist.getAttribute("aria-orientation")).toBe("vertical");
    const panel = mustGetById(root, "sh-detail-panel", HTMLElement);
    expect(panel.getAttribute("role")).toBe("tabpanel");
    expect(panel.getAttribute("aria-labelledby")).toBe("sh-nav-tab-light_photoperiod");

    // Home -> limits, ArrowDown -> changed, End -> irrigation, ArrowUp -> quiet_hours
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    await settle(card);
    expect(
      mustQuery(root, '[data-nav-tab="limits"]', HTMLButtonElement).getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      mustQuery(root, '[data-nav-tab="limits"]', HTMLButtonElement).getAttribute("tabindex"),
    ).toBe("0");
    expect(panel.getAttribute("aria-labelledby")).toBe("sh-nav-tab-limits");

    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await settle(card);
    expect(
      mustQuery(root, '[data-nav-tab="changed"]', HTMLButtonElement).getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      mustQuery(root, '[data-nav-tab="limits"]', HTMLButtonElement).getAttribute("tabindex"),
    ).toBe("-1");
    expect(panel.getAttribute("aria-labelledby")).toBe("sh-nav-tab-changed");

    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await settle(card);
    expect(
      mustQuery(root, '[data-nav-tab="group:irrigation"]', HTMLButtonElement).getAttribute(
        "aria-selected",
      ),
    ).toBe("true");
    expect(panel.getAttribute("aria-labelledby")).toBe("sh-nav-tab-irrigation");

    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    await settle(card);
    expect(
      mustQuery(root, '[data-nav-tab="group:quiet_hours"]', HTMLButtonElement).getAttribute(
        "aria-selected",
      ),
    ).toBe("true");
    assertAriaIntegrity(root);

    // Display-only setConfig(show_header: false) must NOT trigger WS resubscribe or refetch
    const subCountBefore = mock.subMessages.length;
    const wsCountBefore = mock.wsCalls.length;
    card.setConfig({
      type: "custom:kraut-control-settings-card",
      scope: "all",
      language: "en",
      show_header: false,
    });
    await settle(card);
    expect(mock.subMessages).toHaveLength(subCountBefore);
    expect(mock.wsCalls).toHaveLength(wsCountBefore);
    expect(root.querySelector(".kc-card-header")).toBeNull();
    // Scope selector & portability toggle remain accessible in compact action strip
    expect(root.querySelector("[data-scope-select]")).not.toBeNull();
    expect(root.querySelector('[data-portability-toggle="entry_alpha"]')).not.toBeNull();
  });

  it("falls back to the first remaining growbox when the selected growbox disappears on WS push", async () => {
    const catalogA = makeCatalogPayload();
    const entryA = catalogA.growboxes[0];
    const entryB = catalogA.growboxes[1];
    const mock = createMockHass<SettingsCatalogPayload>({
      user: { is_admin: true },
      payload: catalogA,
      subscribe: true,
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const root = getRoot(card);

    const scopeSel = mustQuery(root, "[data-scope-select]", HTMLSelectElement);
    setSelectValue(scopeSel, entryB.entry_id);
    await card.updateComplete;
    expect(root.querySelector(`[data-tier-section="${entryB.entry_id}"]`)).not.toBeNull();
    expect(root.querySelector(`[data-tier-section="${entryA.entry_id}"]`)).toBeNull();

    mock.pushEvent({ ...catalogA, growboxes: [entryA] });
    await card.updateComplete;
    expect(root.querySelector(`[data-tier-section="${entryA.entry_id}"]`)).not.toBeNull();
    expect(root.querySelector(`[data-tier-section="${entryB.entry_id}"]`)).toBeNull();
    expect(scopeSel.value).toBe(entryA.entry_id);
  });
});

// ---------------------------------------------------------------------------
// 3. Catalog search, synonym filtering, paired ranges & shared Lung Room
// ---------------------------------------------------------------------------

describe("Catalog search, synonym filtering, paired ranges & shared Lung Room", () => {
  function buildPairedDeCatalog(): SettingsCatalogPayload {
    const sharedLrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      icon: "mdi:home-thermometer-outline",
      modified_count: 1,
      room_key: "grow_room",
      shared_tents: ["Tent 1", "Tent 2"],
      rows: [
        makeSettingsRow({
          id: "t1:lung_room_identity",
          key: "lung_room_identity",
          group: "lung_room",
          label: "Room",
          description: "Shared room name.",
          source: "subentry",
          source_label: "Sub-entry",
          menu_path: "Integration → Lung Room",
          value_display: "Grow Room",
          keywords: "lung room grow room",
          sub_block_id: "lr1",
          sub_block_label: "Grow Room",
        }),
        makeSettingsRow({
          id: "t1:lung_room_min_temp",
          key: "lung_room_min_temp",
          group: "lung_room",
          label: "Room min comfort temp",
          description: "Min room temp.",
          source: "live_control",
          source_label: "Live control",
          menu_path: "Lung Room Config Entity",
          value_display: "16,0 °C",
          default_display: "16,0 °C",
          unit: "°C",
          keywords: "room min temp",
          sub_block_id: "lr1",
          sub_block_label: "Grow Room",
          entity_control: {
            entity_id: "number.lr_min_temp",
            domain: "number",
            min: 10,
            max: 24,
            step: 0.5,
            unit: "°C",
            disabled_in_registry: false,
            default_value: 16,
          },
        }),
        makeSettingsRow({
          id: "t1:lung_room_max_temp",
          key: "lung_room_max_temp",
          group: "lung_room",
          label: "Room max comfort temp",
          description: "Max room temp.",
          source: "live_control",
          source_label: "Live control",
          menu_path: "Lung Room Config Entity",
          value_display: "25,0 °C",
          default_display: "26,0 °C",
          unit: "°C",
          is_modified: true,
          is_active_limit: true,
          effective_hint: "Currently capping room ventilation.",
          effective_tone: "warn",
          keywords: "room max temp",
          sub_block_id: "lr1",
          sub_block_label: "Grow Room",
          can_reset: true,
          entity_control: {
            entity_id: "number.lr_max_temp",
            domain: "number",
            min: 18,
            max: 32,
            step: 0.5,
            unit: "°C",
            disabled_in_registry: false,
            default_value: 26,
          },
        }),
      ],
    });

    return makeCatalogPayload({
      language: "de",
      global_group: makeSettingsGroup({
        key: "global",
        title: "Alle Growboxen (Global)",
        icon: "mdi:earth",
        rows: [
          makeSettingsRow({
            id: "global:ui_language",
            key: "ui_language",
            group: "global",
            label: "Sprache",
            description: "HA-Profilsprache.",
            source_label: "Optionen",
            menu_path: "HA-Profil",
            value_display: "Deutsch",
            keywords: "sprache",
          }),
        ],
      }),
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "t1",
          name: "Tent 1",
          phase: "late_flower",
          phase_label: "Späte Blüte",
          status_entity_id: undefined,
          groups: [
            makeSettingsGroup({
              title: "Abluft & AKF",
              rows: [
                makeSettingsRow({
                  id: "t1:min_exhaust_speed",
                  key: "min_exhaust_speed",
                  label: "Minimale Abluft",
                  description: "Untergrenze.",
                  source: "live_control",
                  source_label: "Live-Regler",
                  menu_path: "Live Config Entity",
                  value_display: "25\u00a0%",
                  default_display: "25\u00a0%",
                  unit: "%",
                  keywords: "min abluft",
                  entity_control: {
                    entity_id: "number.t1_min_exh",
                    domain: "number",
                    min: 0,
                    max: 100,
                    step: 5,
                    unit: "%",
                    disabled_in_registry: false,
                  },
                }),
                makeSettingsRow({
                  id: "t1:max_exhaust_speed",
                  key: "max_exhaust_speed",
                  label: "Maximale Abluft",
                  description: "Obergrenze.",
                  source: "live_control",
                  source_label: "Live-Regler",
                  menu_path: "Live Config Entity",
                  value_display: "100\u00a0%",
                  default_display: "100\u00a0%",
                  unit: "%",
                  keywords: "max abluft",
                  entity_control: {
                    entity_id: "number.t1_max_exh",
                    domain: "number",
                    min: 20,
                    max: 100,
                    step: 5,
                    unit: "%",
                    disabled_in_registry: false,
                  },
                }),
              ],
            }),
            makeSettingsGroup({
              key: "climate_vpd",
              title: "Klima & Blatt-VPD",
              icon: "mdi:thermometer-water",
              rows: [
                makeSettingsRow({
                  id: "t1:day_temp_offset",
                  key: "day_temp_offset",
                  group: "climate_vpd",
                  label: "Tag-Temperatur-Offset",
                  description: "Tag-Offset.",
                  source: "live_control",
                  source_label: "Live-Regler",
                  menu_path: "Live Config Entity",
                  value_display: "0,0 °C",
                  default_display: "0,0 °C",
                  unit: "°C",
                  keywords: "tag offset",
                  entity_control: {
                    entity_id: "number.t1_day_off",
                    domain: "number",
                    min: -5,
                    max: 5,
                    step: 0.5,
                    unit: "°C",
                    disabled_in_registry: false,
                  },
                }),
                makeSettingsRow({
                  id: "t1:manual_target_temp",
                  key: "manual_target_temp",
                  group: "climate_vpd",
                  label: "Manuelle Zieltemperatur",
                  description: "Manuelle Temp.",
                  source: "live_control",
                  source_label: "Live-Regler",
                  menu_path: "Live Config Entity",
                  value_display: "24,0 °C",
                  default_display: "24,0 °C",
                  unit: "°C",
                  inactive_group: "manual_targets",
                  effective_hint: "Nur im Modus Manuell aktiv.",
                  effective_tone: "info",
                  keywords: "manuell temperatur",
                  entity_control: {
                    entity_id: "number.t1_man_temp",
                    domain: "number",
                    min: 12,
                    max: 32,
                    step: 0.5,
                    unit: "°C",
                    disabled_in_registry: false,
                  },
                }),
                makeSettingsRow({
                  id: "t1:day_leaf_temp_offset",
                  key: "day_leaf_temp_offset",
                  group: "climate_vpd",
                  label: "Blatt-Offset Tag",
                  description: "Blatt-Offset.",
                  source: "live_control",
                  source_label: "Live-Regler",
                  menu_path: "Live Config Entity",
                  value_display: "-1,5 °C",
                  default_display: "-1,5 °C",
                  unit: "°C",
                  is_modified: true,
                  is_expert: true,
                  inactive_group: "leaf_temp_offsets",
                  effective_hint: "Durch IR-Sensor übersteuert.",
                  effective_tone: "info",
                  keywords: "blatt ir offset",
                  entity_control: {
                    entity_id: "number.t1_leaf_off",
                    domain: "number",
                    min: -5,
                    max: 2,
                    step: 0.1,
                    unit: "°C",
                    disabled_in_registry: false,
                  },
                }),
              ],
            }),
            makeSettingsGroup({
              key: "quiet_hours",
              title: "Nachtruhe",
              icon: "mdi:weather-night",
              rows: [
                makeSettingsRow({
                  id: "t1:quiet_hours_start",
                  key: "quiet_hours_start",
                  group: "quiet_hours",
                  label: "Nachtruhe Start",
                  description: "Startzeit.",
                  source_label: "Optionen",
                  menu_path: "Optionen",
                  value_display: "22:00",
                  default_display: "22:00",
                  keywords: "nachtruhe start",
                  entry_id: "t1",
                  option_control: {
                    value_type: "time",
                    raw_value: "22:00",
                    default_value: "22:00",
                    mid_run_risky: false,
                    scope: "growbox",
                  },
                }),
                makeSettingsRow({
                  id: "t1:quiet_hours_end",
                  key: "quiet_hours_end",
                  group: "quiet_hours",
                  label: "Nachtruhe Ende",
                  description: "Endzeit.",
                  source_label: "Optionen",
                  menu_path: "Optionen",
                  value_display: "07:00",
                  default_display: "07:00",
                  keywords: "nachtruhe ende",
                  entry_id: "t1",
                  option_control: {
                    value_type: "time",
                    raw_value: "07:00",
                    default_value: "07:00",
                    mid_run_risky: false,
                    scope: "growbox",
                  },
                }),
              ],
            }),
            sharedLrGroup,
          ],
        }),
        makeSettingsGrowbox({
          entry_id: "t2",
          name: "Tent 2",
          phase: "drying",
          phase_label: "Trocknung",
          status_entity_id: undefined,
          groups: [sharedLrGroup],
        }),
      ],
    });
  }

  it("searches across all scopes by DE/EN synonyms and entity IDs, disables expert toggle while searching, and resets cleanly", async () => {
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: createMockHass({
        user: { id: "admin", is_admin: true },
        payload: makeCatalogPayload(),
      }).hass,
    });
    const root = getRoot(card);

    // Switch to Exhaust first so we can verify returning to active category on reset/clear
    mustQuery(root, '[data-nav-tab="group:exhaust"]', HTMLButtonElement).click();
    await card.updateComplete;

    const search = mustQuery(root, "[data-settings-search]", HTMLInputElement);
    const expertBtn = mustQuery(root, "[data-expert-toggle]", HTMLButtonElement);
    expect(expertBtn.disabled).toBe(false);

    // German synonym "nachtruhe" finds Quiet Hours across scopes and disables Expert toggle
    setInputValue(search, "nachtruhe");
    await card.updateComplete;
    expect(root.querySelector("[data-search-results]")).not.toBeNull();
    expect(expertBtn.disabled).toBe(true);
    expect(root.querySelectorAll(".sh-row")).toHaveLength(1);
    expect(root.querySelector('[data-row-key="quiet_hours_enabled"]')).not.toBeNull();
    const countPill = mustQuery(root, "[data-match-count]", HTMLElement);
    expect(countPill.getAttribute("role")).toBe("status");
    expect(countPill.textContent?.trim()).toMatch(/^1 \/ \d+ settings$/);

    // Searching by entity_id finds HA-disabled expert row even when showExpert is false
    setInputValue(search, "number.alpha_ramp");
    await card.updateComplete;
    expect(root.querySelectorAll(".sh-row")).toHaveLength(1);
    expect(root.querySelector('[data-row-key="sunrise_ramp_duration"]')).not.toBeNull();

    // Unmatched search shows empty state + 1-click Reset filters button
    setInputValue(search, "zzz_unmatched_setting");
    await card.updateComplete;
    expect(root.querySelector("[data-no-matches]")).not.toBeNull();
    expect(countPill.textContent?.trim()).toMatch(/^0 \/ \d+ settings$/);
    mustQuery(root, "[data-reset-filters]", HTMLButtonElement).click();
    await card.updateComplete;
    expect(search.value).toBe("");
    expect(expertBtn.disabled).toBe(false);
    expect(root.querySelector('[data-group-key="exhaust"]')).not.toBeNull();

    // German synonym "abluft" matches both exhaust rows; Clear icon returns to active category
    setInputValue(search, "abluft");
    await card.updateComplete;
    const matchedKeys = Array.from(root.querySelectorAll(".sh-row")).map((row) =>
      row.getAttribute("data-row-key"),
    );
    expect(matchedKeys).toEqual(["max_exhaust_speed", "exhaust_fan"]);
    mustQuery(root, "[data-search-clear]", HTMLButtonElement).click();
    await card.updateComplete;
    expect(search.value).toBe("");
    expect(root.querySelector('[data-group-key="exhaust"]')).not.toBeNull();
  });

  it("renders DE paired Min/Max & Start/End range controls, DIN 5008 values, tooltips, and collapsed inactive blocks", async () => {
    const payload = buildPairedDeCatalog();
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "de" },
      hass: createMockHass({
        language: "de",
        user: { id: "admin", is_admin: true },
        states: {
          "number.t1_min_exh": { state: "25" },
          "number.t1_max_exh": { state: "100" },
          "number.lr_min_temp": { state: "16" },
          "number.lr_max_temp": { state: "25" },
        },
        payload,
      }).hass,
    });
    const root = getRoot(card);

    const exhaustPair = mustQuery(root, '[data-pair-id="exhaust_speed"]', HTMLElement);
    expect(exhaustPair.textContent).toContain("25\u00a0%");
    expect(exhaustPair.textContent).toContain("100\u00a0%");
    expect(root.querySelector('[data-row-key="min_exhaust_speed"]')).not.toBeNull();
    expect(root.querySelector('[data-row-key="max_exhaust_speed"]')).not.toBeNull();
    expect(
      mustQuery(
        root,
        '[data-row-key="min_exhaust_speed"] [data-row-desc]',
        HTMLElement,
      ).textContent?.trim(),
    ).toBe("Untergrenze.");

    const mobileSel = mustQuery(root, "[data-mobile-category-select]", HTMLSelectElement);
    setSelectValue(mobileSel, "group:climate_vpd");
    await card.updateComplete;
    expect(
      mustQuery(
        root,
        '[data-row-key="day_temp_offset"] [data-row-desc]',
        HTMLElement,
      ).textContent?.trim(),
    ).toBe("Tag-Offset.");
    const tipText = mustQuery(
      root,
      '[data-row-key="day_temp_offset"] kc-tooltip',
      HTMLElement,
    ).getAttribute("text");
    expect(tipText).toContain("number.t1_day_off");
    expect(tipText).not.toContain("Tag-Offset.");
    expect(mustQuery(root, '[data-inactive-group="manual_targets"]', HTMLDetailsElement).open).toBe(
      false,
    );
    expect(
      mustQuery(root, '[data-inactive-group="leaf_temp_offsets"]', HTMLDetailsElement).open,
    ).toBe(false);

    mustQuery(root, '[data-nav-tab="group:quiet_hours"]', HTMLButtonElement).click();
    await card.updateComplete;
    const quietPair = mustQuery(root, '[data-pair-id="quiet_hours_window"]', HTMLElement);
    expect(quietPair.textContent).toContain("22:00");
    expect(quietPair.textContent).toContain("07:00");
    assertAriaIntegrity(root);
  });

  it("elevates shared Lung Room scope, deduplicates search results, auto-opens inactive matches, and supports standalone topic scope", async () => {
    const payload = buildPairedDeCatalog();
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "de" },
      hass: createMockHass({
        language: "de",
        user: { id: "admin", is_admin: true },
        states: {
          "number.t1_min_exh": { state: "25" },
          "number.t1_max_exh": { state: "100" },
          "number.lr_min_temp": { state: "16" },
          "number.lr_max_temp": { state: "25" },
        },
        payload,
      }).hass,
    });
    const root = getRoot(card);

    mustQuery(root, '[data-jump-scope="lung_room:grow_room"]', HTMLButtonElement).click();
    await card.updateComplete;
    expect(root.querySelector('[data-tier-section="lung_room:grow_room"]')).not.toBeNull();
    expect(mustQuery(root, "[data-shared-tents-badge]", HTMLElement).textContent).toContain(
      "Tent 1, Tent 2",
    );
    expect(root.querySelector('[data-pair-id="lung_room_temp"]')).not.toBeNull();
    expect(root.querySelector("[data-active-limits-banner]")).not.toBeNull();

    // Global search returns exactly ONE deduplicated Lung Room match
    const search = mustQuery(root, "[data-settings-search]", HTMLInputElement);
    setInputValue(search, "room max temp");
    await card.updateComplete;
    expect(root.querySelectorAll('[data-row-key="lung_room_max_temp"]')).toHaveLength(1);

    // Searching an inactive manual setting auto-opens its collapsed <details> block
    setInputValue(search, "manuell temperatur");
    await card.updateComplete;
    expect(mustQuery(root, '[data-inactive-group="manual_targets"]', HTMLDetailsElement).open).toBe(
      true,
    );
    setInputValue(search, "");
    await card.updateComplete;

    // Standalone single topic-group scope renders cleanly without Master-Detail rail
    const singleGroupPayload: SettingsCatalogPayload = {
      ...payload,
      scope: "exhaust",
      global_group: null,
      growboxes: [{ ...payload.growboxes[0], groups: [payload.growboxes[0].groups[0]] }],
    };
    card.setConfig({
      type: "custom:kraut-control-settings-card",
      scope: "exhaust",
      growbox: "Tent 1",
      language: "de",
    });
    card.hass = createMockHass({
      language: "de",
      user: { id: "admin", is_admin: true },
      states: { "number.t1_min_exh": { state: "25" }, "number.t1_max_exh": { state: "100" } },
      payload: singleGroupPayload,
    }).hass;
    await settle(card);
    expect(root.querySelector(".sh-rail")).toBeNull();
    expect(root.querySelector('[data-pair-id="exhaust_speed"]')).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 4. Inline live-entity & option edits, confirmations, validation & deep links
// ---------------------------------------------------------------------------

describe("Inline live-entity & option edits, confirmations, validation & deep links", () => {
  function buildEditFlowPayload(): SettingsCatalogPayload {
    return makeCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "entry_stage2",
          name: "Edit Flow Tent",
          status_entity_id: undefined,
          modified_count: 3,
          groups: [
            makeSettingsGroup({
              key: "sensors_placement",
              title: "Sensors & Placement",
              icon: "mdi:thermometer-lines",
              modified_count: 1,
              rows: [
                makeSettingsRow({
                  id: "entry_stage2:fusion_strategy",
                  key: "fusion_strategy",
                  group: "sensors_placement",
                  label: "Sensor fusion strategy",
                  description: "How probes combine.",
                  value_display: "Worst-case conservative",
                  default_display: "Average",
                  is_modified: true,
                  is_expert: true,
                  keywords: "fusion",
                  entry_id: "entry_stage2",
                  can_reset: true,
                  option_control: {
                    value_type: "select",
                    raw_value: "worst_case",
                    default_value: "average",
                    options: [
                      { value: "average", label: "Average" },
                      { value: "canopy_priority", label: "Canopy priority" },
                      { value: "worst_case", label: "Worst-case conservative" },
                    ],
                    mid_run_risky: true,
                    scope: "growbox",
                  },
                }),
              ],
            }),
            makeSettingsGroup({
              key: "quiet_hours",
              title: "Quiet Hours",
              icon: "mdi:weather-night",
              modified_count: 2,
              rows: [
                makeSettingsRow({
                  id: "entry_stage2:quiet_hours_enabled",
                  key: "quiet_hours_enabled",
                  group: "quiet_hours",
                  label: "Quiet-hours schedule",
                  description: "Arms quiet window.",
                  source: "live_control",
                  source_label: "Live control",
                  menu_path: "Live Config Entity",
                  default_display: "Off",
                  is_modified: true,
                  keywords: "quiet",
                  entry_id: "entry_stage2",
                  can_reset: true,
                  entity_control: {
                    entity_id: "switch.s2_quiet",
                    domain: "switch",
                    disabled_in_registry: false,
                    default_value: false,
                  },
                }),
                makeSettingsRow({
                  id: "entry_stage2:quiet_hours_start",
                  key: "quiet_hours_start",
                  group: "quiet_hours",
                  label: "Quiet-hours start",
                  description: "Start time.",
                  value_display: "21:30",
                  default_display: "22:00",
                  is_modified: true,
                  keywords: "quiet start",
                  entry_id: "entry_stage2",
                  can_reset: true,
                  option_control: {
                    value_type: "time",
                    raw_value: "21:30",
                    default_value: "22:00",
                    mid_run_risky: false,
                    scope: "growbox",
                  },
                }),
                makeSettingsRow({
                  id: "entry_stage2:quiet_max_fan_pct",
                  key: "quiet_max_fan_pct",
                  group: "quiet_hours",
                  label: "Quiet max exhaust",
                  description: "Max fan during quiet hours.",
                  value_display: "50%",
                  default_display: "50%",
                  unit: "%",
                  keywords: "quiet fan",
                  entry_id: "entry_stage2",
                  can_reset: false,
                  option_control: {
                    value_type: "number",
                    raw_value: 50,
                    default_value: 50,
                    min: 10,
                    max: 100,
                    step: 5,
                    unit: "%",
                    mid_run_risky: false,
                    scope: "growbox",
                  },
                }),
                makeSettingsRow({
                  id: "entry_stage2:propagation_dome_used",
                  key: "propagation_dome_used",
                  group: "quiet_hours",
                  label: "Propagation dome used",
                  description: "Dome toggle.",
                  value_display: "Off",
                  default_display: "Off",
                  keywords: "dome",
                  entry_id: "entry_stage2",
                  can_reset: false,
                  option_control: {
                    value_type: "bool",
                    raw_value: false,
                    default_value: false,
                    mid_run_risky: false,
                    scope: "growbox",
                  },
                }),
                makeSettingsRow({
                  id: "entry_stage2:manual_hold_minutes",
                  key: "manual_hold_minutes",
                  group: "quiet_hours",
                  label: "Manual override hold",
                  description: "Hold duration.",
                  value_display: "30 min",
                  default_display: "30 min",
                  unit: "min",
                  is_expert: true,
                  requires_reload: true,
                  keywords: "hold",
                  entry_id: "entry_stage2",
                  can_reset: false,
                  option_control: {
                    value_type: "int",
                    raw_value: 30,
                    default_value: 30,
                    min: 0,
                    max: 240,
                    step: 5,
                    unit: "min",
                    mid_run_risky: false,
                    scope: "growbox",
                  },
                }),
              ],
            }),
          ],
        }),
      ],
    });
  }

  async function mountEditFlowCard(opts?: { failNextUpdate?: boolean }) {
    const payload = buildEditFlowPayload();
    const state = { failNextUpdate: Boolean(opts?.failNextUpdate) };
    const mock = createMockHass({
      user: { id: "admin", is_admin: true },
      states: { "switch.s2_quiet": { state: "on" } },
      callWS: (msg) => {
        if (msg.type === "kraut_control/settings_catalog") return payload;
        if (msg.type === "kraut_control/update_setting") {
          if (state.failNextUpdate) {
            state.failNextUpdate = false;
            throw new Error("option rejected");
          }
          const res: SettingsUpdateResultPayload = {
            ok: true,
            entry_id: String(msg.entry_id || "global"),
            key: String(msg.key),
            value: toScalarSettingValue(msg.value),
            reloaded: msg.key === "manual_hold_minutes",
          };
          return res;
        }
        return {};
      },
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const updateCalls = () => mock.wsCalls.filter((c) => c.type === "kraut_control/update_setting");
    return { card, root: getRoot(card), mock, state, updateCalls };
  }

  it("commits live-entity number/switch/select edits with min/max clamping, surfaces errors, dispatches more-info, and handles SPA deep links", async () => {
    let failNextService = false;
    const mock = createMockHass({
      user: { id: "admin", is_admin: true },
      states: {
        "number.alpha_max_exhaust": { state: "80" },
        "switch.alpha_quiet": { state: "on" },
        "select.alpha_light_mode": { state: "manual_percent" },
      },
      payload: makeCatalogPayload(),
      callService: async () => {
        if (failNextService) {
          failNextService = false;
          throw new Error("write rejected");
        }
      },
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const root = getRoot(card);

    // Exhaust group: number decrement, increment, upper clamp (120 -> 100), lower clamp (5 -> 20)
    mustQuery(root, '[data-nav-tab="group:exhaust"]', HTMLButtonElement).click();
    await card.updateComplete;

    mustQuery(root, '[data-step-dec="number.alpha_max_exhaust"]', HTMLButtonElement).click();
    await settle(card);
    expect(mock.serviceCalls.at(-1)).toMatchObject({
      domain: "number",
      service: "set_value",
      serviceData: { entity_id: "number.alpha_max_exhaust", value: 75 },
    });

    mustQuery(root, '[data-step-inc="number.alpha_max_exhaust"]', HTMLButtonElement).click();
    await settle(card);
    expect(mock.serviceCalls.at(-1)).toMatchObject({
      domain: "number",
      service: "set_value",
      serviceData: { entity_id: "number.alpha_max_exhaust", value: 85 },
    });

    const numInput = mustQuery(
      root,
      '[data-inline-number="number.alpha_max_exhaust"]',
      HTMLInputElement,
    );
    setInputValue(numInput, "120", "change");
    await settle(card);
    expect(mock.serviceCalls.at(-1)).toMatchObject({
      domain: "number",
      service: "set_value",
      serviceData: { entity_id: "number.alpha_max_exhaust", value: 100 },
    });

    setInputValue(numInput, "5", "change");
    await settle(card);
    expect(mock.serviceCalls.at(-1)).toMatchObject({
      domain: "number",
      service: "set_value",
      serviceData: { entity_id: "number.alpha_max_exhaust", value: 20 },
    });

    // Flow-backed deep link inside Hardware & Integration triggers SPA location-changed
    let locationChanged = false;
    const locAbort = new AbortController();
    window.addEventListener(
      "location-changed",
      () => {
        locationChanged = true;
      },
      { signal: locAbort.signal },
    );
    try {
      mustQuery(root, '[data-deep-link="exhaust_fan"]', HTMLAnchorElement).click();
      expect(locationChanged).toBe(true);
      expect(window.location.pathname).toBe("/config/integrations/integration/kraut_control");
    } finally {
      locAbort.abort();
    }

    // Quiet Hours: switch toggle & dismissible service failure alert
    mustQuery(root, '[data-nav-tab="group:quiet_hours"]', HTMLButtonElement).click();
    await card.updateComplete;
    mustQuery(root, '[data-inline-switch="switch.alpha_quiet"]', HTMLButtonElement).click();
    await settle(card);
    expect(mock.serviceCalls.at(-1)).toMatchObject({
      domain: "switch",
      service: "turn_off",
      serviceData: { entity_id: "switch.alpha_quiet" },
    });

    failNextService = true;
    mustQuery(root, '[data-inline-switch="switch.alpha_quiet"]', HTMLButtonElement).click();
    await settle(card);
    const alertEl = mustQuery(root, ".kc-alert.is-error", HTMLElement);
    expect(alertEl.getAttribute("role")).toBe("alert");
    expect(alertEl.textContent).toContain("Could not update setting:");
    expect(alertEl.textContent).toContain("write rejected");
    mustQuery(alertEl, "button", HTMLButtonElement).click();
    await card.updateComplete;
    expect(root.querySelector(".kc-alert.is-error")).toBeNull();

    // More-info icon button, select change, and disabled-by-default entity CTA
    const moreInfoIds: string[] = [];
    const moreInfoAbort = new AbortController();
    card.addEventListener(
      "hass-more-info",
      (ev) => {
        if (ev instanceof CustomEvent && ev.detail && typeof ev.detail.entityId === "string") {
          moreInfoIds.push(ev.detail.entityId);
        }
      },
      { signal: moreInfoAbort.signal },
    );
    try {
      mustQuery(root, '[data-more-info="switch.alpha_quiet"]', HTMLButtonElement).click();

      mustQuery(root, '[data-nav-tab="group:light_photoperiod"]', HTMLButtonElement).click();
      await card.updateComplete;
      mustQuery(root, "[data-expert-toggle]", HTMLButtonElement).click();
      await card.updateComplete;

      const sel = mustQuery(
        root,
        '[data-inline-select="select.alpha_light_mode"]',
        HTMLSelectElement,
      );
      setSelectValue(sel, "ppfd_target");
      await settle(card);
      expect(mock.serviceCalls.at(-1)).toMatchObject({
        domain: "select",
        service: "select_option",
        serviceData: { entity_id: "select.alpha_light_mode", option: "ppfd_target" },
      });

      mustQuery(root, '[data-open-entity="number.alpha_ramp"]', HTMLButtonElement).click();
      expect(moreInfoIds).toEqual(["switch.alpha_quiet", "number.alpha_ramp"]);
    } finally {
      moreInfoAbort.abort();
    }
  });

  it("applies safe inline option edits and per-row resets immediately and surfaces WS update errors", async () => {
    const { card, root, mock, state, updateCalls } = await mountEditFlowCard();
    const toasts = collectToasts(card);
    try {
      mustQuery(root, '[data-option-switch="propagation_dome_used"]', HTMLButtonElement).click();
      await settle(card);
      expect(updateCalls().at(-1)).toEqual({
        type: "kraut_control/update_setting",
        key: "propagation_dome_used",
        reset: false,
        entry_id: "entry_stage2",
        value: true,
      });
      expect(toasts.messages.at(-1)).toBe("Updated Propagation dome used.");

      const timeInput = mustQuery(root, '[data-option-time="quiet_hours_start"]', HTMLInputElement);
      setInputValue(timeInput, "22:15", "change");
      await settle(card);
      expect(updateCalls().at(-1)).toMatchObject({ key: "quiet_hours_start", value: "22:15" });

      mustQuery(root, '[data-option-inc="quiet_max_fan_pct"]', HTMLButtonElement).click();
      await settle(card);
      expect(updateCalls().at(-1)).toMatchObject({ key: "quiet_max_fan_pct", value: 55 });

      mustQuery(root, '[data-reset-row="quiet_hours_enabled"]', HTMLButtonElement).click();
      await settle(card);
      expect(mock.serviceCalls.at(-1)).toMatchObject({
        domain: "switch",
        service: "turn_off",
        serviceData: { entity_id: "switch.s2_quiet" },
      });

      mustQuery(root, '[data-reset-row="quiet_hours_start"]', HTMLButtonElement).click();
      await settle(card);
      expect(updateCalls().at(-1)).toEqual({
        type: "kraut_control/update_setting",
        key: "quiet_hours_start",
        reset: true,
        entry_id: "entry_stage2",
      });
      expect(toasts.messages.at(-1)).toBe("Reset Quiet-hours start to default.");

      // WS update failure surfaces dismissible error alert
      state.failNextUpdate = true;
      mustQuery(root, '[data-option-dec="quiet_max_fan_pct"]', HTMLButtonElement).click();
      await settle(card);
      const errAlert = mustQuery(root, ".kc-alert.is-error", HTMLElement);
      expect(errAlert.getAttribute("role")).toBe("alert");
      expect(errAlert.textContent).toContain("Could not update setting:");
      expect(errAlert.textContent).toContain("option rejected");
    } finally {
      toasts.stop();
    }
  });

  it("gates mid-run risky and reload-required edits behind alertdialog confirm bars and snaps DOM inputs back on cancel", async () => {
    const { card, root, updateCalls } = await mountEditFlowCard();
    const toasts = collectToasts(card);
    try {
      mustQuery(root, '[data-nav-tab="group:sensors_placement"]', HTMLButtonElement).click();
      await card.updateComplete;

      const beforeRiskyCount = updateCalls().length;
      const fusionSel = mustQuery(
        root,
        '[data-option-select="fusion_strategy"]',
        HTMLSelectElement,
      );
      // Verify the persisted option carries the `selected` attribute on first render
      // (happy-dom has an append-order quirk for non-zero selected options before `.value` syncs).
      expect(
        mustQuery(fusionSel, 'option[value="worst_case"]', HTMLOptionElement).hasAttribute(
          "selected",
        ),
      ).toBe(true);
      setSelectValue(fusionSel, "canopy_priority");
      await card.updateComplete;
      expect(fusionSel.value).toBe("canopy_priority");

      expect(updateCalls()).toHaveLength(beforeRiskyCount);
      const fusionBar = mustQuery(root, '[data-confirm-bar="fusion_strategy"]', HTMLElement);
      expect(fusionBar.getAttribute("role")).toBe("alertdialog");
      expect(fusionBar.textContent).toContain("Mid-run change");
      assertAriaIntegrity(root);

      // Cancel dismisses bar and snaps DOM <select> back to persisted value
      mustQuery(fusionBar, "[data-confirm-cancel]", HTMLButtonElement).click();
      await card.updateComplete;
      expect(root.querySelector('[data-confirm-bar="fusion_strategy"]')).toBeNull();
      expect(fusionSel.value).toBe("worst_case");
      expect(updateCalls()).toHaveLength(beforeRiskyCount);

      // Risky reset also requires confirmation before dispatching reset WS call
      mustQuery(root, '[data-reset-row="fusion_strategy"]', HTMLButtonElement).click();
      await card.updateComplete;
      const resetBar = mustQuery(root, '[data-confirm-bar="fusion_strategy"]', HTMLElement);
      mustQuery(resetBar, "[data-confirm-apply]", HTMLButtonElement).click();
      await settle(card);
      expect(updateCalls().at(-1)).toEqual({
        type: "kraut_control/update_setting",
        key: "fusion_strategy",
        reset: true,
        entry_id: "entry_stage2",
      });

      // Reload-required int input snaps back on Cancel and emits reload toast on Apply
      mustQuery(root, '[data-nav-tab="group:quiet_hours"]', HTMLButtonElement).click();
      await card.updateComplete;
      mustQuery(root, "[data-expert-toggle]", HTMLButtonElement).click();
      await card.updateComplete;

      const holdInput = mustQuery(
        root,
        '[data-option-number="manual_hold_minutes"]',
        HTMLInputElement,
      );
      expect(holdInput.value).toBe("30");
      setInputValue(holdInput, "60", "change");
      await card.updateComplete;
      const cancelHoldBar = mustQuery(
        root,
        '[data-confirm-bar="manual_hold_minutes"]',
        HTMLElement,
      );
      expect(cancelHoldBar.textContent).toContain("Reloads");
      mustQuery(cancelHoldBar, "[data-confirm-cancel]", HTMLButtonElement).click();
      await card.updateComplete;
      expect(holdInput.value).toBe("30");

      mustQuery(root, '[data-option-inc="manual_hold_minutes"]', HTMLButtonElement).click();
      await card.updateComplete;
      const applyHoldBar = mustQuery(root, '[data-confirm-bar="manual_hold_minutes"]', HTMLElement);
      expect(applyHoldBar.getAttribute("role")).toBe("alertdialog");
      mustQuery(applyHoldBar, "[data-confirm-apply]", HTMLButtonElement).click();
      await settle(card);
      expect(updateCalls().at(-1)).toMatchObject({ key: "manual_hold_minutes", value: 35 });
      expect(toasts.messages.at(-1)).toBe(
        "Updated Manual override hold — integration is reloading.",
      );
    } finally {
      toasts.stop();
    }
  });

  it("focuses Cancel on risky confirm bar, cancels on Escape, reconciles on WS push, and displays pending bool candidate state", async () => {
    const baseCatalog = makeCatalogPayload();
    const riskyBoolRow = makeSettingsRow({
      id: "e_tent_a:co2_enrichment_enabled",
      key: "co2_enrichment_enabled",
      group: "exhaust",
      label: "CO2 Enrichment",
      description: "Enable CO2 dosing during light hours.",
      keywords: "co2",
      value_display: "Off",
      default_display: "Off",
      entry_id: "e_tent_a",
      option_control: {
        scope: "growbox",
        value_type: "bool",
        raw_value: false,
        default_value: false,
        mid_run_risky: true,
      },
    });
    const catalogWithBool: SettingsCatalogPayload = {
      ...baseCatalog,
      growboxes: baseCatalog.growboxes.map((box, idx) =>
        idx === 0
          ? {
              ...box,
              groups: box.groups.map((grp, gIdx) =>
                gIdx === 0 ? { ...grp, rows: [...grp.rows, riskyBoolRow] } : grp,
              ),
            }
          : box,
      ),
    };

    const mock = createMockHass<SettingsCatalogPayload>({
      user: { is_admin: true },
      payload: catalogWithBool,
      subscribe: true,
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card" },
      hass: mock.hass,
    });
    const root = getRoot(card);

    mustQuery(root, '[data-nav-tab="group:exhaust"]', HTMLButtonElement).click();
    await settle(card);

    // 1. Toggling risky bool switch shows candidate ON state and focuses Cancel
    const boolSwitch = mustQuery(
      root,
      '[data-option-switch="co2_enrichment_enabled"]',
      HTMLButtonElement,
    );
    expect(boolSwitch.getAttribute("aria-checked")).toBe("false");
    boolSwitch.click();
    await settle(card);

    expect(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]')).not.toBeNull();
    expect(boolSwitch.getAttribute("aria-checked")).toBe("true");
    expect(boolSwitch.classList.contains("is-on")).toBe(true);
    const cancelBtn = mustQuery(root, "[data-confirm-cancel]", HTMLButtonElement);
    expect(root.activeElement).toBe(cancelBtn);

    // 2. Escape closes confirm bar, snaps switch back to OFF, and restores focus to switch
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]')).toBeNull();
    expect(boolSwitch.getAttribute("aria-checked")).toBe("false");
    expect(root.activeElement).toBe(boolSwitch);

    // 3. Reopening and toggling switch back to persisted value cancels cleanly
    boolSwitch.click();
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]')).not.toBeNull();
    boolSwitch.click();
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]')).toBeNull();

    // 4. External WS push mutating the underlying option reconciles and closes stale confirm bar
    boolSwitch.click();
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]')).not.toBeNull();
    mock.pushEvent({
      ...catalogWithBool,
      growboxes: catalogWithBool.growboxes.map((box, idx) =>
        idx === 0
          ? {
              ...box,
              groups: box.groups.map((grp, gIdx) =>
                gIdx === 0
                  ? {
                      ...grp,
                      rows: grp.rows.map((row) =>
                        row.id === riskyBoolRow.id && row.option_control
                          ? {
                              ...row,
                              value_display: "On",
                              option_control: { ...row.option_control, raw_value: true },
                            }
                          : row,
                      ),
                    }
                  : grp,
              ),
            }
          : box,
      ),
    });
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="co2_enrichment_enabled"]')).toBeNull();
  });

  it("guards empty/no-op edits, renders mixed global bool & scoped ARIA labels, steps +/- confirms, and suppresses in-flight races on scope change", async () => {
    const slowStep = createDeferred<void>();
    const catalog = makeCatalogPayload({
      global_group: makeSettingsGroup({
        key: "global",
        title: "All Growboxes (Global)",
        icon: "mdi:earth",
        modified_count: 1,
        rows: [
          makeSettingsRow({
            id: "global:register_sidebar_dashboard",
            key: "register_sidebar_dashboard",
            group: "global",
            label: "Sidebar dashboard",
            description: "Automatically register KrautControl in the sidebar.",
            value_display: "Mixed (1/2 growboxes)",
            default_display: "On",
            is_modified: true,
            keywords: "sidebar dashboard",
            entry_id: "global",
            can_reset: true,
            option_control: {
              value_type: "bool",
              raw_value: true,
              default_value: true,
              mid_run_risky: false,
              scope: "global",
            },
          }),
        ],
      }),
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "entry_step",
          name: "Stepper Tent",
          phase_label: "Early Flower",
          status_entity_id: undefined,
          modified_count: 1,
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Light & Photoperiod",
              icon: "mdi:white-balance-sunny",
              modified_count: 1,
              rows: [
                makeSettingsRow({
                  id: "entry_step:max_light_intensity",
                  key: "max_light_intensity",
                  group: "light_photoperiod",
                  label: "Max light intensity",
                  description: "Upper brightness cap.",
                  source: "live_control",
                  source_label: "Live control",
                  menu_path: "Live Config Entity",
                  value_display: "80%",
                  default_display: "100%",
                  unit: "%",
                  is_modified: true,
                  keywords: "light",
                  entry_id: "entry_step",
                  can_reset: true,
                  entity_control: {
                    entity_id: "number.step_max_light",
                    domain: "number",
                    min: 10,
                    max: 100,
                    step: 5,
                    unit: "%",
                    disabled_in_registry: false,
                    default_value: 100,
                  },
                }),
                makeSettingsRow({
                  id: "entry_step:heat_limited_light_max_cut_pct",
                  key: "heat_limited_light_max_cut_pct",
                  group: "light_photoperiod",
                  label: "Heat-limited light cut",
                  description: "P3 heat dimming budget.",
                  menu_path: "Options",
                  value_display: "0%",
                  default_display: "0%",
                  unit: "%",
                  is_expert: true,
                  keywords: "heat cut",
                  entry_id: "entry_step",
                  can_reset: false,
                  option_control: {
                    value_type: "number",
                    raw_value: 0,
                    default_value: 0,
                    min: 0,
                    max: 20,
                    step: 1,
                    unit: "%",
                    mid_run_risky: true,
                    scope: "growbox",
                  },
                }),
                makeSettingsRow({
                  id: "entry_step:quiet_hours_start",
                  key: "quiet_hours_start",
                  group: "light_photoperiod",
                  label: "Quiet-hours start",
                  description: "Start time.",
                  menu_path: "Options",
                  value_display: "22:00",
                  default_display: "22:00",
                  keywords: "quiet start",
                  entry_id: "entry_step",
                  can_reset: false,
                  option_control: {
                    value_type: "time",
                    raw_value: "22:00",
                    default_value: "22:00",
                    mid_run_risky: false,
                    scope: "growbox",
                  },
                }),
              ],
            }),
          ],
        }),
      ],
    });

    const mock = createMockHass<SettingsCatalogPayload>({
      user: { is_admin: true },
      states: { "number.step_max_light": { state: "80" } },
      payload: catalog,
      subscribe: true,
      callService: async (_domain, _service, data) => {
        if (data?.value === 75) {
          await slowStep.promise;
          throw new Error("late failure after scope change");
        }
      },
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const root = getRoot(card);

    // Global scope option displays modified count and mixed value chip
    const scopeSel = mustQuery(root, "[data-scope-select]", HTMLSelectElement);
    expect(mustQuery(scopeSel, 'option[value="global"]', HTMLOptionElement).textContent).toContain(
      "(1)",
    );
    setSelectValue(scopeSel, "global");
    await settle(card);
    expect(mustQuery(root, "[data-mixed-value]", HTMLElement).textContent?.trim()).toBe(
      "Mixed (1/2 growboxes)",
    );

    setSelectValue(scopeSel, "entry_step");
    await settle(card);
    mustQuery(root, "[data-expert-toggle]", HTMLButtonElement).click();
    await settle(card);

    expect(
      mustQuery(root, '[data-more-info="number.step_max_light"]', HTMLButtonElement).getAttribute(
        "aria-label",
      ),
    ).toContain("Max light intensity");
    expect(
      mustQuery(root, '[data-reset-row="max_light_intensity"]', HTMLButtonElement).getAttribute(
        "aria-label",
      ),
    ).toContain("100%");

    // Empty and no-op edits snap back without firing service or WS calls
    const liveInput = mustQuery(
      root,
      '[data-inline-number="number.step_max_light"]',
      HTMLInputElement,
    );
    setInputValue(liveInput, "", "change");
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(0);
    expect(liveInput.value).toBe("80");

    setInputValue(liveInput, "80", "change");
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(0);

    const optInput = mustQuery(
      root,
      '[data-option-number="heat_limited_light_max_cut_pct"]',
      HTMLInputElement,
    );
    setInputValue(optInput, "", "change");
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="heat_limited_light_max_cut_pct"]')).toBeNull();
    expect(optInput.value).toBe("0");

    const timeInput = mustQuery(root, '[data-option-time="quiet_hours_start"]', HTMLInputElement);
    setInputValue(timeInput, "", "change");
    await settle(card);
    expect(timeInput.value).toBe("22:00");
    expect(mock.wsCalls.filter((c) => c.type === "kraut_control/update_setting")).toHaveLength(0);

    // Repeated +/- stepping advances preview (0 -> 1 -> 2 -> 1 -> 0) and cancels bar at 0
    const incBtn = mustQuery(
      root,
      '[data-option-inc="heat_limited_light_max_cut_pct"]',
      HTMLButtonElement,
    );
    const decBtn = mustQuery(
      root,
      '[data-option-dec="heat_limited_light_max_cut_pct"]',
      HTMLButtonElement,
    );
    expect(decBtn.disabled).toBe(true);

    incBtn.click();
    await settle(card);
    expect(optInput.value).toBe("1");
    expect(decBtn.disabled).toBe(false);
    expect(
      mustQuery(root, '[data-confirm-bar="heat_limited_light_max_cut_pct"]', HTMLElement)
        .textContent,
    ).toContain("1%");

    incBtn.click();
    await settle(card);
    expect(optInput.value).toBe("2");
    expect(
      mustQuery(root, '[data-confirm-bar="heat_limited_light_max_cut_pct"]', HTMLElement)
        .textContent,
    ).toContain("2%");

    decBtn.click();
    await settle(card);
    expect(optInput.value).toBe("1");
    decBtn.click();
    await settle(card);
    expect(optInput.value).toBe("0");
    expect(root.querySelector('[data-confirm-bar="heat_limited_light_max_cut_pct"]')).toBeNull();

    // Target change while a service call is in flight suppresses late error banner
    mustQuery(root, '[data-step-dec="number.step_max_light"]', HTMLButtonElement).click();
    await settle(card);
    card.setConfig({ type: "custom:kraut-control-settings-card", scope: "global", language: "en" });
    slowStep.resolve();
    await settle(card);
    expect(root.querySelector(".kc-alert.is-error")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 5. Settings JSON export/import portability drawer
// ---------------------------------------------------------------------------

describe("Settings JSON export/import portability drawer", () => {
  function buildPortabilityCatalog(): SettingsCatalogPayload {
    return makeCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "entry_port",
          name: "Edit Flow Tent",
          status_entity_id: undefined,
          modified_count: 2,
          groups: [
            makeSettingsGroup({
              key: "quiet_hours",
              title: "Quiet Hours",
              icon: "mdi:weather-night",
              modified_count: 2,
              rows: [
                makeSettingsRow({
                  id: "entry_port:quiet_hours_start",
                  key: "quiet_hours_start",
                  group: "quiet_hours",
                  label: "Quiet-hours start",
                  value_display: "21:30",
                  default_display: "22:00",
                  is_modified: true,
                  entry_id: "entry_port",
                }),
              ],
            }),
          ],
        }),
      ],
    });
  }

  it("opens drawer with ARIA linkage, copies exact JSON, downloads blob with filename, previews diff & confirms risky imports, and surfaces validation errors", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const copiedTexts: string[] = [];
    let failCopy = false;
    stubClipboard(async (text) => {
      if (failCopy) {
        throw new Error("clipboard denied");
      }
      copiedTexts.push(text);
    });
    const urls = stubObjectUrls("blob:port-");

    const downloadedFilenames: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloadedFilenames.push(this.download);
    });

    const exportResp: SettingsExportPayload = {
      schema_version: 1,
      exported_at_utc: "2026-06-15T12:00:00+00:00",
      growbox: "Edit Flow Tent",
      entry_id: "entry_port",
      diff_count: 2,
      diff: { fusion_strategy: "worst_case", quiet_hours_start: "21:30" },
      all_settings: { fusion_strategy: "worst_case", quiet_hours_start: "21:30" },
    };

    let nextImportResp: SettingsImportResultPayload = {
      ok: true,
      dry_run: true,
      entry_id: "entry_port",
      applied_count: 0,
      skipped_keys: ["temp_sensors"],
      invalid_keys: {},
      changes: [
        {
          key: "fusion_strategy",
          label: "Sensor fusion strategy",
          current_display: "Worst-case conservative",
          next_display: "Average",
          mid_run_risky: true,
          requires_reload: false,
        },
      ],
      requires_reload: false,
      has_mid_run_risky: true,
    };

    const payload = buildPortabilityCatalog();
    const mock = createMockHass({
      user: { id: "admin", is_admin: true },
      callWS: (msg) => {
        if (msg.type === "kraut_control/settings_catalog") return payload;
        if (msg.type === "kraut_control/export_settings") return exportResp;
        if (msg.type === "kraut_control/import_settings") {
          return {
            ...nextImportResp,
            dry_run: Boolean(msg.dry_run),
            applied_count: msg.dry_run ? 0 : nextImportResp.changes.length,
          };
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const root = getRoot(card);
    const toasts = collectToasts(card);
    try {
      const toggleBtn = mustQuery(
        root,
        '[data-portability-toggle="entry_port"]',
        HTMLButtonElement,
      );
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
      expect(toggleBtn.getAttribute("aria-controls")).toBeNull();
      expect(root.querySelector('[data-portability-drawer="entry_port"]')).toBeNull();

      toggleBtn.click();
      await settle(card);
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
      const drawer = mustQuery(root, '[data-portability-drawer="entry_port"]', HTMLElement);
      expect(toggleBtn.getAttribute("aria-controls")).toBe(drawer.id);
      expect(mustQuery(root, "[data-export-summary]", HTMLElement).textContent).toContain(
        "2 modified",
      );
      assertAriaIntegrity(root);

      // Copy writes exact parseable export payload & emits toast
      mustQuery(root, "[data-export-copy]", HTMLButtonElement).click();
      await settle(card);
      expect(copiedTexts).toHaveLength(1);
      expect(JSON.parse(copiedTexts[0])).toEqual(exportResp);
      expect(toasts.messages.at(-1)).toBe("Settings JSON copied to clipboard.");

      // Clipboard rejection surfaces copy_error alert
      failCopy = true;
      mustQuery(root, "[data-export-copy]", HTMLButtonElement).click();
      await settle(card);
      expect(mustQuery(root, ".kc-alert.is-error", HTMLElement).textContent).toContain(
        "Could not copy settings JSON to clipboard.",
      );
      failCopy = false;

      // Download creates blob URL, sets exact sanitized filename, emits toast, and revokes blob
      mustQuery(root, "[data-export-download]", HTMLButtonElement).click();
      expect(urls.created).toEqual(["blob:port-1"]);
      expect(downloadedFilenames).toEqual(["kraut-control-settings-edit-flow-tent.json"]);
      expect(toasts.messages.at(-1)).toBe("Downloaded settings JSON for Edit Flow Tent.");
      vi.advanceTimersByTime(1000);
      expect(urls.revoked).toEqual(["blob:port-1"]);

      // Broken JSON surfaces parse error and marks textarea aria-invalid="true"
      const ta = mustQuery(root, "[data-import-textarea]", HTMLTextAreaElement);
      setInputValue(ta, "{broken");
      await card.updateComplete;
      mustQuery(root, "[data-import-preview-btn]", HTMLButtonElement).click();
      await settle(card);
      expect(mustQuery(root, "[data-import-error]", HTMLElement).textContent).toContain(
        "Invalid JSON syntax:",
      );
      expect(ta.getAttribute("aria-invalid")).toBe("true");
      assertAriaIntegrity(root);

      // Valid JSON previews diff table + skipped keys, gates risky apply behind alertdialog + Escape
      setInputValue(ta, JSON.stringify({ fusion_strategy: "average", temp_sensors: ["sensor.x"] }));
      await card.updateComplete;
      mustQuery(root, "[data-import-preview-btn]", HTMLButtonElement).click();
      await settle(card);
      expect(root.querySelector("[data-import-diff-table]")).not.toBeNull();
      expect(mustQuery(root, "[data-import-skipped]", HTMLElement).textContent).toContain(
        "temp_sensors",
      );
      const diffRow = mustQuery(root, '[data-diff-key="fusion_strategy"]', HTMLElement);
      expect(diffRow.textContent).toContain("Worst-case conservative");
      expect(diffRow.textContent).toContain("Average");

      mustQuery(root, "[data-import-apply-btn]", HTMLButtonElement).click();
      await settle(card);
      const confirmBar = mustQuery(root, "[data-import-confirm-bar]", HTMLElement);
      expect(confirmBar.getAttribute("role")).toBe("alertdialog");
      assertAriaIntegrity(root);
      expect(
        mock.wsCalls.find((c) => c.type === "kraut_control/import_settings" && c.dry_run === false),
      ).toBeUndefined();

      // Escape dismisses import confirmation without applying
      drawer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await settle(card);
      expect(root.querySelector("[data-import-confirm-bar]")).toBeNull();

      // Confirm apply executes dry_run: false and clears textarea
      mustQuery(root, "[data-import-apply-btn]", HTMLButtonElement).click();
      await settle(card);
      mustQuery(root, "[data-import-confirm-apply]", HTMLButtonElement).click();
      await settle(card);
      expect(
        mock.wsCalls.find((c) => c.type === "kraut_control/import_settings" && c.dry_run === false),
      ).toMatchObject({ entry_id: "entry_port", dry_run: false });
      expect(ta.value).toBe("");

      // Backend validation error code maps to localized message and hides Apply button
      nextImportResp = {
        ok: false,
        dry_run: true,
        entry_id: "entry_port",
        applied_count: 0,
        skipped_keys: [],
        invalid_keys: { quiet_max_fan_pct: "out_of_range" },
        changes: [],
        requires_reload: false,
        has_mid_run_risky: false,
      };
      setInputValue(ta, JSON.stringify({ quiet_max_fan_pct: 999 }));
      await card.updateComplete;
      mustQuery(root, "[data-import-preview-btn]", HTMLButtonElement).click();
      await settle(card);
      expect(mustQuery(root, "[data-import-invalid]", HTMLElement).textContent).toContain(
        "Value is outside the allowed range.",
      );
      expect(ta.getAttribute("aria-invalid")).toBe("true");
      expect(root.querySelector("[data-import-apply-btn]")).toBeNull();

      // No-changes dry-run renders status hint without Apply button
      nextImportResp = {
        ok: true,
        dry_run: true,
        entry_id: "entry_port",
        applied_count: 0,
        skipped_keys: [],
        invalid_keys: {},
        changes: [],
        requires_reload: false,
        has_mid_run_risky: false,
      };
      setInputValue(ta, JSON.stringify({ quiet_hours_start: "21:30" }));
      await card.updateComplete;
      mustQuery(root, "[data-import-preview-btn]", HTMLButtonElement).click();
      await settle(card);
      expect(mustQuery(root, "[data-import-no-changes]", HTMLElement).textContent).toContain(
        "already match current values",
      );
      expect(root.querySelector("[data-import-apply-btn]")).toBeNull();

      // Closing drawer removes it and resets aria-expanded
      toggleBtn.click();
      await card.updateComplete;
      expect(root.querySelector('[data-portability-drawer="entry_port"]')).toBeNull();
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
    } finally {
      toasts.stop();
    }
  });

  it("guards cross-growbox export races, surfaces non-ok import failure, diffs subscribed hass ticks, and delays blob revoke", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const urls = stubObjectUrls(() => "blob:settings-export");

    const catalog = makeCatalogPayload();
    const entryA = catalog.growboxes[0];
    const entryB = catalog.growboxes[1];
    const exportADeferred = createDeferred<SettingsExportPayload>();

    const mock = createMockHass<SettingsCatalogPayload>({
      user: { is_admin: true },
      states: { "sensor.unrelated": { state: "1" } },
      payload: catalog,
      subscribe: true,
      callWS: async (msg) => {
        if (msg.type === "kraut_control/export_settings") {
          if (msg.entry_id === entryA.entry_id) {
            return await exportADeferred.promise;
          }
          const respB: SettingsExportPayload = {
            schema_version: 1,
            exported_at_utc: "2026-06-15T12:00:00+00:00",
            growbox: entryB.name,
            entry_id: entryB.entry_id,
            diff_count: 1,
            diff: { fusion_strategy: "median" },
            all_settings: { fusion_strategy: "median" },
          };
          return respB;
        }
        if (msg.type === "kraut_control/import_settings") {
          if (msg.dry_run) {
            const preview: SettingsImportResultPayload = {
              ok: true,
              dry_run: true,
              entry_id: entryB.entry_id,
              applied_count: 0,
              skipped_keys: [],
              invalid_keys: {},
              changes: [
                {
                  key: "fusion_strategy",
                  label: "Sensor fusion strategy",
                  current_display: "Average",
                  next_display: "Median",
                  requires_reload: false,
                  mid_run_risky: false,
                },
              ],
              requires_reload: false,
              has_mid_run_risky: false,
            };
            return preview;
          }
          const failed: SettingsImportResultPayload = {
            ok: false,
            dry_run: false,
            entry_id: entryB.entry_id,
            applied_count: 0,
            skipped_keys: [],
            invalid_keys: {},
            changes: [],
            requires_reload: false,
            has_mid_run_risky: false,
          };
          return failed;
        }
        return catalog;
      },
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card" },
      hass: mock.hass,
    });
    const root = getRoot(card);

    // 1) Subscribed hass tick with unrelated entity must NOT trigger redundant re-renders
    const updateSpy = vi.spyOn(card, "requestUpdate");
    card.hass = { ...mock.hass, states: { "sensor.unrelated": { state: "2" } } };
    await card.updateComplete;
    expect(updateSpy).not.toHaveBeenCalled();
    updateSpy.mockRestore();

    // 2) Cross-growbox export race: Tent A resolving after switching to Tent B is ignored
    mustQuery(root, `[data-portability-toggle="${entryA.entry_id}"]`, HTMLButtonElement).click();
    await card.updateComplete;
    const scopeSel = mustQuery(root, "[data-scope-select]", HTMLSelectElement);
    setSelectValue(scopeSel, entryB.entry_id);
    await card.updateComplete;
    mustQuery(root, `[data-portability-toggle="${entryB.entry_id}"]`, HTMLButtonElement).click();
    await settle(card);

    exportADeferred.resolve({
      schema_version: 1,
      exported_at_utc: "2026-06-15T12:00:00+00:00",
      growbox: entryA.name,
      entry_id: entryA.entry_id,
      diff_count: 5,
      diff: { fusion_strategy: "trimmed_mean" },
      all_settings: { fusion_strategy: "trimmed_mean" },
    });
    await settle(card);
    const summaryEl = mustQuery(
      root,
      `[data-portability-drawer="${entryB.entry_id}"] [data-export-summary]`,
      HTMLElement,
    );
    expect(summaryEl.textContent).toContain("1 modified");
    expect(summaryEl.textContent).not.toContain("5");

    // 3) Export download delays URL.revokeObjectURL by 1000ms for Safari/iOS compatibility
    const downloadedFiles: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloadedFiles.push(this.download);
    });
    mustQuery(root, "[data-export-download]", HTMLButtonElement).click();
    expect(urls.created).toEqual(["blob:settings-export"]);
    expect(downloadedFiles).toEqual(["kraut-control-settings-tent-beta.json"]);
    vi.advanceTimersByTime(999);
    expect(urls.revoked).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(urls.revoked).toEqual(["blob:settings-export"]);

    // 4) Non-ok apply response with empty invalid_keys surfaces explicit error (not no-changes)
    const ta = mustQuery(root, "[data-import-textarea]", HTMLTextAreaElement);
    setInputValue(ta, JSON.stringify({ fusion_strategy: "median" }));
    await card.updateComplete;
    mustQuery(root, "[data-import-preview-btn]", HTMLButtonElement).click();
    await settle(card);
    mustQuery(root, "[data-import-apply-btn]", HTMLButtonElement).click();
    await settle(card);
    expect(mustQuery(root, "[data-import-failed]", HTMLElement).textContent).toContain(
      "Import could not be applied.",
    );
    expect(root.querySelector("[data-import-no-changes]")).toBeNull();
  });

  it("rejects oversized/unsupported files, loads valid JSON files, auto-refreshes export on push, and ignores detached file reads", async () => {
    const catalog = buildPortabilityCatalog();
    const mock = createMockHass<SettingsCatalogPayload>({
      user: { is_admin: true },
      payload: catalog,
      subscribe: true,
      callWS: (msg) => {
        if (msg.type === "kraut_control/export_settings") {
          const resp: SettingsExportPayload = {
            schema_version: 1,
            exported_at_utc: "2026-06-15T12:00:00+00:00",
            growbox: "Edit Flow Tent",
            entry_id: "entry_port",
            diff_count: 1,
            diff: {},
            all_settings: {},
          };
          return resp;
        }
        return catalog;
      },
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const root = getRoot(card);

    mustQuery(root, '[data-portability-toggle="entry_port"]', HTMLButtonElement).click();
    await settle(card);

    const fileInput = mustQuery(root, "[data-import-file]", HTMLInputElement);

    // Oversized file rejected before reading
    setFileInputFiles(fileInput, [
      {
        size: MAX_IMPORT_FILE_BYTES + 1,
        name: "huge.json",
        type: "application/json",
        text: async () => "{}",
      },
    ]);
    fileInput.dispatchEvent(new Event("change"));
    await settle(card);
    expect(mustQuery(root, "[data-import-error]", HTMLElement).textContent).toContain("256 KB");
    expect(
      mustQuery(root, "[data-import-textarea]", HTMLTextAreaElement).getAttribute("aria-invalid"),
    ).toBe("true");

    // Unsupported file type/extension rejected
    setFileInputFiles(fileInput, [
      { size: 64, name: "photo.png", type: "image/png", text: async () => "{}" },
    ]);
    fileInput.dispatchEvent(new Event("change"));
    await settle(card);
    expect(mustQuery(root, "[data-import-error]", HTMLElement).textContent).toContain(
      "Unsupported file type (.json expected).",
    );

    // Valid JSON file populates textarea and clears errors
    setFileInputFiles(fileInput, [
      {
        size: 32,
        name: "tent.json",
        type: "application/json",
        text: async () => '{"quiet_hours_start":"21:00"}',
      },
    ]);
    fileInput.dispatchEvent(new Event("change"));
    await settle(card);
    const textarea = mustQuery(root, "[data-import-textarea]", HTMLTextAreaElement);
    expect(textarea.value).toBe('{"quiet_hours_start":"21:00"}');
    expect(root.querySelector("[data-import-error]")).toBeNull();

    // Catalog push while drawer is open silently refreshes export data
    const exportCountBefore = mock.wsCalls.filter(
      (c) => c.type === "kraut_control/export_settings",
    ).length;
    mock.pushEvent(catalog);
    await settle(card);
    expect(mock.wsCalls.filter((c) => c.type === "kraut_control/export_settings")).toHaveLength(
      exportCountBefore + 1,
    );

    // Detached file read (both resolve and reject after card.remove()) is ignored
    setInputValue(textarea, "");
    await card.updateComplete;

    const firstRead = createDeferred<string>();
    setFileInputFiles(fileInput, [
      { size: 32, name: "a.json", type: "application/json", text: () => firstRead.promise },
    ]);
    fileInput.dispatchEvent(new Event("change"));
    card.remove();
    firstRead.resolve('{"quiet_hours_start":"20:00"}');
    await settle(card);
    expect(textarea.value).toBe("");
    expect(root.querySelector("[data-import-error]")).toBeNull();

    document.body.appendChild(card);
    await settle(card);
    const secondRead = createDeferred<string>();
    setFileInputFiles(fileInput, [
      { size: 32, name: "b.json", type: "application/json", text: () => secondRead.promise },
    ]);
    fileInput.dispatchEvent(new Event("change"));
    card.remove();
    secondRead.reject(new Error("read aborted"));
    await settle(card);
    expect(root.querySelector("[data-import-error]")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 6. Gradual lights-on shift scheduling & DE localization
// ---------------------------------------------------------------------------

describe("Gradual lights-on shift scheduling & DE localization", () => {
  it("validates shift inputs and completes schedule, alertdialog confirm, active-shift display, and cancel with focus restoration", async () => {
    // Pure validator checks: exact bounds 5/120, integer step 12, empty/non-integer/out-of-range, invalid HH:MM
    expect(validateLightsOnShiftInput("08:00", "30", "06:00")).toMatchObject({
      valid: true,
      normalizedTarget: "08:00",
      stepMinutes: 30,
      sameAsCurrent: false,
    });
    expect(validateLightsOnShiftInput("08:00", "5", "06:00")).toMatchObject({
      valid: true,
      stepMinutes: 5,
    });
    expect(validateLightsOnShiftInput("08:00", "120", "06:00")).toMatchObject({
      valid: true,
      stepMinutes: 120,
    });
    expect(validateLightsOnShiftInput("08:00", "12", "06:00")).toMatchObject({
      valid: true,
      stepMinutes: 12,
    });
    expect(validateLightsOnShiftInput("08:00", "", "06:00").valid).toBe(false);
    expect(validateLightsOnShiftInput("08:00", "   ", "06:00").stepValid).toBe(false);
    expect(validateLightsOnShiftInput("08:00", "4", "06:00").stepValid).toBe(false);
    expect(validateLightsOnShiftInput("08:00", "121", "06:00").stepValid).toBe(false);
    expect(validateLightsOnShiftInput("08:00", "15.5", "06:00").stepValid).toBe(false);
    expect(validateLightsOnShiftInput("06:00", "30", "06:00")).toMatchObject({
      valid: false,
      sameAsCurrent: true,
    });
    expect(validateLightsOnShiftInput("24:00", "30", "06:00").timeValid).toBe(false);
    expect(validateLightsOnShiftInput("99:99", "30", "06:00").timeValid).toBe(false);
    expect(validateLightsOnShiftInput("bad", "30", "06:00").timeValid).toBe(false);

    const lightCatalog = makeCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "e_light_1",
          name: "Flower Tent",
          status_entity_id: "sensor.flower_tent_status",
          view_path: "/kraut-control/flower-tent",
          active_lights_on_shift: null,
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Light & Photoperiod",
              icon: "mdi:white-balance-sunny",
              rows: [
                makeSettingsRow({
                  id: "e_light_1:lights_on_time",
                  key: "lights_on_time",
                  group: "light_photoperiod",
                  label: "Lights-on time",
                  description: "Configured daily start of photoperiod.",
                  value_display: "06:00",
                  default_display: "06:00",
                  entry_id: "e_light_1",
                }),
              ],
            }),
          ],
        }),
      ],
    });

    const mock = createMockHass<SettingsCatalogPayload>({
      language: "en",
      user: { id: "admin", is_admin: true },
      payload: lightCatalog,
      subscribe: true,
    });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const root = getRoot(card);

    // Context bar interpolates growbox name cleanly (never literal "{growbox}")
    const openTentBtn = mustQuery(root, '[data-open-operational="growbox"]', HTMLButtonElement);
    expect(openTentBtn.textContent).toContain("Open Flower Tent");
    expect(openTentBtn.textContent).not.toContain("{growbox}");

    // Panel starts closed; toggle opens it
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();
    const toggleBtn = mustQuery(root, '[data-settings-shift-toggle="true"]', HTMLButtonElement);
    toggleBtn.click();
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).not.toBeNull();

    // Initially target matches current 06:00 -> Schedule disabled, #sh-shift-same-time-note linked
    const getSchedBtn = () =>
      mustQuery(root, '[data-shift-schedule-btn="true"]', HTMLButtonElement);
    const timeIn = mustQuery(root, '[data-shift-target-time="true"]', HTMLInputElement);
    const stepIn = mustQuery(root, '[data-shift-step-minutes="true"]', HTMLInputElement);
    expect(stepIn.getAttribute("step")).toBe("1");
    expect(getSchedBtn().disabled).toBe(true);
    const sameNoteRegion = mustGetById(root, "sh-shift-same-time-note", HTMLElement);
    expect(sameNoteRegion.getAttribute("role")).toBe("status");
    expect(timeIn.getAttribute("aria-describedby")).toBe("sh-shift-same-time-note");
    expect(root.querySelector('[data-shift-same-time="true"]')).not.toBeNull();

    // Simultaneous invalid time + empty step link to distinct error IDs inside live alert region
    Object.defineProperty(timeIn, "value", { value: "24:00", configurable: true, writable: true });
    try {
      timeIn.dispatchEvent(new Event("input"));
      setInputValue(stepIn, "");
      await settle(card);
      expect(getSchedBtn().disabled).toBe(true);
      expect(timeIn.getAttribute("aria-describedby")).toBe("sh-shift-time-err");
      expect(stepIn.getAttribute("aria-describedby")).toBe("sh-shift-step-err");
      expect(root.getElementById("sh-shift-time-err")).not.toBeNull();
      expect(root.getElementById("sh-shift-step-err")).not.toBeNull();
      assertAriaIntegrity(root);
    } finally {
      Reflect.deleteProperty(timeIn, "value");
    }

    // Valid target + non-multiple-of-5 step enables Schedule -> alertdialog confirm -> Escape -> confirm
    setInputValue(timeIn, "08:00");
    setInputValue(stepIn, "12");
    await settle(card);
    expect(getSchedBtn().disabled).toBe(false);

    getSchedBtn().click();
    await settle(card);
    const confirmBar = mustQuery(root, '[data-shift-confirm-bar="true"]', HTMLElement);
    expect(confirmBar.getAttribute("role")).toBe("alertdialog");
    expect(confirmBar.textContent).toContain("06:00");
    expect(confirmBar.textContent).toContain("08:00");
    expect(confirmBar.textContent).toContain("12 min/day");
    assertAriaIntegrity(root);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[data-shift-confirm-bar="true"]')).toBeNull();

    getSchedBtn().click();
    await settle(card);
    mustQuery(root, '[data-shift-confirm-yes="true"]', HTMLButtonElement).click();
    await settle(card);
    expect(mock.serviceCalls).toEqual([
      {
        domain: "kraut_control",
        service: "shift_lights_on_time",
        serviceData: { target_time: "08:00", max_minutes_per_day: 12, cancel: false },
        target: { entity_id: "sensor.flower_tent_status" },
      },
    ]);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();

    // Push active shift -> summary + inline cancel confirmation + focus restoration to toggle
    mock.pushEvent({
      ...lightCatalog,
      growboxes: [
        {
          ...lightCatalog.growboxes[0],
          active_lights_on_shift: {
            start_time: "06:00",
            current_time: "06:20",
            target_time: "08:00",
            max_minutes_per_day: 20,
            direction: "later",
            completed_steps: 1,
            total_steps: 6,
          },
        },
      ],
    });
    await settle(card);
    const activeShiftEl = mustQuery(root, '[data-settings-active-shift="true"]', HTMLElement);
    expect(activeShiftEl.textContent).toContain("06:20 → 08:00");
    expect(activeShiftEl.textContent).toContain("1/6");
    expect(activeShiftEl.textContent).toContain("20 min/day");

    const cancelBtn = mustQuery(root, '[data-settings-cancel-shift="true"]', HTMLButtonElement);
    cancelBtn.click();
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(1);
    expect(cancelBtn.getAttribute("aria-expanded")).toBe("true");
    const cancelConfirmBar = mustQuery(root, '[data-shift-cancel-confirm-bar="true"]', HTMLElement);
    expect(cancelConfirmBar.getAttribute("role")).toBe("alertdialog");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[data-shift-cancel-confirm-bar="true"]')).toBeNull();

    cancelBtn.click();
    await settle(card);
    const focusSpy = vi.spyOn(
      mustQuery(root, '[data-settings-shift-toggle="true"]', HTMLButtonElement),
      "focus",
    );
    mustQuery(root, '[data-shift-cancel-confirm-yes="true"]', HTMLButtonElement).click();
    await settle(card);
    expect(mock.serviceCalls).toHaveLength(2);
    expect(mock.serviceCalls[1]).toEqual({
      domain: "kraut_control",
      service: "shift_lights_on_time",
      serviceData: { cancel: true },
      target: { entity_id: "sensor.flower_tent_status" },
    });
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });

  it("handles DE formatting, shift error banners, Escape priority, cross-scope search shifts, watch-key updates, and disconnect busy reset", async () => {
    let failService = true;
    const multiCatalog = makeCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "tent_1",
          name: "Tent One",
          status_entity_id: "sensor.t1_status",
          view_path: null,
          active_lights_on_shift: {
            start_time: "06:00",
            current_time: "06:15",
            target_time: "08:00",
            max_minutes_per_day: 15,
            direction: "later",
            completed_steps: 1,
            total_steps: 8,
          },
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Licht & Photoperiode",
              icon: "mdi:white-balance-sunny",
              rows: [
                makeSettingsRow({
                  id: "tent_1:lights_on_time",
                  key: "lights_on_time",
                  group: "light_photoperiod",
                  label: "Einschaltzeit",
                  value_display: "06:00",
                  entry_id: "tent_1",
                  keywords: "lights on einschaltzeit",
                }),
                makeSettingsRow({
                  id: "tent_1:propagation_dome",
                  key: "propagation_dome",
                  group: "light_photoperiod",
                  label: "Anzuchthaube",
                  value_display: "Aus",
                  entry_id: "tent_1",
                  requires_reload: true,
                  option_control: {
                    value_type: "bool",
                    raw_value: false,
                    default_value: false,
                    mid_run_risky: true,
                    scope: "growbox",
                  },
                }),
                makeSettingsRow({
                  id: "tent_1:light_pct",
                  key: "light_pct",
                  group: "light_photoperiod",
                  label: "Lichtleistung",
                  value_display: "80\u00a0%",
                  entry_id: "tent_1",
                  entity_control: {
                    entity_id: "number.t1_light",
                    domain: "number",
                    min: 0,
                    max: 100,
                    step: 5,
                    unit: "%",
                    disabled_in_registry: false,
                  },
                }),
              ],
            }),
            makeSettingsGroup({
              key: "exhaust",
              title: "Abluft",
              icon: "mdi:fan",
              rows: [
                makeSettingsRow({
                  id: "tent_1:max_exhaust",
                  key: "max_exhaust",
                  group: "exhaust",
                  label: "Max. Abluft",
                  value_display: "80\u00a0%",
                  entry_id: "tent_1",
                  keywords: "abluft exhaust",
                }),
              ],
            }),
          ],
        }),
        makeSettingsGrowbox({
          entry_id: "tent_2",
          name: "Tent Two",
          status_entity_id: "sensor.t2_status",
          view_path: null,
          active_lights_on_shift: null,
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Licht & Photoperiode",
              icon: "mdi:white-balance-sunny",
              rows: [
                makeSettingsRow({
                  id: "tent_2:lights_on_time",
                  key: "lights_on_time",
                  group: "light_photoperiod",
                  label: "Einschaltzeit",
                  value_display: "07:00",
                  entry_id: "tent_2",
                  keywords: "lights on einschaltzeit",
                }),
              ],
            }),
          ],
        }),
      ],
      lung_rooms_path: null,
    });

    let pendingShiftGate: Deferred<void> | null = null;
    const mock = createMockHass<SettingsCatalogPayload>({
      language: "de",
      user: { id: "admin", is_admin: true },
      states: {
        "number.t1_light": { state: "80" },
        "sensor.t1_status": {
          state: "optimal",
          attributes: {
            lights_on_shift: {
              current_time: "06:15",
              target_time: "08:00",
              completed_steps: 1,
              max_minutes_per_day: 15,
              total_steps: 8,
            },
          },
        },
      },
      payload: multiCatalog,
      subscribe: true,
      callService: async () => {
        if (pendingShiftGate) {
          await pendingShiftGate.promise;
          return;
        }
        if (failService) {
          throw new Error("Shift service rejected");
        }
      },
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "de" },
      hass: mock.hass,
    });
    const root = getRoot(card);

    // view_path: null hides operational return button; mixed group adds alignment spacer
    expect(root.querySelector('[data-open-operational="growbox"]')).toBeNull();
    expect(root.querySelector('[data-row-key="propagation_dome"] .sh-ctrl-spacer')).not.toBeNull();
    expect(
      mustQuery(root, '[data-settings-active-shift="true"]', HTMLElement).textContent,
    ).toContain("15\u00a0Min./Tag");

    // Schedule and cancel service errors surface German error banner
    mustQuery(root, '[data-settings-shift-toggle="true"]', HTMLButtonElement).click();
    await settle(card);
    setInputValue(mustQuery(root, '[data-shift-target-time="true"]', HTMLInputElement), "09:00");
    await settle(card);
    mustQuery(root, '[data-shift-schedule-btn="true"]', HTMLButtonElement).click();
    await settle(card);
    mustQuery(root, '[data-shift-confirm-yes="true"]', HTMLButtonElement).click();
    await settle(card);
    const schedErr = mustQuery(root, '[role="alert"]', HTMLElement);
    expect(schedErr.textContent).toContain("Lichtverschiebung fehlgeschlagen:");
    expect(schedErr.textContent).toContain("Shift service rejected");

    mustQuery(root, '[data-settings-cancel-shift="true"]', HTMLButtonElement).click();
    await settle(card);
    mustQuery(root, '[data-shift-cancel-confirm-yes="true"]', HTMLButtonElement).click();
    await settle(card);
    expect(mustQuery(root, '[role="alert"]', HTMLElement).textContent).toContain(
      "Shift service rejected",
    );

    // Escape priority: option confirm bar dismisses BEFORE shift panel
    mustQuery(root, '[data-option-switch="propagation_dome"]', HTMLButtonElement).click();
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="propagation_dome"]')).not.toBeNull();
    expect(root.querySelector('[data-settings-shift-panel="true"]')).not.toBeNull();
    mustQuery(root, "ha-card", HTMLElement).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await settle(card);
    expect(root.querySelector('[data-confirm-bar="propagation_dome"]')).toBeNull();
    expect(root.querySelector('[data-settings-shift-panel="true"]')).not.toBeNull();

    // When shift panel is filtered out by search, Escape is NOT intercepted
    const search = mustQuery(root, "[data-settings-search]", HTMLInputElement);
    setInputValue(search, "abluft");
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();
    const escEv = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    mustQuery(root, "ha-card", HTMLElement).dispatchEvent(escEv);
    expect(escEv.defaultPrevented).toBe(false);

    // Cross-scope search renders Gradual Shift controls for EVERY growbox and targets Tent 2 accurately
    failService = false;
    setInputValue(search, "einschaltzeit");
    await settle(card);
    expect(root.querySelectorAll('[data-lights-on-shift-controls="true"]')).toHaveLength(2);
    const tent2Wrap = mustQuery(root, '[data-shift-entry="tent_2"]', HTMLElement);
    mustQuery(tent2Wrap, '[data-settings-shift-toggle="true"]', HTMLButtonElement).click();
    await settle(card);
    setInputValue(
      mustQuery(tent2Wrap, '[data-shift-target-time="true"]', HTMLInputElement),
      "09:30",
    );
    await settle(card);
    mustQuery(tent2Wrap, '[data-shift-schedule-btn="true"]', HTMLButtonElement).click();
    await settle(card);
    mustQuery(tent2Wrap, '[data-shift-confirm-yes="true"]', HTMLButtonElement).click();
    await settle(card);
    expect(mock.serviceCalls.at(-1)).toMatchObject({
      domain: "kraut_control",
      service: "shift_lights_on_time",
      serviceData: { target_time: "09:30", cancel: false },
      target: { entity_id: "sensor.t2_status" },
    });

    // Clearing search and switching nav tabs resets open shift panel
    setInputValue(search, "");
    await settle(card);
    mustQuery(root, '[data-settings-shift-toggle="true"]', HTMLButtonElement).click();
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).not.toBeNull();
    mustQuery(root, '[data-nav-tab="group:exhaust"]', HTMLButtonElement).click();
    await settle(card);
    mustQuery(root, '[data-nav-tab="group:light_photoperiod"]', HTMLButtonElement).click();
    await settle(card);
    expect(root.querySelector('[data-settings-shift-panel="true"]')).toBeNull();

    // Watch key detects changes in lights_on_shift attributes on subscribed hass update
    const watchSpy = vi.spyOn(card, "requestUpdate");
    card.hass = {
      ...mock.hass,
      states: {
        ...mock.hass.states,
        "sensor.t1_status": {
          state: "optimal",
          attributes: {
            lights_on_shift: {
              current_time: "06:15",
              target_time: "08:00",
              completed_steps: 1,
              max_minutes_per_day: 30,
              total_steps: 4,
            },
          },
        },
      },
    };
    await card.updateComplete;
    expect(watchSpy).toHaveBeenCalled();
    watchSpy.mockRestore();

    // Disconnecting while shift request is busy resets _shiftBusy cleanly on reconnect
    pendingShiftGate = createDeferred<void>();
    mustQuery(root, '[data-settings-cancel-shift="true"]', HTMLButtonElement).click();
    await settle(card);
    mustQuery(root, '[data-shift-cancel-confirm-yes="true"]', HTMLButtonElement).click();
    await card.updateComplete;
    expect(mustQuery(root, '[data-settings-shift-toggle="true"]', HTMLButtonElement).disabled).toBe(
      true,
    );
    card.remove();
    document.body.appendChild(card);
    await settle(card);
    expect(mustQuery(root, '[data-settings-shift-toggle="true"]', HTMLButtonElement).disabled).toBe(
      false,
    );
    pendingShiftGate.resolve();
  });
});

// ---------------------------------------------------------------------------
// 7. Settings handoff consumption & view-state persistence
// ---------------------------------------------------------------------------

describe("Settings handoff consumption & view-state persistence", () => {
  function buildHandoffCatalog(): SettingsCatalogPayload {
    const sharedLrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      icon: "mdi:home-thermometer-outline",
      room_key: "main_room",
      shared_tents: ["Tent A", "Tent B"],
      rows: [
        makeSettingsRow({
          id: "lr:identity",
          key: "lung_room_identity",
          group: "lung_room",
          label: "Lung Room",
          value_display: "Main Room",
        }),
      ],
    });
    const dedicatedLrGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      icon: "mdi:home-thermometer-outline",
      room_key: "basement_room",
      shared_tents: ["Tent C"],
      rows: [
        makeSettingsRow({
          id: "tent_c:lr_min",
          key: "lung_room_min_temp",
          group: "lung_room",
          label: "Basement Min Temp",
          value_display: "18 °C",
          entry_id: "tent_c",
        }),
      ],
    });
    return makeCatalogPayload({
      lung_rooms_path: null,
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "tent_a",
          name: "Tent A",
          groups: [
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust",
              rows: [
                makeSettingsRow({
                  id: "tent_a:exh",
                  key: "max_exhaust",
                  group: "exhaust",
                  label: "Max Exhaust",
                  is_expert: true,
                  keywords: "exhaust tent a",
                }),
              ],
            }),
            sharedLrGroup,
          ],
        }),
        makeSettingsGrowbox({
          entry_id: "tent_b",
          name: "Tent B",
          groups: [sharedLrGroup],
        }),
        makeSettingsGrowbox({
          entry_id: "tent_c",
          name: "Tent C",
          groups: [
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust",
              rows: [
                makeSettingsRow({
                  id: "tent_c:exh",
                  key: "max_exhaust",
                  group: "exhaust",
                  label: "Tent C Exhaust",
                  keywords: "exhaust tent c",
                }),
              ],
            }),
            dedicatedLrGroup,
          ],
        }),
      ],
    });
  }

  it("consumes dedicated Lung Room, openLimits (0 limits), rowKey expert reveal, and query handoffs cleanly", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const catalog = buildHandoffCatalog();

    // 1) Tent C dedicated Lung Room handoff stays on Tent C (never hijacked onto shared room),
    //    preserves saved showExpert: true, and consumes the handoff one-shot
    saveSettingsViewState({ scopeId: "tent_a", navKey: "group:exhaust", showExpert: true });
    requestSettingsHandoff({ scopeId: "tent_c", groupKey: "lung_room" });
    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: createMockHass({ user: { id: "admin", is_admin: true }, payload: catalog }).hass,
    });
    const root = getRoot(card);
    expect(consumeSettingsHandoff()).toBeNull();
    expect(root.querySelector('[data-tier-section="tent_c"]')).not.toBeNull();
    expect(mustQuery(root, "[data-scope-select]", HTMLSelectElement).value).toBe("tent_c");
    expect(
      mustQuery(root, '[data-nav-tab="group:lung_room"]', HTMLButtonElement).getAttribute(
        "aria-selected",
      ),
    ).toBe("true");
    expect(root.textContent).toContain("Basement Min Temp");
    expect(readSettingsViewState()?.showExpert).toBe(true);

    // Switching to shared lung room with lung_rooms_path: null hides return button
    setSelectValue(
      mustQuery(root, "[data-scope-select]", HTMLSelectElement),
      "lung_room:main_room",
    );
    await settle(card);
    expect(root.querySelector('[data-open-operational="lung_rooms"]')).toBeNull();

    // 2) openLimits: true with 0 active limits renders #sh-nav-tab-limits (tabindex=0, no badge) & mobile option
    requestSettingsHandoff({ scopeId: "tent_a", openLimits: true });
    const limitsCard = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: createMockHass({ user: { id: "admin", is_admin: true }, payload: catalog }).hass,
    });
    const lRoot = getRoot(limitsCard);
    const limitsTab = mustGetById(lRoot, "sh-nav-tab-limits", HTMLButtonElement);
    expect(limitsTab.getAttribute("tabindex")).toBe("0");
    expect(limitsTab.getAttribute("aria-selected")).toBe("true");
    expect(limitsTab.querySelector(".sh-rail-count")).toBeNull();
    expect(mustGetById(lRoot, "sh-detail-panel", HTMLElement).getAttribute("aria-labelledby")).toBe(
      "sh-nav-tab-limits",
    );
    const mobLimitsOpt = mustQuery(
      lRoot,
      '[data-mobile-category-select] option[value="limits"]',
      HTMLOptionElement,
    );
    expect(mobLimitsOpt.textContent?.trim()).toBe("Active limits");
    expect(lRoot.querySelector('[data-empty-smart-view="limits"]')).not.toBeNull();
    assertAriaIntegrity(lRoot);

    // 3) rowKey handoff targeting an expert row auto-enables Expert mode, highlights the row, and auto-clears highlight
    window.sessionStorage.clear();
    requestSettingsHandoff({ scopeId: "tent_a", rowKey: "max_exhaust" });
    const rowKeyCard = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: createMockHass({ user: { id: "admin", is_admin: true }, payload: catalog }).hass,
    });
    const rkRoot = getRoot(rowKeyCard);
    expect(rkRoot.querySelector('[data-tier-section="tent_a"]')).not.toBeNull();
    expect(
      mustQuery(rkRoot, "[data-expert-toggle]", HTMLButtonElement).getAttribute("aria-pressed"),
    ).toBe("true");
    const targetRow = mustQuery(rkRoot, '[data-row-key="max_exhaust"]', HTMLElement);
    expect(targetRow.classList.contains("is-highlighted")).toBe(true);
    vi.advanceTimersByTime(2200);
    await rowKeyCard.updateComplete;
    expect(targetRow.classList.contains("is-highlighted")).toBe(false);

    // 4) query handoff populates search bar and renders matching cross-scope rows
    window.sessionStorage.clear();
    requestSettingsHandoff({ query: "Basement Min Temp" });
    const queryCard = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: createMockHass({ user: { id: "admin", is_admin: true }, payload: catalog }).hass,
    });
    const qRoot = getRoot(queryCard);
    expect(mustQuery(qRoot, "[data-settings-search]", HTMLInputElement).value).toBe(
      "Basement Min Temp",
    );
    expect(qRoot.querySelector('[data-row-key="lung_room_min_temp"]')).not.toBeNull();
  });

  it("ignores expired handoffs past 30s TTL and keeps standalone single-scope cards isolated from hub state", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
    const catalog = buildHandoffCatalog();

    // Queue handoff, advance past HANDOFF_TTL_MS -> falls back to saved view state instead of hijacking scope
    saveSettingsViewState({ scopeId: "tent_c", navKey: "group:lung_room", showExpert: false });
    requestSettingsHandoff({ scopeId: "tent_a", groupKey: "exhaust" });
    vi.advanceTimersByTime(HANDOFF_TTL_MS + 1000);

    const expiredCard = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: createMockHass({ user: { id: "admin", is_admin: true }, payload: catalog }).hass,
    });
    const expRoot = getRoot(expiredCard);
    expect(expRoot.querySelector('[data-tier-section="tent_c"]')).not.toBeNull();
    expect(
      mustQuery(expRoot, '[data-nav-tab="group:lung_room"]', HTMLButtonElement).getAttribute(
        "aria-selected",
      ),
    ).toBe("true");

    // Standalone single-scope settings card neither consumes hub handoff nor overwrites saved hub state
    saveSettingsViewState({ scopeId: "tent_c", navKey: "group:lung_room", showExpert: true });
    requestSettingsHandoff({ scopeId: "tent_a", groupKey: "exhaust" });
    const singleScopeCard = await mountCard(KrautControlSettingsCard, {
      config: {
        type: "custom:kraut-control-settings-card",
        scope: "exhaust",
        growbox: "Tent A",
        language: "en",
      },
      hass: createMockHass({
        user: { id: "admin", is_admin: true },
        payload: { ...catalog, scope: "exhaust", global_group: null },
      }).hass,
    });
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "tent_a", groupKey: "exhaust" });
    mustQuery(getRoot(singleScopeCard), "[data-expert-toggle]", HTMLButtonElement).click();
    await settle(singleScopeCard);
    expect(readSettingsViewState()).toEqual({
      scopeId: "tent_c",
      navKey: "group:lung_room",
      showExpert: true,
    });
  });
});

describe("Bounded update_setting timeout, inline genetics, overflow menu, and wiring overview", () => {
  it("releases busy state, re-enables dropdown, renders localized EN/DE timeout error, and supports immediate retry when update_setting hangs", async () => {
    vi.useFakeTimers();

    const makeGeneticsCatalog = () =>
      makeCatalogPayload({
        growboxes: [
          makeSettingsGrowbox({
            entry_id: "entry_timeout",
            name: "Timeout Tent",
            groups: [
              makeSettingsGroup({
                key: "light_photoperiod",
                title: "Light & Photoperiod",
                icon: "mdi:white-balance-sunny",
                rows: [
                  makeSettingsRow({
                    id: "entry_timeout:fusion_strategy",
                    key: "fusion_strategy",
                    group: "light_photoperiod",
                    label: "Sensor fusion strategy",
                    description: "Select how multiple sensors are combined.",
                    source: "options",
                    source_label: "Options",
                    value_display: "Average",
                    default_display: "Average",
                    entry_id: "entry_timeout",
                    requires_reload: false,
                    option_control: {
                      value_type: "select",
                      raw_value: "average",
                      default_value: "average",
                      options: [
                        { value: "average", label: "Average" },
                        { value: "worst_case", label: "Worst-case" },
                      ],
                      mid_run_risky: false,
                      scope: "growbox",
                    },
                  }),
                ],
              }),
            ],
          }),
        ],
      });

    let callCount = 0;
    const hungRejects: Array<(err: unknown) => void> = [];
    const mock = createMockHass({
      language: "en",
      user: { id: "admin", is_admin: true },
      callWS: (msg) => {
        if (msg.type === "kraut_control/settings_catalog") {
          return makeGeneticsCatalog();
        }
        if (msg.type === "kraut_control/update_setting") {
          callCount += 1;
          if (callCount === 1) {
            return new Promise<SettingsUpdateResultPayload>((_resolve, reject) => {
              hungRejects.push(reject);
            });
          }
          return Promise.resolve<SettingsUpdateResultPayload>({
            ok: true,
            entry_id: "entry_timeout",
            key: "fusion_strategy",
            value: "worst_case",
            reloaded: false,
          });
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const root = getRoot(card);
    const sel = mustQuery(root, '[data-option-select="fusion_strategy"]', HTMLSelectElement);

    // First call hangs -> control stays busy & disabled while awaiting response
    setSelectValue(sel, "worst_case");
    await card.updateComplete;
    expect(sel.disabled).toBe(true);
    expect(sel.getAttribute("aria-busy")).toBe("true");

    // Advance past bounded client timeout -> clears busy state, re-enables dropdown, shows localized timeout error
    await vi.advanceTimersByTimeAsync(UPDATE_SETTING_TIMEOUT_MS + 10);
    await card.updateComplete;
    expect(sel.disabled).toBe(false);
    expect(sel.hasAttribute("aria-busy")).toBe(false);
    expect(root.querySelector(".kc-alert.is-error")?.textContent).toContain("Request timed out");

    // Late rejection of the original hung promise does not cause unhandled rejection or re-corrupt state
    hungRejects[0]?.(new Error("late network drop"));
    await Promise.resolve();

    // Immediate retry succeeds and clears the error banner
    setSelectValue(sel, "worst_case");
    await vi.advanceTimersByTimeAsync(0);
    await card.updateComplete;
    expect(callCount).toBe(2);
    expect(sel.disabled).toBe(false);
    expect(root.querySelector(".kc-alert.is-error")).toBeNull();

    // German timeout localization + disconnect cancels active timeout cleanly
    const deMock = createMockHass({
      language: "de",
      user: { id: "admin", is_admin: true },
      callWS: (msg) => {
        if (msg.type === "kraut_control/settings_catalog") {
          return makeGeneticsCatalog();
        }
        if (msg.type === "kraut_control/update_setting") {
          return new Promise<SettingsUpdateResultPayload>(() => {
            // intentionally hung
          });
        }
        return {};
      },
    });
    const deCard = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "de" },
      hass: deMock.hass,
    });
    const deRoot = getRoot(deCard);
    const deSel = mustQuery(deRoot, '[data-option-select="fusion_strategy"]', HTMLSelectElement);
    setSelectValue(deSel, "worst_case");
    await deCard.updateComplete;
    await vi.advanceTimersByTimeAsync(UPDATE_SETTING_TIMEOUT_MS + 10);
    await deCard.updateComplete;
    expect(deRoot.querySelector(".kc-alert.is-error")?.textContent).toContain(
      "Zeitüberschreitung der Anfrage",
    );

    // Start another hung call and disconnect before timeout expires -> timer cleaned up without error
    setSelectValue(deSel, "worst_case");
    await deCard.updateComplete;
    expect(deSel.disabled).toBe(true);
    deCard.remove();
    await vi.advanceTimersByTimeAsync(UPDATE_SETTING_TIMEOUT_MS + 10);
    expect(deRoot.querySelector(".kc-alert.is-error")).toBeNull();
  });

  it("renders inline genetics_type as an editable select without reload warnings and saves cleanly via WS", async () => {
    const catalog = makeCatalogPayload({
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "entry_gen",
          name: "Genetics Tent",
          groups: [
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Light & Photoperiod",
              icon: "mdi:white-balance-sunny",
              rows: [
                makeSettingsRow({
                  id: "entry_gen:genetics_type",
                  key: "genetics_type",
                  group: "light_photoperiod",
                  label: "Genetics",
                  description: "Choose photoperiod or autoflower light schedule.",
                  source: "options",
                  source_label: "Options",
                  value_display: "Photoperiod (18/6 → 12/12)",
                  default_display: "Photoperiod (18/6 → 12/12)",
                  requires_reload: false,
                  entry_id: "entry_gen",
                  option_control: {
                    value_type: "select",
                    raw_value: "photoperiod",
                    default_value: "photoperiod",
                    options: [
                      { value: "photoperiod", label: "Photoperiod (18/6 → 12/12)" },
                      { value: "autoflower", label: "Autoflower" },
                    ],
                    mid_run_risky: true,
                    scope: "growbox",
                  },
                }),
              ],
            }),
          ],
        }),
      ],
    });

    const mock = createMockHass({
      language: "en",
      user: { id: "admin", is_admin: true },
      callWS: (msg) => {
        if (msg.type === "kraut_control/settings_catalog") return catalog;
        if (msg.type === "kraut_control/update_setting") {
          return {
            ok: true,
            entry_id: "entry_gen",
            key: "genetics_type",
            value: "autoflower",
            reloaded: false,
          };
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
      hass: mock.hass,
    });
    const root = getRoot(card);
    const row = mustQuery(root, '[data-row-key="genetics_type"]', HTMLElement);
    const select = mustQuery(row, '[data-option-select="genetics_type"]', HTMLSelectElement);

    expect(select.value).toBe("photoperiod");
    // Zero reload metadata or warning badge; calm mid-run metadata + tooltip present.
    expect(row.querySelector("[data-meta-reload]")).toBeNull();
    const midRunMeta = mustQuery(row, "[data-meta-mid-run]", HTMLElement);
    expect(midRunMeta.querySelector("kc-tooltip")).not.toBeNull();

    // Selecting autoflower opens mid-run confirm bar without reload warning note
    setSelectValue(select, "autoflower");
    await settle(card);
    const confirmBar = mustQuery(root, '[data-confirm-bar="genetics_type"]', HTMLElement);
    expect(confirmBar.textContent).toContain("Mid-run change");
    expect(confirmBar.textContent).not.toContain("Reloads the growbox");

    mustQuery(confirmBar, "[data-confirm-apply]", HTMLButtonElement).click();
    await settle(card);

    expect(mock.wsCalls).toContainEqual({
      type: "kraut_control/update_setting",
      entry_id: "entry_gen",
      key: "genetics_type",
      value: "autoflower",
      reset: false,
    });
  });

  it("operates mobile overflow menu (Export/Import, Reset filters, Report issue, Integration, outside click, Escape) and renders read-only hardware wiring overview", async () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const wiringSummary = {
      bindings: [
        {
          role: "exhaust_fan",
          role_label: "Exhaust fan",
          actuator_id: "exhaust_fan:fan.alpha_exhaust",
          control_entity_id: "fan.alpha_exhaust",
          control_name: "Alpha Exhaust",
          power_switch_entity_id: "switch.alpha_exhaust_plug",
          power_sensor_shared: false,
        },
      ],
      sensors: [
        {
          entity_id: "sensor.alpha_temp",
          name: "Alpha Canopy Temp",
          metric: "temperature" as const,
          placement: "canopy" as const,
          placement_label: "Canopy",
        },
      ],
      subentries: [
        {
          subentry_id: "sub_1",
          subentry_type: "irrigation_zone",
          subentry_type_label: "Irrigation",
          title: "Zone 1",
          entity_ids: ["switch.z1_pump"],
        },
      ],
      ambiguous_group_count: 1,
      deep_link: "/config/integrations/integration/kraut_control",
    };

    const baseCatalog = makeCatalogPayload();
    const catalog: SettingsCatalogPayload = {
      ...baseCatalog,
      growboxes: [
        {
          ...baseCatalog.growboxes[0],
          hardware_wiring: wiringSummary,
        },
        ...baseCatalog.growboxes.slice(1),
      ],
    };

    const mock = createMockHass({
      language: "de",
      user: { id: "admin", is_admin: true },
      callWS: (msg) => {
        if (msg.type === "kraut_control/settings_catalog") return catalog;
        if (msg.type === "kraut_control/issue_report") {
          return { url: "https://evil.example/bad", growbox_count: 1 };
        }
        if (msg.type === "kraut_control/export_settings") {
          return {
            schema_version: 1,
            exported_at_utc: "2026-06-15T12:00:00Z",
            growbox: "Tent Alpha",
            entry_id: "entry_alpha",
            diff_count: 0,
            diff: {},
            all_settings: {},
          };
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlSettingsCard, {
      config: { type: "custom:kraut-control-settings-card", scope: "all", language: "de" },
      hass: mock.hass,
    });
    const root = getRoot(card);

    // Read-only Hardware Wiring Overview disclosure renders inside the growbox detail pane
    const wiringEl = mustQuery(root, '[data-hardware-wiring="true"]', HTMLDetailsElement);
    expect(wiringEl.querySelector("[data-wiring-ambiguous-badge]")).not.toBeNull();
    expect(wiringEl.querySelector('[data-wiring-grouped="true"]')).not.toBeNull();

    // Activate search & expert filter so "Reset filters" item appears inside overflow menu
    const searchInput = mustQuery(root, "[data-settings-search]", HTMLInputElement);
    searchInput.value = "exhaust";
    searchInput.dispatchEvent(new Event("input"));
    await settle(card);

    const overflowBtn = mustQuery(root, "[data-overflow-menu-toggle]", HTMLButtonElement);
    expect(overflowBtn.getAttribute("aria-expanded")).toBe("false");
    overflowBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await settle(card);
    expect(overflowBtn.getAttribute("aria-expanded")).toBe("true");
    const menu = mustQuery(root, '[role="menu"]', HTMLElement);
    const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.length).toBe(4);

    // Clicking inside anchor keeps menu open; clicking outside closes it
    menu.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card);
    expect(root.querySelector('[role="menu"]')).not.toBeNull();

    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card);
    expect(root.querySelector('[role="menu"]')).toBeNull();

    // Open again and press Escape -> closes menu and restores focus to trigger
    overflowBtn.click();
    await settle(card);
    expect(root.querySelector('[role="menu"]')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    expect(root.querySelector('[role="menu"]')).toBeNull();
    expect(root.activeElement).toBe(overflowBtn);

    // Open and click "Suche zurücksetzen" (Reset filters)
    overflowBtn.click();
    await settle(card);
    const resetItem = [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (el) => el.textContent?.includes("Suche zurücksetzen"),
    );
    expect(resetItem).toBeDefined();
    resetItem?.click();
    await settle(card);
    expect(searchInput.value).toBe("");
    expect(root.querySelector('[role="menu"]')).toBeNull();

    // Open and click "Export / Import"
    overflowBtn.click();
    await settle(card);
    const exportItem = [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (el) => el.textContent?.includes("Export / Import"),
    );
    exportItem?.click();
    await settle(card);
    expect(root.querySelector('[data-portability-drawer="entry_alpha"]')).not.toBeNull();

    // Open and click "Problem melden" -> German localized invalid URL error
    overflowBtn.click();
    await settle(card);
    const reportItem = [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (el) => el.textContent?.includes("Problem melden"),
    );
    reportItem?.click();
    await settle(card);
    expect(openSpy).not.toHaveBeenCalled();
    expect(root.querySelector(".kc-alert.is-error")?.textContent).toContain("Ungültige URL.");

    // Open and click Integration link -> closes menu & navigates
    overflowBtn.click();
    await settle(card);
    const intLink = root.querySelector<HTMLAnchorElement>('[role="menu"] a[role="menuitem"]');
    expect(intLink?.getAttribute("href")).toBe("/config/integrations/integration/kraut_control");
    intLink?.click();
    await settle(card);
    expect(root.querySelector('[role="menu"]')).toBeNull();

    // Standalone topic scope also renders Hardware Wiring Overview when present
    const standaloneCard = await mountCard(KrautControlSettingsCard, {
      config: {
        type: "custom:kraut-control-settings-card",
        scope: "exhaust",
        growbox: "Tent Alpha",
        language: "en",
      },
      hass: createMockHass({
        language: "en",
        user: { id: "admin", is_admin: true },
        payload: { ...catalog, scope: "exhaust", global_group: null },
      }).hass,
    });
    expect(getRoot(standaloneCard).querySelector('[data-hardware-wiring="true"]')).not.toBeNull();
  });
});
