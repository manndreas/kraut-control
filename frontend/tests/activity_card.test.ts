import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

import { KrautControlActivityCard } from "../src/cards/activity/activity-card.ts";
import {
  ACTIVITY_PAGE_SIZE,
  buildZoneSelectOptions,
  countNewActivityItems,
  filterActivityItems,
  formatActivityTime,
  groupActivityItemsByDay,
  normalizeActivityRange,
  normalizeActivityScope,
  resolveActiveZoneValue,
  resolveActivityItemTone,
  resolveHeaderBadgeTone,
  resolveHeaderPriority,
  resolveHeaderSubtitle,
  resolveRowTargetEntity,
  resolveStaticPriorityMeta,
  shouldShowRowZoneTag,
} from "../src/cards/activity/helpers.ts";
import { ACTIVITY_CARD_I18N } from "../src/generated/i18n/activity_card.ts";
import type { ActivityEventItemPayload } from "../src/types.ts";
import { createMockHass, settle } from "./dom_helper.ts";
import { makeActivityEventItem, makeActivityHistoryPayload } from "./fixtures/payloads.ts";

const mounted: HTMLElement[] = [];

function mountCard(config: Record<string, unknown> = {}): KrautControlActivityCard {
  const el = new KrautControlActivityCard();
  el.setConfig(config);
  document.body.appendChild(el);
  mounted.push(el);
  return el;
}

afterEach(() => {
  while (mounted.length > 0) {
    mounted.pop()?.remove();
  }
  vi.restoreAllMocks();
});

