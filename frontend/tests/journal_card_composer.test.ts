/**
 * KrautControl Journal card composer, dark-period guard, CRUD, edit-run, trichomes, and AI entry tests.
 */

import assert from "node:assert/strict";
import { test } from "vitest";

import type { HomeAssistant } from "../src/types.ts";
import {
  dismissFallbackToast,
  KrautControlJournalCard,
  makeJournalPayload,
} from "./_journal_test_helpers.ts";
import { settle } from "./dom_helper.ts";

test("Lit Journal card submits quick-add notes, hydrates signed photos, filters timeline, and opens lightbox", async () => {
  assert.ok(customElements.get("kraut-control-journal-card"));
  assert.ok((window.customCards ?? []).some((c) => c.type === "kraut-control-journal-card"));
  assert.equal(KrautControlJournalCard.getStubConfig().type, "custom:kraut-control-journal-card");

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
  // Timeline tab renders chronological entries without a duplicate photo strip above it
  assert.equal(root.querySelectorAll(".jr-item").length, 3);
  const notesFilter = root.querySelector('button[data-filter="journal"]') as HTMLButtonElement;
  notesFilter.click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 1);

  // Dedicated Photos tab shows the responsive photo grid and hydrates signed photo URLs
  (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
  await settle(card);
  const thumbs = root.querySelectorAll(".jr-photo-img");
  assert.equal(thumbs.length, 2);
  assert.ok((thumbs[0].getAttribute("src") || "").includes("authSig=test-token"));

  (root.querySelector('button[data-snap-idx="0"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));
  (root.querySelector('button[data-close-lightbox="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

  (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
  (root.querySelector('button[data-toggle-sort="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 3);

  // Composer starts collapsed by default
  assert.equal(root.querySelector("form.jr-composer"), null);
  (root.querySelector('button[data-toggle-composer="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector("form.jr-composer"));

  (root.querySelector('button[data-journal-cat="training"]') as HTMLButtonElement).click();
  (root.querySelector('button[data-photo-mode="capture"]') as HTMLButtonElement).click();
  const textarea = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
  textarea.value = "LST branch spread";
  textarea.dispatchEvent(new Event("input"));
  await settle(card);

  const toasts: string[] = [];
  const onToast = (ev: Event): void => {
    toasts.push((ev as CustomEvent<{ message: string }>).detail.message);
  };
  window.addEventListener("hass-notification", onToast);
  try {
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
    // Save confirmation dispatches native HA snackbar toast instead of staying inline
    assert.ok(toasts.some((m) => m.includes("Journal entry & photo saved.")));
    assert.equal(root.querySelector(".jr-feedback"), null);
  } finally {
    window.removeEventListener("hass-notification", onToast);
    dismissFallbackToast();
  }

  const runSel = root.querySelector("#jr-run-select");
  assert.ok(runSel?.classList.contains("kc-select"));

  // Archived run keeps composer collapsed and reveals closing notes + timelapse button in Photos tab
  const select = root.querySelector("#jr-run-select") as HTMLSelectElement;
  select.value = "run-001";
  select.dispatchEvent(new Event("change"));
  await settle(card);

  assert.equal(root.querySelector("form.jr-composer"), null);
  assert.ok((root.querySelector(".jr-run-notes")?.textContent || "").includes("Dense harvest"));
  (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
  await settle(card);
  const tlBtn = root.querySelector('button[data-open-timelapse="true"]') as HTMLButtonElement;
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
  // Direct "Snapshot now" button is disabled with tooltip explaining flowering dark guard
  const snapNowBtn = root.querySelector(
    'button[data-capture-snapshot="true"]',
  ) as HTMLButtonElement;
  assert.ok(snapNowBtn);
  assert.equal(snapNowBtn.disabled, true);
  assert.ok(root.querySelector("kc-tooltip"));

  (root.querySelector('button[data-toggle-composer="true"]') as HTMLButtonElement).click();
  await settle(card);
  // Live photo capture button must NOT be rendered during dark period
  assert.equal(root.querySelector('button[data-photo-mode="capture"]'), null);
  const guard = root.querySelector('[data-dark-guard="true"]');
  assert.ok(guard);
  assert.ok((guard.textContent || "").includes("Flowering dark period"));
  // Attaching an existing snapshot remains allowed during dark period
  assert.ok(root.querySelector('button[data-photo-mode="latest"]'));

  card.remove();
});

test("Lit Journal UI: edit run metadata, backdating, note CRUD, snapshot capture/delete, timeline/calendar filter, and ZIP download", async () => {
  const wsCalls: Record<string, unknown>[] = [];
  const fetchedUrls: string[] = [];
  const createdBlobs: string[] = [];
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => {
    const u = `blob:journal-${createdBlobs.length + 1}`;
    createdBlobs.push(u);
    return u;
  };
  URL.revokeObjectURL = () => {};

  const p6bPayload = makeJournalPayload({
    export_zip_all_url: "/api/kraut_control/export_zip/entry-1/all",
    phases: [
      {
        phase: "seedling",
        phase_label: "Seedling",
        started_at: "2026-06-01T08:00:00+00:00",
        ended_at: "2026-06-08T08:00:00+00:00",
        duration_days: 7,
      },
      {
        phase: "early_veg",
        phase_label: "Early Veg",
        started_at: "2026-06-08T08:00:00+00:00",
        ended_at: null,
        duration_days: 7,
      },
    ],
    selected_run: {
      ...makeJournalPayload().selected_run!,
      cultivar: "Northern Lights #5",
      breeder: "Sensi",
      plant_count: 2,
      substrate_note: "11 L Bio-Soil",
      dry_yield_grams: 120,
      yield_grams_per_kwh: 1.15,
      export_zip_url: "/api/kraut_control/export_zip/entry-1/run-002",
    },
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
        snapshot_paths: ["snapshots/main_tent/run_002/day014.jpg"],
        image_urls: ["/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg"],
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
        file_path: "snapshots/main_tent/run_002/day010.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
      },
      {
        id: "phase-0",
        kind: "phase",
        timestamp_utc: "2026-06-01T08:00:00+00:00",
        phase: "seedling",
        phase_label: "Seedling",
        duration_days: 7,
      },
    ],
  });

  try {
    const hass: HomeAssistant = {
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/journal") return p6bPayload as T;
        return { response: { ok: true, entry: { entry_id: "new2" } } } as T;
      },
      fetchWithAuth: async (path: string) => {
        fetchedUrls.push(path);
        return {
          ok: true,
          status: 200,
          headers: {
            get: (k: string) =>
              k.toLowerCase() === "content-disposition"
                ? 'attachment; filename="kraut-run-002.zip"'
                : null,
          },
          blob: async () => new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])]),
        } as unknown as Response;
      },
    };

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Main Tent", show_header: false });
    document.body.appendChild(card);
    card.hass = hass;
    await settle(card);

    const root = card.shadowRoot!;
    // 1) Run badges and metadata stay visible even when show_header is false
    const genBadge = root.querySelector('[data-genetics-badge="true"]');
    assert.ok(genBadge?.textContent?.includes("Photoperiod"));
    assert.ok(
      root.querySelector('[data-efficiency-badge="true"]')?.textContent?.includes("1.15 g/kWh"),
    );
    assert.ok(
      root
        .querySelector('[data-run-meta-line="true"]')
        ?.textContent?.includes("Northern Lights #5"),
    );

    // 2) Macro timeline phase filter & day summary + calendar toggle
    assert.ok(root.querySelector('[data-macro-timeline="true"]'));
    (root.querySelector('[data-macro-phase="seedling"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 1);
    (root.querySelector('[data-clear-phase-filter="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 3);

    (root.querySelector('[data-toggle-calendar="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector('[data-calendar-grid="true"]'));
    const calDayBtn = root.querySelector("[data-cal-day].has-activity") as HTMLButtonElement;
    assert.ok(calDayBtn);
    calDayBtn.click();
    await settle(card);
    assert.ok(root.querySelector('[data-day-summary="true"]'));
    (root.querySelector('[data-clear-day-filter="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelector('[data-day-summary="true"]'), null);

    // 3) Inline "Edit run" metadata panel calls update_run_metadata
    (root.querySelector('[data-toggle-edit-run="true"]') as HTMLButtonElement).click();
    await settle(card);
    const cultivarInput = root.querySelector("#jr-meta-cultivar") as HTMLInputElement;
    cultivarInput.value = "Super Silver Haze";
    cultivarInput.dispatchEvent(new Event("input"));
    const genSelect = root.querySelector("#jr-meta-genetics") as HTMLSelectElement;
    genSelect.value = "autoflower";
    genSelect.dispatchEvent(new Event("change"));
    const editRunForm = root.querySelector('[data-edit-run-panel="true"]') as HTMLFormElement;
    editRunForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    const metaCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "update_run_metadata",
    );
    assert.ok(metaCall);
    const metaData = metaCall.service_data as Record<string, unknown>;
    assert.equal(metaData.cultivar, "Super Silver Haze");
    assert.equal(metaData.genetics_type, "autoflower");
    assert.equal(metaData.run_id, "run-002");

    // 4) Backdated journal entry via collapsed composer & progressive backdate toggle
    (root.querySelector('[data-toggle-composer="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelector('[data-composer-timestamp="true"]'), null);
    (root.querySelector('[data-toggle-backdate="true"]') as HTMLButtonElement).click();
    await settle(card);
    const tsInput = root.querySelector('[data-composer-timestamp="true"]') as HTMLInputElement;
    tsInput.value = "2026-06-12T10:15";
    tsInput.dispatchEvent(new Event("input"));
    await settle(card);
    // Live capture hidden when backdating
    assert.equal(root.querySelector('button[data-photo-mode="capture"]'), null);
    const noteArea = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
    noteArea.value = "Backdated feed note";
    noteArea.dispatchEvent(new Event("input"));
    const composerForm = root.querySelector("form.jr-composer") as HTMLFormElement;
    composerForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    const backdateCall = wsCalls.find(
      (c) =>
        c.type === "call_service" &&
        c.service === "add_journal_entry" &&
        (c.service_data as Record<string, unknown>).text === "Backdated feed note",
    );
    assert.ok(backdateCall);
    assert.ok(typeof (backdateCall.service_data as Record<string, unknown>).timestamp === "string");

    // 5) Inline Edit & Delete journal entry
    (root.querySelector('[data-edit-entry="abc"]') as HTMLButtonElement).click();
    await settle(card);
    const editArea = root.querySelector('[data-edit-text="abc"]') as HTMLTextAreaElement;
    editArea.value = "Updated topping note";
    editArea.dispatchEvent(new Event("input"));
    const editForm = root.querySelector('[data-edit-entry-form="abc"]') as HTMLFormElement;
    editForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    const updateEntryCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "update_journal_entry",
    );
    assert.ok(updateEntryCall);
    assert.equal(
      (updateEntryCall.service_data as Record<string, unknown>).text,
      "Updated topping note",
    );

    (root.querySelector('[data-delete-entry="abc"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-confirm-entry-yes="abc"]') as HTMLButtonElement).click();
    await settle(card);
    const delEntryCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "delete_journal_entry",
    );
    assert.ok(delEntryCall);
    assert.equal((delEntryCall.service_data as Record<string, unknown>).entry_id, "abc");

    // 6) Direct "Snapshot now" button calls capture_snapshot
    (root.querySelector('[data-capture-snapshot="true"]') as HTMLButtonElement).click();
    await settle(card);
    const snapCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "capture_snapshot",
    );
    assert.ok(snapCall);
    assert.equal((snapCall.service_data as Record<string, unknown>).allow_dark, false);

    // 7) Delete snapshot from Lightbox (opened via Photos tab) calls delete_snapshot
    (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('button[data-snap-idx="0"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-lightbox-delete="true"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-confirm-lightbox-yes="true"]') as HTMLButtonElement).click();
    await settle(card);
    const delSnapCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "delete_snapshot",
    );
    assert.ok(delSnapCall);
    assert.equal(
      (delSnapCall.service_data as Record<string, unknown>).file_path,
      "snapshots/main_tent/run_002/day010.jpg",
    );

    // 8) Bundled ZIP export lives inside the contextual Export drawer (with run/all scope & hourly toggle)
    (root.querySelector('[data-toggle-export="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector('[data-export-panel="true"]'));
    const hourlyCheckbox = root.querySelector('[data-export-hourly="true"]') as HTMLInputElement;
    assert.ok(hourlyCheckbox);
    assert.equal(hourlyCheckbox.checked, true);
    const zipTipBefore =
      root.querySelector('[data-zip-info-tooltip="true"]')?.getAttribute("text") || "";
    assert.ok(zipTipBefore.includes("climate.csv"));

    (root.querySelector('[data-journal-export="zip"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/run-002"));

    // Unchecking hourly toggle switches ZIP URL to ?resolution=day and drops climate.csv from tooltip
    hourlyCheckbox.checked = false;
    hourlyCheckbox.dispatchEvent(new Event("change"));
    await settle(card);
    const zipTipDaily =
      root.querySelector('[data-zip-info-tooltip="true"]')?.getAttribute("text") || "";
    assert.ok(!zipTipDaily.includes("climate.csv"));
    (root.querySelector('[data-journal-export="zip"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/run-002?resolution=day"));

    // Re-enable hourly toggle for the scope=all ZIP check
    hourlyCheckbox.checked = true;
    hourlyCheckbox.dispatchEvent(new Event("change"));
    await settle(card);

    (root.querySelector('[data-export-scope="all"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-journal-export="zip"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/all"));

    card.remove();
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    dismissFallbackToast();
  }
});

test("Lit Journal edit-run panel edits all fields, closes cleanly, handles errors, and renders genetics variants", async () => {
  let failSave = true;
  const savedData: Record<string, unknown>[] = [];
  const minimalRun = {
    ...makeJournalPayload().selected_run!,
    run_name: "",
    active_phase_label: null,
    genetics_type: null as string | null,
    cultivar: null,
    breeder: null,
    plant_count: null,
    substrate_note: null,
    dry_yield_grams: null,
    average_stability_score: null,
  };
  let currentPayload = makeJournalPayload({
    runs: [minimalRun],
    selected_run: minimalRun,
    snapshots: [],
    timeline: [],
    has_camera: false,
  });

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return currentPayload as T;
      if (msg.type === "call_service" && msg.service === "update_run_metadata") {
        savedData.push(msg.service_data as Record<string, unknown>);
        if (failSave) {
          throw new Error("Metadata write denied");
        }
        return {} as T;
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

  // Minimal run hides genetics badge/gallery and shows default Active + empty-timeline CTA
  assert.equal(root.querySelector('[data-genetics-badge="true"]'), null);
  assert.equal(root.querySelector(".jr-gallery-wrap"), null);
  assert.ok((root.querySelector(".jr-status-inline")?.textContent || "").includes("Active"));
  assert.ok(
    (root.querySelector(".kc-empty-state")?.textContent || "").includes("No journal entries"),
  );
  assert.ok(root.querySelector('[data-empty-new-entry="true"]'));

  // Open Edit Run panel -> fill every single field to exercise all render_panels input callbacks
  const toggleBtn = root.querySelector('[data-toggle-edit-run="true"]') as HTMLButtonElement;
  toggleBtn.click();
  await settle(card);

  const setInput = (sel: string, val: string): void => {
    const el = root.querySelector(sel) as HTMLInputElement;
    el.value = val;
    el.dispatchEvent(new Event("input"));
  };
  setInput("#jr-meta-name", "Autumn Grow");
  setInput("#jr-meta-cultivar", "Blueberry Muffin");
  setInput("#jr-meta-breeder", "Humboldt");
  setInput("#jr-meta-plants", "4");
  setInput("#jr-meta-substrate", "15 L Coco");
  setInput("#jr-meta-yield", "210.5");
  const genSel = root.querySelector("#jr-meta-genetics") as HTMLSelectElement;
  genSel.value = "autoflower";
  genSel.dispatchEvent(new Event("change"));
  await settle(card);

  const form = root.querySelector('[data-edit-run-panel="true"]') as HTMLFormElement;
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes(
      "Metadata write denied",
    ),
  );
  (root.querySelector(".kc-alert-dismiss") as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector(".jr-feedback"), null);

  // Panel closes via both its own close button and the toolbar toggle
  (root.querySelector('[data-edit-run-panel="true"] .jr-panel-close') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-run-panel="true"]'), null);
  toggleBtn.click();
  await settle(card);
  assert.ok(root.querySelector('[data-edit-run-panel="true"]'));
  toggleBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-run-panel="true"]'), null);

  failSave = false;
  currentPayload = makeJournalPayload({
    selected_run: { ...minimalRun, genetics_type: "autoflower" },
  });
  card.hass = {
    ...hass,
    states: { "sensor.main_tent_controller_status": { state: "warming" } },
  };
  await settle(card);
  const autoBadge = root.querySelector('[data-genetics-badge="true"]');
  assert.ok(autoBadge?.classList.contains("is-auto"));
  assert.ok((autoBadge?.textContent || "").includes("Autoflower"));

  currentPayload = makeJournalPayload({
    selected_run: { ...minimalRun, genetics_type: "landrace" },
  });
  card.hass = {
    ...hass,
    states: { "sensor.main_tent_controller_status": { state: "cooling" } },
  };
  await settle(card);
  assert.ok(
    (root.querySelector('[data-genetics-badge="true"]')?.textContent || "").includes("landrace"),
  );

  assert.equal(savedData.length, 1);
  assert.equal(savedData[0].run_name, "Autumn Grow");
  assert.equal(savedData[0].breeder, "Humboldt");
  assert.equal(savedData[0].plant_count, 4);
  assert.equal(savedData[0].substrate_note, "15 L Coco");
  assert.equal(savedData[0].dry_yield_grams, 210.5);

  card.remove();
  dismissFallbackToast();
});

test("Lit Journal composer handles night-guard notice, latest photo toggle, archived backdating, and all snapshot_status outcomes", async () => {
  const statusQueue: (string | undefined)[] = [
    "dark_period_flowering_guard",
    "dark_period_guard",
    undefined,
  ];
  const basePayload = makeJournalPayload({
    is_lights_on: false,
    dark_period_light_leak_guard: false,
    can_capture_snapshot_now: false,
    has_camera: true,
    has_latest_snapshot: true,
    snapshots: [],
  });
  const archivedRun = basePayload.runs[1];

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") {
        if (msg.run_id === "run-001") {
          return makeJournalPayload({ selected_run: archivedRun }) as T;
        }
        return basePayload as T;
      }
      if (msg.type === "call_service" && msg.service === "add_journal_entry") {
        const nextStatus = statusQueue.shift();
        return {
          response: {
            entry: {
              entry_id: "e-new",
              ...(nextStatus ? { snapshot_status: nextStatus } : {}),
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

  // Snapshot-now button stays mounted in top toolbar with night tooltip even with 0 snapshots
  assert.ok(root.querySelector('[data-capture-snapshot="true"]'));
  assert.ok(
    (root.querySelector(".jr-snap-wrap kc-tooltip")?.getAttribute("text") || "").includes(
      "Lights off",
    ),
  );

  const compToggle = root.querySelector('[data-toggle-composer="true"]') as HTMLButtonElement;
  compToggle.click();
  await settle(card);
  assert.ok(
    (root.querySelector('[data-dark-guard="true"]')?.textContent || "").includes("Lights off"),
  );

  const latestBtn = root.querySelector('button[data-photo-mode="latest"]') as HTMLButtonElement;
  latestBtn.click();
  await settle(card);
  assert.equal(latestBtn.getAttribute("aria-pressed"), "true");
  latestBtn.click();
  await settle(card);
  assert.equal(latestBtn.getAttribute("aria-pressed"), "false");

  // Toggle backdate input on active run, then clear and reset back to "Use now"
  (root.querySelector('[data-toggle-backdate="true"]') as HTMLButtonElement).click();
  await settle(card);
  const tsInput = root.querySelector('[data-composer-timestamp="true"]') as HTMLInputElement;
  tsInput.value = "";
  tsInput.dispatchEvent(new Event("input"));
  (root.querySelector('[data-reset-backdate="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector('[data-composer-timestamp="true"]'), null);

  // Empty whitespace note submit is ignored
  const noteArea = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
  noteArea.value = "   ";
  noteArea.dispatchEvent(new Event("input"));
  (root.querySelector("form.jr-composer") as HTMLFormElement).dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  assert.ok(root.querySelector("form.jr-composer"));

  (root.querySelector("form.jr-composer .jr-panel-close") as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector("form.jr-composer"), null);
  compToggle.click();
  await settle(card);
  compToggle.click();
  await settle(card);
  assert.equal(root.querySelector("form.jr-composer"), null);

  // Submit 1: dark_period_flowering_guard warning alert
  compToggle.click();
  await settle(card);
  const submitNote = async (text: string): Promise<void> => {
    const ta = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
    ta.value = text;
    ta.dispatchEvent(new Event("input"));
    await settle(card);
    (root.querySelector("form.jr-composer") as HTMLFormElement).dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    await settle(card);
  };
  await submitNote("Night note 1");
  assert.ok(
    (root.querySelector(".jr-feedback.is-warn")?.textContent || "").includes("flowering dark"),
  );

  // Submit 2: dark_period_guard warning alert
  compToggle.click();
  await settle(card);
  await submitNote("Night note 2");
  assert.ok((root.querySelector(".jr-feedback.is-warn")?.textContent || "").includes("lights-off"));

  // Submit 3: plain saved_ok toast (no inline feedback)
  const toasts: string[] = [];
  const onToast = (ev: Event): void => {
    toasts.push((ev as CustomEvent<{ message: string }>).detail.message);
  };
  window.addEventListener("hass-notification", onToast);
  try {
    compToggle.click();
    await settle(card);
    await submitNote("Plain note 3");
    assert.ok(toasts.some((m) => m.includes("Journal entry saved.")));
  } finally {
    window.removeEventListener("hass-notification", onToast);
  }

  // Switch to archived run -> open composer -> pre-fills datetime-local & shows archived hint
  const runSel = root.querySelector("#jr-run-select") as HTMLSelectElement;
  runSel.value = "run-001";
  runSel.dispatchEvent(new Event("change"));
  await settle(card);
  (root.querySelector('[data-toggle-composer="true"]') as HTMLButtonElement).click();
  await settle(card);
  const archTs = root.querySelector('[data-composer-timestamp="true"]') as HTMLInputElement;
  assert.ok(archTs.value.length > 0);
  assert.ok((root.querySelector(".jr-field-hint")?.textContent || "").includes("archived run"));

  card.remove();
  dismissFallbackToast();
});

test("Lit Journal timeline item CRUD errors/cancels, snapshot row delete, custom recipe, and snapshot capture error", async () => {
  const wsCalls: Record<string, unknown>[] = [];
  let failUpdate = true;
  let failDeleteEntry = true;
  let failDeleteSnap = true;
  let failCapture = true;

  const payload = makeJournalPayload({
    timeline: [
      {
        id: "journal-abc",
        entry_id: "abc",
        kind: "journal",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        category: "training",
        category_label: "Training",
        text: "Topped above 4th node",
      },
      {
        id: "snap-row-1",
        kind: "snapshot",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        file_path: "snapshots/main_tent/run_002/day010.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
      },
      {
        id: "snap-row-bare",
        kind: "snapshot",
        timestamp_utc: "2026-06-09T12:00:00+00:00",
        run_day: 9,
        phase: "early_veg",
        phase_label: "Early Veg",
      },
      {
        id: "phase-recipe",
        kind: "phase",
        timestamp_utc: "2026-06-01T08:00:00+00:00",
        phase: "early_veg",
        phase_label: "Early Veg",
        duration_days: 14,
        custom_recipe_name: "Coco Heavy Veg",
      },
    ],
  });

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/journal") return payload as T;
      if (msg.type === "call_service") {
        if (msg.service === "update_journal_entry" && failUpdate) {
          throw new Error("Update failed");
        }
        if (msg.service === "delete_journal_entry" && failDeleteEntry) {
          throw new Error("Delete entry failed");
        }
        if (msg.service === "delete_snapshot" && failDeleteSnap) {
          throw new Error("Delete photo failed");
        }
        if (msg.service === "capture_snapshot" && failCapture) {
          throw new Error("Camera offline");
        }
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

  assert.ok((root.querySelector(".is-phase")?.textContent || "").includes("Coco Heavy Veg"));

  // Inline entry edit: change category, change timestamp, toggle off via pencil button
  const editBtn = root.querySelector('[data-edit-entry="abc"]') as HTMLButtonElement;
  editBtn.click();
  await settle(card);
  (root.querySelector('[data-edit-cat="watering_feeding"]') as HTMLButtonElement).click();
  const editTs = root.querySelector('[data-edit-ts="abc"]') as HTMLInputElement;
  editTs.value = "2026-06-14T15:30";
  editTs.dispatchEvent(new Event("input"));
  await settle(card);
  editBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-entry-form="abc"]'), null);

  editBtn.click();
  await settle(card);
  (
    root.querySelector(
      '[data-edit-entry-form="abc"] .jr-form-btns button[type="button"]',
    ) as HTMLButtonElement
  ).click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-entry-form="abc"]'), null);

  // Whitespace-only edit submit is ignored; valid submit surfaces WS error
  editBtn.click();
  await settle(card);
  const editArea = root.querySelector('[data-edit-text="abc"]') as HTMLTextAreaElement;
  editArea.value = "   ";
  editArea.dispatchEvent(new Event("input"));
  (root.querySelector('[data-edit-entry-form="abc"]') as HTMLFormElement).dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  assert.equal(wsCalls.filter((c) => c.service === "update_journal_entry").length, 0);

  editArea.value = "Retry edit";
  editArea.dispatchEvent(new Event("input"));
  (root.querySelector('[data-edit-entry-form="abc"]') as HTMLFormElement).dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes("Update failed"),
  );

  // Inline entry delete: open -> cancel -> open -> toggle off -> open -> confirm error
  const delEntryBtn = root.querySelector('[data-delete-entry="abc"]') as HTMLButtonElement;
  delEntryBtn.click();
  await settle(card);
  (
    root.querySelector(
      '[data-confirm-delete-entry="abc"] .jr-confirm-actions button',
    ) as HTMLButtonElement
  ).click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-delete-entry="abc"]'), null);

  delEntryBtn.click();
  await settle(card);
  delEntryBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-delete-entry="abc"]'), null);

  delEntryBtn.click();
  await settle(card);
  (root.querySelector('[data-confirm-entry-yes="abc"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes(
      "Delete entry failed",
    ),
  );

  // Inline snapshot row delete: open -> cancel -> open -> confirm error -> confirm success
  const snapFp = "snapshots/main_tent/run_002/day010.jpg";
  const delSnapBtn = root.querySelector(`[data-delete-snapshot="${snapFp}"]`) as HTMLButtonElement;
  delSnapBtn.click();
  await settle(card);
  assert.ok(root.querySelector(`[data-confirm-delete-snapshot="${snapFp}"]`));
  (
    root.querySelector(
      `[data-confirm-delete-snapshot="${snapFp}"] .jr-confirm-actions button`,
    ) as HTMLButtonElement
  ).click();
  await settle(card);
  assert.equal(root.querySelector(`[data-confirm-delete-snapshot="${snapFp}"]`), null);

  delSnapBtn.click();
  await settle(card);
  (root.querySelector(`[data-confirm-snapshot-yes="${snapFp}"]`) as HTMLButtonElement).click();
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes(
      "Delete photo failed",
    ),
  );

  failDeleteSnap = false;
  (root.querySelector(`[data-confirm-snapshot-yes="${snapFp}"]`) as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector(`[data-confirm-delete-snapshot="${snapFp}"]`), null);

  (root.querySelector('[data-capture-snapshot="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes("Camera offline"),
  );

  failUpdate = false;
  failDeleteEntry = false;
  failCapture = false;
  card.remove();
  dismissFallbackToast();
});

test("Lit Journal renders ai_check entries with AI-generated badge, expandable XSS-safe Markdown body, provenance, and search", async () => {
  const payload = makeJournalPayload();
  payload.categories = [
    ...(payload.categories || []),
    { id: "ai_check", label: "AI Grow Check", icon: "mdi:creation" },
  ];
  payload.timeline = [
    {
      id: "journal-ai-1",
      kind: "journal",
      entry_id: "ai-1",
      timestamp_utc: "2026-06-15T12:00:00+00:00",
      run_day: 15,
      phase: "early_flower",
      phase_label: "Early Flower",
      phase_day: 7,
      category: "ai_check",
      category_label: "AI Grow Check",
      category_icon: "mdi:creation",
      text: "Canopy VPD & tip check",
      body: "### Findings\n- **VPD:** 1.2 kPa\n<script>window.__xss=1</script>\n[bad](javascript:alert(1))",
      ai_metadata: {
        source: "ai",
        ai_task_entity: "ai_task.local_ollama",
        language: "en",
        focus: "Check leaf tips",
        included_sections: ["live_climate", "hardware"],
        camera_attached: true,
        user_photos_attached: 1,
        turn_count: 2,
      },
      canopy_temp_c: 24.5,
      canopy_rh_pct: 54,
      leaf_vpd_kpa: 1.2,
    },
    ...(payload.timeline || []),
  ];

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent", language: "en" });
  card.hass = {
    language: "en",
    async callWS<T = unknown>(): Promise<T> {
      return payload as T;
    },
  };
  document.body.appendChild(card);
  try {
    await settle(card);
    const root = card.shadowRoot!;

    const aiRow = root.querySelector('[data-entry-id="ai-1"]');
    assert.ok(aiRow);
    assert.equal(aiRow.getAttribute("data-ai-entry"), "true");
    assert.ok(aiRow.querySelector('[data-ai-badge="true"]')?.textContent?.includes("AI-generated"));
    // Body starts collapsed
    assert.equal(root.querySelector('[data-ai-body-content="ai-1"]'), null);

    // Expand Markdown body -> renders safe HTML and neutralizes script/javascript: XSS
    const toggleBtn = aiRow.querySelector<HTMLButtonElement>('[data-toggle-ai-body="ai-1"]')!;
    toggleBtn.click();
    await card.updateComplete;
    const bodyEl = root.querySelector('[data-ai-body-content="ai-1"]');
    assert.ok(bodyEl);
    assert.ok(bodyEl.querySelector("h4")?.textContent?.includes("Findings"));
    assert.ok(bodyEl.querySelector("strong")?.textContent?.includes("VPD:"));
    assert.equal(bodyEl.querySelector("script"), null);
    assert.equal(bodyEl.querySelector('a[href^="javascript:"]'), null);

    // Collapsed provenance details expose model, focus, sections, camera, and turns
    const provEl = aiRow.querySelector('[data-ai-provenance="ai-1"]');
    assert.ok(provEl);
    assert.ok(provEl.textContent?.includes("ai_task.local_ollama"));
    assert.ok(provEl.textContent?.includes("Check leaf tips"));
    assert.ok(provEl.textContent?.includes("live_climate, hardware"));

    // Search matches inside extended Markdown body
    root.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
    await card.updateComplete;
    const searchInput = root.querySelector<HTMLInputElement>('[data-journal-search="true"]')!;
    searchInput.value = "findings";
    searchInput.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.equal(root.querySelectorAll('[data-entry-id="ai-1"]').length, 1);

    // Collapse body again
    toggleBtn.click();
    await card.updateComplete;
    assert.equal(root.querySelector('[data-ai-body-content="ai-1"]'), null);
  } finally {
    card.remove();
  }
});

test("Lit Journal supports trichome_check readouts, composer/edit trichome split, and harvest metadata fields", async () => {
  const serviceCalls: Array<{ service: string; data: Record<string, unknown> }> = [];
  const payload = makeJournalPayload();
  payload.categories = [
    ...(payload.categories || []),
    { id: "trichome_check", label: "Trichome Check", icon: "mdi:magnify" },
  ];
  payload.selected_run = {
    ...payload.selected_run!,
    expected_harvest_day: 64,
    harvest_slot_preference: "end_of_dark_period",
  };
  payload.timeline = [
    {
      id: "journal-tri-1",
      kind: "journal",
      entry_id: "tri-1",
      timestamp_utc: "2026-06-15T12:00:00+00:00",
      run_day: 60,
      phase: "late_flower",
      phase_label: "Late Flower",
      phase_day: 20,
      category: "trichome_check",
      category_label: "Trichome Check",
      category_icon: "mdi:magnify",
      text: "Top colas mostly cloudy",
      trichome_reading: { clear_pct: 10, cloudy_pct: 75, amber_pct: 15 },
      canopy_temp_c: 23.0,
      canopy_rh_pct: 48,
      leaf_vpd_kpa: 1.4,
    },
    ...(payload.timeline || []),
  ];

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent", language: "en" });
  card.hass = {
    language: "en",
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "call_service") {
        serviceCalls.push({
          service: String(msg.service),
          data: (msg.service_data as Record<string, unknown>) || {},
        });
        return {} as T;
      }
      return payload as T;
    },
  };
  document.body.appendChild(card);
  try {
    await settle(card);
    const root = card.shadowRoot!;

    // 1) Timeline renders 3-segment trichome readout bar
    const readout = root.querySelector('[data-trichome-reading="tri-1"]');
    assert.ok(readout);
    assert.equal(readout.querySelectorAll(".kc-tri-seg").length, 3);
    assert.ok(readout.textContent?.includes("75%"));

    // 2) Composer shows trichome inputs when trichome_check is selected and validates sum == 100
    root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-journal-cat="trichome_check"]')!.click();
    await settle(card);
    assert.ok(root.querySelector('[data-composer-trichomes="true"]'));

    const noteEl = root.querySelector<HTMLTextAreaElement>("#jr-note-input")!;
    noteEl.value = "Second loupe check";
    noteEl.dispatchEvent(new Event("input"));
    const clearIn = root.querySelector<HTMLInputElement>('[data-composer-tri="clear"]')!;
    const cloudyIn = root.querySelector<HTMLInputElement>('[data-composer-tri="cloudy"]')!;
    const amberIn = root.querySelector<HTMLInputElement>('[data-composer-tri="amber"]')!;
    clearIn.value = "10";
    clearIn.dispatchEvent(new Event("input"));
    cloudyIn.value = "70";
    cloudyIn.dispatchEvent(new Event("input"));
    amberIn.value = "10";
    amberIn.dispatchEvent(new Event("input"));
    await settle(card);
    assert.ok(root.querySelector('[data-composer-tri-err="true"]'));

    // Fix sum to 100 and submit
    amberIn.value = "20";
    amberIn.dispatchEvent(new Event("input"));
    await settle(card);
    assert.equal(root.querySelector('[data-composer-tri-err="true"]'), null);
    root.querySelector<HTMLFormElement>("form.jr-composer")!.requestSubmit();
    await settle(card);
    const addCall = serviceCalls.find((c) => c.service === "add_journal_entry");
    assert.ok(addCall);
    assert.equal(addCall!.data.trichome_clear_pct, 10);
    assert.equal(addCall!.data.trichome_cloudy_pct, 70);
    assert.equal(addCall!.data.trichome_amber_pct, 20);

    // 3) Inline edit on trichome entry links <label for>/<input id>, exposes role="alert" errors, and saves updated split
    root.querySelector<HTMLButtonElement>('[data-edit-entry="tri-1"]')!.click();
    await settle(card);
    const editClear = root.querySelector<HTMLInputElement>('[data-edit-tri="clear"]')!;
    const editCloudy = root.querySelector<HTMLInputElement>('[data-edit-tri="cloudy"]')!;
    const editAmber = root.querySelector<HTMLInputElement>('[data-edit-tri="amber"]')!;
    assert.equal(editClear.id, "jr-edit-tri-clear-tri-1");
    assert.equal(editCloudy.id, "jr-edit-tri-cloudy-tri-1");
    assert.equal(editAmber.id, "jr-edit-tri-amber-tri-1");
    assert.ok(root.querySelector('label[for="jr-edit-tri-clear-tri-1"]'));
    assert.ok(root.querySelector('label[for="jr-edit-tri-cloudy-tri-1"]'));
    assert.ok(root.querySelector('label[for="jr-edit-tri-amber-tri-1"]'));
    editAmber.value = "99";
    editAmber.dispatchEvent(new Event("input"));
    await settle(card);
    const editTriErr = root.querySelector("#jr-edit-tri-err-tri-1");
    assert.equal(editTriErr?.getAttribute("role"), "alert");
    assert.equal(editAmber.getAttribute("aria-invalid"), "true");
    assert.equal(editAmber.getAttribute("aria-describedby"), "jr-edit-tri-err-tri-1");
    editAmber.value = "25";
    editAmber.dispatchEvent(new Event("input"));
    editCloudy.value = "65";
    editCloudy.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLFormElement>('[data-edit-entry-form="tri-1"]')!.requestSubmit();
    await settle(card);
    const updCall = serviceCalls.find((c) => c.service === "update_journal_entry");
    assert.ok(updCall);
    assert.equal(updCall!.data.trichome_clear_pct, 10);
    assert.equal(updCall!.data.trichome_cloudy_pct, 65);
    assert.equal(updCall!.data.trichome_amber_pct, 25);

    // 4) Edit Run metadata drawer pre-fills and submits expected_harvest_day & harvest_slot_preference
    root.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')!.click();
    await settle(card);
    const dayInput = root.querySelector<HTMLInputElement>("#jr-meta-harvest-day")!;
    const slotSelect = root.querySelector<HTMLSelectElement>("#jr-meta-harvest-slot")!;
    assert.equal(dayInput.value, "64");
    assert.equal(slotSelect.value, "end_of_dark_period");
    dayInput.value = "66";
    dayInput.dispatchEvent(new Event("input"));
    slotSelect.value = "any_time";
    slotSelect.dispatchEvent(new Event("change"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-save-run-meta="true"]')!.click();
    await settle(card);
    const metaCall = serviceCalls.find((c) => c.service === "update_run_metadata");
    assert.ok(metaCall);
    assert.equal(metaCall!.data.expected_harvest_day, 66);
    assert.equal(metaCall!.data.harvest_slot_preference, "any_time");
  } finally {
    card.remove();
  }
});
