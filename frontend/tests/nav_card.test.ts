import assert from "node:assert/strict";
import test from "node:test";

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
  assert.equal(formatDevicesNavSubtitle(base), "3 aktiv · 1 pausiert");
  assert.equal(
    formatDevicesNavSubtitle({ ...base, devices_total: 0 }),
    "Offsets & Feintuning",
  );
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
    callWS: async <T,>(msg: Record<string, unknown>): Promise<T> => {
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

  const el = document.createElement(
    "kraut-control-nav-card",
  ) as InstanceType<typeof KrautControlNavCard>;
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