describe("activity/helpers pure utilities", () => {
  test("normalizes scopes, ranges, static priorities, and header tones", () => {
    assert.equal(normalizeActivityScope("growbox"), "growbox");
    assert.equal(normalizeActivityScope("lung-room"), "lung_room");
    assert.equal(normalizeActivityScope("ALL"), "all");
    assert.equal(normalizeActivityScope("invalid"), undefined);

    assert.equal(normalizeActivityRange("6h"), "6h");
    assert.equal(normalizeActivityRange("7D"), "7d");
    assert.equal(normalizeActivityRange("unknown", "6h"), "6h");

    assert.equal(resolveStaticPriorityMeta("P0")?.cls, "prio-p0");
    assert.equal(resolveStaticPriorityMeta("P1_MOLD_GUARD")?.code, "P1");
    assert.equal(resolveStaticPriorityMeta("p4")?.cls, "prio-p4");
    assert.equal(resolveStaticPriorityMeta(""), null);
    assert.equal(resolveStaticPriorityMeta(null), null);
    assert.equal(resolveStaticPriorityMeta("unknown"), null);

    const p2 = makeActivityEventItem({ id: "1", priority: "P2" });
    const p0 = makeActivityEventItem({ id: "2", priority: "P0" });
    const p4 = makeActivityEventItem({ id: "3", priority: "P4" });
    assert.equal(resolveHeaderPriority([]), "P3");
    assert.equal(resolveHeaderPriority([p4, p2]), "P2");
    assert.equal(resolveHeaderPriority([p4, p2, p0]), "P0");

    assert.equal(resolveHeaderBadgeTone([], "P0"), "primary");
    assert.equal(resolveHeaderBadgeTone([p0], "P0"), "error");
    assert.equal(resolveHeaderBadgeTone([p2], "P2"), "warn");
    assert.equal(resolveHeaderBadgeTone([p4], "P4"), "primary");
  });

  test("resolves row tones, targets, subtitles, and zone visibility", () => {
    assert.equal(
      resolveActivityItemTone(makeActivityEventItem({ category: "safety", priority: "P0" })),
      "error",
    );
    assert.equal(
      resolveActivityItemTone(makeActivityEventItem({ category: "safety", priority: "P2" })),
      "warn",
    );
    assert.equal(
      resolveActivityItemTone(makeActivityEventItem({ category: "climate", priority: "P1" })),
      "warn",
    );
    assert.equal(
      resolveActivityItemTone(makeActivityEventItem({ category: "irrigation", priority: "P3" })),
      "info",
    );
    assert.equal(
      resolveActivityItemTone(
        makeActivityEventItem({ category: "manual_lifecycle", priority: null, manual: true }),
      ),
      "primary",
    );
    assert.equal(
      resolveActivityItemTone(makeActivityEventItem({ category: "climate", priority: "P3" })),
      "neutral",
    );

    assert.equal(
      resolveRowTargetEntity(
        makeActivityEventItem({ target_entity_id: "fan.a", entity_id: "sensor.b" }),
      ),
      "fan.a",
    );
    assert.equal(
      resolveRowTargetEntity(
        makeActivityEventItem({ target_entity_id: "exhaust:fan.a", entity_id: "sensor.b" }),
      ),
      "fan.a",
    );
    assert.equal(
      resolveRowTargetEntity(
        makeActivityEventItem({ target_entity_id: "role:exhaust", entity_id: "sensor.b" }),
      ),
      "sensor.b",
    );
    assert.equal(
      resolveRowTargetEntity(
        makeActivityEventItem({ target_entity_id: "not_an_entity", entity_id: "invalid" }),
      ),
      null,
    );
    assert.equal(
      resolveRowTargetEntity(
        makeActivityEventItem({ target_entity_id: null, entity_id: "sensor.b" }),
      ),
      "sensor.b",
    );
    assert.equal(
      resolveRowTargetEntity(makeActivityEventItem({ target_entity_id: null, entity_id: null })),
      null,
    );

    assert.equal(shouldShowRowZoneTag(makeActivityHistoryPayload({ scope: "all" })), true);
    assert.equal(
      shouldShowRowZoneTag(
        makeActivityHistoryPayload({ scope: "growbox", include_linked_lung_room: true }),
      ),
      true,
    );
    assert.equal(
      shouldShowRowZoneTag(
        makeActivityHistoryPayload({ scope: "growbox", include_linked_lung_room: false }),
      ),
      false,
    );

    assert.equal(
      resolveHeaderSubtitle(makeActivityHistoryPayload({ scope: "all" }), ACTIVITY_CARD_I18N.en),
      "All growboxes & Lung Rooms",
    );
    assert.equal(
      resolveHeaderSubtitle(
        makeActivityHistoryPayload({ scope: "lung_room", room_name: "Grow Room" }),
        ACTIVITY_CARD_I18N.en,
      ),
      "Grow Room",
    );
    assert.equal(
      resolveHeaderSubtitle(
        makeActivityHistoryPayload({
          scope: "growbox",
          growbox: "Tent 1",
          room_name: "Grow Room",
          include_linked_lung_room: true,
        }),
        ACTIVITY_CARD_I18N.en,
      ),
      "Tent 1 + Grow Room",
    );
    assert.equal(
      resolveHeaderSubtitle(
        makeActivityHistoryPayload({ scope: "growbox", growbox: "Tent 1" }),
        ACTIVITY_CARD_I18N.en,
      ),
      "Tent 1",
    );
  });

  test("builds zone select options for single-zone, linked-room, and multi-zone setups", () => {
    const singlePayload = makeActivityHistoryPayload({
      room_key: null,
      room_name: null,
      zones: [{ kind: "growbox", id: "e1", name: "Solo Tent", entry_id: "e1" }],
    });
    assert.deepEqual(
      buildZoneSelectOptions(
        singlePayload,
        { growbox: null, roomKey: null, roomName: null },
        ACTIVITY_CARD_I18N.en,
      ),
      [],
    );
    assert.equal(resolveActiveZoneValue([], singlePayload, null), "");

    const linkedPayload = makeActivityHistoryPayload({
      scope: "growbox",
      entry_id: "e1",
      growbox: "Flower Tent 1",
      room_key: "room_grow",
      room_name: "Grow Room",
      zones: [
        { kind: "growbox", id: "e1", name: "Flower Tent 1", entry_id: "e1" },
        { kind: "growbox", id: "e2", name: "Drying Tent", entry_id: "e2" },
        { kind: "lung_room", id: "room_grow", name: "Grow Room", room_key: "room_grow" },
      ],
    });
    const linkedOpts = buildZoneSelectOptions(
      linkedPayload,
      { growbox: "Flower Tent 1", roomKey: "room_grow", roomName: "Grow Room" },
      ACTIVITY_CARD_I18N.en,
    );
    assert.deepEqual(
      linkedOpts.map((o) => o.value),
      ["tent_only", "tent_plus_room", "all", "gb:e2", "lr:room_grow"],
    );
    assert.equal(resolveActiveZoneValue(linkedOpts, linkedPayload, null), "tent_only");
    assert.equal(
      resolveActiveZoneValue(
        linkedOpts,
        makeActivityHistoryPayload({ ...linkedPayload, include_linked_lung_room: true }),
        null,
      ),
      "tent_plus_room",
    );
    assert.equal(
      resolveActiveZoneValue(
        linkedOpts,
        makeActivityHistoryPayload({ ...linkedPayload, scope: "all" }),
        null,
      ),
      "all",
    );
    assert.equal(
      resolveActiveZoneValue(
        linkedOpts,
        makeActivityHistoryPayload({ ...linkedPayload, scope: "lung_room", room_key: "room_grow" }),
        null,
      ),
      "lr:room_grow",
    );

    // Empty anchor on an unanchored scope="all" card must NOT synthesize nameless tent_only/tent_plus_room
    // even if the user later picks a growbox that has a linked lung room.
    const unanchoredGrowboxOpts = buildZoneSelectOptions(
      linkedPayload,
      { entryId: null, growbox: null, roomKey: null, roomName: null },
      ACTIVITY_CARD_I18N.en,
    );
    assert.deepEqual(
      unanchoredGrowboxOpts.map((o) => o.value),
      ["all", "gb:e1", "gb:e2", "lr:room_grow"],
    );
    assert.equal(unanchoredGrowboxOpts[1].selection.growbox, "e1");
    assert.equal(resolveActiveZoneValue(unanchoredGrowboxOpts, linkedPayload, null), "gb:e1");

    // Anchored entryId skips the matching growbox even when display names collide.
    const duplicateNameOpts = buildZoneSelectOptions(
      makeActivityHistoryPayload({
        ...linkedPayload,
        zones: [
          { kind: "growbox", id: "e1", name: "Flower Tent", entry_id: "e1" },
          { kind: "growbox", id: "e2", name: "Flower Tent", entry_id: "e2" },
          { kind: "lung_room", id: "room_grow", name: "Grow Room", room_key: "room_grow" },
        ],
      }),
      { entryId: "e1", growbox: "Flower Tent", roomKey: "room_grow", roomName: "Grow Room" },
      ACTIVITY_CARD_I18N.en,
    );
    assert.deepEqual(
      duplicateNameOpts.map((o) => o.value),
      ["tent_only", "tent_plus_room", "all", "gb:e2", "lr:room_grow"],
    );
    assert.equal(duplicateNameOpts[0].selection.growbox, "e1");
    assert.equal(duplicateNameOpts[3].selection.growbox, "e2");

    const multiNoLinkPayload = makeActivityHistoryPayload({
      scope: "all",
      entry_id: null,
      growbox: null,
      room_key: null,
      room_name: null,
      zones: [
        { kind: "growbox", id: "e1", name: "Tent A", entry_id: "e1" },
        { kind: "growbox", id: "e2", name: "Tent B", entry_id: "e2" },
      ],
    });
    const multiOpts = buildZoneSelectOptions(
      multiNoLinkPayload,
      { growbox: null, roomKey: null, roomName: null },
      ACTIVITY_CARD_I18N.en,
    );
    assert.deepEqual(
      multiOpts.map((o) => o.value),
      ["all", "gb:e1", "gb:e2"],
    );
    assert.equal(
      resolveActiveZoneValue(
        multiOpts,
        makeActivityHistoryPayload({ scope: "growbox", entry_id: "e2", growbox: "Tent B" }),
        null,
      ),
      "gb:e2",
    );
    assert.equal(
      resolveActiveZoneValue(
        multiOpts,
        makeActivityHistoryPayload({ scope: "growbox", entry_id: null, growbox: "Tent A" }),
        null,
      ),
      "gb:e1",
    );
    // Explicit override and fallback to first option when payload scope/id does not match
    assert.equal(
      resolveActiveZoneValue(multiOpts, multiNoLinkPayload, multiOpts[2].selection),
      "gb:e2",
    );
    assert.equal(
      resolveActiveZoneValue(
        multiOpts,
        makeActivityHistoryPayload({ scope: "lung_room", room_key: "unknown_room" }),
        null,
      ),
      "all",
    );
    assert.equal(
      resolveActiveZoneValue(
        multiOpts,
        makeActivityHistoryPayload({ scope: "growbox", entry_id: null, growbox: "Unknown Tent" }),
        null,
      ),
      "all",
    );
    assert.equal(
      resolveActiveZoneValue(
        multiOpts.slice(1),
        makeActivityHistoryPayload({ scope: "all" }),
        null,
      ),
      "gb:e1",
    );
    // Lung room zone without room_key falls back to zone.id
    const roomIdFallbackOpts = buildZoneSelectOptions(
      makeActivityHistoryPayload({
        scope: "lung_room",
        room_key: null,
        room_name: "Basement",
        zones: [
          { kind: "growbox", id: "e1", name: "Tent A", entry_id: "e1" },
          { kind: "lung_room", id: "lr_id_only", name: "Basement", room_key: null },
        ],
      }),
      { growbox: null, roomKey: null, roomName: null },
      ACTIVITY_CARD_I18N.en,
    );
    assert.equal(roomIdFallbackOpts[2].selection.room, "lr_id_only");
    assert.equal(roomIdFallbackOpts[2].value, "lr:lr_id_only");
  });

  test("groups events by day (Today, Yesterday, older same-year and prior-year) and counts new items", () => {
    assert.equal(formatActivityTime("", "en"), "--:--");
    assert.equal(formatActivityTime("not-a-date", "en"), "--:--");
    assert.match(formatActivityTime("2026-06-15T14:05:00Z", "en"), /^\d{2}:\d{2}$/);

    const items: ActivityEventItemPayload[] = [
      makeActivityEventItem({ id: "t1", timestamp_utc: "2026-06-15T11:30:00Z" }),
      makeActivityEventItem({ id: "y1", timestamp_utc: "2026-06-14T11:30:00Z" }),
      makeActivityEventItem({ id: "o1", timestamp_utc: "2026-06-10T11:30:00Z" }),
      makeActivityEventItem({ id: "p1", timestamp_utc: "2025-12-20T11:30:00Z" }),
      makeActivityEventItem({ id: "bad", timestamp_utc: "invalid" }),
    ];
    const groups = groupActivityItemsByDay(
      items,
      "2026-06-15T12:00:00Z",
      "en",
      ACTIVITY_CARD_I18N.en,
    );
    assert.equal(groups.length, 5);
    assert.equal(groups[0].label, "Today");
    assert.equal(groups[1].label, "Yesterday");
    assert.ok(groups[3].label.includes("2025"));
    assert.equal(groups[4].dayKey, "unknown");
    assert.deepEqual(
      groupActivityItemsByDay([], "2026-06-15T12:00:00Z", "en", ACTIVITY_CARD_I18N.en),
      [],
    );
    // Missing server_now_utc falls back to Date.now() cleanly
    const nowGroups = groupActivityItemsByDay(
      [makeActivityEventItem({ id: "now1", timestamp_utc: new Date().toISOString() })],
      null,
      "en",
      ACTIVITY_CARD_I18N.en,
    );
    assert.equal(nowGroups[0].label, "Today");

    assert.equal(countNewActivityItems([items[0]], [items[1], items[0], items[2]]), 2);
    assert.equal(countNewActivityItems([items[0]], []), 0);
    assert.equal(filterActivityItems(items, "all").length, 5);
    assert.equal(filterActivityItems(items, "safety").length, 0);
  });
});

