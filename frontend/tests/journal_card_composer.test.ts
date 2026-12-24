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
  makeMediaItem,
  makeTimelineItem,
  openEntryMenu,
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
              makeTimelineItem({
                id: "phase-old",
                entry_id: "phase-old",
                timestamp_utc: "2026-01-10T08:00:00+00:00",
                phase: "early_flower",
                phase_label: "Early Flower",
                tags: ["phase_change"],
                tag_labels: ["Phase Change"],
                primary_tag: "phase_change",
                primary_icon: "mdi:flag-outline",
                text: "",
              }),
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
  // Timeline tab renders all unified entries (folding bare phase_change into section header);
  // "With photos" toggle inside Filter drawer filters to media entries
  assert.equal(root.querySelectorAll(".jr-item").length, 3);
  (root.querySelector('[data-toggle-search="true"]') as HTMLButtonElement).click();
  await settle(card);
  const photosOnlyToggle = root.querySelector(
    'button[data-toggle-photos-only="true"]',
  ) as HTMLButtonElement;
  photosOnlyToggle.click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 2);
  photosOnlyToggle.click();
  (root.querySelector('[data-toggle-search="true"]') as HTMLButtonElement).click();
  await settle(card);

  // Dedicated Photos tab shows the responsive photo grid and hydrates signed photo URLs
  (root.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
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

  // Toggle off default "note" tag, select "training" tag + add a custom tag
  (root.querySelector('button[data-journal-tag="note"]') as HTMLButtonElement).click();
  (root.querySelector('button[data-journal-tag="training"]') as HTMLButtonElement).click();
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
    assert.deepEqual(svcData.tags, ["training"]);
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
  (root.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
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
  // Attaching an existing snapshot via the photo picker remains allowed during dark period
  assert.ok(root.querySelector('button[data-toggle-photo-picker="true"]'));
  assert.equal(root.querySelector('button[data-photo-mode="latest"]'), null);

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
      makeTimelineItem({
        id: "journal-abc",
        entry_id: "abc",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 8,
        tags: ["training"],
        tag_labels: ["Training"],
        primary_tag: "training",
        primary_icon: "mdi:content-cut",
        text: "Topped above 4th node",
        canopy_temp_c: 25.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.12,
        media: [
          makeMediaItem({
            file_path: "snapshots/main_tent/run_002/day014.jpg",
            image_url:
              "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
          }),
        ],
      }),
      makeTimelineItem({
        id: "journal-snap-0",
        entry_id: "snap-0",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 4,
        tags: ["snapshot"],
        tag_labels: ["Snapshot"],
        primary_tag: "snapshot",
        primary_icon: "mdi:camera-outline",
        text: "",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 62,
        leaf_vpd_kpa: 1.05,
        media: [
          makeMediaItem({
            file_path: "snapshots/main_tent/run_002/day010.jpg",
            image_url:
              "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
          }),
        ],
      }),
      makeTimelineItem({
        id: "journal-phase-0",
        entry_id: "phase-0",
        timestamp_utc: "2026-06-01T08:00:00+00:00",
        phase: "seedling",
        phase_label: "Seedling",
        tags: ["phase_change"],
        tag_labels: ["Phase Change"],
        primary_tag: "phase_change",
        primary_icon: "mdi:flag-outline",
        text: "",
      }),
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
    assert.equal(metaData.run_id, "current");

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

    // 5) Inline Edit & Delete journal entry via overflow menu
    await openEntryMenu(card, "abc");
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

    await openEntryMenu(card, "abc");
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

    // 7) Delete photo-only snapshot entry from Lightbox (opened via Photos tab) calls delete_journal_entry
    (root.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('button[data-snap-idx="0"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-lightbox-delete="true"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-confirm-lightbox-yes="true"]') as HTMLButtonElement).click();
    await settle(card);
    const delSnapCall = wsCalls.filter(
      (c) => c.type === "call_service" && c.service === "delete_journal_entry",
    );
    assert.ok(
      delSnapCall.some((c) => (c.service_data as Record<string, unknown>).entry_id === "snap-0"),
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

test("Lit Journal unified CRUD: edit snapshot/phase entries directly, 1-click star, errors/cancels, and snapshot capture error", async () => {
  const wsCalls: Record<string, unknown>[] = [];
  let failUpdate = true;
  let failDeleteEntry = true;
  let failCapture = true;

  const payload = makeJournalPayload({
    timeline: [
      makeTimelineItem({
        id: "journal-abc",
        entry_id: "abc",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["training"],
        tag_labels: ["Training"],
        primary_tag: "training",
        primary_icon: "mdi:content-cut",
        text: "Topped above 4th node",
      }),
      makeTimelineItem({
        id: "journal-snap-1",
        entry_id: "snap-row-1",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["snapshot"],
        tag_labels: ["Snapshot"],
        primary_tag: "snapshot",
        primary_icon: "mdi:camera-outline",
        text: "",
        media: [
          makeMediaItem({
            file_path: "snapshots/main_tent/run_002/day010.jpg",
            image_url:
              "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
          }),
        ],
      }),
      makeTimelineItem({
        id: "journal-phase-recipe",
        entry_id: "phase-recipe",
        timestamp_utc: "2026-06-01T08:00:00+00:00",
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["phase_change"],
        tag_labels: ["Phase Change"],
        primary_tag: "phase_change",
        primary_icon: "mdi:flag-outline",
        text: "Coco Heavy Veg",
      }),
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

  // Phase change entry folds into its phase section header and keeps identical Star / Edit / Delete overflow controls
  const phaseHeaderEl = root.querySelector('[data-entry-id="phase-recipe"]');
  assert.ok(phaseHeaderEl?.classList.contains("is-phase-header"));
  assert.ok((phaseHeaderEl?.textContent || "").includes("Coco Heavy Veg"));
  await openEntryMenu(card, "phase-recipe");
  assert.ok(root.querySelector('[data-edit-entry="phase-recipe"]'));
  assert.ok(root.querySelector('[data-delete-entry="phase-recipe"]'));
  assert.ok(root.querySelector('[data-star-entry="phase-recipe"]'));

  // Inline entry edit: toggle tag, change timestamp, toggle off via overflow menu edit item
  await openEntryMenu(card, "abc");
  (root.querySelector('[data-edit-entry="abc"]') as HTMLButtonElement).click();
  await settle(card);
  (root.querySelector('[data-edit-tag="watering_feeding"]') as HTMLButtonElement).click();
  const editTs = root.querySelector('[data-edit-ts="abc"]') as HTMLInputElement;
  editTs.value = "2026-06-14T15:30";
  editTs.dispatchEvent(new Event("input"));
  await settle(card);
  await openEntryMenu(card, "abc");
  (root.querySelector('[data-edit-entry="abc"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-entry-form="abc"]'), null);

  await openEntryMenu(card, "abc");
  (root.querySelector('[data-edit-entry="abc"]') as HTMLButtonElement).click();
  await settle(card);
  (
    root.querySelector(
      '[data-edit-entry-form="abc"] .jr-form-btns button[type="button"]',
    ) as HTMLButtonElement
  ).click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-entry-form="abc"]'), null);

  // Whitespace-only edit submit on text-only entry is ignored; valid submit surfaces WS error
  await openEntryMenu(card, "abc");
  (root.querySelector('[data-edit-entry="abc"]') as HTMLButtonElement).click();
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

  // Editing a snapshot entry directly works identically (expand custom tag, toggle timelapse, save)
  failUpdate = false;
  await openEntryMenu(card, "snap-row-1");
  (root.querySelector('[data-edit-entry="snap-row-1"]') as HTMLButtonElement).click();
  await settle(card);
  (root.querySelector('[data-edit-more-tags="snap-row-1"]') as HTMLButtonElement).click();
  await settle(card);
  const snapCustomTag = root.querySelector(
    '[data-edit-custom-tag="snap-row-1"]',
  ) as HTMLInputElement;
  snapCustomTag.value = "pheno-1";
  snapCustomTag.dispatchEvent(new Event("input"));
  (root.querySelector('[data-edit-add-tag="snap-row-1"]') as HTMLButtonElement).click();
  await settle(card);
  (
    root.querySelector(
      '[data-edit-toggle-timelapse="snapshots/main_tent/run_002/day010.jpg"]',
    ) as HTMLButtonElement
  ).click();
  await settle(card);
  const snapEditText = root.querySelector('[data-edit-text="snap-row-1"]') as HTMLTextAreaElement;
  snapEditText.value = "Canopy looking vigorous";
  snapEditText.dispatchEvent(new Event("input"));
  await settle(card);
  (root.querySelector('[data-edit-entry-form="snap-row-1"]') as HTMLFormElement).dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  const snapUpdCall = wsCalls.filter((c) => c.service === "update_journal_entry").at(-1);
  assert.ok(snapUpdCall);
  assert.deepEqual((snapUpdCall.service_data as Record<string, unknown>).tags, [
    "snapshot",
    "pheno-1",
  ]);
  assert.equal(
    (snapUpdCall.service_data as Record<string, unknown>).text,
    "Canopy looking vigorous",
  );
  assert.deepEqual(
    (snapUpdCall.service_data as Record<string, unknown>).media_exclude_from_timelapse,
    {
      "snapshots/main_tent/run_002/day010.jpg": true,
    },
  );

  // Star toggle on any row via overflow menu calls update_journal_entry
  await openEntryMenu(card, "abc");
  (root.querySelector('[data-star-entry="abc"]') as HTMLButtonElement).click();
  await settle(card);
  const starCall = wsCalls.filter((c) => c.service === "update_journal_entry").at(-1);
  assert.ok(starCall);
  assert.equal((starCall.service_data as Record<string, unknown>).entry_id, "abc");
  assert.equal((starCall.service_data as Record<string, unknown>).starred, true);

  // Inline entry delete: open -> cancel -> open -> toggle off -> open -> confirm error -> confirm success
  await openEntryMenu(card, "abc");
  (root.querySelector('[data-delete-entry="abc"]') as HTMLButtonElement).click();
  await settle(card);
  (
    root.querySelector(
      '[data-confirm-delete-entry="abc"] .jr-confirm-actions button',
    ) as HTMLButtonElement
  ).click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-delete-entry="abc"]'), null);

  await openEntryMenu(card, "abc");
  (root.querySelector('[data-delete-entry="abc"]') as HTMLButtonElement).click();
  await settle(card);
  await openEntryMenu(card, "abc");
  (root.querySelector('[data-delete-entry="abc"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-delete-entry="abc"]'), null);

  await openEntryMenu(card, "abc");
  (root.querySelector('[data-delete-entry="abc"]') as HTMLButtonElement).click();
  await settle(card);
  (root.querySelector('[data-confirm-entry-yes="abc"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes(
      "Delete entry failed",
    ),
  );

  failDeleteEntry = false;
  (root.querySelector('[data-confirm-entry-yes="abc"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-delete-entry="abc"]'), null);

  (root.querySelector('[data-capture-snapshot="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes("Camera offline"),
  );

  failCapture = false;
  card.remove();
  dismissFallbackToast();
});

test("Lit Journal renders ai_check entries with AI-generated badge, expandable XSS-safe Markdown body, provenance, and search", async () => {
  const payload = makeJournalPayload();
  payload.preset_tags = [
    ...(payload.preset_tags || []),
    { id: "ai_check", label: "AI Grow Check", icon: "mdi:creation" },
  ];
  payload.timeline = [
    {
      id: "journal-ai-1",
      entry_id: "ai-1",
      timestamp_utc: "2026-06-15T12:00:00+00:00",
      run_day: 15,
      phase: "early_flower",
      phase_label: "Early Flower",
      phase_day: 7,
      tags: ["ai_check"],
      tag_labels: ["AI Grow Check"],
      primary_tag: "ai_check",
      primary_icon: "mdi:creation",
      text: "Canopy VPD & tip check",
      body: "### Findings\n- **VPD:** 1.2 kPa\n<script>window.__xss=1</script>\n[bad](javascript:alert(1))",
      starred: false,
      media: [],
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
    assert.equal(root.querySelector('[data-body-content="ai-1"]'), null);

    // Expand Markdown body -> renders safe HTML and neutralizes script/javascript: XSS
    const toggleBtn = aiRow.querySelector<HTMLButtonElement>('[data-toggle-body="ai-1"]')!;
    toggleBtn.click();
    await card.updateComplete;
    const bodyEl = root.querySelector('[data-body-content="ai-1"]');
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
    assert.equal(root.querySelector('[data-body-content="ai-1"]'), null);
  } finally {
    card.remove();
  }
});

test("Lit Journal supports trichome_check readouts, composer/edit trichome split, and harvest metadata fields", async () => {
  const serviceCalls: Array<{ service: string; data: Record<string, unknown> }> = [];
  const payload = makeJournalPayload();
  payload.preset_tags = [
    ...(payload.preset_tags || []),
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
      entry_id: "tri-1",
      timestamp_utc: "2026-06-15T12:00:00+00:00",
      run_day: 60,
      phase: "late_flower",
      phase_label: "Late Flower",
      phase_day: 20,
      tags: ["trichome_check"],
      tag_labels: ["Trichome Check"],
      primary_tag: "trichome_check",
      primary_icon: "mdi:magnify",
      text: "Top colas mostly cloudy",
      starred: false,
      media: [],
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

    // 2) Composer auto-expands trichome inputs when trichome_check tag is selected and validates sum == 100
    root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-journal-tag="trichome_check"]')!.click();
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
    await openEntryMenu(card, "tri-1");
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

test("Lit Journal unified composer & inline editor support custom tags, Markdown body, trichome toggle, photo management, photos-only filter, and push reconciliation", async () => {
  const serviceCalls: Array<{ service: string; data: Record<string, unknown> }> = [];
  let pushCb: ((payload: unknown) => void) | undefined;

  const snapA = {
    entry_id: "e-plain",
    captured_at: "2026-06-14T12:00:00+00:00",
    file_path: "snapshots/main_tent/run_002/day014_a.jpg",
    image_url: "/api/kraut_control/snapshots/entry-1/day014_a.jpg",
    run_day: 14,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 8,
    slot_key: "noon",
    source: "camera" as const,
    canopy_temp_c: 24.5,
    canopy_rh_pct: 60,
    leaf_vpd_kpa: 1.05,
  };
  const snapB = {
    entry_id: "e-snap-b",
    captured_at: "2026-06-13T12:00:00+00:00",
    file_path: "snapshots/main_tent/run_002/day013_b.jpg",
    image_url: "/api/kraut_control/snapshots/entry-1/day013_b.jpg",
    run_day: 13,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 7,
    slot_key: "noon",
    source: "camera" as const,
    canopy_temp_c: 24.0,
    canopy_rh_pct: 62,
    leaf_vpd_kpa: 1.0,
  };
  const basePayload = makeJournalPayload({
    snapshots: [snapA, snapB],
    timeline: [
      makeTimelineItem({
        id: "journal-plain",
        entry_id: "e-plain",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["note", "pheno-old"],
        tag_labels: ["Note", "pheno-old"],
        primary_tag: "note",
        primary_icon: "mdi:note-text-outline",
        text: "Initial observation",
        media: [],
      }),
      makeTimelineItem({
        id: "journal-snap-b",
        entry_id: "e-snap-b",
        timestamp_utc: "2026-06-13T12:00:00+00:00",
        run_day: 13,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["snapshot"],
        tag_labels: ["Snapshot"],
        primary_tag: "snapshot",
        primary_icon: "mdi:camera-outline",
        text: "",
        media: [
          makeMediaItem({
            file_path: snapB.file_path,
            image_url: snapB.image_url,
          }),
        ],
      }),
    ],
  });

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    connection: {
      async subscribeMessage(cb) {
        pushCb = cb as (payload: unknown) => void;
        return () => {};
      },
    },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return basePayload as T;
      if (msg.type === "call_service") {
        serviceCalls.push({
          service: String(msg.service),
          data: (msg.service_data || {}) as Record<string, unknown>,
        });
        return { response: { entry: { snapshot_status: "none" } } } as T;
      }
      return {} as T;
    },
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent", language: "en" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);
  pushCb!(basePayload);
  await settle(card);
  const root = card.shadowRoot!;

  try {
    // 1) Timeline "With photos" toggle inside Filter drawer filters to items with media & clears via chip
    root.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
    await settle(card);
    const photosOnlyBtn = root.querySelector<HTMLButtonElement>('[data-toggle-photos-only="true"]');
    assert.ok(photosOnlyBtn);
    photosOnlyBtn!.click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 1);
    assert.ok(root.querySelector('[data-entry-id="e-snap-b"]'));
    root.querySelector<HTMLButtonElement>('[data-clear-photos-filter="true"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 2);

    // 2) Composer: expand "+ More tags", custom tag via Enter key, remove custom tag pill, toggle Markdown body & trichomes,
    //    pick & remove a snapshot, plus flush uncommitted customTagInput on submit
    root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
    await settle(card);
    assert.equal(root.querySelector('[data-composer-custom-tag="true"]'), null);
    root.querySelector<HTMLButtonElement>('[data-toggle-composer-more-tags="true"]')!.click();
    await settle(card);

    const compCustomTag = root.querySelector<HTMLInputElement>(
      '[data-composer-custom-tag="true"]',
    )!;
    compCustomTag.value = "ec-check";
    compCustomTag.dispatchEvent(new Event("input"));
    await settle(card);
    compCustomTag.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    await settle(card);
    assert.ok(root.querySelector('[data-journal-tag="ec-check"]'));
    // Remove custom tag pill by clicking it
    root.querySelector<HTMLButtonElement>('[data-journal-tag="ec-check"]')!.click();
    await settle(card);
    assert.equal(root.querySelector('[data-journal-tag="ec-check"]'), null);

    // Type another custom tag via add button, leave an uncommitted tag in input for submit flush
    compCustomTag.value = "runoff";
    compCustomTag.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-composer-add-tag="true"]')!.click();
    await settle(card);
    compCustomTag.value = "flush-tag";
    compCustomTag.dispatchEvent(new Event("input"));

    // Toggle Markdown body & trichomes buttons directly
    root.querySelector<HTMLButtonElement>('[data-toggle-composer-body="true"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-toggle-composer-trichomes="true"]')!.click();
    await settle(card);
    const compBody = root.querySelector<HTMLTextAreaElement>('[data-composer-body="true"]')!;
    compBody.value = "### Runoff\n- EC 1.4";
    compBody.dispatchEvent(new Event("input"));

    // Pick two photos, then remove one via chip remove button and toggle the other via push reconciliation
    root.querySelector<HTMLButtonElement>('[data-toggle-photo-picker="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>(`[data-pick-snapshot="${snapA.file_path}"]`)!.click();
    root.querySelector<HTMLButtonElement>(`[data-pick-snapshot="${snapB.file_path}"]`)!.click();
    await settle(card);
    root
      .querySelector<HTMLButtonElement>(`[data-remove-picked-photo="${snapA.file_path}"]`)!
      .click();
    await settle(card);
    assert.equal(root.querySelectorAll("[data-picked-path]").length, 1);

    // Push removes snapB -> composer reconcile prunes selectedSnapshotPaths cleanly
    pushCb!({ ...basePayload, snapshots: [snapA] });
    await settle(card);
    assert.equal(root.querySelectorAll("[data-picked-path]").length, 0);
    pushCb!(basePayload);
    await settle(card);

    // Submit composer with body + trichomes + flushed custom tag (even with empty note text!)
    root.querySelector<HTMLFormElement>("form.jr-composer")!.requestSubmit();
    await settle(card);
    const addCall = serviceCalls.find((c) => c.service === "add_journal_entry");
    assert.ok(addCall);
    assert.deepEqual(addCall!.data.tags, ["note", "runoff", "flush-tag"]);
    assert.equal(addCall!.data.body, "### Runoff\n- EC 1.4");
    assert.equal(addCall!.data.trichome_cloudy_pct, 75);

    // 3) Inline editor: custom tag Enter/remove, add body, add trichomes, attach & remove photos,
    //    reconcile deleted attached photo, and flush uncommitted custom tag on save
    await openEntryMenu(card, "e-plain");
    root.querySelector<HTMLButtonElement>('[data-edit-entry="e-plain"]')!.click();
    await settle(card);

    // Remove existing custom tag pill "pheno-old"
    root.querySelector<HTMLButtonElement>('[data-edit-tag="pheno-old"]')!.click();
    await settle(card);

    // Expand "+ More tags" in inline editor, add custom tag via comma + leave another uncommitted
    root.querySelector<HTMLButtonElement>('[data-edit-more-tags="e-plain"]')!.click();
    await settle(card);
    const editCustomTag = root.querySelector<HTMLInputElement>('[data-edit-custom-tag="e-plain"]')!;
    editCustomTag.value = "top-bud";
    editCustomTag.dispatchEvent(new Event("input"));
    await settle(card);
    editCustomTag.dispatchEvent(new KeyboardEvent("keydown", { key: ",", cancelable: true }));
    await settle(card);
    editCustomTag.value = "extra-tag";
    editCustomTag.dispatchEvent(new Event("input"));

    // Expand body and trichomes in inline editor
    root.querySelector<HTMLButtonElement>('[data-edit-toggle-body="e-plain"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-edit-toggle-trichomes="e-plain"]')!.click();
    await settle(card);
    const editBody = root.querySelector<HTMLTextAreaElement>('[data-edit-body="e-plain"]')!;
    editBody.value = "**Detailed** inline notes";
    editBody.dispatchEvent(new Event("input"));
    const editClear = root.querySelector<HTMLInputElement>('[data-edit-tri="clear"]')!;
    const editCloudy = root.querySelector<HTMLInputElement>('[data-edit-tri="cloudy"]')!;
    const editAmber = root.querySelector<HTMLInputElement>('[data-edit-tri="amber"]')!;
    editClear.value = "20";
    editClear.dispatchEvent(new Event("input"));
    editCloudy.value = "70";
    editCloudy.dispatchEvent(new Event("input"));
    editAmber.value = "10";
    editAmber.dispatchEvent(new Event("input"));

    // Open inline edit photo picker, attach snapA & snapB, remove snapA, reconcile snapB removal, re-attach snapA
    root.querySelector<HTMLButtonElement>('[data-edit-toggle-photos="e-plain"]')!.click();
    await settle(card);
    root
      .querySelector<HTMLButtonElement>(`[data-edit-pick-snapshot="${snapA.file_path}"]`)!
      .click();
    root
      .querySelector<HTMLButtonElement>(`[data-edit-pick-snapshot="${snapB.file_path}"]`)!
      .click();
    await settle(card);
    assert.equal(root.querySelectorAll("[data-edit-media-path]").length, 2);
    root.querySelector<HTMLButtonElement>(`[data-edit-remove-photo="${snapA.file_path}"]`)!.click();
    await settle(card);
    assert.equal(root.querySelectorAll("[data-edit-media-path]").length, 1);

    // Push drops snapB -> inline editor reconcile drops orphaned snapB from draft
    pushCb!({ ...basePayload, snapshots: [snapA] });
    await settle(card);
    assert.equal(root.querySelectorAll("[data-edit-media-path]").length, 0);

    // Attach snapA and save
    root
      .querySelector<HTMLButtonElement>(`[data-edit-pick-snapshot="${snapA.file_path}"]`)!
      .click();
    await settle(card);
    root.querySelector<HTMLFormElement>('[data-edit-entry-form="e-plain"]')!.requestSubmit();
    await settle(card);

    const updCall = serviceCalls.filter((c) => c.service === "update_journal_entry").at(-1);
    assert.ok(updCall);
    assert.deepEqual(updCall!.data.tags, ["note", "top-bud", "extra-tag"]);
    assert.equal(updCall!.data.body, "**Detailed** inline notes");
    assert.deepEqual(updCall!.data.snapshot_paths, [snapA.file_path]);
    assert.equal(updCall!.data.trichome_clear_pct, 20);
    assert.equal(updCall!.data.trichome_cloudy_pct, 70);
    assert.equal(updCall!.data.trichome_amber_pct, 10);
  } finally {
    card.remove();
    dismissFallbackToast();
  }
});

test("saveRunMetadata sends 'current' for active post-harvest run and run.run_id for archived run", async () => {
  const metaRunIds: string[] = [];
  const activeDryRun = {
    ...makeJournalPayload().selected_run!,
    run_id: "run-001",
    selector: "current",
    status: "active" as const,
    active_phase: "drying",
  };
  const archivedRun = {
    ...makeJournalPayload().selected_run!,
    run_id: "run-001",
    selector: "run-001",
    status: "completed" as const,
    active_phase: null,
    finished_at: "2026-06-20T14:30:45+00:00",
  };

  let activeSelected: typeof activeDryRun | typeof archivedRun = activeDryRun;
  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") {
        activeSelected = msg.run_id === "run-001" ? archivedRun : activeDryRun;
        return {
          ...makeJournalPayload(),
          runs: [activeDryRun, archivedRun],
          selected_run: activeSelected,
        } as T;
      }
      if (msg.type === "call_service" && msg.service === "update_run_metadata") {
        metaRunIds.push(String((msg.service_data as Record<string, unknown>).run_id));
      }
      return {} as T;
    },
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  try {
    card.hass = hass;
    await settle(card);
    const root = card.shadowRoot!;

    // 1) Save metadata while active Drying run (sharing run_id="run-001") is selected -> "current"
    root.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')!.click();
    await settle(card);
    root
      .querySelector<HTMLFormElement>('[data-edit-run-panel="true"]')!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    assert.deepEqual(metaRunIds, ["current"]);

    // 2) Switch to archived run-001 and save metadata -> "run-001"
    const runSelect = root.querySelector<HTMLSelectElement>("#jr-run-select")!;
    runSelect.value = "run-001";
    runSelect.dispatchEvent(new Event("change"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')!.click();
    await settle(card);
    root
      .querySelector<HTMLFormElement>('[data-edit-run-panel="true"]')!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    assert.deepEqual(metaRunIds, ["current", "run-001"]);
  } finally {
    card.remove();
    dismissFallbackToast();
  }
});

test("H1/M9/M11: inline edit preserves untouched non-zero seconds, paginates >24 picker photos, and composer resets tags on submit", async () => {
  const serviceCalls: Array<{ service: string; data: Record<string, unknown> }> = [];
  const thirtySnaps = Array.from({ length: 30 }, (_, idx) => ({
    entry_id: idx === 0 ? "e-sec" : `snap-${idx}`,
    captured_at: `2026-06-${String(1 + (idx % 28)).padStart(2, "0")}T12:00:42+00:00`,
    file_path: `snapshots/main_tent/run_002/p${String(idx + 1).padStart(2, "0")}.jpg`,
    image_url: `/api/kraut_control/snapshots/entry-1/p${String(idx + 1).padStart(2, "0")}.jpg`,
    run_day: idx + 1,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: idx + 1,
    slot_key: "noon",
    source: "camera" as const,
    canopy_temp_c: 24.5,
    canopy_rh_pct: 60,
    leaf_vpd_kpa: 1.05,
  }));
  const payload = makeJournalPayload({
    snapshots: thirtySnaps,
    timeline: [
      makeTimelineItem({
        id: "j-sec",
        entry_id: "e-sec",
        timestamp_utc: "2026-06-14T12:00:42+00:00",
        text: "Original note with seconds",
        tags: ["note"],
        tag_labels: ["Note"],
      }),
    ],
  });

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return payload as T;
      if (msg.type === "call_service") {
        serviceCalls.push({
          service: String(msg.service),
          data: (msg.service_data || {}) as Record<string, unknown>,
        });
        return { response: { entry: { entry_id: "new-1", snapshot_status: "none" } } } as T;
      }
      return {} as T;
    },
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent", language: "en" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);
  const root = card.shadowRoot!;

  try {
    // 1) H1: Inline edit text-only save omits timestamp (preserving :42s and live climate)
    await openEntryMenu(card, "e-sec");
    root.querySelector<HTMLButtonElement>('[data-edit-entry="e-sec"]')!.click();
    await settle(card);
    const editText = root.querySelector<HTMLTextAreaElement>('[data-edit-text="e-sec"]')!;
    editText.value = "Fixed typo only";
    editText.dispatchEvent(new Event("input"));

    // 2) M9: Inline edit photo picker initially slices 24 and expands via .jr-picker-more
    root.querySelector<HTMLButtonElement>('[data-edit-toggle-photos="e-sec"]')!.click();
    await settle(card);
    assert.equal(root.querySelectorAll("[data-edit-pick-snapshot]").length, 24);
    const loadMoreBtn = root.querySelector<HTMLButtonElement>(
      '[data-edit-picker-load-more="e-sec"]',
    );
    assert.ok(loadMoreBtn);
    assert.ok((root.querySelector(".jr-picker-more")?.textContent || "").includes("24"));
    assert.ok((root.querySelector(".jr-picker-more")?.textContent || "").includes("30"));
    loadMoreBtn!.click();
    await settle(card);
    assert.equal(root.querySelectorAll("[data-edit-pick-snapshot]").length, 30);
    assert.equal(root.querySelector('[data-edit-picker-load-more="e-sec"]'), null);

    root.querySelector<HTMLFormElement>('[data-edit-entry-form="e-sec"]')!.requestSubmit();
    await settle(card);
    const editNoTs = serviceCalls.at(-1);
    assert.equal(editNoTs?.service, "update_journal_entry");
    assert.equal(editNoTs?.data.text, "Fixed typo only");
    assert.equal("timestamp" in (editNoTs?.data || {}), false);

    // 3) H1: Explicitly editing the datetime-local input DOES send timestamp
    await openEntryMenu(card, "e-sec");
    root.querySelector<HTMLButtonElement>('[data-edit-entry="e-sec"]')!.click();
    await settle(card);
    const editTs = root.querySelector<HTMLInputElement>('[data-edit-ts="e-sec"]')!;
    editTs.value = "2026-06-14T15:30";
    editTs.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLFormElement>('[data-edit-entry-form="e-sec"]')!.requestSubmit();
    await settle(card);
    const editWithTs = serviceCalls.at(-1);
    assert.equal(editWithTs?.service, "update_journal_entry");
    assert.equal(typeof editWithTs?.data.timestamp, "string");

    // 4) M11: Composer resets tags back to ["note"] after submitEntry()
    root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-journal-tag="note"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-journal-tag="training"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-toggle-composer-more-tags="true"]')!.click();
    await settle(card);
    const customTagIn = root.querySelector<HTMLInputElement>('[data-composer-custom-tag="true"]')!;
    customTagIn.value = "flush-test";
    customTagIn.dispatchEvent(new Event("input"));
    const noteIn = root.querySelector<HTMLTextAreaElement>("#jr-note-input")!;
    noteIn.value = "Entry with custom tags";
    noteIn.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLFormElement>("form.jr-composer")!.requestSubmit();
    await settle(card);
    const addCall = serviceCalls.find((c) => c.service === "add_journal_entry");
    assert.deepEqual(addCall?.data.tags, ["training", "flush-test"]);

    // Re-opening composer shows only default "note" selected, no stale "training" or "flush-test"
    root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
    await settle(card);
    assert.equal(
      root.querySelector('[data-journal-tag="note"]')?.getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      root.querySelector('[data-journal-tag="training"]')?.getAttribute("aria-pressed"),
      "false",
    );
    assert.equal(root.querySelector('[data-journal-tag="flush-test"]'), null);
  } finally {
    card.remove();
    dismissFallbackToast();
  }
});

test("M12: ComposerController resets busy flags on run switch, guards stale finally via actionGen, and interlocks mutations on updatingEntry", async () => {
  const pendingResolvers: Array<() => void> = [];
  const serviceCalls: string[] = [];
  const basePayload = makeJournalPayload();
  const archivedPayload = makeJournalPayload({ selected_run: basePayload.runs[1] });

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") {
        return Promise.resolve((msg.run_id === "run-001" ? archivedPayload : basePayload) as T);
      }
      if (msg.type === "call_service") {
        serviceCalls.push(String(msg.service));
        return new Promise<T>((resolve) => {
          pendingResolvers.push(() => resolve({ response: { entry: { entry_id: "x" } } } as T));
        });
      }
      return Promise.resolve({} as T);
    },
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);
  const root = card.shadowRoot!;

  try {
    // 1) Start savingRun on active run, then switch run mid-flight -> busy flag resets immediately
    root.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')!.click();
    await settle(card);
    root
      .querySelector<HTMLFormElement>('[data-edit-run-panel="true"]')!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    assert.equal(
      root.querySelector<HTMLButtonElement>('[data-save-run-meta="true"]')?.disabled,
      true,
    );

    const runSelect = root.querySelector<HTMLSelectElement>("#jr-run-select")!;
    runSelect.value = "run-001";
    runSelect.dispatchEvent(new Event("change"));
    await settle(card);

    // On archived run, Edit Run save button is NOT stuck disabled; start a 2nd save
    root.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')!.click();
    await settle(card);
    const saveMetaBtn2 = root.querySelector<HTMLButtonElement>('[data-save-run-meta="true"]')!;
    assert.equal(saveMetaBtn2.disabled, false);
    root
      .querySelector<HTMLFormElement>('[data-edit-run-panel="true"]')!
      .dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    assert.equal(
      root.querySelector<HTMLButtonElement>('[data-save-run-meta="true"]')?.disabled,
      true,
    );

    // Resolving stale request #1 must NOT clear request #2's savingRun busy flag!
    pendingResolvers.shift()!();
    await settle(card);
    assert.equal(
      root.querySelector<HTMLButtonElement>('[data-save-run-meta="true"]')?.disabled,
      true,
    );
    // Resolving request #2 clears savingRun cleanly
    pendingResolvers.shift()!();
    await settle(card);
    assert.equal(root.querySelector('[data-edit-run-panel="true"]'), null);

    // 2) Interlock: while star toggle (updatingEntry) is in flight, confirm-delete buttons are disabled
    //    and deleteEntry / Escape cancel are blocked
    await openEntryMenu(card, "abc");
    root.querySelector<HTMLButtonElement>('[data-delete-entry="abc"]')!.click();
    await settle(card);
    await openEntryMenu(card, "abc");
    root.querySelector<HTMLButtonElement>('[data-star-entry="abc"]')!.click();
    await settle(card);
    const confirmYes = root.querySelector<HTMLButtonElement>('[data-confirm-entry-yes="abc"]')!;
    const confirmCancel = root.querySelector<HTMLButtonElement>(
      '[data-confirm-entry-cancel="abc"]',
    )!;
    assert.equal(confirmYes.disabled, true);
    assert.equal(confirmCancel.disabled, true);
    // Escape is ignored while updatingEntry is busy
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-delete-entry="abc"]'));
    // Resolve star toggle -> buttons unlock cleanly
    pendingResolvers.shift()!();
    await settle(card);
    assert.equal(
      root.querySelector<HTMLButtonElement>('[data-confirm-entry-yes="abc"]')?.disabled,
      false,
    );
    assert.equal(serviceCalls.filter((s) => s === "delete_journal_entry").length, 0);
  } finally {
    while (pendingResolvers.length) pendingResolvers.shift()!();
    card.remove();
    dismissFallbackToast();
  }
});

test("L7/L8/L9: aria-expanded on inline edit controls, remove_tag_btn on custom tags, and tags in search placeholder", async () => {
  const payload = makeJournalPayload({
    timeline: [
      {
        id: "e-a11y",
        entry_id: "e-a11y",
        timestamp_utc: "2026-06-14T10:00:00+00:00",
        run_day: 14,
        phase: "veg",
        phase_label: "Vegetative",
        phase_day: 14,
        tags: ["note", "custom-pheno"],
        tag_labels: ["Note", "custom-pheno"],
        primary_tag: "note",
        primary_icon: "mdi:note-text-outline",
        text: "A11y check entry",
        starred: false,
        canopy_temp_c: null,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
        media: [],
      },
    ],
  });
  const hass: HomeAssistant = {
    language: "de",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    callWS: async <T>() => payload as unknown as T,
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);
  const root = card.shadowRoot!;

  try {
    // Search placeholder includes Tags in German
    root.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
    await settle(card);
    const searchInput = root.querySelector<HTMLInputElement>('[data-journal-search="true"]')!;
    assert.ok(searchInput.placeholder.includes("Tags"));

    // Custom tag pill in composer exposes remove_tag_btn as aria-label and title
    root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
    await settle(card);
    const moreTagsBtn = root.querySelector<HTMLButtonElement>(
      '[data-toggle-composer-more-tags="true"]',
    )!;
    assert.equal(moreTagsBtn.getAttribute("aria-expanded"), "false");
    moreTagsBtn.click();
    await settle(card);
    assert.equal(moreTagsBtn.getAttribute("aria-expanded"), "true");
    const customIn = root.querySelector<HTMLInputElement>('[data-composer-custom-tag="true"]')!;
    customIn.value = "eigener-tag";
    customIn.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-composer-add-tag="true"]')!.click();
    await settle(card);
    const composerCustomBtn = root.querySelector<HTMLButtonElement>(
      '[data-journal-tag="eigener-tag"]',
    )!;
    assert.equal(composerCustomBtn.getAttribute("aria-label"), "Tag entfernen: eigener-tag");
    assert.equal(composerCustomBtn.getAttribute("title"), "Tag entfernen: eigener-tag");

    // Inline editor toggle item inside overflow menu & photo picker toggle expose aria-expanded
    await openEntryMenu(card, "e-a11y");
    const editBtn = root.querySelector<HTMLButtonElement>('[data-edit-entry="e-a11y"]')!;
    assert.equal(editBtn.getAttribute("aria-expanded"), "false");
    editBtn.click();
    await settle(card);
    await openEntryMenu(card, "e-a11y");
    assert.equal(
      root
        .querySelector<HTMLButtonElement>('[data-edit-entry="e-a11y"]')
        ?.getAttribute("aria-expanded"),
      "true",
    );
    document.body.click();
    await settle(card);

    const editCustomBtn = root.querySelector<HTMLButtonElement>('[data-edit-tag="custom-pheno"]')!;
    assert.equal(editCustomBtn.getAttribute("aria-label"), "Tag entfernen: custom-pheno");
    assert.equal(editCustomBtn.getAttribute("title"), "Tag entfernen: custom-pheno");

    const editPhotosBtn = root.querySelector<HTMLButtonElement>(
      '[data-edit-toggle-photos="e-a11y"]',
    )!;
    assert.equal(editPhotosBtn.getAttribute("aria-expanded"), "false");
    editPhotosBtn.click();
    await settle(card);
    assert.equal(editPhotosBtn.getAttribute("aria-expanded"), "true");
  } finally {
    card.remove();
    dismissFallbackToast();
  }
});
