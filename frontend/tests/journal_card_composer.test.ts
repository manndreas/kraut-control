/**
 * KrautControl Journal card composer, dark-period guard, CRUD, edit-run,
 * trichomes, AI entry, validation, ARIA, and EN/DE localization tests.
 */

import { afterEach, describe, expect, it } from "vitest";

import { MAX_JOURNAL_SNAPSHOT_PATHS, MAX_JOURNAL_TAGS } from "../src/cards/journal/formatters.ts";
import type { JournalPayload, JournalRunSummary, JournalSnapshotItem } from "../src/types.ts";
import {
  KrautControlJournalCard,
  makeJournalPayload,
  makeMediaItem,
  makeTimelineItem,
  openEntryMenu,
} from "./_journal_test_helpers.ts";
import { createMockHass, mountCard, settle, stubObjectUrls } from "./dom_helper.ts";
import { makeJournalSnapshotItem } from "./fixtures/payloads.ts";

const activeTestCleanups = new Set<() => void>();

afterEach(() => {
  for (const cleanup of [...activeTestCleanups].reverse()) {
    activeTestCleanups.delete(cleanup);
    cleanup();
  }
});

function requireRoot(card: KrautControlJournalCard): ShadowRoot {
  const root = card.shadowRoot;
  if (!root) {
    throw new Error("Expected mounted KrautControlJournalCard to have a shadowRoot");
  }
  return root;
}

function requireDefined<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

function queryEl<T extends Element>(
  parent: ParentNode,
  selector: string,
  ctor: new (...args: never[]) => T,
): T {
  const el = parent.querySelector(selector);
  if (!(el instanceof ctor)) {
    throw new Error(`Expected ${ctor.name} matching selector: ${selector}`);
  }
  return el;
}

function getButton(parent: ParentNode, selector: string): HTMLButtonElement {
  return queryEl(parent, selector, HTMLButtonElement);
}

function getInput(parent: ParentNode, selector: string): HTMLInputElement {
  return queryEl(parent, selector, HTMLInputElement);
}

function getTextarea(parent: ParentNode, selector: string): HTMLTextAreaElement {
  return queryEl(parent, selector, HTMLTextAreaElement);
}

function getSelect(parent: ParentNode, selector: string): HTMLSelectElement {
  return queryEl(parent, selector, HTMLSelectElement);
}

function getForm(parent: ParentNode, selector: string): HTMLFormElement {
  return queryEl(parent, selector, HTMLFormElement);
}

function setInputValue(parent: ParentNode, selector: string, value: string): HTMLInputElement {
  const input = getInput(parent, selector);
  input.value = value;
  input.dispatchEvent(new Event("input"));
  return input;
}

function setTextareaValue(
  parent: ParentNode,
  selector: string,
  value: string,
): HTMLTextAreaElement {
  const area = getTextarea(parent, selector);
  area.value = value;
  area.dispatchEvent(new Event("input"));
  return area;
}

function setSelectValue(parent: ParentNode, selector: string, value: string): HTMLSelectElement {
  const select = getSelect(parent, selector);
  select.value = value;
  select.dispatchEvent(new Event("change"));
  return select;
}

function submitForm(parent: ParentNode, selector: string): void {
  getForm(parent, selector).dispatchEvent(new Event("submit", { cancelable: true }));
}

function captureToasts(): string[] {
  const toasts: string[] = [];
  const onToast = (ev: Event): void => {
    if (ev instanceof CustomEvent && typeof ev.detail?.message === "string") {
      toasts.push(ev.detail.message);
    }
  };
  window.addEventListener("hass-notification", onToast);
  activeTestCleanups.add(() => {
    window.removeEventListener("hass-notification", onToast);
  });
  return toasts;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface RecordedWsServiceCall {
  readonly domain: string;
  readonly service: string;
  readonly target: Record<string, unknown>;
  readonly serviceData: Record<string, unknown>;
}

function getWsServiceCalls(
  wsCalls: ReadonlyArray<Record<string, unknown>>,
  service?: string,
): RecordedWsServiceCall[] {
  const calls: RecordedWsServiceCall[] = [];
  for (const msg of wsCalls) {
    if (msg.type !== "call_service") continue;
    if (service !== undefined && msg.service !== service) continue;
    calls.push({
      domain: typeof msg.domain === "string" ? msg.domain : "",
      service: typeof msg.service === "string" ? msg.service : "",
      target: isRecord(msg.target) ? msg.target : {},
      serviceData: isRecord(msg.service_data) ? msg.service_data : {},
    });
  }
  return calls;
}

function defaultSelectedRun(payload: JournalPayload): JournalRunSummary {
  return requireDefined(payload.selected_run, "payload.selected_run");
}

function timelineEntryIds(root: ShadowRoot): string[] {
  return Array.from(
    root.querySelectorAll(".jr-item"),
    (el) => el.getAttribute("data-entry-id") ?? "",
  );
}

describe("Journal card quick-add composer, signed photos, filters, and lightbox", () => {
  it("submits quick-add notes, hydrates signed photos, filters and sorts timeline, and opens lightbox", async () => {
    const basePayload = makeJournalPayload();
    const archivedRun = requireDefined(basePayload.runs[1], "archived run");

    const { hass, wsCalls } = createMockHass({
      language: "en",
      states: {
        "sensor.main_tent_controller_status": { state: "optimal" },
        "select.main_tent_growth_phase": { state: "early_veg" },
      },
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") {
          if (msg.run_id === "run-001") {
            return makeJournalPayload({
              selected_run: archivedRun,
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
                  content: "",
                }),
              ],
            });
          }
          return basePayload;
        }
        if (msg.type === "auth/sign_path") {
          return { path: `${String(msg.path)}?authSig=test-token` };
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
          };
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });

    const root = requireRoot(card);
    // Timeline folds bare phase_change into its phase section header, then renders entries newest-first
    expect(timelineEntryIds(root)).toEqual(["phase-0", "abc", "snap-0"]);
    getButton(root, '[data-toggle-search="true"]').click();
    await settle(card);
    const photosOnlyToggle = getButton(root, 'button[data-toggle-photos-only="true"]');
    photosOnlyToggle.click();
    await settle(card);
    expect(timelineEntryIds(root)).toEqual(["abc", "snap-0"]);
    photosOnlyToggle.click();
    getButton(root, '[data-toggle-search="true"]').click();
    await settle(card);
    expect(timelineEntryIds(root)).toEqual(["phase-0", "abc", "snap-0"]);

    // Dedicated Photos tab shows the responsive photo grid and hydrates signed photo URLs
    getButton(root, 'button[data-filter="photos"]').click();
    await settle(card);
    const thumbs = root.querySelectorAll(".jr-photo-img");
    expect(thumbs).toHaveLength(2);
    expect(thumbs[0]?.getAttribute("src")).toContain("authSig=test-token");

    getButton(root, 'button[data-snap-idx="0"]').click();
    await settle(card);
    const lightboxDialog = root.querySelector(".jr-lightbox-dialog");
    expect(lightboxDialog).not.toBeNull();
    expect(lightboxDialog?.getAttribute("role")).toBe("dialog");
    getButton(root, 'button[data-close-lightbox="true"]').click();
    await settle(card);
    expect(root.querySelector(".jr-lightbox-dialog")).toBeNull();

    // Toggling sort reverses chronological order in timeline view
    getButton(root, 'button[data-filter="all"]').click();
    getButton(root, 'button[data-toggle-sort="true"]').click();
    await settle(card);
    expect(timelineEntryIds(root)).toEqual(["phase-0", "snap-0", "abc"]);

    // Composer starts collapsed by default
    expect(root.querySelector("form.jr-composer")).toBeNull();
    getButton(root, 'button[data-toggle-composer="true"]').click();
    await settle(card);
    expect(root.querySelector("form.jr-composer")).not.toBeNull();

    // Toggle off default "note" tag, select "training", enable live photo capture, and submit
    getButton(root, 'button[data-journal-tag="note"]').click();
    getButton(root, 'button[data-journal-tag="training"]').click();
    getButton(root, 'button[data-photo-mode="capture"]').click();
    setTextareaValue(root, "#jr-content-input", "LST branch spread");
    await settle(card);

    const toasts = captureToasts();
    submitForm(root, "form.jr-composer");
    await settle(card);

    const addCalls = getWsServiceCalls(wsCalls, "add_journal_entry");
    expect(addCalls).toHaveLength(1);
    expect(addCalls[0]).toMatchObject({
      domain: "kraut_control",
      service: "add_journal_entry",
      target: { entity_id: "sensor.main_tent_controller_status" },
      serviceData: {
        tags: ["training"],
        content: "LST branch spread",
        attach_snapshot: true,
      },
    });
    // Save confirmation dispatches native HA snackbar toast instead of staying inline
    expect(toasts).toContain("Journal entry & photo saved.");
    expect(root.querySelector(".jr-feedback")).toBeNull();
    expect(root.querySelector("form.jr-composer")).toBeNull();

    const runSelect = getSelect(root, "#jr-run-select");
    expect(runSelect.classList.contains("kc-select")).toBe(true);

    // Archived run keeps composer collapsed and reveals closing notes + timelapse button in Photos tab
    setSelectValue(root, "#jr-run-select", "run-001");
    await settle(card);

    expect(root.querySelector("form.jr-composer")).toBeNull();
    expect(root.querySelector(".jr-run-notes")?.textContent).toContain("Dense harvest");
    getButton(root, 'button[data-filter="photos"]').click();
    await settle(card);
    const tlBtn = getButton(root, 'button[data-open-timelapse="true"]');
    tlBtn.click();
    await settle(card);
    expect(root.querySelector(".jr-lightbox-dialog")).not.toBeNull();
  });
});