describe("KrautControlActivityCard component", () => {
  test("renders skeleton while loading, error box with Retry, and not-found empty state", async () => {
    let shouldFail = true;
    const card = mountCard({ scope: "all", default_range: "24h", language: "en" });
    card.hass = createMockHass({
      callWS: async () => {
        if (shouldFail) throw new Error("backend offline");
        return makeActivityHistoryPayload({ found: false, empty_message: "No growboxes yet." });
      },
    }).hass;
    await settle();

    const errBox = card.shadowRoot?.querySelector(".kc-error-box");
    assert.ok(errBox);
    assert.ok(errBox.textContent?.includes("Could not load control activity."));
    assert.ok(errBox.textContent?.includes("backend offline"));

    shouldFail = false;
    const retryBtn = card.shadowRoot?.querySelector<HTMLButtonElement>("button.kc-retry-btn");
    assert.ok(retryBtn);
    retryBtn.click();
    await settle();

    const empty = card.shadowRoot?.querySelector(".kc-empty-state");
    assert.ok(empty);
    assert.ok(empty.textContent?.includes("No growboxes yet."));
  });

  test("renders loading skeleton while WS request is pending and empty state when hass is absent", async () => {
    const card = mountCard({ scope: "all", language: "de" });
    await settle();
    assert.ok(card.shadowRoot?.querySelector(".kc-empty-state"));

    card.hass = createMockHass({
      language: "de",
      callWS: () => new Promise(() => {}),
    }).hass;
    await settle();
    const skel = card.shadowRoot?.querySelector('.kc-skeleton[aria-busy="true"]');
    assert.ok(skel);
    assert.equal(skel.getAttribute("aria-label"), "Regelungsprotokoll wird geladen…");
  });

  test("renders header, 1 interactive priority badge, static row priority chips, day headings, and more-info clicks", async () => {
    const payload = makeActivityHistoryPayload({
      items: [
        makeActivityEventItem({
          id: "row-1",
          timestamp_utc: "2026-06-15T11:45:00+00:00",
          category: "safety",
          priority: "P1",
          message: "Mold ceiling purge activated",
          target_entity_id: "fan.exhaust_fan",
        }),
        makeActivityEventItem({
          id: "row-2",
          timestamp_utc: "2026-06-14T09:05:00+00:00",
          category: "manual_lifecycle",
          priority: null,
          message: "Manual pause ended",
          target_entity_id: null,
          entity_id: null,
        }),
      ],
    });
    const card = mountCard({
      scope: "growbox",
      growbox: "Flower Tent 1",
      show_header: true,
      field_guide_path: "/kraut-control/field-guide",
      language: "en",
    });
    card.hass = createMockHass({ payload }).hass;
    await settle();

    const root = card.shadowRoot;
    assert.ok(root);
    // Header h2 + h3 day headings (never skips a level)
    assert.equal(root.querySelector("h2.kc-card-title")?.textContent?.trim(), "Control Activity");
    const dayHeadings = [...root.querySelectorAll("h3.ah-day-heading")].map((h) =>
      h.textContent?.trim(),
    );
    assert.deepEqual(dayHeadings, ["Today", "Yesterday"]);

    // Exactly 1 interactive <kc-priority-badge> in the card, static .ah-prio on rows
    assert.equal(root.querySelectorAll("kc-priority-badge").length, 1);
    assert.equal(root.querySelectorAll(".ah-prio").length, 1);
    assert.equal(root.querySelector("button button"), null);

    // Clicking clickable row dispatches hass-more-info
    const moreInfoEvents: string[] = [];
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoEvents.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });
    const rowBtn = root.querySelector<HTMLButtonElement>('button.ah-row[data-event-id="row-1"]');
    assert.ok(rowBtn);
    rowBtn.click();
    assert.deepEqual(moreInfoEvents, ["fan.exhaust_fan"]);

    // Non-entity row renders as static div
    const staticRow = root.querySelector('div.ah-row[data-event-id="row-2"]');
    assert.ok(staticRow);

    // Switching to show_header: false moves day headings to h2 and keeps 1 priority badge in controls
    card.setConfig({
      scope: "growbox",
      growbox: "Flower Tent 1",
      show_header: false,
      field_guide_path: null,
      language: "en",
    });
    await settle();
    assert.equal(root.querySelector(".kc-card-header"), null);
    assert.equal(root.querySelectorAll("h2.ah-day-heading").length, 2);
    assert.equal(root.querySelectorAll("kc-priority-badge").length, 1);
  });

  test("switches range and zone dynamically with stale-while-revalidate and roving keyboard navigation", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const pendingResolvers: Array<(val: unknown) => void> = [];
    const mock = createMockHass({
      subscribe: true,
      payload: (msg) => {
        requests.push({ ...msg });
        if (requests.length === 1) {
          return makeActivityHistoryPayload({
            scope: "growbox",
            growbox: "Flower Tent 1",
            range: "24h",
            room_key: "room_grow",
            room_name: "Grow Room",
          });
        }
        return new Promise((resolve) => {
          pendingResolvers.push(resolve);
        });
      },
    });

    const card = mountCard({
      scope: "growbox",
      growbox: "Flower Tent 1",
      default_range: "24h",
      language: "en",
    });
    card.hass = mock.hass;
    await settle();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].range, "24h");

    const root = card.shadowRoot;
    assert.ok(root);

    // Keyboard arrow on range segmented control switches 24h -> 7d
    const range24 = root.querySelector<HTMLButtonElement>('[data-range="24h"]');
    assert.ok(range24);
    range24.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await settle();

    // Stale-while-revalidate: timeline stays rendered with aria-busy="true"
    const timelineBusy = root.querySelector('[data-activity-timeline="true"]');
    assert.ok(timelineBusy);
    assert.equal(timelineBusy.getAttribute("aria-busy"), "true");
    assert.equal(requests.at(-1)?.range, "7d");

    pendingResolvers.pop()?.(
      makeActivityHistoryPayload({
        scope: "growbox",
        growbox: "Flower Tent 1",
        range: "7d",
        room_key: "room_grow",
        room_name: "Grow Room",
      }),
    );
    await settle();
    assert.equal(
      root.querySelector('[data-activity-timeline="true"]')?.getAttribute("aria-busy"),
      null,
    );

    // Zone switcher dropdown switches to Tent + Lung Room and then All zones
    const select = root.querySelector<HTMLSelectElement>("select.ah-zone-select");
    assert.ok(select);
    select.value = "tent_plus_room";
    select.dispatchEvent(new Event("change"));
    await settle();
    assert.equal(requests.at(-1)?.include_linked_lung_room, true);
    assert.equal(requests.at(-1)?.scope, "growbox");

    pendingResolvers.pop()?.(
      makeActivityHistoryPayload({
        scope: "growbox",
        growbox: "Flower Tent 1",
        range: "7d",
        include_linked_lung_room: true,
        room_key: "room_grow",
        room_name: "Grow Room",
      }),
    );
    await settle();

    // Switch to all zones; Tent only + Tent + Lung Room stay available via anchor context
    select.value = "all";
    select.dispatchEvent(new Event("change"));
    await settle();
    assert.equal(requests.at(-1)?.scope, "all");
    pendingResolvers.pop()?.(
      makeActivityHistoryPayload({
        scope: "all",
        range: "7d",
        growbox: null,
        room_key: null,
        room_name: null,
        include_linked_lung_room: false,
      }),
    );
    await settle();
    const optValues = [...select.options].map((o) => o.value);
    assert.ok(optValues.includes("tent_only"));
    assert.ok(optValues.includes("tent_plus_room"));
  });

  test("filters by category with live counts, roving keyboard nav, and empty_filtered state", async () => {
    const payload = makeActivityHistoryPayload({
      items: [
        makeActivityEventItem({ id: "s1", category: "safety", priority: "P1" }),
        makeActivityEventItem({ id: "c1", category: "climate", priority: "P3" }),
      ],
      category_counts: { all: 2, safety: 1, climate: 1, irrigation: 0, manual_lifecycle: 0 },
    });
    const card = mountCard({ scope: "all", language: "en" });
    card.hass = createMockHass({ payload }).hass;
    await settle();

    const root = card.shadowRoot;
    assert.ok(root);
    assert.equal(root.querySelectorAll(".ah-row").length, 2);

    // ArrowRight from "all" -> "safety"
    const allChip = root.querySelector<HTMLButtonElement>('[data-filter="all"]');
    assert.ok(allChip);
    allChip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await settle();
    assert.equal(root.querySelectorAll(".ah-row").length, 1);
    assert.equal(
      root.querySelector('[data-filter="safety"]')?.getAttribute("aria-pressed"),
      "true",
    );

    // Click irrigation (0 events) -> calm empty-filtered state
    const irrChip = root.querySelector<HTMLButtonElement>('[data-filter="irrigation"]');
    assert.ok(irrChip);
    irrChip.click();
    await settle();
    assert.ok(root.querySelector('[data-state="empty-filtered"]'));
  });

  test("paginates in 50-item steps and buffers live pushes when focused, scrolled, or paginated", async () => {
    const manyItems = Array.from({ length: ACTIVITY_PAGE_SIZE + 12 }, (_, idx) =>
      makeActivityEventItem({
        id: `ev-${idx}`,
        timestamp_utc: new Date(Date.parse("2026-06-15T12:00:00Z") - idx * 60_000).toISOString(),
        message: `Event ${idx}`,
      }),
    );
    const initial = makeActivityHistoryPayload({
      items: manyItems,
      recorder_unavailable: true,
      truncated: true,
    });
    const mock = createMockHass({ subscribe: true, payload: initial });
    const card = mountCard({ scope: "growbox", growbox: "Flower Tent 1", language: "en" });
    card.hass = mock.hass;
    await settle();

    const root = card.shadowRoot;
    assert.ok(root);
    assert.ok(root.querySelector('[data-banner="recorder-unavailable"]'));
    assert.ok(root.querySelector('[data-banner="truncated"]'));
    assert.equal(root.querySelectorAll(".ah-row").length, ACTIVITY_PAGE_SIZE);
    const moreBtn = root.querySelector<HTMLButtonElement>('[data-load-more="true"]');
    assert.ok(moreBtn);
    assert.ok(moreBtn.textContent?.includes("Show more (12)"));

    // Focus a row inside the timeline -> live push must buffer instead of mutating DOM
    const firstRow = root.querySelector<HTMLButtonElement>("button.ah-row");
    assert.ok(firstRow);
    firstRow.focus();

    const unseenOne = makeActivityEventItem({
      id: "ev-live-1",
      timestamp_utc: "2026-06-15T12:01:00Z",
      message: "Live event 1",
    });
    mock.pushEvent(makeActivityHistoryPayload({ ...initial, items: [unseenOne, ...manyItems] }));
    await settle();

    const pendingBtn = root.querySelector<HTMLButtonElement>('[data-apply-pending="true"]');
    assert.ok(pendingBtn);
    assert.ok(pendingBtn.textContent?.includes("Show 1 new event"));
    assert.equal(root.querySelector('[data-event-id="ev-live-1"]'), null);

    // Second live event updates pill to plural count
    const unseenTwo = makeActivityEventItem({
      id: "ev-live-2",
      timestamp_utc: "2026-06-15T12:02:00Z",
      message: "Live event 2",
    });
    mock.pushEvent(
      makeActivityHistoryPayload({ ...initial, items: [unseenTwo, unseenOne, ...manyItems] }),
    );
    await settle();
    assert.ok(
      root.querySelector('[data-apply-pending="true"]')?.textContent?.includes("Show 2 new events"),
    );

    // Clicking the pill merges buffered events cleanly
    pendingBtn.focus();
    pendingBtn.click();
    await settle();
    assert.equal(root.querySelector('[data-apply-pending="true"]'), null);
    assert.ok(root.querySelector('[data-event-id="ev-live-2"]'));

    // Click "Show more" -> displays remaining items; subsequent live push also buffers because visibleCount > 50
    root.querySelector<HTMLButtonElement>('[data-load-more="true"]')?.click();
    await settle();
    assert.equal(root.querySelectorAll(".ah-row").length, ACTIVITY_PAGE_SIZE + 14);
    assert.equal(root.querySelector('[data-load-more="true"]'), null);

    const unseenThree = makeActivityEventItem({
      id: "ev-live-3",
      timestamp_utc: "2026-06-15T12:03:00Z",
      message: "Live event 3",
    });
    mock.pushEvent(
      makeActivityHistoryPayload({
        ...initial,
        items: [unseenThree, unseenTwo, unseenOne, ...manyItems],
      }),
    );
    await settle();
    assert.ok(root.querySelector('[data-apply-pending="true"]'));
  });

  test("applies live pushes immediately when unfocused and at top, and clears busy state on post-load error", async () => {
    let failRefresh = false;
    const basePayload = makeActivityHistoryPayload({
      items: [makeActivityEventItem({ id: "base-1", message: "Initial" })],
    });
    const mock = createMockHass({
      subscribe: true,
      payload: basePayload,
      callWS: async () => {
        if (failRefresh) throw new Error("ws timeout");
        return basePayload;
      },
    });
    const card = mountCard({ scope: "growbox", growbox: "Flower Tent 1", language: "en" });
    card.hass = mock.hass;
    await settle();

    // Unfocused live push updates immediately
    const liveItem = makeActivityEventItem({ id: "live-imm", message: "Immediate push" });
    mock.pushEvent(makeActivityHistoryPayload({ items: [liveItem, ...basePayload.items] }));
    await settle();
    assert.ok(card.shadowRoot?.querySelector('[data-event-id="live-imm"]'));
    assert.equal(card.shadowRoot?.querySelector('[data-apply-pending="true"]'), null);

    // Scrolled viewport buffers live push
    const timeline = card.shadowRoot?.querySelector<HTMLElement>("[data-activity-timeline]");
    assert.ok(timeline);
    vi.spyOn(timeline, "getBoundingClientRect").mockReturnValue({
      top: -40,
      bottom: 300,
      left: 0,
      right: 300,
      width: 300,
      height: 340,
      x: 0,
      y: -40,
      toJSON: () => ({}),
    });
    const scrolledItem = makeActivityEventItem({ id: "live-scrolled", message: "Scrolled push" });
    mock.pushEvent(
      makeActivityHistoryPayload({ items: [scrolledItem, liveItem, ...basePayload.items] }),
    );
    await settle();
    assert.ok(card.shadowRoot?.querySelector('[data-apply-pending="true"]'));

    // Switching config to another growbox resets buffered state
    card.setConfig({
      scope: "growbox",
      growbox: "Other Tent",
      default_range: "6h",
      language: "de",
    });
    await settle();
    assert.equal(card.shadowRoot?.querySelector('[data-apply-pending="true"]'), null);

    // Failed fallback refresh after initial load shows post-load error banner and clears aria-busy
    const errCard = mountCard({ scope: "all", default_range: "24h", language: "en" });
    let callCount = 0;
    errCard.hass = createMockHass({
      callWS: async () => {
        callCount += 1;
        if (callCount === 1) return basePayload;
        throw new Error("recorder busy");
      },
    }).hass;
    await settle();
    failRefresh = true;
    errCard.shadowRoot?.querySelector<HTMLButtonElement>('[data-range="7d"]')?.click();
    await settle();
    assert.ok(errCard.shadowRoot?.querySelector(".kc-error-box"));
    assert.equal(
      errCard.shadowRoot
        ?.querySelector('[data-activity-timeline="true"]')
        ?.getAttribute("aria-busy"),
      null,
    );
  });

  test("exposes stubConfig, configForm, and empty_all state cleanly", async () => {
    assert.deepEqual(KrautControlActivityCard.getStubConfig(), {
      type: "custom:kraut-control-activity-card",
      scope: "all",
      default_range: "24h",
      show_header: true,
    });
    const form = KrautControlActivityCard.getConfigForm() as { schema: Array<{ name: string }> };
    assert.ok(form.schema.some((f) => f.name === "default_range"));

    const card = mountCard({ scope: "all", language: "en" });
    card.hass = createMockHass({
      payload: makeActivityHistoryPayload({
        scope: "all",
        items: [],
        zones: [{ kind: "growbox", id: "e1", name: "Solo", entry_id: "e1" }],
        room_key: null,
        room_name: null,
        category_counts: { all: 0, safety: 0, climate: 0, irrigation: 0, manual_lifecycle: 0 },
      }),
    }).hass;
    await settle();
    assert.ok(card.shadowRoot?.querySelector('[data-state="empty-all"]'));
    // Single zone hides the zone <select>
    assert.equal(card.shadowRoot?.querySelector("select.ah-zone-select"), null);

    // Header omits subtitle badge when growbox/room_name is empty and omits entryId when null
    const blankHeaderCard = mountCard({ scope: "growbox", show_header: true, language: "en" });
    blankHeaderCard.hass = createMockHass({
      payload: makeActivityHistoryPayload({
        scope: "growbox",
        entry_id: null,
        growbox: "",
        room_key: null,
        room_name: null,
      }),
    }).hass;
    await settle();
    assert.equal(blankHeaderCard.shadowRoot?.querySelector(".kc-card-header .kc-badge"), null);
    assert.equal(
      blankHeaderCard.shadowRoot?.querySelector("kc-priority-badge")?.getAttribute("entryId"),
      null,
    );
  });

  test("covers config params (room, entity, include_linked_lung_room, language refetch), no-op clicks, empty icons, and live-push on empty filter", async () => {
    const mock = createMockHass({
      subscribe: true,
      payload: (msg) =>
        makeActivityHistoryPayload({
          scope: (msg.scope as "all" | "growbox" | "lung_room") ?? "lung_room",
          room_key: "room_grow",
          room_name: "Grow Room",
          growbox: "",
          include_linked_lung_room: Boolean(msg.include_linked_lung_room),
          items: [
            makeActivityEventItem({
              id: "no-icon",
              icon: "",
              category: "climate",
              priority: "P3",
              zone_name: "Grow Room",
            }),
          ],
          category_counts: { all: 1, safety: 0, climate: 1, irrigation: 0, manual_lifecycle: 0 },
        }),
    });

    const card = mountCard({
      type: "custom:kraut-control-activity-card",
      scope: "lung_room",
      room: "Grow Room",
      entity: "sensor.grow_room_status",
      include_linked_lung_room: true,
      default_range: "6h",
      field_guide_path: "   ",
      language: "en",
    });
    card.hass = mock.hass;
    await settle();

    assert.equal(mock.subMessages[0].room, "Grow Room");
    assert.equal(mock.subMessages[0].entity_id, "sensor.grow_room_status");
    assert.equal(mock.subMessages[0].include_linked_lung_room, true);
    assert.equal(mock.subMessages[0].range, "6h");

    const root = card.shadowRoot;
    assert.ok(root);
    // Blank item.icon falls back to mdi:history
    assert.equal(root.querySelector(".ah-icon ha-icon")?.getAttribute("icon"), "mdi:history");

    // Clicking already-active range and already-active filter are no-ops
    const subCountBefore = mock.subMessages.length;
    root.querySelector<HTMLButtonElement>('[data-range="6h"]')?.click();
    root.querySelector<HTMLButtonElement>('[data-filter="all"]')?.click();
    await settle();
    assert.equal(mock.subMessages.length, subCountBefore);

    // Selecting lung_room zone sends room param, and unknown/duplicate select values are ignored
    const select = root.querySelector<HTMLSelectElement>("select.ah-zone-select");
    assert.ok(select);
    select.value = "lr:room_grow";
    select.dispatchEvent(new Event("change"));
    await settle();
    assert.equal(mock.subMessages.at(-1)?.room, "room_grow");
    const afterRoom = mock.subMessages.length;
    // Same value again -> no-op
    select.dispatchEvent(new Event("change"));
    // Unknown value -> no-op
    Object.defineProperty(select, "value", { configurable: true, value: "unknown_opt" });
    select.dispatchEvent(new Event("change"));
    await settle();
    assert.equal(mock.subMessages.length, afterRoom);

    // Language-only config change triggers refetch without clearing existing layout
    card.setConfig({
      type: "custom:kraut-control-activity-card",
      scope: "lung_room",
      room: "Grow Room",
      entity: "sensor.grow_room_status",
      include_linked_lung_room: true,
      default_range: "6h",
      language: "de",
    });
    await settle();
    assert.equal(mock.subMessages.at(-1)?.language, "de");

    // Live push when filter shows empty-filtered (no [data-activity-timeline] in DOM) applies immediately
    root.querySelector<HTMLButtonElement>('[data-filter="irrigation"]')?.click();
    await settle();
    assert.equal(root.querySelector("[data-activity-timeline]"), null);
    mock.pushEvent(
      makeActivityHistoryPayload({
        scope: "lung_room",
        range: "6h",
        room_key: "room_grow",
        room_name: "Grow Room",
        include_linked_lung_room: false,
        items: [
          makeActivityEventItem({ id: "irr-new", category: "irrigation", message: "Pump ran" }),
        ],
        category_counts: { all: 1, safety: 0, climate: 0, irrigation: 1, manual_lifecycle: 0 },
      }),
    );
    await settle();
    assert.ok(root.querySelector('[data-event-id="irr-new"]'));

    // Click buffered pill WITHOUT focus on the pill (exercises non-focused apply path)
    const rowBtn = root.querySelector<HTMLButtonElement>("button.ah-row");
    assert.ok(rowBtn);
    rowBtn.focus();
    mock.pushEvent(
      makeActivityHistoryPayload({
        scope: "lung_room",
        range: "6h",
        room_key: "room_grow",
        room_name: "Grow Room",
        include_linked_lung_room: false,
        items: [
          makeActivityEventItem({ id: "irr-buffered", category: "irrigation", message: "Pump 2" }),
          makeActivityEventItem({ id: "irr-new", category: "irrigation", message: "Pump ran" }),
        ],
        category_counts: { all: 2, safety: 0, climate: 0, irrigation: 2, manual_lifecycle: 0 },
      }),
    );
    await settle();
    const pill = root.querySelector<HTMLButtonElement>('[data-apply-pending="true"]');
    assert.ok(pill);
    pill.click();
    await settle();
    assert.ok(root.querySelector('[data-event-id="irr-buffered"]'));

    // Triggering range switch when widget.sync returns false falls back to refresh()
    const cardNoStart = mountCard({ scope: "growbox", growbox: "Tent X", language: "en" });
    cardNoStart.hass = createMockHass({
      payload: makeActivityHistoryPayload({
        scope: "growbox",
        growbox: "Tent X",
        room_key: null,
        room_name: null,
      }),
    }).hass;
    await settle();
    const widgetProto = Object.getPrototypeOf(
      (cardNoStart as unknown as { _widget: { sync: () => boolean; refresh: () => Promise<void> } })
        ._widget,
    );
    const syncSpy = vi.spyOn(widgetProto, "sync").mockReturnValueOnce(false);
    const refreshSpy = vi.spyOn(widgetProto, "refresh").mockResolvedValueOnce(undefined);
    cardNoStart.shadowRoot?.querySelector<HTMLButtonElement>('[data-range="7d"]')?.click();
    await settle();
    assert.equal(syncSpy.mock.calls.length, 1);
    assert.equal(refreshSpy.mock.calls.length, 1);

    // Not-found with null empty_message falls back to labels.empty_all, then recovers on live push
    const recoverMock = createMockHass({
      subscribe: true,
      payload: makeActivityHistoryPayload({ found: false, empty_message: null }),
    });
    const recoverCard = mountCard({ scope: "all", language: "en" });
    recoverCard.hass = recoverMock.hass;
    await settle();
    assert.ok(
      recoverCard.shadowRoot
        ?.querySelector(".kc-empty-state")
        ?.textContent?.includes("No control activity recorded"),
    );
    recoverMock.pushEvent(makeActivityHistoryPayload({ found: true }));
    await settle();
    assert.ok(recoverCard.shadowRoot?.querySelector(".ah-row"));

    // Empty config {} and switching room / entity / include_linked_lung_room triggers clean config resets
    const emptyCfgCard = mountCard({});
    emptyCfgCard.hass = createMockHass({ payload: makeActivityHistoryPayload() }).hass;
    await settle();
    emptyCfgCard.setConfig({ room: "Room A" });
    emptyCfgCard.setConfig({ room: "Room A", entity: "sensor.a" });
    emptyCfgCard.setConfig({ room: "Room A", entity: "sensor.a", include_linked_lung_room: true });
    await settle();
    assert.ok(emptyCfgCard.shadowRoot?.querySelector(".ah-row"));

    // Failed range switch followed by Retry applies new-range payload immediately (never buffered as live push)
    let rangeAttempt = 0;
    const retryCard = mountCard({ scope: "all", default_range: "24h", language: "en" });
    retryCard.hass = createMockHass({
      callWS: async (msg) => {
        rangeAttempt += 1;
        if (rangeAttempt === 1) {
          return makeActivityHistoryPayload({
            scope: "all",
            range: "24h",
            items: [makeActivityEventItem({ id: "r24-1", message: "Initial 24h" })],
          });
        }
        if (rangeAttempt === 2) {
          throw new Error("transient network error");
        }
        return makeActivityHistoryPayload({
          scope: "all",
          range: String(msg.range) as "6h" | "24h" | "7d",
          items: [
            makeActivityEventItem({ id: "r7d-1", message: "Recovered 7d" }),
            makeActivityEventItem({ id: "r24-1", message: "Initial 24h" }),
          ],
        });
      },
    }).hass;
    await settle();
    const retryRow = retryCard.shadowRoot?.querySelector<HTMLButtonElement>("button.ah-row");
    assert.ok(retryRow);
    retryRow.focus();
    retryCard.shadowRoot?.querySelector<HTMLButtonElement>('[data-range="7d"]')?.click();
    await settle();
    // Error banner appears and _pendingParamSwitch is cleared
    const postErrRetry =
      retryCard.shadowRoot?.querySelector<HTMLButtonElement>("button.kc-retry-btn");
    assert.ok(postErrRetry);
    // Re-focus row to ensure buffering condition is active during Retry
    retryRow.focus();
    postErrRetry.click();
    await settle();
    assert.equal(retryCard.shadowRoot?.querySelector('[data-apply-pending="true"]'), null);
    assert.ok(retryCard.shadowRoot?.querySelector('[data-event-id="r7d-1"]'));
  });
});
