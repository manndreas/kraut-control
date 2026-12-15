import assert from "node:assert/strict";
import test from "node:test";

import type { HomeAssistant, JournalPayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlJournalCard,
  formatClimateContext,
  formatJournalTimestamp,
} = await import("../src/cards/journal-card.ts");

function makeJournalPayload(
  overrides: Partial<JournalPayload> = {},
): JournalPayload {
  return {
    found: true,
    language: "en",
    entry_id: "entry-1",
    growbox: "Main Tent",
    status_entity_id: "sensor.main_tent_controller_status",
    phase_entity_id: "select.main_tent_growth_phase",
    has_camera: true,
    is_lights_on: true,
    dark_period_light_leak_guard: false,
    can_capture_snapshot_now: true,
    has_latest_snapshot: true,
    runs: [
      {
        run_id: "run-002",
        run_number: 2,
        run_name: "Summer Haze",
        status: "active",
        active_phase: "early_veg",
        active_phase_label: "Early Veg",
        genetics_type: "photoperiod",
        started_at: "2026-06-01T08:00:00+00:00",
        finished_at: null,
        total_days: 14,
        flower_days: 0,
        total_energy_kwh: 18.4,
        estimated_cost: 5.89,
        currency: "EUR",
        average_stability_score: 96.2,
        journal_count: 1,
        snapshot_count: 2,
        has_timelapse: false,
        timelapse_url: null,
        notes: null,
      },
      {
        run_id: "run-001",
        run_number: 1,
        run_name: "Winter Kush",
        status: "completed",
        active_phase: null,
        active_phase_label: null,
        genetics_type: "photoperiod",
        started_at: "2026-01-10T08:00:00+00:00",
        finished_at: "2026-04-05T18:00:00+00:00",
        total_days: 86,
        flower_days: 60,
        total_energy_kwh: 142.5,
        estimated_cost: 45.6,
        currency: "EUR",
        average_stability_score: 94.8,
        journal_count: 2,
        snapshot_count: 2,
        has_timelapse: true,
        timelapse_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_001/timelapse.gif",
        notes: "Dense harvest, smooth 11-day dry.",
      },
    ],
    selected_run: {
      run_id: "run-002",
      run_number: 2,
      run_name: "Summer Haze",
      status: "active",
      active_phase: "early_veg",
      active_phase_label: "Early Veg",
      genetics_type: "photoperiod",
      started_at: "2026-06-01T08:00:00+00:00",
      finished_at: null,
      total_days: 14,
      flower_days: 0,
      total_energy_kwh: 18.4,
      estimated_cost: 5.89,
      currency: "EUR",
      average_stability_score: 96.2,
      journal_count: 1,
      snapshot_count: 2,
      has_timelapse: false,
      timelapse_url: null,
      notes: null,
    },
    snapshots: [
      {
        captured_at: "2026-06-10T12:00:00+00:00",
        file_path: "snapshots/main_tent/run_002/day010.jpg",
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 4,
        slot_key: "2026-06-10:solar_noon",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 62,
        leaf_vpd_kpa: 1.05,
      },
      {
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snapshots/main_tent/run_002/day014.jpg",
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 8,
        slot_key: "journal",
        canopy_temp_c: 25.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.12,
      },
    ],
    timeline: [
      {
        id: "journal-abc",
        entry_id: "abc",
        kind: "journal",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 8,
        category: "training",
        category_label: "Training",
        category_icon: "mdi:content-cut",
        text: "Topped above 4th node",
        canopy_temp_c: 25.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.12,
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
      },
      {
        id: "snap-0",
        kind: "snapshot",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 4,
        canopy_temp_c: 24.5,
        canopy_rh_pct: 62,
        leaf_vpd_kpa: 1.05,
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
      },
      {
        id: "phase-0",
        kind: "phase",
        timestamp_utc: "2026-06-01T08:00:00+00:00",
        phase: "early_veg",
        phase_label: "Early Veg",
        duration_days: null,
      },
    ],
    categories: [
      { id: "note", label: "Note", icon: "mdi:note-text-outline" },
      { id: "training", label: "Training", icon: "mdi:content-cut" },
      { id: "watering_feeding", label: "Watering / Feeding", icon: "mdi:watering-can-outline" },
    ],
    labels: {
      title: "Grow Journal & Timeline",
      day_prefix: "Day",
      days_unit: "d",
      add_btn: "Add entry",
      saved_with_photo: "Journal entry & photo saved.",
      dark_guard_flowering: "Flowering dark period — live camera photo blocked",
      play_timelapse: "Play Timelapse GIF",
    },
    ...overrides,
  };
}