describe("Journal card flowering dark-period light-leak guard", () => {
  it("blocks live capture in toolbar and composer while keeping existing photo picker allowed", async () => {
    const darkPayload = makeJournalPayload({
      is_lights_on: false,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: false,
    });

    const { hass, wsCalls } = createMockHass({
      language: "en",
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") return darkPayload;
        if (msg.type === "call_service" && msg.service === "add_journal_entry") {
          return { response: { entry: { entry_id: "dark-ok", snapshot_status: "none" } } };
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });

    const root = requireRoot(card);
    // Direct "Snapshot now" button is disabled with tooltip explaining flowering dark guard
    const snapNowBtn = getButton(root, 'button[data-capture-snapshot="true"]');
    expect(snapNowBtn.disabled).toBe(true);
    const snapTooltip = root.querySelector(".jr-snap-wrap kc-tooltip");
    expect(snapTooltip?.getAttribute("text")).toContain("Flowering dark period");
    snapNowBtn.click();
    await settle(card);
    expect(getWsServiceCalls(wsCalls, "capture_snapshot")).toHaveLength(0);

    getButton(root, 'button[data-toggle-composer="true"]').click();
    await settle(card);
    // Live photo capture button must NOT be rendered during dark period
    expect(root.querySelector('button[data-photo-mode="capture"]')).toBeNull();
    const guard = root.querySelector('[data-dark-guard="true"]');
    expect(guard?.textContent).toContain("Flowering dark period");

    // Attaching an existing snapshot via the photo picker remains allowed during dark period
    const pickerToggle = getButton(root, 'button[data-toggle-photo-picker="true"]');
    pickerToggle.click();
    await settle(card);
    const existingSnapPath = requireDefined(darkPayload.snapshots[0], "snapshot 0").file_path;
    getButton(root, `[data-pick-snapshot="${existingSnapPath}"]`).click();
    setTextareaValue(root, "#jr-content-input", "Dark-period note with existing photo");
    await settle(card);
    submitForm(root, "form.jr-composer");
    await settle(card);

    const addCalls = getWsServiceCalls(wsCalls, "add_journal_entry");
    expect(addCalls).toHaveLength(1);
    expect(addCalls[0]?.serviceData).toMatchObject({
      content: "Dark-period note with existing photo",
      attach_snapshot: false,
      snapshot_paths: [existingSnapPath],
    });
  });

  it("fails closed mid-compose when live HA status reports lights off under flowering dark guard", async () => {
    const lightsOnPayload = makeJournalPayload({
      is_lights_on: true,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: true,
    });

    const { hass, wsCalls } = createMockHass({
      language: "en",
      states: {
        "sensor.main_tent_controller_status": {
          state: "optimal",
          attributes: { is_lights_on: true },
        },
      },
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") return lightsOnPayload;
        if (msg.type === "call_service" && msg.service === "add_journal_entry") {
          return { response: { entry: { entry_id: "e-failclosed", snapshot_status: "none" } } };
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    const root = requireRoot(card);

    // Arm live photo attachment while lights are still on
    getButton(root, 'button[data-toggle-composer="true"]').click();
    await settle(card);
    const livePhotoBtn = getButton(root, 'button[data-photo-mode="capture"]');
    livePhotoBtn.click();
    await settle(card);
    expect(livePhotoBtn.getAttribute("aria-pressed")).toBe("true");
    setTextareaValue(root, "#jr-content-input", "Note during dusk transition");
    await settle(card);

    // Live HA state flips lights off before the next WS journal push arrives
    card.hass = {
      ...hass,
      states: {
        "sensor.main_tent_controller_status": {
          state: "optimal",
          attributes: { is_lights_on: false },
        },
      },
    };
    await settle(card);

    // Live capture control disappears immediately and toolbar snapshot button disables
    expect(root.querySelector('button[data-photo-mode="capture"]')).toBeNull();
    expect(root.querySelector('[data-dark-guard="true"]')?.textContent).toContain(
      "Flowering dark period",
    );
    expect(getButton(root, 'button[data-capture-snapshot="true"]').disabled).toBe(true);

    // Submitting must NOT attach a live camera snapshot
    submitForm(root, "form.jr-composer");
    await settle(card);
    const addCalls = getWsServiceCalls(wsCalls, "add_journal_entry");
    expect(addCalls).toHaveLength(1);
    expect(addCalls[0]?.serviceData).toMatchObject({
      content: "Note during dusk transition",
      attach_snapshot: false,
    });
  });
});

describe("Journal card run metadata, timeline/calendar, backdating, CRUD, snapshots, and export drawer", () => {
  async function mountCrudJournal() {
    const fetchedUrls: string[] = [];
    stubObjectUrls("blob:journal-");

    const basePayload = makeJournalPayload();
    const payload = makeJournalPayload({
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
        ...defaultSelectedRun(basePayload),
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
          content: "Topped above 4th node",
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
          content: "",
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
          content: "",
        }),
      ],
    });

    const mock = createMockHass({
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") return payload;
        return { response: { ok: true, entry: { entry_id: "new2" } } };
      },
      fetchWithAuth: async (path: string) => {
        fetchedUrls.push(path);
        return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
          status: 200,
          headers: {
            "content-disposition": 'attachment; filename="kraut-run-002.zip"',
          },
        });
      },
    });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", show_header: false },
      hass: mock.hass,
    });
    return { card, root: requireRoot(card), wsCalls: mock.wsCalls, fetchedUrls };
  }

  it("keeps run badges/metadata visible without header and filters by macro timeline & calendar", async () => {
    const { card, root } = await mountCrudJournal();
    expect(root.querySelector('[data-genetics-badge="true"]')?.textContent).toContain(
      "Photoperiod",
    );
    expect(root.querySelector('[data-efficiency-badge="true"]')?.textContent).toContain(
      "1.15 g/kWh",
    );
    expect(root.querySelector('[data-run-meta-line="true"]')?.textContent).toContain(
      "Northern Lights #5",
    );

    expect(root.querySelector('[data-macro-timeline="true"]')).not.toBeNull();
    getButton(root, '[data-macro-phase="seedling"]').click();
    await settle(card);
    expect(timelineEntryIds(root)).toEqual(["phase-0"]);
    getButton(root, '[data-clear-phase-filter="true"]').click();
    await settle(card);
    expect(timelineEntryIds(root)).toEqual(["abc", "snap-0", "phase-0"]);

    getButton(root, '[data-toggle-calendar="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-calendar-grid="true"]')).not.toBeNull();
    const calDayBtn = getButton(root, "[data-cal-day].has-activity");
    calDayBtn.click();
    await settle(card);
    expect(root.querySelector('[data-day-summary="true"]')).not.toBeNull();
    getButton(root, '[data-clear-day-filter="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-day-summary="true"]')).toBeNull();
  });

  it("edits run metadata inline and submits backdated journal entries with hidden live capture", async () => {
    const { card, root, wsCalls } = await mountCrudJournal();
    const toasts = captureToasts();

    getButton(root, '[data-toggle-edit-run="true"]').click();
    await settle(card);
    setInputValue(root, "#jr-meta-cultivar", "Super Silver Haze");
    setSelectValue(root, "#jr-meta-genetics", "autoflower");
    submitForm(root, '[data-edit-run-panel="true"]');
    await settle(card);

    const metaCalls = getWsServiceCalls(wsCalls, "update_run_metadata");
    expect(metaCalls).toHaveLength(1);
    expect(metaCalls[0]?.serviceData).toMatchObject({
      cultivar: "Super Silver Haze",
      genetics_type: "autoflower",
      run_id: "current",
    });
    expect(toasts).toContain("Run metadata saved.");

    getButton(root, '[data-toggle-composer="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-composer-timestamp="true"]')).toBeNull();
    getButton(root, '[data-toggle-backdate="true"]').click();
    await settle(card);
    setInputValue(root, '[data-composer-timestamp="true"]', "2026-06-12T10:15");
    await settle(card);
    expect(root.querySelector('button[data-photo-mode="capture"]')).toBeNull();

    setTextareaValue(root, "#jr-content-input", "Backdated feed note");
    submitForm(root, "form.jr-composer");
    await settle(card);

    const backdateCalls = getWsServiceCalls(wsCalls, "add_journal_entry").filter(
      (c) => c.serviceData.content === "Backdated feed note",
    );
    expect(backdateCalls).toHaveLength(1);
    expect(backdateCalls[0]?.serviceData.attach_snapshot).toBe(false);
    expect(backdateCalls[0]?.serviceData.timestamp).toMatch(/^2026-06-12T\d{2}:\d{2}:\d{2}/);
    expect(toasts).toContain("Backdated journal entry saved.");
  });

  it("supports inline entry edit/delete, direct snapshot capture, and Lightbox photo-only deletion", async () => {
    const { card, root, wsCalls } = await mountCrudJournal();
    await openEntryMenu(card, "abc");
    getButton(root, '[data-edit-entry="abc"]').click();
    await settle(card);
    setTextareaValue(root, '[data-edit-content="abc"]', "Updated topping note");
    submitForm(root, '[data-edit-entry-form="abc"]');
    await settle(card);

    const updateCalls = getWsServiceCalls(wsCalls, "update_journal_entry");
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0]?.serviceData).toMatchObject({
      entry_id: "abc",
      content: "Updated topping note",
    });

    await openEntryMenu(card, "abc");
    getButton(root, '[data-delete-entry="abc"]').click();
    await settle(card);
    getButton(root, '[data-confirm-entry-yes="abc"]').click();
    await settle(card);
    expect(
      getWsServiceCalls(wsCalls, "delete_journal_entry").some(
        (c) => c.serviceData.entry_id === "abc",
      ),
    ).toBe(true);

    getButton(root, '[data-capture-snapshot="true"]').click();
    await settle(card);
    const snapCalls = getWsServiceCalls(wsCalls, "capture_snapshot");
    expect(snapCalls).toHaveLength(1);
    expect(snapCalls[0]?.serviceData).toEqual({ allow_dark: false });

    getButton(root, 'button[data-filter="photos"]').click();
    await settle(card);
    getButton(root, 'button[data-snap-idx="0"]').click();
    await settle(card);
    getButton(root, '[data-lightbox-delete="true"]').click();
    await settle(card);
    getButton(root, '[data-confirm-lightbox-yes="true"]').click();
    await settle(card);
    expect(
      getWsServiceCalls(wsCalls, "delete_journal_entry").some(
        (c) => c.serviceData.entry_id === "snap-0",
      ),
    ).toBe(true);
  });

  it("downloads bundled ZIP exports from the Export drawer across hourly/daily resolution and run/all scopes", async () => {
    const { card, root, fetchedUrls } = await mountCrudJournal();
    getButton(root, '[data-toggle-export="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-export-panel="true"]')).not.toBeNull();
    const hourlyCheckbox = getInput(root, '[data-export-hourly="true"]');
    expect(hourlyCheckbox.checked).toBe(true);
    expect(root.querySelector('[data-zip-info-tooltip="true"]')?.getAttribute("text")).toContain(
      "climate.csv",
    );

    getButton(root, '[data-journal-export="zip"]').click();
    await settle(card);
    expect(fetchedUrls).toContain("/api/kraut_control/export_zip/entry-1/run-002");

    hourlyCheckbox.checked = false;
    hourlyCheckbox.dispatchEvent(new Event("change"));
    await settle(card);
    expect(
      root.querySelector('[data-zip-info-tooltip="true"]')?.getAttribute("text") ?? "",
    ).not.toContain("climate.csv");
    getButton(root, '[data-journal-export="zip"]').click();
    await settle(card);
    expect(fetchedUrls).toContain("/api/kraut_control/export_zip/entry-1/run-002?resolution=day");

    hourlyCheckbox.checked = true;
    hourlyCheckbox.dispatchEvent(new Event("change"));
    await settle(card);
    getButton(root, '[data-export-scope="all"]').click();
    await settle(card);
    getButton(root, '[data-journal-export="zip"]').click();
    await settle(card);
    expect(fetchedUrls).toContain("/api/kraut_control/export_zip/entry-1/all");
  });
});

