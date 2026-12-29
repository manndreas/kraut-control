/**
 * Frontend security tests for:
 * - Non-admin (`hass.user.is_admin === false`) UI gating across Irrigation, Run, Light Cycle,
 *   Actuators, and Journal cards (while keeping daily tending & missing `hass.user` working).
 * - Admin-only redacted GitHub "Report issue" / "Problem melden" button in Settings Hub.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import "../src/cards/actuators/actuators-card.ts";
import "../src/cards/irrigation/irrigation-card.ts";
import "../src/cards/journal/journal-card.ts";
import "../src/cards/light_cycle/light-cycle-card.ts";
import "../src/cards/run/run-card.ts";
import "../src/cards/settings/settings-card.ts";

import type { KrautControlActuatorsCard } from "../src/cards/actuators/actuators-card.ts";
import type { KrautControlIrrigationCard } from "../src/cards/irrigation/irrigation-card.ts";
import { saveRunMetadataService } from "../src/cards/journal/actions.ts";
import type { KrautControlJournalCard } from "../src/cards/journal/journal-card.ts";
import type { KrautControlLightCycleCard } from "../src/cards/light_cycle/light-cycle-card.ts";
import type { KrautControlRunCard } from "../src/cards/run/run-card.ts";
import type { KrautControlSettingsCard } from "../src/cards/settings/settings-card.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeActuatorDevice,
  makeActuatorsPayload,
  makeIrrigationPayload,
  makeIrrigationZone,
  makeJournalPayload,
  makeLightCyclePayload,
  makeRunCarbonFilter,
  makeRunPayload,
  makeSettingsCatalogPayload,
} from "./fixtures/payloads.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

function requireRoot(el: HTMLElement): ShadowRoot {
  const root = el.shadowRoot;
  if (!root) {
    throw new Error(`Expected shadowRoot on <${el.tagName.toLowerCase()}>`);
  }
  return root;
}

describe("Settings Hub redacted GitHub issue report action", () => {
  it("opens a validated GitHub issue URL with noopener,noreferrer and localizes EN/DE labels", async () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const catalog = makeSettingsCatalogPayload();
    const issueUrl =
      "https://github.com/manndreas/kraut-control/issues/new?template=bug_report.yml&setup=Growbox+1";

    let resolveWs: ((v: { url: string; growbox_count: number }) => void) | undefined;
    const mock = createMockHass({
      language: "en",
      user: { is_admin: true },
      callWS: (msg) => {
        if (msg.type === "kraut_control/settings_catalog") return catalog;
        if (msg.type === "kraut_control/issue_report") {
          return new Promise<{ url: string; growbox_count: number }>((res) => {
            resolveWs = res;
          });
        }
        return {};
      },
    });

    const card = await mountCard<KrautControlSettingsCard>("kraut-control-settings-card", {
      config: {},
      hass: mock.hass,
    });

    const root = requireRoot(card);
    const btn = root.querySelector<HTMLButtonElement>("[data-report-issue]");
    expect(btn).not.toBeNull();
    expect(btn?.textContent?.trim()).toContain("Report issue");

    // First click sets busy state; second click while in-flight is ignored.
    btn?.click();
    await settle(card);
    expect(btn?.disabled).toBe(true);
    expect(btn?.getAttribute("aria-busy")).toBe("true");
    btn?.click();
    await settle(card);
    expect(mock.wsCalls.filter((c) => c.type === "kraut_control/issue_report")).toHaveLength(1);

    resolveWs?.({ url: issueUrl, growbox_count: 1 });
    await settle(card);
    expect(btn?.disabled).toBe(false);
    expect(openSpy).toHaveBeenCalledWith(issueUrl, "_blank", "noopener,noreferrer");

    // German localization updates button copy cleanly.
    const deMock = createMockHass({
      language: "de",
      user: { is_admin: true },
      callWS: (msg) => (msg.type === "kraut_control/settings_catalog" ? catalog : {}),
    });
    card.hass = deMock.hass;
    await settle(card);
    expect(root.querySelector("[data-report-issue]")?.textContent?.trim()).toContain(
      "Problem melden",
    );
  });

  it("rejects untrusted or malformed issue URLs and surfaces WS errors without opening tabs", async () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const catalog = makeSettingsCatalogPayload();
    const badUrls: unknown[] = [
      null,
      "",
      "https://github.com/manndreas/kraut-control/issues/new\nfoo",
      "http://github.com/manndreas/kraut-control/issues/new",
      "https://evil.example/manndreas/kraut-control/issues/new",
      "https://github.com/manndreas/kraut-control/pulls/new",
      "not a valid url",
    ];

    for (const badUrl of badUrls) {
      const mock = createMockHass({
        language: "en",
        user: { is_admin: true },
        callWS: (msg) => {
          if (msg.type === "kraut_control/settings_catalog") return catalog;
          if (msg.type === "kraut_control/issue_report") {
            return { url: badUrl, growbox_count: 1 };
          }
          return {};
        },
      });
      const card = await mountCard<KrautControlSettingsCard>("kraut-control-settings-card", {
        config: {},
        hass: mock.hass,
      });
      const root = requireRoot(card);
      root.querySelector<HTMLButtonElement>("[data-report-issue]")?.click();
      await settle(card);

      expect(openSpy).not.toHaveBeenCalled();
      expect(root.querySelector(".kc-alert.is-error")?.textContent).toContain("Invalid URL");
      card.remove();
    }

    // WS rejection surfaces error alert and clears busy state.
    const errMock = createMockHass({
      language: "en",
      user: { is_admin: true },
      callWS: (msg) => {
        if (msg.type === "kraut_control/settings_catalog") return catalog;
        if (msg.type === "kraut_control/issue_report") {
          return Promise.reject(new Error("Unauthorized"));
        }
        return {};
      },
    });
    const errCard = await mountCard<KrautControlSettingsCard>("kraut-control-settings-card", {
      config: {},
      hass: errMock.hass,
    });
    const errRoot = requireRoot(errCard);
    errRoot.querySelector<HTMLButtonElement>("[data-report-issue]")?.click();
    await settle(errCard);
    expect(openSpy).not.toHaveBeenCalled();
    expect(errRoot.querySelector(".kc-alert.is-error")?.textContent).toContain("Unauthorized");

    // Non-admin user sees admin-blocked notice and never sees report-issue button.
    errCard.hass = createMockHass({ user: { is_admin: false } }).hass;
    await settle(errCard);
    expect(errRoot.querySelector("[data-admin-blocked]")).not.toBeNull();
    expect(errRoot.querySelector("[data-report-issue]")).toBeNull();
  });
});

describe("Non-admin UI gating across operational cards", () => {
  it("irrigation-card hides/blocks lockout reset for non-admin while keeping it usable for admin and missing hass.user", async () => {
    const lockedPayload = makeIrrigationPayload({
      zones: [
        makeIrrigationZone({
          zone_id: "z1",
          status: "locked_leak",
          can_reset_lockout: true,
          can_water_now: false,
          entities: {
            status: "sensor.z1_status",
            reset_lockout: "button.z1_reset_lockout",
          },
        }),
      ],
    });

    // Non-admin hides reset button and cannot open reset confirmation.
    const nonAdmin = createMockHass({
      user: { is_admin: false },
      payload: lockedPayload,
    });
    const card = await mountCard<KrautControlIrrigationCard>("kraut-control-irrigation-card", {
      config: {},
      hass: nonAdmin.hass,
    });
    const root = requireRoot(card);
    expect(root.querySelector('[data-reset-lockout="z1"]')).toBeNull();

    // Admin sees reset button, can open confirmation, and live revocation closes the open confirm bar.
    const admin = createMockHass({
      user: { is_admin: true },
      payload: lockedPayload,
    });
    card.hass = admin.hass;
    await settle(card);
    const resetBtn = root.querySelector<HTMLButtonElement>('[data-reset-lockout="z1"]');
    expect(resetBtn).not.toBeNull();
    resetBtn?.click();
    await settle(card);
    expect(root.querySelector(".kc-confirm-bar")).not.toBeNull();

    // Revoking admin mid-confirm closes the confirmation bar immediately.
    card.hass = createMockHass({ user: { is_admin: false }, payload: lockedPayload }).hass;
    await settle(card);
    expect(root.querySelector(".kc-confirm-bar")).toBeNull();
    expect(root.querySelector('[data-reset-lockout="z1"]')).toBeNull();

    // Missing hass.user preserves backwards-compatible visibility.
    card.hass = createMockHass({ payload: lockedPayload }).hass;
    await settle(card);
    expect(root.querySelector('[data-reset-lockout="z1"]')).not.toBeNull();
  });

  it("actuators-card disables pause/resume/resume-all and closes open menus for non-admin", async () => {
    const payload = makeActuatorsPayload({
      status_entity_id: "sensor.tent_status",
      settings_path: "/kraut-control/settings",
      excluded_count: 1,
      devices: [
        makeActuatorDevice({
          actuator_id: "exhaust_fan:fan.exhaust",
          entity_id: "fan.exhaust",
          excluded: true,
          control_state: "excluded",
        }),
        makeActuatorDevice({
          actuator_id: "grow_light:light.led",
          entity_id: "light.led",
          excluded: false,
          control_state: "active",
        }),
      ],
    });

    const admin = createMockHass({ user: { is_admin: true }, payload });
    const card = await mountCard<KrautControlActuatorsCard>("kraut-control-actuators-card", {
      config: {},
      hass: admin.hass,
    });
    const root = requireRoot(card);

    // Admin can open pause menu and see settings footer button.
    const pauseBtn = root.querySelector<HTMLButtonElement>(".ac-pause-btn");
    expect(pauseBtn?.disabled).toBe(false);
    pauseBtn?.click();
    await settle(card);
    expect(root.querySelector(".ac-menu")).not.toBeNull();
    expect(root.querySelector('[data-action="open-settings"]')).not.toBeNull();

    // Switching to non-admin closes the open menu, disables controls, and hides settings link.
    const nonAdmin = createMockHass({ user: { is_admin: false }, payload });
    card.hass = nonAdmin.hass;
    await settle(card);
    expect(root.querySelector(".ac-menu")).toBeNull();
    expect(root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")?.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>(".ac-pause-btn")?.disabled).toBe(true);
    expect(root.querySelector('[data-action="open-settings"]')).toBeNull();
    expect(nonAdmin.serviceCalls).toHaveLength(0);
  });

  it("light-cycle-card hides shift-cancel button for non-admin and shows it for admin", async () => {
    const shiftPayload = makeLightCyclePayload({
      status_entity_id: "sensor.tent_status",
      lights_on_shift: {
        start_time: "06:00",
        current_time: "06:00",
        target_time: "08:00",
        max_minutes_per_day: 30,
        direction: "later",
        completed_steps: 0,
        total_steps: 4,
      },
    });

    const nonAdmin = createMockHass({ user: { is_admin: false }, payload: shiftPayload });
    const card = await mountCard<KrautControlLightCycleCard>("kraut-control-light-cycle-card", {
      config: {},
      hass: nonAdmin.hass,
    });
    const root = requireRoot(card);
    expect(root.querySelector('[data-lights-on-shift="true"]')).not.toBeNull();
    expect(root.querySelector('[data-cancel-shift="true"]')).toBeNull();

    // Admin sees cancel-shift button.
    card.hass = createMockHass({ user: { is_admin: true }, payload: shiftPayload }).hass;
    await settle(card);
    expect(root.querySelector('[data-cancel-shift="true"]')).not.toBeNull();
  });

  it("run-card gates lifecycle, AKF reset, and phase plan edits for non-admin while keeping trichome logging usable", async () => {
    const runPayload = makeRunPayload({
      phase: "late_flower",
      carbon_filter: makeRunCarbonFilter({ wear_pct: 65 }),
      harvest_readiness: {
        reference_basis: "flower_day",
        current_day: 48,
        window_start_day: 56,
        window_end_day: 70,
        expected_harvest_day: 60,
        window_status: "early",
        progress_pct: 80,
        trichome_count: 0,
        trichome_stage: "approaching",
        harvest_slot_preference: "any_time",
        harvest_ready_marked: false,
        slot_available: true,
        slot_open_now: false,
        drying_readiness_status: "ready",
      },
    });

    const nonAdmin = createMockHass({ user: { is_admin: false }, payload: runPayload });
    const card = await mountCard<KrautControlRunCard>("kraut-control-run-card", {
      config: {},
      hass: nonAdmin.hass,
    });
    const root = requireRoot(card);

    // Switch to the Plan/Harvest tab so harvest readiness renders.
    root.querySelector<HTMLButtonElement>("#run-tab-plan")?.click();
    await settle(card);

    // Admin-only harvest target / ready / finish-drying actions are omitted for non-admin.
    expect(root.querySelector('[data-harvest-target-toggle="true"]')).toBeNull();
    expect(root.querySelector('[data-harvest-ready-toggle="true"]')).toBeNull();
    expect(root.querySelector('[data-harvest-finish-btn="true"]')).toBeNull();

    // Daily trichome logging (backed by add_journal_entry) stays usable for non-admin!
    expect(root.querySelector('[data-trichome-log-toggle="true"]')).not.toBeNull();

    // Admin sees harvest management controls and can open finish_drying confirmation;
    // live revocation closes the open confirm bar immediately.
    card.hass = createMockHass({ user: { is_admin: true }, payload: runPayload }).hass;
    await settle(card);
    expect(root.querySelector('[data-harvest-target-toggle="true"]')).not.toBeNull();
    const finishBtn = root.querySelector<HTMLButtonElement>('[data-harvest-finish-btn="true"]');
    expect(finishBtn).not.toBeNull();
    finishBtn?.click();
    await settle(card);
    expect(root.querySelector('[data-confirm-action="finish_drying"]')).not.toBeNull();

    card.hass = createMockHass({ user: { is_admin: false }, payload: runPayload }).hass;
    await settle(card);
    expect(root.querySelector('[data-confirm-action="finish_drying"]')).toBeNull();
    expect(root.querySelector('[data-harvest-finish-btn="true"]')).toBeNull();
  });

  it("journal-card hides run metadata editing and saveRunMetadataService fails closed for non-admin while daily journal composer remains usable", async () => {
    const enNonAdmin = createMockHass({ user: { is_admin: false }, language: "en" });
    await expect(
      saveRunMetadataService(enNonAdmin.hass, "sensor.tent_status", "run-001", {
        runName: "Run 2",
        cultivar: "Kush",
        breeder: "",
        geneticsType: "",
        plantCount: "",
        substrateNote: "",
        dryYieldGrams: "",
        expectedHarvestDay: "",
        harvestSlotPreference: "any_time",
      }),
    ).rejects.toThrow("Only administrators can edit run metadata.");

    const deNonAdmin = createMockHass({ user: { is_admin: false }, language: "de" });
    await expect(
      saveRunMetadataService(deNonAdmin.hass, "sensor.tent_status", "run-001", {
        runName: "Durchgang 2",
        cultivar: "",
        breeder: "",
        geneticsType: "",
        plantCount: "",
        substrateNote: "",
        dryYieldGrams: "",
        expectedHarvestDay: "",
        harvestSlotPreference: "any_time",
      }),
    ).rejects.toThrow("Nur Administratoren");
    expect(enNonAdmin.serviceCalls).toHaveLength(0);
    expect(deNonAdmin.serviceCalls).toHaveLength(0);

    // Journal card hides edit-run button for non-admin while keeping daily composer usable.
    const journalPayload = makeJournalPayload({ status_entity_id: "sensor.tent_status" });
    const nonAdmin = createMockHass({ user: { is_admin: false }, payload: journalPayload });
    const card = await mountCard<KrautControlJournalCard>("kraut-control-journal-card", {
      config: {},
      hass: nonAdmin.hass,
    });
    const root = requireRoot(card);
    expect(root.querySelector('[data-toggle-edit-run="true"]')).toBeNull();
    expect(root.querySelector('[data-edit-run-panel="true"]')).toBeNull();
    expect(root.querySelector('[data-toggle-composer="true"]')).not.toBeNull();

    // Admin sees edit-run button.
    card.hass = createMockHass({ user: { is_admin: true }, payload: journalPayload }).hass;
    await settle(card);
    expect(root.querySelector('[data-toggle-edit-run="true"]')).not.toBeNull();
  });
});