test("journal formatting helpers handle climate context and timestamps", () => {
  assert.equal(
    formatClimateContext({
      canopy_temp_c: 24.5,
      canopy_rh_pct: 61.8,
      leaf_vpd_kpa: 1.05,
    }),
    "24.5 °C · 62% RH · 1.05 kPa",
  );
  assert.equal(formatClimateContext({}), "");
  assert.equal(formatJournalTimestamp(null, "en"), "");
  assert.ok(formatJournalTimestamp("2026-06-14T12:30:00+00:00", "en").length > 0);
});

test("Lit Journal card submits quick-add notes, hydrates signed photos, filters timeline, and opens lightbox", async () => {
  assert.ok(customElements.get("kraut-control-journal-card"));
  assert.ok(
    (window.customCards ?? []).some(
      (c) => c.type === "kraut-control-journal-card",
    ),
  );
  assert.equal(
    KrautControlJournalCard.getStubConfig().type,
    "custom:kraut-control-journal-card",
  );

  const wsCalls: Record<string, unknown>[] = [];
  const basePayload = makeJournalPayload();

  const hass: HomeAssistant = {
    language: "en",
    states: {
      "sensor.main_tent_controller_status": { state: "optimal" },
      "select.main_tent_growth_phase": { state: "early_veg" },
    },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/journal") {
        if (msg.run_id === "run-001") {
          return makeJournalPayload({
            selected_run: basePayload.runs[1],
            timeline: [
              {
                id: "phase-old",
                kind: "phase",
                timestamp_utc: "2026-01-10T08:00:00+00:00",
                phase: "early_flower",
                phase_label: "Early Flower",
                duration_days: 35,
              },
            ],
          }) as T;
        }
        return basePayload as T;
      }
      if (msg.type === "auth/sign_path") {
        return { path: `${String(msg.path)}?authSig=test-token` } as T;
      }
      if (
        msg.type === "call_service" &&
        msg.domain === "kraut_control" &&
        msg.service === "add_journal_entry"
      ) {
        return {
          response: {
            entry: {
              entry_id: "new1",
              snapshot_status: "captured",
            },
          },
        } as T;
      }
      return {} as T;
    },
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);

  const root = card.shadowRoot!;
  // Signed image URLs hydrated via auth/sign_path
  const thumbs = root.querySelectorAll(".jr-thumb-img");
  assert.equal(thumbs.length, 2);
  assert.ok((thumbs[0].getAttribute("src") || "").includes("authSig=test-token"));

  // Timeline shows all 3 items; filtering to Notes shows 1
  assert.equal(root.querySelectorAll(".jr-item").length, 3);
  const notesFilter = root.querySelector(
    'button[data-filter="journal"]',
  ) as HTMLButtonElement;
  notesFilter.click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 1);

  // Reset filter to All & toggle sort order
  (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
  (root.querySelector('button[data-toggle-sort="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 3);

  // Select category 'training', toggle live photo, enter note, and submit
  (
    root.querySelector('button[data-journal-cat="training"]') as HTMLButtonElement
  ).click();
  (
    root.querySelector('button[data-photo-mode="capture"]') as HTMLButtonElement
  ).click();
  const textarea = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
  textarea.value = "LST branch spread";
  textarea.dispatchEvent(new Event("input"));
  await settle(card);

  const form = root.querySelector("form.jr-composer") as HTMLFormElement;
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle(card);

  const addCall = wsCalls.find(
    (c) => c.type === "call_service" && c.service === "add_journal_entry",
  );
  assert.ok(addCall);
  const svcData = addCall.service_data as Record<string, unknown>;
  assert.equal(svcData.category, "training");
  assert.equal(svcData.text, "LST branch spread");
  assert.equal(svcData.attach_snapshot, true);
  assert.ok(
    (root.querySelector(".jr-feedback")?.textContent || "").includes(
      "Journal entry & photo saved.",
    ),
  );

  // Open photo lightbox & close it
  (root.querySelector('button[data-snap-idx="0"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));
  (
    root.querySelector('button[data-close-lightbox="true"]') as HTMLButtonElement
  ).click();
  await settle(card);
  assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

  // Switch to archived run-001 -> hides quick-add composer, shows closing notes & timelapse button
  const select = root.querySelector("#jr-run-select") as HTMLSelectElement;
  select.value = "run-001";
  select.dispatchEvent(new Event("change"));
  await settle(card);

  assert.equal(root.querySelector("form.jr-composer"), null);
  assert.ok(
    (root.querySelector(".jr-run-notes")?.textContent || "").includes(
      "Dense harvest",
    ),
  );
  const tlBtn = root.querySelector(
    'button[data-open-timelapse="true"]',
  ) as HTMLButtonElement;
  assert.ok(tlBtn);
  tlBtn.click();
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));

  card.remove();
});

test("Lit Journal card enforces flowering dark-period guard in composer UI", async () => {
  const darkPayload = makeJournalPayload({
    is_lights_on: false,
    dark_period_light_leak_guard: true,
    can_capture_snapshot_now: false,
    has_latest_snapshot: true,
  });

  const hass: HomeAssistant = {
    language: "en",
    states: {},
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return darkPayload as T;
      return {} as T;
    },
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);

  const root = card.shadowRoot!;
  // Live photo capture button must NOT be rendered during dark period
  assert.equal(root.querySelector('button[data-photo-mode="capture"]'), null);
  // Flowering dark-period guard notice IS shown
  const guard = root.querySelector('[data-dark-guard="true"]');
  assert.ok(guard);
  assert.ok((guard.textContent || "").includes("Flowering dark period"));
  // Link latest snapshot button remains available
  assert.ok(root.querySelector('button[data-photo-mode="latest"]'));

  card.remove();
});