describe("Journal edit-run panel, composer outcomes, and unified CRUD recovery", () => {
  it("edits all run metadata fields, recovers cleanly from save errors, and renders genetics variants", async () => {
    let failSave = true;
    const baseRun = defaultSelectedRun(makeJournalPayload());
    const minimalRun: JournalRunSummary = {
      ...baseRun,
      run_name: "",
      active_phase_label: null,
      genetics_type: null,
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

    const { hass, wsCalls } = createMockHass({
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") return currentPayload;
        if (msg.type === "call_service" && msg.service === "update_run_metadata") {
          if (failSave) {
            throw new Error("Metadata write denied");
          }
          return {};
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    const root = requireRoot(card);
    const toasts = captureToasts();

    // Minimal run hides genetics badge/gallery and shows default Active + empty-timeline CTA
    expect(root.querySelector('[data-genetics-badge="true"]')).toBeNull();
    expect(root.querySelector(".jr-gallery-wrap")).toBeNull();
    expect(root.querySelector(".jr-status-inline")?.textContent).toContain("Active");
    expect(root.querySelector(".kc-empty-state")?.textContent).toContain("No journal entries");
    expect(root.querySelector('[data-empty-new-entry="true"]')).not.toBeNull();

    // Open Edit Run panel -> fill every single field (including European decimal comma)
    const toggleBtn = getButton(root, '[data-toggle-edit-run="true"]');
    toggleBtn.click();
    await settle(card);

    setInputValue(root, "#jr-meta-name", "Autumn Grow");
    setInputValue(root, "#jr-meta-cultivar", "Blueberry Muffin");
    setInputValue(root, "#jr-meta-breeder", "Humboldt");
    setInputValue(root, "#jr-meta-plants", "4");
    setInputValue(root, "#jr-meta-substrate", "15 L Coco");
    setInputValue(root, "#jr-meta-yield", "210,5");
    setSelectValue(root, "#jr-meta-genetics", "autoflower");
    await settle(card);

    // First submit fails -> shows dismissible error and keeps panel + draft intact
    submitForm(root, '[data-edit-run-panel="true"]');
    await settle(card);
    expect(root.querySelector(".jr-feedback.is-error")?.textContent).toContain(
      "Metadata write denied",
    );
    expect(root.querySelector('[data-edit-run-panel="true"]')).not.toBeNull();
    getButton(root, ".kc-alert-dismiss").click();
    await settle(card);
    expect(root.querySelector(".jr-feedback")).toBeNull();

    // Retry submit after transient error clears -> succeeds, closes panel, dispatches toast
    failSave = false;
    submitForm(root, '[data-edit-run-panel="true"]');
    await settle(card);
    expect(root.querySelector('[data-edit-run-panel="true"]')).toBeNull();
    expect(toasts).toContain("Run metadata saved.");

    // Panel closes cleanly via both its own close button and the toolbar toggle
    toggleBtn.click();
    await settle(card);
    getButton(root, '[data-edit-run-panel="true"] .jr-panel-close').click();
    await settle(card);
    expect(root.querySelector('[data-edit-run-panel="true"]')).toBeNull();
    toggleBtn.click();
    await settle(card);
    expect(root.querySelector('[data-edit-run-panel="true"]')).not.toBeNull();
    toggleBtn.click();
    await settle(card);
    expect(root.querySelector('[data-edit-run-panel="true"]')).toBeNull();

    currentPayload = makeJournalPayload({
      selected_run: { ...minimalRun, genetics_type: "autoflower" },
    });
    card.hass = {
      ...hass,
      states: { "sensor.main_tent_controller_status": { state: "warming" } },
    };
    await settle(card);
    const autoBadge = root.querySelector('[data-genetics-badge="true"]');
    expect(autoBadge?.classList.contains("is-auto")).toBe(true);
    expect(autoBadge?.textContent).toContain("Autoflower");

    currentPayload = makeJournalPayload({
      selected_run: { ...minimalRun, genetics_type: "landrace" },
    });
    card.hass = {
      ...hass,
      states: { "sensor.main_tent_controller_status": { state: "cooling" } },
    };
    await settle(card);
    expect(root.querySelector('[data-genetics-badge="true"]')?.textContent).toContain("landrace");

    const metaCalls = getWsServiceCalls(wsCalls, "update_run_metadata");
    expect(metaCalls).toHaveLength(2);
    expect(metaCalls[1]?.serviceData).toMatchObject({
      run_name: "Autumn Grow",
      cultivar: "Blueberry Muffin",
      breeder: "Humboldt",
      genetics_type: "autoflower",
      plant_count: 4,
      substrate_note: "15 L Coco",
      dry_yield_grams: 210.5,
    });
  });

  it("handles night-guard notice, archived backdating submit, and all snapshot_status outcomes", async () => {
    const statusQueue: Array<string | undefined> = [
      "dark_period_flowering_guard",
      "dark_period_guard",
      undefined,
      "skipped_backdated",
    ];
    const basePayload = makeJournalPayload({
      is_lights_on: false,
      dark_period_light_leak_guard: false,
      can_capture_snapshot_now: false,
      has_camera: true,
      snapshots: [],
    });
    const archivedRun = requireDefined(basePayload.runs[1], "archived run");

    const { hass, wsCalls } = createMockHass({
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") {
          if (msg.run_id === "run-001") {
            return makeJournalPayload({ selected_run: archivedRun });
          }
          return basePayload;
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
          };
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    const root = requireRoot(card);
    const toasts = captureToasts();

    // Snapshot-now button stays mounted in top toolbar with night tooltip even with 0 snapshots
    expect(getButton(root, '[data-capture-snapshot="true"]').disabled).toBe(true);
    expect(root.querySelector(".jr-snap-wrap kc-tooltip")?.getAttribute("text")).toContain(
      "Lights off",
    );

    const compToggle = getButton(root, '[data-toggle-composer="true"]');
    compToggle.click();
    await settle(card);
    expect(root.querySelector('[data-dark-guard="true"]')?.textContent).toContain("Lights off");

    // Toggle backdate input on active run, then clear and reset back to "Use now"
    getButton(root, '[data-toggle-backdate="true"]').click();
    await settle(card);
    setInputValue(root, '[data-composer-timestamp="true"]', "");
    getButton(root, '[data-reset-backdate="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-composer-timestamp="true"]')).toBeNull();

    // Empty whitespace note disables submit and emits zero WS calls
    setTextareaValue(root, "#jr-content-input", "   ");
    await settle(card);
    expect(getButton(root, 'form.jr-composer button[type="submit"]').disabled).toBe(true);
    submitForm(root, "form.jr-composer");
    await settle(card);
    expect(getWsServiceCalls(wsCalls, "add_journal_entry")).toHaveLength(0);
    expect(root.querySelector("form.jr-composer")).not.toBeNull();

    // Close via panel close button and via toolbar toggle
    getButton(root, "form.jr-composer .jr-panel-close").click();
    await settle(card);
    expect(root.querySelector("form.jr-composer")).toBeNull();
    compToggle.click();
    await settle(card);
    compToggle.click();
    await settle(card);
    expect(root.querySelector("form.jr-composer")).toBeNull();

    const submitNote = async (text: string): Promise<void> => {
      setTextareaValue(root, "#jr-content-input", text);
      await settle(card);
      submitForm(root, "form.jr-composer");
      await settle(card);
    };

    // Submit 1: dark_period_flowering_guard warning alert + warning toast
    compToggle.click();
    await settle(card);
    await submitNote("Night note 1");
    expect(root.querySelector(".jr-feedback.is-warn")?.textContent).toContain("flowering dark");
    expect(toasts.at(-1)).toContain("flowering dark");

    // Submit 2: dark_period_guard warning alert + warning toast
    compToggle.click();
    await settle(card);
    await submitNote("Night note 2");
    expect(root.querySelector(".jr-feedback.is-warn")?.textContent).toContain("lights-off");
    expect(toasts.at(-1)).toContain("lights-off");

    // Submit 3: plain saved_ok toast (no inline feedback)
    compToggle.click();
    await settle(card);
    await submitNote("Plain note 3");
    expect(toasts.at(-1)).toBe("Journal entry saved.");
    expect(root.querySelector(".jr-feedback")).toBeNull();

    // Switch to archived run -> open composer -> pre-fills datetime-local, shows hint, and submits with run_id
    setSelectValue(root, "#jr-run-select", "run-001");
    await settle(card);
    getButton(root, '[data-toggle-composer="true"]').click();
    await settle(card);
    const archTs = getInput(root, '[data-composer-timestamp="true"]');
    expect(archTs.value.length).toBeGreaterThan(0);
    expect(root.querySelector("#jr-content-md-hint")?.textContent).toContain("Markdown supported");
    expect(root.querySelector("#jr-composer-ts-hint")?.textContent).toContain("archived run");
    await submitNote("Post-harvest cure check");

    const archCall = getWsServiceCalls(wsCalls, "add_journal_entry").at(-1);
    expect(archCall?.serviceData).toMatchObject({
      run_id: "run-001",
      content: "Post-harvest cure check",
      attach_snapshot: false,
    });
    expect(typeof archCall?.serviceData.timestamp).toBe("string");
    expect(toasts.at(-1)).toBe("Backdated journal entry saved.");
  });

  it("handles unified CRUD for snapshot/phase entries, 1-click star, cancels, and error recovery", async () => {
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
          content: "Topped above 4th node",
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
          content: "",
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
          content: "Coco Heavy Veg",
        }),
      ],
    });

    const { hass, wsCalls } = createMockHass({
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") return payload;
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
        return {};
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    const root = requireRoot(card);
    const toasts = captureToasts();

    // Phase change entry folds into its phase section header and keeps identical overflow controls
    const phaseHeaderEl = root.querySelector('[data-entry-id="phase-recipe"]');
    expect(phaseHeaderEl?.classList.contains("is-phase-header")).toBe(true);
    expect(phaseHeaderEl?.textContent).toContain("Coco Heavy Veg");
    await openEntryMenu(card, "phase-recipe");
    expect(root.querySelector('[data-edit-entry="phase-recipe"]')).not.toBeNull();
    expect(root.querySelector('[data-delete-entry="phase-recipe"]')).not.toBeNull();
    expect(root.querySelector('[data-star-entry="phase-recipe"]')).not.toBeNull();

    // Inline entry edit: toggle tag, change timestamp, toggle off via overflow menu edit item
    await openEntryMenu(card, "abc");
    getButton(root, '[data-edit-entry="abc"]').click();
    await settle(card);
    getButton(root, '[data-edit-tag="watering_feeding"]').click();
    setInputValue(root, '[data-edit-ts="abc"]', "2026-06-14T15:30");
    await settle(card);
    await openEntryMenu(card, "abc");
    getButton(root, '[data-edit-entry="abc"]').click();
    await settle(card);
    expect(root.querySelector('[data-edit-entry-form="abc"]')).toBeNull();

    await openEntryMenu(card, "abc");
    getButton(root, '[data-edit-entry="abc"]').click();
    await settle(card);
    getButton(root, '[data-edit-entry-form="abc"] .jr-form-btns button[type="button"]').click();
    await settle(card);
    expect(root.querySelector('[data-edit-entry-form="abc"]')).toBeNull();

    // Whitespace-only edit submit on text-only entry is ignored; valid submit surfaces WS error
    await openEntryMenu(card, "abc");
    getButton(root, '[data-edit-entry="abc"]').click();
    await settle(card);
    setTextareaValue(root, '[data-edit-content="abc"]', "   ");
    submitForm(root, '[data-edit-entry-form="abc"]');
    await settle(card);
    expect(getWsServiceCalls(wsCalls, "update_journal_entry")).toHaveLength(0);

    setTextareaValue(root, '[data-edit-content="abc"]', "Retry edit");
    submitForm(root, '[data-edit-entry-form="abc"]');
    await settle(card);
    expect(root.querySelector(".jr-feedback.is-error")?.textContent).toContain("Update failed");

    // Editing a snapshot entry directly works identically (custom tag, toggle timelapse, save)
    failUpdate = false;
    await openEntryMenu(card, "snap-row-1");
    getButton(root, '[data-edit-entry="snap-row-1"]').click();
    await settle(card);
    getButton(root, '[data-edit-more-tags="snap-row-1"]').click();
    await settle(card);
    setInputValue(root, '[data-edit-custom-tag="snap-row-1"]', "pheno-1");
    getButton(root, '[data-edit-add-tag="snap-row-1"]').click();
    await settle(card);
    getButton(
      root,
      '[data-edit-toggle-timelapse="snapshots/main_tent/run_002/day010.jpg"]',
    ).click();
    await settle(card);
    setTextareaValue(root, '[data-edit-content="snap-row-1"]', "Canopy looking vigorous");
    await settle(card);
    submitForm(root, '[data-edit-entry-form="snap-row-1"]');
    await settle(card);

    const snapUpdCall = getWsServiceCalls(wsCalls, "update_journal_entry").at(-1);
    expect(snapUpdCall?.serviceData).toMatchObject({
      tags: ["snapshot", "pheno-1"],
      content: "Canopy looking vigorous",
      media_exclude_from_timelapse: {
        "snapshots/main_tent/run_002/day010.jpg": true,
      },
    });
    expect(root.querySelector(".jr-feedback")).toBeNull();

    // Star toggle on any row via overflow menu calls update_journal_entry
    await openEntryMenu(card, "abc");
    getButton(root, '[data-star-entry="abc"]').click();
    await settle(card);
    const starCall = getWsServiceCalls(wsCalls, "update_journal_entry").at(-1);
    expect(starCall?.serviceData).toMatchObject({
      entry_id: "abc",
      starred: true,
    });

    // Inline entry delete: open -> cancel -> open -> toggle off -> open -> error -> retry success
    await openEntryMenu(card, "abc");
    getButton(root, '[data-delete-entry="abc"]').click();
    await settle(card);
    getButton(root, '[data-confirm-delete-entry="abc"] .jr-confirm-actions button').click();
    await settle(card);
    expect(root.querySelector('[data-confirm-delete-entry="abc"]')).toBeNull();

    await openEntryMenu(card, "abc");
    getButton(root, '[data-delete-entry="abc"]').click();
    await settle(card);
    await openEntryMenu(card, "abc");
    getButton(root, '[data-delete-entry="abc"]').click();
    await settle(card);
    expect(root.querySelector('[data-confirm-delete-entry="abc"]')).toBeNull();

    await openEntryMenu(card, "abc");
    getButton(root, '[data-delete-entry="abc"]').click();
    await settle(card);
    getButton(root, '[data-confirm-entry-yes="abc"]').click();
    await settle(card);
    expect(root.querySelector(".jr-feedback.is-error")?.textContent).toContain(
      "Delete entry failed",
    );

    failDeleteEntry = false;
    getButton(root, '[data-confirm-entry-yes="abc"]').click();
    await settle(card);
    expect(root.querySelector('[data-confirm-delete-entry="abc"]')).toBeNull();
    expect(root.querySelector(".jr-feedback")).toBeNull();
    expect(getWsServiceCalls(wsCalls, "delete_journal_entry")).toHaveLength(2);

    // Snapshot capture fails once -> shows error -> retry succeeds, clears error, emits toast
    getButton(root, '[data-capture-snapshot="true"]').click();
    await settle(card);
    expect(root.querySelector(".jr-feedback.is-error")?.textContent).toContain("Camera offline");

    failCapture = false;
    getButton(root, '[data-capture-snapshot="true"]').click();
    await settle(card);
    expect(root.querySelector(".jr-feedback")).toBeNull();
    expect(toasts).toContain("Snapshot captured.");
    expect(getWsServiceCalls(wsCalls, "capture_snapshot")).toHaveLength(2);
  });
});

describe("Journal AI entries and trichome / harvest workflows", () => {
  it("renders ai_check entries with AI-generated badge, XSS-safe Markdown body, provenance, and search", async () => {
    const base = makeJournalPayload();
    const payload = makeJournalPayload({
      preset_tags: [
        ...(base.preset_tags ?? []),
        { id: "ai_check", label: "AI Grow Check", icon: "mdi:creation" },
      ],
      timeline: [
        makeTimelineItem({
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
          title: "Canopy VPD & tip check",
          content: [
            "### Findings",
            "- **VPD:** 1.2 kPa",
            "- **Canopy:** Even height across colas",
            "- **Humidity:** Stable 54% RH",
            "- **Airflow:** Gentle circulation",
            "- **Action:** Hold climate targets",
            "<script>window.__xss=1</script>",
            "[bad](javascript:alert(1))",
          ].join("\n"),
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
        }),
        ...(base.timeline ?? []),
      ],
    });

    const { hass } = createMockHass({
      language: "en",
      payload,
    });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass,
    });
    const root = requireRoot(card);

    const aiRow = requireDefined(root.querySelector('[data-entry-id="ai-1"]'), "ai-1 row");
    expect(aiRow.getAttribute("data-ai-entry")).toBe("true");
    expect(aiRow.querySelector('[data-ai-badge="true"]')?.textContent).toContain("AI-generated");
    // Title is rendered as headline and long Markdown content renders directly inline (clamped by default)
    expect(aiRow.querySelector(".jr-item-title")?.textContent).toBe("Canopy VPD & tip check");
    const contentEl = requireDefined(
      root.querySelector('[data-entry-content="ai-1"]'),
      "ai-1 content",
    );
    expect(contentEl.classList.contains("is-clamped")).toBe(true);
    expect(contentEl.querySelector("h4")?.textContent).toContain("Findings");
    expect(contentEl.querySelector("strong")?.textContent).toContain("VPD:");
    expect(contentEl.querySelector("script")).toBeNull();
    expect(contentEl.querySelector('a[href^="javascript:"]')).toBeNull();

    const toggleBtn = getButton(aiRow, '[data-toggle-content="ai-1"]');
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");

    // Expand long Markdown content -> removes .is-clamped
    toggleBtn.click();
    await settle(card);
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
    expect(contentEl.classList.contains("is-clamped")).toBe(false);

    // Collapsed provenance details expose model, focus, sections, camera, and turns
    const provEl = requireDefined(
      aiRow.querySelector('[data-ai-provenance="ai-1"]'),
      "ai-1 provenance",
    );
    expect(provEl.textContent).toContain("ai_task.local_ollama");
    expect(provEl.textContent).toContain("Check leaf tips");
    expect(provEl.textContent).toContain("live_climate, hardware");
    expect(provEl.textContent).toContain("attached");
    expect(provEl.textContent).toContain("2");

    // Search matches inside Markdown content
    getButton(root, '[data-toggle-search="true"]').click();
    await settle(card);
    setInputValue(root, '[data-journal-search="true"]', "findings");
    await settle(card);
    expect(timelineEntryIds(root)).toEqual(["ai-1"]);

    // Collapse content again
    toggleBtn.click();
    await settle(card);
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
    expect(contentEl.classList.contains("is-clamped")).toBe(true);
  });

  it("supports trichome_check readouts, composer/edit trichome validation & save, and harvest metadata fields", async () => {
    const base = makeJournalPayload();
    const payload = makeJournalPayload({
      preset_tags: [
        ...(base.preset_tags ?? []),
        { id: "trichome_check", label: "Trichome Check", icon: "mdi:magnify" },
      ],
      selected_run: {
        ...defaultSelectedRun(base),
        expected_harvest_day: 64,
        harvest_slot_preference: "end_of_dark_period",
      },
      timeline: [
        makeTimelineItem({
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
          content: "Top colas mostly cloudy",
          starred: false,
          media: [],
          trichome_reading: { clear_pct: 10, cloudy_pct: 75, amber_pct: 15 },
          canopy_temp_c: 23.0,
          canopy_rh_pct: 48,
          leaf_vpd_kpa: 1.4,
        }),
        ...(base.timeline ?? []),
      ],
    });

    const { hass, wsCalls } = createMockHass({
      language: "en",
      callService: null,
      callWS: (msg) => {
        if (msg.type === "call_service") return {};
        return payload;
      },
    });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass,
    });
    const root = requireRoot(card);

    // 1) Timeline renders 3-segment trichome readout bar
    const readout = requireDefined(
      root.querySelector('[data-trichome-reading="tri-1"]'),
      "tri-1 readout",
    );
    expect(readout.querySelectorAll(".kc-tri-seg")).toHaveLength(3);
    expect(readout.textContent).toContain("75%");

    // 2) Composer auto-expands trichome inputs when trichome_check tag is selected and validates sum == 100
    getButton(root, '[data-toggle-composer="true"]').click();
    await settle(card);
    getButton(root, '[data-journal-tag="trichome_check"]').click();
    await settle(card);
    expect(root.querySelector('[data-composer-trichomes="true"]')).not.toBeNull();
    expect(root.querySelector("#jr-composer-tri-sum")?.textContent).toBe("Sum: 100%");

    setTextareaValue(root, "#jr-content-input", "Second loupe check");
    setInputValue(root, '[data-composer-tri="clear"]', "10");
    setInputValue(root, '[data-composer-tri="cloudy"]', "70");
    const amberIn = setInputValue(root, '[data-composer-tri="amber"]', "10");
    await settle(card);

    const composerTriErr = root.querySelector('[data-composer-tri-err="true"]');
    expect(composerTriErr?.getAttribute("role")).toBe("alert");
    expect(amberIn.getAttribute("aria-invalid")).toBe("true");
    expect(amberIn.getAttribute("aria-describedby")).toBe("jr-composer-tri-err");
    expect(getButton(root, 'form.jr-composer button[type="submit"]').disabled).toBe(true);
    submitForm(root, "form.jr-composer");
    await settle(card);
    expect(getWsServiceCalls(wsCalls, "add_journal_entry")).toHaveLength(0);

    // Fix sum to 100 and submit
    setInputValue(root, '[data-composer-tri="amber"]', "20");
    await settle(card);
    expect(root.querySelector('[data-composer-tri-err="true"]')).toBeNull();
    expect(amberIn.getAttribute("aria-invalid")).toBe("false");
    expect(root.querySelector("#jr-composer-tri-sum")?.textContent).toBe("Sum: 100%");
    getForm(root, "form.jr-composer").requestSubmit();
    await settle(card);

    const addCalls = getWsServiceCalls(wsCalls, "add_journal_entry");
    expect(addCalls).toHaveLength(1);
    expect(addCalls[0]?.serviceData).toMatchObject({
      trichome_clear_pct: 10,
      trichome_cloudy_pct: 70,
      trichome_amber_pct: 20,
    });

    // 3) Inline edit on trichome entry links <label for>/<input id>, exposes role="alert" errors, and saves updated split
    await openEntryMenu(card, "tri-1");
    getButton(root, '[data-edit-entry="tri-1"]').click();
    await settle(card);
    const editClear = getInput(root, '[data-edit-tri="clear"]');
    const editCloudy = getInput(root, '[data-edit-tri="cloudy"]');
    const editAmber = getInput(root, '[data-edit-tri="amber"]');
    expect(editClear.id).toBe("jr-edit-tri-clear-tri-1");
    expect(editCloudy.id).toBe("jr-edit-tri-cloudy-tri-1");
    expect(editAmber.id).toBe("jr-edit-tri-amber-tri-1");
    expect(root.querySelector('label[for="jr-edit-tri-clear-tri-1"]')).not.toBeNull();
    expect(root.querySelector('label[for="jr-edit-tri-cloudy-tri-1"]')).not.toBeNull();
    expect(root.querySelector('label[for="jr-edit-tri-amber-tri-1"]')).not.toBeNull();

    setInputValue(root, '[data-edit-tri="amber"]', "99");
    await settle(card);
    const editTriErr = root.querySelector("#jr-edit-tri-err-tri-1");
    expect(editTriErr?.getAttribute("role")).toBe("alert");
    expect(editAmber.getAttribute("aria-invalid")).toBe("true");
    expect(editAmber.getAttribute("aria-describedby")).toBe("jr-edit-tri-err-tri-1");

    setInputValue(root, '[data-edit-tri="amber"]', "25");
    setInputValue(root, '[data-edit-tri="cloudy"]', "65");
    await settle(card);
    getForm(root, '[data-edit-entry-form="tri-1"]').requestSubmit();
    await settle(card);

    const updCalls = getWsServiceCalls(wsCalls, "update_journal_entry");
    expect(updCalls).toHaveLength(1);
    expect(updCalls[0]?.serviceData).toMatchObject({
      trichome_clear_pct: 10,
      trichome_cloudy_pct: 65,
      trichome_amber_pct: 25,
    });

    // 4) Edit Run metadata drawer pre-fills and submits expected_harvest_day & harvest_slot_preference
    getButton(root, '[data-toggle-edit-run="true"]').click();
    await settle(card);
    const dayInput = getInput(root, "#jr-meta-harvest-day");
    const slotSelect = getSelect(root, "#jr-meta-harvest-slot");
    expect(dayInput.value).toBe("64");
    expect(slotSelect.value).toBe("end_of_dark_period");
    setInputValue(root, "#jr-meta-harvest-day", "66");
    setSelectValue(root, "#jr-meta-harvest-slot", "any_time");
    await settle(card);
    getButton(root, '[data-save-run-meta="true"]').click();
    await settle(card);

    const metaCalls = getWsServiceCalls(wsCalls, "update_run_metadata");
    expect(metaCalls).toHaveLength(1);
    expect(metaCalls[0]?.serviceData).toMatchObject({
      expected_harvest_day: 66,
      harvest_slot_preference: "any_time",
    });
  });
});

describe("Lit Journal unified composer, inline editor, and photos-only filter", () => {
  async function mountUnifiedJournal() {
    const snapA: JournalSnapshotItem = makeJournalSnapshotItem({
      entry_id: "e-plain",
      captured_at: "2026-06-14T12:00:00+00:00",
      file_path: "snapshots/main_tent/run_002/day014_a.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/day014_a.jpg",
      run_day: 14,
      phase: "early_veg",
      phase_label: "Early Veg",
      phase_day: 8,
      slot_key: "noon",
      source: "camera",
      canopy_temp_c: 24.5,
      canopy_rh_pct: 60,
      leaf_vpd_kpa: 1.05,
    });
    const snapB: JournalSnapshotItem = makeJournalSnapshotItem({
      entry_id: "e-snap-b",
      captured_at: "2026-06-13T12:00:00+00:00",
      file_path: "snapshots/main_tent/run_002/day013_b.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/day013_b.jpg",
      run_day: 13,
      phase: "early_veg",
      phase_label: "Early Veg",
      phase_day: 7,
      slot_key: "noon",
      source: "camera",
      canopy_temp_c: 24.0,
      canopy_rh_pct: 62,
      leaf_vpd_kpa: 1.0,
    });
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
          content: "Initial observation",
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
          content: "",
          media: [
            makeMediaItem({
              file_path: snapB.file_path,
              image_url: snapB.image_url,
            }),
          ],
        }),
      ],
    });

    const mock = createMockHass<JournalPayload>({
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      subscribe: "manual",
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") return basePayload;
        if (msg.type === "call_service") {
          return { response: { entry: { snapshot_status: "none" } } };
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass: mock.hass,
    });
    mock.pushEvent(basePayload);
    await settle(card);
    return {
      card,
      root: requireRoot(card),
      snapA,
      snapB,
      basePayload,
      wsCalls: mock.wsCalls,
      push: (payload: JournalPayload) => mock.pushEvent(payload),
    };
  }

  it("filters timeline with photos-only toggle and clears via filter chip", async () => {
    const { card, root } = await mountUnifiedJournal();
    getButton(root, '[data-toggle-search="true"]').click();
    await settle(card);
    const photosOnlyBtn = getButton(root, '[data-toggle-photos-only="true"]');
    photosOnlyBtn.click();
    await settle(card);
    expect(timelineEntryIds(root)).toEqual(["e-snap-b"]);
    getButton(root, '[data-clear-photos-filter="true"]').click();
    getButton(root, '[data-toggle-search="true"]').click();
    await settle(card);
    expect(timelineEntryIds(root)).toEqual(["e-plain", "e-snap-b"]);
  });

  it("composer manages custom tags, Markdown body, trichomes, and photo picker with push reconciliation", async () => {
    const { card, root, snapA, snapB, basePayload, wsCalls, push } = await mountUnifiedJournal();
    getButton(root, '[data-toggle-composer="true"]').click();
    await settle(card);
    expect(root.querySelector('[data-composer-custom-tag="true"]')).toBeNull();
    getButton(root, '[data-toggle-composer-more-tags="true"]').click();
    await settle(card);

    const compCustomTag = setInputValue(root, '[data-composer-custom-tag="true"]', "ec-check");
    await settle(card);
    compCustomTag.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    await settle(card);
    expect(root.querySelector('[data-journal-tag="ec-check"]')).not.toBeNull();
    // Remove custom tag pill by clicking it
    getButton(root, '[data-journal-tag="ec-check"]').click();
    await settle(card);
    expect(root.querySelector('[data-journal-tag="ec-check"]')).toBeNull();

    // Type another custom tag via add button, leave an uncommitted tag in input for submit flush
    setInputValue(root, '[data-composer-custom-tag="true"]', "runoff");
    await settle(card);
    getButton(root, '[data-composer-add-tag="true"]').click();
    await settle(card);
    setInputValue(root, '[data-composer-custom-tag="true"]', "flush-tag");

    // Optional title and always-visible Markdown content + trichomes toggle
    expect(root.querySelector('[data-toggle-composer-body="true"]')).toBeNull();
    const triBtn = getButton(root, '[data-toggle-composer-trichomes="true"]');
    expect(triBtn.getAttribute("aria-pressed")).toBe("false");
    triBtn.click();
    await settle(card);
    expect(triBtn.getAttribute("aria-pressed")).toBe("true");
    setInputValue(root, '[data-composer-title="true"]', "Runoff EC");
    setTextareaValue(root, '[data-composer-content="true"]', "### Runoff\n- EC 1.4");

    // Pick two photos, then remove one via chip remove button and prune the other via push reconciliation
    const pickerToggle = getButton(root, '[data-toggle-photo-picker="true"]');
    expect(pickerToggle.getAttribute("aria-expanded")).toBe("false");
    pickerToggle.click();
    await settle(card);
    expect(pickerToggle.getAttribute("aria-expanded")).toBe("true");
    getButton(root, `[data-pick-snapshot="${snapA.file_path}"]`).click();
    getButton(root, `[data-pick-snapshot="${snapB.file_path}"]`).click();
    await settle(card);
    getButton(root, `[data-remove-picked-photo="${snapA.file_path}"]`).click();
    await settle(card);
    expect(root.querySelectorAll("[data-picked-path]")).toHaveLength(1);

    // Push removes snapB -> composer reconcile prunes selectedSnapshotPaths cleanly
    push({ ...basePayload, snapshots: [snapA] });
    await settle(card);
    expect(root.querySelectorAll("[data-picked-path]")).toHaveLength(0);
    push(basePayload);
    await settle(card);

    // Submit composer with title + Markdown content + trichomes + flushed custom tag
    getForm(root, "form.jr-composer").requestSubmit();
    await settle(card);
    const addCalls = getWsServiceCalls(wsCalls, "add_journal_entry");
    expect(addCalls).toHaveLength(1);
    expect(addCalls[0]?.serviceData).toMatchObject({
      tags: ["note", "runoff", "flush-tag"],
      title: "Runoff EC",
      content: "### Runoff\n- EC 1.4",
      trichome_clear_pct: 10,
      trichome_cloudy_pct: 75,
      trichome_amber_pct: 15,
    });
  });

  it("inline editor manages custom tags, title & Markdown content, trichomes, and attached photos with push reconciliation", async () => {
    const { card, root, snapA, snapB, basePayload, wsCalls, push } = await mountUnifiedJournal();
    await openEntryMenu(card, "e-plain");
    getButton(root, '[data-edit-entry="e-plain"]').click();
    await settle(card);

    // Remove existing custom tag pill "pheno-old"
    getButton(root, '[data-edit-tag="pheno-old"]').click();
    await settle(card);

    // Expand "+ More tags" in inline editor, add custom tag via comma + leave another uncommitted
    getButton(root, '[data-edit-more-tags="e-plain"]').click();
    await settle(card);
    const editCustomTag = setInputValue(root, '[data-edit-custom-tag="e-plain"]', "top-bud");
    await settle(card);
    editCustomTag.dispatchEvent(new KeyboardEvent("keydown", { key: ",", cancelable: true }));
    await settle(card);
    setInputValue(root, '[data-edit-custom-tag="e-plain"]', "extra-tag");

    // Edit title, Markdown content (always visible), and trichomes in inline editor
    expect(root.querySelector('[data-edit-toggle-body="e-plain"]')).toBeNull();
    getButton(root, '[data-edit-toggle-trichomes="e-plain"]').click();
    await settle(card);
    setInputValue(root, '[data-edit-title="e-plain"]', "Updated Headline");
    setTextareaValue(root, '[data-edit-content="e-plain"]', "**Detailed** inline notes");
    setInputValue(root, '[data-edit-tri="clear"]', "20");
    setInputValue(root, '[data-edit-tri="cloudy"]', "70");
    setInputValue(root, '[data-edit-tri="amber"]', "10");

    // Open inline edit photo picker, attach snapA & snapB, remove snapA, reconcile snapB removal, re-attach snapA
    getButton(root, '[data-edit-toggle-photos="e-plain"]').click();
    await settle(card);
    getButton(root, `[data-edit-pick-snapshot="${snapA.file_path}"]`).click();
    getButton(root, `[data-edit-pick-snapshot="${snapB.file_path}"]`).click();
    await settle(card);
    expect(root.querySelectorAll("[data-edit-media-path]")).toHaveLength(2);
    getButton(root, `[data-edit-remove-photo="${snapA.file_path}"]`).click();
    await settle(card);
    expect(root.querySelectorAll("[data-edit-media-path]")).toHaveLength(1);

    // Push drops snapB -> inline editor reconcile drops orphaned snapB from draft
    push({ ...basePayload, snapshots: [snapA] });
    await settle(card);
    expect(root.querySelectorAll("[data-edit-media-path]")).toHaveLength(0);

    // Attach snapA and save
    getButton(root, `[data-edit-pick-snapshot="${snapA.file_path}"]`).click();
    await settle(card);
    getForm(root, '[data-edit-entry-form="e-plain"]').requestSubmit();
    await settle(card);

    const updCall = getWsServiceCalls(wsCalls, "update_journal_entry").at(-1);
    expect(updCall?.serviceData).toMatchObject({
      tags: ["note", "top-bud", "extra-tag"],
      title: "Updated Headline",
      content: "**Detailed** inline notes",
      snapshot_paths: [snapA.file_path],
      trichome_clear_pct: 20,
      trichome_cloudy_pct: 70,
      trichome_amber_pct: 10,
    });
  });
});