test("Lit Journal card handles fetchWithAuth disconnect/reconnect, config.language, and Escape lightbox", async () => {
  const revoked: string[] = [];
  let blobSeq = 0;
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => `blob:journal-${++blobSeq}`;
  URL.revokeObjectURL = (u: string) => {
    revoked.push(u);
  };

  try {
    const requestedLangs: string[] = [];
    const payload = makeJournalPayload();
    const hass: HomeAssistant = {
      locale: { language: "de" },
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        if (msg.type === "kraut_control/journal") {
          requestedLangs.push(String(msg.language || ""));
          return payload as T;
        }
        if (msg.type === "auth/sign_path") {
          throw new Error("sign_path unavailable");
        }
        return {} as T;
      },
      fetchWithAuth: async () =>
        ({
          ok: true,
          blob: async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff])]),
        }) as unknown as Response,
    };

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Main Tent", language: "en" });
    document.body.appendChild(card);
    card.hass = hass;
    await settle(card);

    // Explicit config.language wins over hass.locale.language
    assert.equal(requestedLangs[0], "en");
    // Unrelated hass update does NOT trigger redundant second journal WS call
    card.hass = { ...hass, states: { ...hass.states, "sensor.other": { state: "1" } } };
    await settle(card);
    assert.equal(requestedLangs.length, 1);

    // Blob URLs created via fetchWithAuth are revoked on disconnect AND re-hydrated on reconnect
    assert.ok(card.shadowRoot!.querySelector('img[src^="blob:journal-"]'));
    card.remove();
    assert.ok(revoked.length >= 1);

    document.body.appendChild(card);
    await settle(card);
    const rehydratedImg = card.shadowRoot!.querySelector<HTMLImageElement>(
      'img[src^="blob:journal-"]',
    );
    assert.ok(rehydratedImg);
    assert.ok(!revoked.includes(rehydratedImg.getAttribute("src") || ""));

    // Opening lightbox + Escape closes cleanly with preventDefault
    const thumbBtn = card.shadowRoot!.querySelector<HTMLButtonElement>("[data-snap-idx='0']")!;
    thumbBtn.click();
    await settle(card);
    const dialog = card.shadowRoot!.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.equal(dialog.getAttribute("aria-labelledby"), "jr-lb-title");
    const escEv = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    window.dispatchEvent(escEv);
    await settle(card);
    assert.equal(escEv.defaultPrevented, true);
    assert.equal(card.shadowRoot!.querySelector('[role="dialog"]'), null);

    card.remove();
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  }
});