describe("Journal composer edge cases, validation limits, concurrency, and EN/DE ARIA", () => {
  it("saveRunMetadata sends 'current' for active post-harvest run and run.run_id for archived run", async () => {
    const baseRun = defaultSelectedRun(makeJournalPayload());
    const activeDryRun: JournalRunSummary = {
      ...baseRun,
      run_id: "run-001",
      selector: "current",
      status: "active",
      active_phase: "drying",
    };
    const archivedRun: JournalRunSummary = {
      ...baseRun,
      run_id: "run-001",
      selector: "run-001",
      status: "completed",
      active_phase: null,
      finished_at: "2026-06-20T14:30:45+00:00",
    };

    const { hass, wsCalls } = createMockHass({
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") {
          const selected = msg.run_id === "run-001" ? archivedRun : activeDryRun;
          return makeJournalPayload({
            runs: [activeDryRun, archivedRun],
            selected_run: selected,
          });
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    const root = requireRoot(card);

    // 1) Save metadata while active Drying run (sharing run_id="run-001") is selected -> "current"
    getButton(root, '[data-toggle-edit-run="true"]').click();
    await settle(card);
    submitForm(root, '[data-edit-run-panel="true"]');
    await settle(card);
    expect(
      getWsServiceCalls(wsCalls, "update_run_metadata").map((c) => c.serviceData.run_id),
    ).toEqual(["current"]);

    // 2) Switch to archived run-001 and save metadata -> "run-001"
    setSelectValue(root, "#jr-run-select", "run-001");
    await settle(card);
    getButton(root, '[data-toggle-edit-run="true"]').click();
    await settle(card);
    submitForm(root, '[data-edit-run-panel="true"]');
    await settle(card);
    expect(
      getWsServiceCalls(wsCalls, "update_run_metadata").map((c) => c.serviceData.run_id),
    ).toEqual(["current", "run-001"]);
  });

  it("preserves untouched non-zero seconds, paginates >24 picker photos, and resets composer tags on submit", async () => {
    const thirtySnaps: JournalSnapshotItem[] = Array.from({ length: 30 }, (_, idx) =>
      makeJournalSnapshotItem({
        entry_id: idx === 0 ? "e-sec" : `snap-${idx}`,
        captured_at: `2026-06-${String(1 + (idx % 28)).padStart(2, "0")}T12:00:42+00:00`,
        file_path: `snapshots/main_tent/run_002/p${String(idx + 1).padStart(2, "0")}.jpg`,
        image_url: `/api/kraut_control/snapshots/entry-1/p${String(idx + 1).padStart(2, "0")}.jpg`,
        run_day: idx + 1,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: idx + 1,
        slot_key: "noon",
        source: "camera",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.05,
      }),
    );
    const payload = makeJournalPayload({
      snapshots: thirtySnaps,
      timeline: [
        makeTimelineItem({
          id: "j-sec",
          entry_id: "e-sec",
          timestamp_utc: "2026-06-14T12:00:42+00:00",
          content: "Original note with seconds",
          tags: ["note"],
          tag_labels: ["Note"],
        }),
      ],
    });

    const { hass, wsCalls } = createMockHass({
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") return payload;
        if (msg.type === "call_service") {
          return { response: { entry: { entry_id: "new-1", snapshot_status: "none" } } };
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass,
    });
    const root = requireRoot(card);

    // 1) Inline edit text-only save omits timestamp (preserving :42s and live climate)
    await openEntryMenu(card, "e-sec");
    getButton(root, '[data-edit-entry="e-sec"]').click();
    await settle(card);
    setTextareaValue(root, '[data-edit-content="e-sec"]', "Fixed typo only");

    // 2) Inline edit photo picker initially slices 24 and expands via .jr-picker-more
    getButton(root, '[data-edit-toggle-photos="e-sec"]').click();
    await settle(card);
    expect(root.querySelectorAll("[data-edit-pick-snapshot]")).toHaveLength(24);
    const loadMoreBtn = getButton(root, '[data-edit-picker-load-more="e-sec"]');
    expect(root.querySelector(".jr-picker-more")?.textContent).toContain("Showing 24 of 30");
    loadMoreBtn.click();
    await settle(card);
    expect(root.querySelectorAll("[data-edit-pick-snapshot]")).toHaveLength(30);
    expect(root.querySelector('[data-edit-picker-load-more="e-sec"]')).toBeNull();

    getForm(root, '[data-edit-entry-form="e-sec"]').requestSubmit();
    await settle(card);
    const editNoTs = getWsServiceCalls(wsCalls, "update_journal_entry").at(-1);
    expect(editNoTs?.serviceData.content).toBe("Fixed typo only");
    expect("timestamp" in (editNoTs?.serviceData ?? {})).toBe(false);

    // 3) Explicitly editing the datetime-local input DOES send timestamp
    await openEntryMenu(card, "e-sec");
    getButton(root, '[data-edit-entry="e-sec"]').click();
    await settle(card);
    setInputValue(root, '[data-edit-ts="e-sec"]', "2026-06-14T15:30");
    await settle(card);
    getForm(root, '[data-edit-entry-form="e-sec"]').requestSubmit();
    await settle(card);
    const editWithTs = getWsServiceCalls(wsCalls, "update_journal_entry").at(-1);
    expect(editWithTs?.serviceData.timestamp).toMatch(/^2026-06-14T\d{2}:\d{2}:\d{2}/);

    // 4) Composer photo picker also paginates 24 -> 30, and composer resets tags back to ["note"] after submit
    getButton(root, '[data-toggle-composer="true"]').click();
    await settle(card);
    getButton(root, '[data-toggle-photo-picker="true"]').click();
    await settle(card);
    expect(root.querySelectorAll("[data-pick-snapshot]")).toHaveLength(24);
    getButton(root, '[data-picker-load-more="true"]').click();
    await settle(card);
    expect(root.querySelectorAll("[data-pick-snapshot]")).toHaveLength(30);
    getButton(root, '[data-toggle-photo-picker="true"]').click();
    await settle(card);

    getButton(root, '[data-journal-tag="note"]').click();
    getButton(root, '[data-journal-tag="training"]').click();
    getButton(root, '[data-toggle-composer-more-tags="true"]').click();
    await settle(card);
    setInputValue(root, '[data-composer-custom-tag="true"]', "flush-test");
    setTextareaValue(root, "#jr-content-input", "Entry with custom tags");
    await settle(card);
    getForm(root, "form.jr-composer").requestSubmit();
    await settle(card);
    const addCall = getWsServiceCalls(wsCalls, "add_journal_entry").at(-1);
    expect(addCall?.serviceData.tags).toEqual(["training", "flush-test"]);

    // Re-opening composer shows only default "note" selected, no stale "training" or "flush-test"
    getButton(root, '[data-toggle-composer="true"]').click();
    await settle(card);
    expect(getButton(root, '[data-journal-tag="note"]').getAttribute("aria-pressed")).toBe("true");
    expect(getButton(root, '[data-journal-tag="training"]').getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(root.querySelector('[data-journal-tag="flush-test"]')).toBeNull();
  });

  it("resets busy flags on run switch, guards stale finally via actionGen, and interlocks mutations on updatingEntry", async () => {
    const pendingResolvers: Array<() => void> = [];
    activeTestCleanups.add(() => {
      while (pendingResolvers.length > 0) {
        pendingResolvers.shift()?.();
      }
    });

    const basePayload = makeJournalPayload();
    const archivedPayload = makeJournalPayload({
      selected_run: requireDefined(basePayload.runs[1], "archived run"),
    });

    const { hass, wsCalls } = createMockHass({
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") {
          return msg.run_id === "run-001" ? archivedPayload : basePayload;
        }
        if (msg.type === "call_service") {
          return new Promise((resolve) => {
            pendingResolvers.push(() => resolve({ response: { entry: { entry_id: "x" } } }));
          });
        }
        return {};
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    const root = requireRoot(card);

    // 1) Start savingRun on active run, then switch run mid-flight -> busy flag resets immediately
    getButton(root, '[data-toggle-edit-run="true"]').click();
    await settle(card);
    submitForm(root, '[data-edit-run-panel="true"]');
    await settle(card);
    expect(getForm(root, '[data-edit-run-panel="true"]').getAttribute("aria-busy")).toBe("true");
    expect(getButton(root, '[data-save-run-meta="true"]').disabled).toBe(true);

    setSelectValue(root, "#jr-run-select", "run-001");
    await settle(card);

    // On archived run, Edit Run save button is NOT stuck disabled; start a 2nd save
    getButton(root, '[data-toggle-edit-run="true"]').click();
    await settle(card);
    expect(getButton(root, '[data-save-run-meta="true"]').disabled).toBe(false);
    submitForm(root, '[data-edit-run-panel="true"]');
    await settle(card);
    expect(getButton(root, '[data-save-run-meta="true"]').disabled).toBe(true);

    // Resolving stale request #1 must NOT clear request #2's savingRun busy flag
    requireDefined(pendingResolvers.shift(), "stale save resolver #1")();
    await settle(card);
    expect(getButton(root, '[data-save-run-meta="true"]').disabled).toBe(true);
    // Resolving request #2 clears savingRun cleanly and closes the panel
    requireDefined(pendingResolvers.shift(), "active save resolver #2")();
    await settle(card);
    expect(root.querySelector('[data-edit-run-panel="true"]')).toBeNull();

    // 2) Interlock: while star toggle (updatingEntry) is in flight, confirm-delete buttons are disabled
    //    and deleteEntry / Escape cancel are blocked
    await openEntryMenu(card, "abc");
    getButton(root, '[data-delete-entry="abc"]').click();
    await settle(card);
    await openEntryMenu(card, "abc");
    getButton(root, '[data-star-entry="abc"]').click();
    await settle(card);
    expect(getButton(root, '[data-confirm-entry-yes="abc"]').disabled).toBe(true);
    expect(getButton(root, '[data-confirm-entry-cancel="abc"]').disabled).toBe(true);
    // Escape is ignored while updatingEntry is busy
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    await settle(card);
    expect(root.querySelector('[data-confirm-delete-entry="abc"]')).not.toBeNull();
    // Resolve star toggle -> buttons unlock cleanly without emitting any delete call
    requireDefined(pendingResolvers.shift(), "star resolver")();
    await settle(card);
    expect(getButton(root, '[data-confirm-entry-yes="abc"]').disabled).toBe(false);
    expect(getWsServiceCalls(wsCalls, "delete_journal_entry")).toHaveLength(0);
  });

  it("enforces MAX_JOURNAL_TAGS, MAX_JOURNAL_SNAPSHOT_PATHS, capture/picker mutual exclusion, and trichome clearing", async () => {
    const tenSnaps: JournalSnapshotItem[] = Array.from({ length: 10 }, (_, idx) =>
      makeJournalSnapshotItem({
        entry_id: `snap-${idx}`,
        captured_at: `2026-06-${String(idx + 1).padStart(2, "0")}T12:00:00+00:00`,
        file_path: `snapshots/main_tent/run_002/p${idx + 1}.jpg`,
        image_url: `/api/kraut_control/snapshots/entry-1/p${idx + 1}.jpg`,
        run_day: idx + 1,
      }),
    );
    const payload = makeJournalPayload({
      snapshots: tenSnaps,
      timeline: [
        makeTimelineItem({
          id: "journal-tri-clear",
          entry_id: "tri-clear",
          content: "Had trichomes earlier",
          tags: ["trichome_check"],
          tag_labels: ["Trichome Check"],
          primary_tag: "trichome_check",
          trichome_reading: { clear_pct: 15, cloudy_pct: 70, amber_pct: 15 },
        }),
      ],
    });

    const { hass, wsCalls } = createMockHass({
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") return payload;
        return { response: { entry: { entry_id: "e-cap", snapshot_status: "none" } } };
      },
    });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass,
    });
    const root = requireRoot(card);

    // 1) Tag cap (MAX_JOURNAL_TAGS = 8): deduplicates case-insensitively, disables unselected presets at cap
    getButton(root, '[data-toggle-composer="true"]').click();
    await settle(card);
    getButton(root, '[data-toggle-composer-more-tags="true"]').click();
    await settle(card);

    // "note" is already selected; adding "NOTE" (duplicate) must not consume another slot
    setInputValue(root, '[data-composer-custom-tag="true"]', "NOTE");
    await settle(card);
    getButton(root, '[data-composer-add-tag="true"]').click();
    await settle(card);

    for (let i = 1; i <= MAX_JOURNAL_TAGS - 1; i += 1) {
      setInputValue(root, '[data-composer-custom-tag="true"]', `tag-${i}`);
      await settle(card);
      getButton(root, '[data-composer-add-tag="true"]').click();
      await settle(card);
    }
    // Custom tag input hides at cap and unselected preset pills disable
    expect(root.querySelector('[data-composer-custom-tag="true"]')).toBeNull();
    expect(getButton(root, '[data-journal-tag="training"]').disabled).toBe(true);
    // Removing one custom tag restores the custom tag input and re-enables unselected presets
    getButton(root, '[data-journal-tag="tag-1"]').click();
    await settle(card);
    expect(root.querySelector('[data-composer-custom-tag="true"]')).not.toBeNull();
    expect(getButton(root, '[data-journal-tag="training"]').disabled).toBe(false);

    // 2) Live photo capture <-> photo picker mutual exclusion & MAX_JOURNAL_SNAPSHOT_PATHS cap
    const liveBtn = getButton(root, '[data-photo-mode="capture"]');
    liveBtn.click();
    await settle(card);
    expect(liveBtn.getAttribute("aria-pressed")).toBe("true");

    getButton(root, '[data-toggle-photo-picker="true"]').click();
    await settle(card);
    for (let i = 0; i < MAX_JOURNAL_SNAPSHOT_PATHS; i += 1) {
      getButton(root, `[data-pick-snapshot="${tenSnaps[i].file_path}"]`).click();
      await settle(card);
    }
    // Picking snapshots clears live photo mode, caps at 8, disables 9th tile, and updates polite hint
    expect(liveBtn.getAttribute("aria-pressed")).toBe("false");
    expect(root.querySelectorAll("[data-picked-path]")).toHaveLength(MAX_JOURNAL_SNAPSHOT_PATHS);
    expect(getButton(root, `[data-pick-snapshot="${tenSnaps[8].file_path}"]`).disabled).toBe(true);
    const photoHint = root.querySelector("#jr-composer-photo-hint");
    expect(photoHint?.getAttribute("aria-live")).toBe("polite");
    expect(photoHint?.textContent).toContain(
      `Maximum ${MAX_JOURNAL_SNAPSHOT_PATHS} photos attached`,
    );

    // Switching back to live photo capture clears picked photos and closes picker
    liveBtn.click();
    await settle(card);
    expect(liveBtn.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelectorAll("[data-picked-path]")).toHaveLength(0);
    expect(root.querySelector('[data-photo-picker="true"]')).toBeNull();

    // 3) Inline edit clearing all 3 trichome fields sends explicit null values
    await openEntryMenu(card, "tri-clear");
    getButton(root, '[data-edit-entry="tri-clear"]').click();
    await settle(card);
    setInputValue(root, '[data-edit-tri="clear"]', "");
    setInputValue(root, '[data-edit-tri="cloudy"]', "");
    setInputValue(root, '[data-edit-tri="amber"]', "");
    await settle(card);
    getForm(root, '[data-edit-entry-form="tri-clear"]').requestSubmit();
    await settle(card);

    const clearTriCall = getWsServiceCalls(wsCalls, "update_journal_entry").at(-1);
    expect(clearTriCall?.serviceData).toMatchObject({
      entry_id: "tri-clear",
      trichome_clear_pct: null,
      trichome_cloudy_pct: null,
      trichome_amber_pct: null,
    });
  });

  it("preserves uploaded media attached to an entry during inline edit across WS pushes without timelapse toggles", async () => {
    const camSnap = makeJournalSnapshotItem({
      entry_id: "e-mixed",
      file_path: "snapshots/main_tent/run_002/cam01.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/cam01.jpg",
      source: "camera",
    });
    const uploadPath = "uploads/main_tent/run_002/phone_macro.jpg";
    const basePayload = makeJournalPayload({
      snapshots: [camSnap],
      timeline: [
        makeTimelineItem({
          id: "journal-mixed",
          entry_id: "e-mixed",
          content: "Macro phone upload + camera snap",
          tags: ["note"],
          tag_labels: ["Note"],
          media: [
            makeMediaItem({
              file_path: camSnap.file_path,
              image_url: camSnap.image_url,
              source: "camera",
            }),
            makeMediaItem({
              file_path: uploadPath,
              image_url: "/api/kraut_control/snapshots/entry-1/phone_macro.jpg",
              source: "upload",
            }),
          ],
        }),
      ],
    });

    const mock = createMockHass<JournalPayload>({
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      subscribe: "manual",
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") return basePayload;
        return {};
      },
    });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass: mock.hass,
    });
    mock.pushEvent(basePayload);
    await settle(card);
    const root = requireRoot(card);

    await openEntryMenu(card, "e-mixed");
    getButton(root, '[data-edit-entry="e-mixed"]').click();
    await settle(card);

    // Camera media gets a timelapse toggle; uploaded media does NOT
    expect(root.querySelectorAll("[data-edit-media-path]")).toHaveLength(2);
    expect(
      root.querySelector(`[data-edit-toggle-timelapse="${camSnap.file_path}"]`),
    ).not.toBeNull();
    expect(root.querySelector(`[data-edit-toggle-timelapse="${uploadPath}"]`)).toBeNull();

    // Even if a push refreshes snapshots (which only contain camera snaps), uploaded media stays attached
    mock.pushEvent({ ...basePayload, snapshots: [camSnap] });
    await settle(card);
    expect(root.querySelector(`[data-edit-media-path="${uploadPath}"]`)).not.toBeNull();

    getForm(root, '[data-edit-entry-form="e-mixed"]').requestSubmit();
    await settle(card);
    const updCall = getWsServiceCalls(mock.wsCalls, "update_journal_entry").at(-1);
    expect(updCall?.serviceData.snapshot_paths).toEqual([camSnap.file_path, uploadPath]);
  });

  it("renders German (DE) composer, dark guard, trichome validation, edit-run labels, and ARIA attributes", async () => {
    const base = makeJournalPayload();
    const payload = makeJournalPayload({
      is_lights_on: false,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: false,
      preset_tags: [
        ...(base.preset_tags ?? []),
        { id: "trichome_check", label: "Trichom-Check", icon: "mdi:magnify" },
      ],
      timeline: [
        makeTimelineItem({
          id: "e-a11y",
          entry_id: "e-a11y",
          timestamp_utc: "2026-06-14T10:00:00+00:00",
          run_day: 14,
          phase: "veg",
          phase_label: "Vegetative",
          phase_day: 14,
          tags: ["note", "custom-pheno"],
          tag_labels: ["Notiz", "custom-pheno"],
          primary_tag: "note",
          primary_icon: "mdi:note-text-outline",
          content: "A11y check entry",
          starred: false,
          canopy_temp_c: null,
          canopy_rh_pct: null,
          leaf_vpd_kpa: null,
          media: [],
        }),
      ],
    });
    const { hass } = createMockHass({
      language: "de",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      payload,
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    const root = requireRoot(card);

    // Search placeholder includes Tags in German
    getButton(root, '[data-toggle-search="true"]').click();
    await settle(card);
    expect(getInput(root, '[data-journal-search="true"]').placeholder).toContain("Tags");

    // Composer ARIA + German labels, dark guard, custom tag remove_tag_btn, and trichome NBSP formatting
    getButton(root, '[data-toggle-composer="true"]').click();
    await settle(card);
    const composerForm = getForm(root, "form.jr-composer");
    expect(composerForm.getAttribute("aria-labelledby")).toBe("jr-composer-title");
    expect(root.querySelector("#jr-composer-title")?.textContent).toContain("Neuer Eintrag");
    expect(root.querySelector('[data-dark-guard="true"]')?.textContent).toContain(
      "Blüte-Dunkelphase – Live-Kamera-Foto blockiert",
    );
    expect(getButton(root, '[data-toggle-backdate="true"]').textContent).toContain("Rückdatieren");

    const moreTagsBtn = getButton(root, '[data-toggle-composer-more-tags="true"]');
    expect(moreTagsBtn.getAttribute("aria-expanded")).toBe("false");
    moreTagsBtn.click();
    await settle(card);
    expect(moreTagsBtn.getAttribute("aria-expanded")).toBe("true");

    setInputValue(root, '[data-composer-custom-tag="true"]', "eigener-tag");
    await settle(card);
    getButton(root, '[data-composer-add-tag="true"]').click();
    await settle(card);
    const composerCustomBtn = getButton(root, '[data-journal-tag="eigener-tag"]');
    expect(composerCustomBtn.getAttribute("aria-label")).toBe("Tag entfernen: eigener-tag");
    expect(composerCustomBtn.getAttribute("title")).toBe("Tag entfernen: eigener-tag");

    // German trichome labels, NBSP sum label, and role="alert" sum error
    getButton(root, '[data-toggle-composer-trichomes="true"]').click();
    await settle(card);
    expect(root.querySelector('label[for="jr-tri-clear"]')?.textContent).toBe("Klar (%)");
    expect(root.querySelector('label[for="jr-tri-cloudy"]')?.textContent).toBe("Milchig (%)");
    expect(root.querySelector('label[for="jr-tri-amber"]')?.textContent).toBe("Bernstein (%)");
    expect(root.querySelector("#jr-composer-tri-sum")?.textContent).toBe("Summe: 100\u00a0%");
    setInputValue(root, '[data-composer-tri="amber"]', "5");
    await settle(card);
    const deTriErr = root.querySelector('[data-composer-tri-err="true"]');
    expect(deTriErr?.getAttribute("role")).toBe("alert");
    expect(deTriErr?.textContent).toBe(
      "Klar + Milchig + Bernstein müssen zusammen 100\u00a0% ergeben.",
    );

    // Edit Run panel ARIA and German labels
    getButton(root, '[data-toggle-edit-run="true"]').click();
    await settle(card);
    const editRunForm = getForm(root, '[data-edit-run-panel="true"]');
    expect(editRunForm.getAttribute("aria-labelledby")).toBe("jr-edit-run-title");
    expect(root.querySelector("#jr-edit-run-title")?.textContent).toContain("Durchgang bearbeiten");
    expect(
      root.querySelector('#jr-meta-genetics option[value="photoperiod"]')?.textContent?.trim(),
    ).toBe("Photoperiodisch");
    expect(
      root
        .querySelector('#jr-meta-harvest-slot option[value="end_of_dark_period"]')
        ?.textContent?.trim(),
    ).toBe("Ende der Dunkelphase (Hinweis)");

    // Inline editor toggle item inside overflow menu & photo picker toggle expose aria-expanded
    await openEntryMenu(card, "e-a11y");
    const editBtn = getButton(root, '[data-edit-entry="e-a11y"]');
    expect(editBtn.getAttribute("aria-expanded")).toBe("false");
    editBtn.click();
    await settle(card);
    await openEntryMenu(card, "e-a11y");
    expect(getButton(root, '[data-edit-entry="e-a11y"]').getAttribute("aria-expanded")).toBe(
      "true",
    );
    document.body.click();
    await settle(card);

    const editCustomBtn = getButton(root, '[data-edit-tag="custom-pheno"]');
    expect(editCustomBtn.getAttribute("aria-label")).toBe("Tag entfernen: custom-pheno");
    expect(editCustomBtn.getAttribute("title")).toBe("Tag entfernen: custom-pheno");

    const editPhotosBtn = getButton(root, '[data-edit-toggle-photos="e-a11y"]');
    expect(editPhotosBtn.getAttribute("aria-expanded")).toBe("false");
    editPhotosBtn.click();
    await settle(card);
    expect(editPhotosBtn.getAttribute("aria-expanded")).toBe("true");
  });

  it("allows collapsing extended body and trichome sections during edit while preserving entered draft data on save", async () => {
    const payload = makeJournalPayload({
      timeline: [
        makeTimelineItem({
          id: "journal-e-collapse",
          entry_id: "e-collapse",
          tags: ["trichome_check"],
          tag_labels: ["Trichome Check"],
          primary_tag: "trichome_check",
          primary_icon: "mdi:magnify",
          title: "Week 8 trichome inspection",
          content: "Initial detailed markdown",
          trichome_reading: { clear_pct: 15, cloudy_pct: 70, amber_pct: 15 },
        }),
      ],
    });
    const { hass, wsCalls } = createMockHass({
      language: "en",
      callService: null,
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") return payload;
        return {};
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    const root = requireRoot(card);

    await openEntryMenu(card, "e-collapse");
    getButton(root, '[data-edit-entry="e-collapse"]').click();
    await settle(card);

    // Trichome toggle stays visible with aria-expanded="true" & .is-active; title & content are always visible
    const triToggle = getButton(root, '[data-edit-toggle-trichomes="e-collapse"]');
    expect(triToggle.getAttribute("aria-expanded")).toBe("true");
    expect(triToggle.classList.contains("is-active")).toBe(true);

    // Edit title, content, and trichomes, then collapse trichome section
    setInputValue(root, '[data-edit-title="e-collapse"]', "");
    setTextareaValue(root, '[data-edit-content="e-collapse"]', "Updated markdown preserved");
    setInputValue(root, '[data-edit-tri="clear"]', "10");
    setInputValue(root, '[data-edit-tri="cloudy"]', "70");
    setInputValue(root, '[data-edit-tri="amber"]', "20");
    await settle(card);

    triToggle.click();
    await settle(card);

    expect(triToggle.getAttribute("aria-expanded")).toBe("false");
    expect(triToggle.classList.contains("is-active")).toBe(false);
    expect(root.querySelector('[data-edit-tri="clear"]')).toBeNull();

    // Save while trichomes collapsed -> cleared title (null), updated content, and updated trichomes are preserved
    submitForm(root, '[data-edit-entry-form="e-collapse"]');
    await settle(card);

    const upd = getWsServiceCalls(wsCalls, "update_journal_entry").at(-1);
    expect(upd?.serviceData).toMatchObject({
      entry_id: "e-collapse",
      title: null,
      content: "Updated markdown preserved",
      trichome_clear_pct: 10,
      trichome_cloudy_pct: 70,
      trichome_amber_pct: 20,
    });
  });
});
