import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

import { KrautControlCuringCard } from "../src/cards/curing/curing-card.ts";
import {
  buildBurpJournalNote,
  computeCuringWeek,
  computeJarGauge,
  computeSharedJarScale,
  defaultBurpSelectionIds,
  equilibriumIcon,
  equilibriumTone,
  formatCompactNum,
  formatDecimal,
  formatPercent,
  formatRelativeBurpAge,
  formatTemp,
  hasRelativeBurpTimestamp,
  jarStatusIcon,
  jarStatusLabelKey,
  jarStatusTone,
} from "../src/cards/curing/helpers.ts";
import { KrautControlTooltip } from "../src/components/tooltip.ts";
import { CURING_CARD_I18N } from "../src/generated/i18n/curing_card.ts";
import {
  ACTIVE_GROWBOX_STORAGE_KEY,
  consumeRunHandoff,
  RUN_HANDOFF_STORAGE_KEY,
} from "../src/shared/nav_handoff.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type { CuringOverviewPayload } from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeCuringContainer as makeContainer,
  makeCuringDrying as makeDrying,
  makeCuringPayload as makePayload,
} from "./fixtures/payloads.ts";

const BASE_NOW_ISO = "2026-12-18T20:00:00+00:00";
const BASE_NOW_MS = Date.parse(BASE_NOW_ISO);

const activeCleanups: Array<() => void> = [];

afterEach(() => {
  while (activeCleanups.length > 0) {
    activeCleanups.pop()?.();
  }
  cleanupDom();
  dismissFallbackToast();
  window.sessionStorage.removeItem(RUN_HANDOFF_STORAGE_KEY);
  window.sessionStorage.removeItem(ACTIVE_GROWBOX_STORAGE_KEY);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function isoMinutesBefore(minutes: number, baseMs = BASE_NOW_MS): string {
  return new Date(baseMs - minutes * 60_000).toISOString();
}

function getShadowRoot(card: KrautControlCuringCard): ShadowRoot {
  const root = card.shadowRoot;
  assert.ok(root !== null, "Expected card shadowRoot to be attached");
  return root;
}

function requireEl<T extends Element>(
  root: ParentNode,
  selector: string,
  ctor: abstract new (...args: never[]) => T,
): T {
  const el = root.querySelector(selector);
  assert.ok(el instanceof ctor, `Expected "${selector}" to match ${ctor.name}`);
  return el;
}

function requireButton(root: ParentNode, selector: string): HTMLButtonElement {
  return requireEl(root, selector, HTMLButtonElement);
}

function requireHtmlEl(root: ParentNode, selector: string): HTMLElement {
  return requireEl(root, selector, HTMLElement);
}

function textOf(root: ParentNode, selector: string): string {
  return (requireEl(root, selector, Element).textContent ?? "").trim();
}

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T = void>(): Deferred<T> {
  let resolveFn: ((value: T) => void) | null = null;
  let rejectFn: ((reason?: unknown) => void) | null = null;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return {
    promise,
    resolve: (value: T) => {
      assert.ok(resolveFn !== null);
      resolveFn(value);
    },
    reject: (reason?: unknown) => {
      assert.ok(rejectFn !== null);
      rejectFn(reason);
    },
  };
}

function collectMoreInfoEvents(target: EventTarget): string[] {
  const events: string[] = [];
  target.addEventListener("hass-more-info", (ev) => {
    if (ev instanceof CustomEvent && ev.detail && typeof ev.detail === "object") {
      const entityId = Reflect.get(ev.detail, "entityId");
      if (typeof entityId === "string") {
        events.push(entityId);
      }
    }
  });
  return events;
}

function captureWindowNotifications(): string[] {
  const messages: string[] = [];
  const onNotif = (ev: Event): void => {
    if (ev instanceof CustomEvent && ev.detail && typeof ev.detail === "object") {
      const message = Reflect.get(ev.detail, "message");
      if (typeof message === "string") {
        messages.push(message);
      }
    }
  };
  window.addEventListener("hass-notification", onNotif);
  activeCleanups.push(() => {
    window.removeEventListener("hass-notification", onNotif);
  });
  return messages;
}

function spyHistoryPushState(): string[] {
  const paths: string[] = [];
  vi.spyOn(window.history, "pushState").mockImplementation((_state, _title, url) => {
    paths.push(String(url));
  });
  return paths;
}

describe("curing card pure helpers", () => {
  test("computes single-jar and shared-scale bullet gauge geometry with burp clipping and clamping", () => {
    const gNormal = computeJarGauge(60.4, [58, 62], 64, "in_band");
    assert.equal(gNormal.scaleMin, 45);
    assert.equal(gNormal.scaleMax, 75);
    assert.ok(gNormal.tooDryPct > 0 && gNormal.tooDryPct < gNormal.lowPct);
    assert.ok(
      gNormal.needlePct !== null &&
        gNormal.needlePct > gNormal.lowPct &&
        gNormal.needlePct < gNormal.highPct,
    );
    assert.ok(gNormal.burpPct > gNormal.highPct);

    // Shared scale aligns target bands vertically across rows when one jar spikes high
    const shared = computeSharedJarScale([
      makeContainer({ humidity_pct: 60.0, burp_needed: false, rh_status: "in_band" }),
      makeContainer({ container_id: "jar2", humidity_pct: 82.0, burp_alert_rh_pct: 70 }),
      makeContainer({ container_id: "jar3", humidity_pct: null, rh_status: "unavailable" }),
    ]);
    assert.equal(shared.scaleMin, 45);
    assert.equal(shared.scaleMax, 85);
    const gRow1 = computeJarGauge(60.0, [58, 62], 64, "in_band", shared);
    const gRow2 = computeJarGauge(82.0, [58, 62], 64, "burp_needed", shared);
    assert.equal(gRow1.lowPct, gRow2.lowPct);
    assert.equal(gRow1.burpPct, gRow2.burpPct);

    // Custom burp threshold <= targetHigh clips the green target band cleanly (no green-over-red overlap)
    const gTightBurp = computeJarGauge(60.5, [58, 62], 60, "burp_needed");
    assert.ok(gTightBurp.widthPct > 0);
    assert.ok(gTightBurp.lowPct + gTightBurp.widthPct <= gTightBurp.burpPct + 0.01);

    const gNarrowOverlap = computeJarGauge(58.2, [58, 62], 58.5, "in_band");
    assert.ok(gNarrowOverlap.lowPct + gNarrowOverlap.widthPct <= gNarrowOverlap.burpPct + 0.001);

    const gWideScaleNarrowBand = computeJarGauge(60.2, [60, 60.5], 61, "in_band", {
      scaleMin: 45,
      scaleMax: 85,
    });
    assert.ok(
      gWideScaleNarrowBand.lowPct + gWideScaleNarrowBand.widthPct <=
        gWideScaleNarrowBand.burpPct + 0.001,
    );

    const gVeryTightBurp = computeJarGauge(58.0, [58, 62], 57, "burp_needed");
    assert.equal(gVeryTightBurp.widthPct, 0);

    // Extreme values expand dynamically and unavailable/NaN inputs fall back cleanly
    const gExtreme = computeJarGauge(82, [58, 62], 70, "burp_needed");
    assert.equal(gExtreme.scaleMax, 85);
    assert.ok(gExtreme.needlePct !== null && gExtreme.needlePct > gExtreme.burpPct);

    const gUnavail = computeJarGauge(null, null, Number.NaN, "unavailable");
    assert.equal(gUnavail.needlePct, null);
    assert.equal(gUnavail.targetLow, 58);
    assert.equal(gUnavail.targetHigh, 62);
    assert.equal(gUnavail.burpThreshold, 64);
  });

  test("maps equilibrium and jar statuses, curing weeks, relative timestamp detection, and burp defaults", () => {
    for (const [state, icon, tone] of [
      ["ready", "mdi:check-decagram-outline", "ok"],
      ["holding", "mdi:timer-sand", "info"],
      ["paused_intervention", "mdi:pause-circle-outline", "warn"],
      ["reset_high_rh", "mdi:restart-alert", "warn"],
      ["waiting_rh", "mdi:water-sync", "warn"],
      ["unavailable", "mdi:help-circle-outline", "muted"],
    ] as const) {
      assert.equal(equilibriumIcon(state), icon);
      assert.equal(equilibriumTone(state), tone);
    }

    for (const [status, icon, tone, key] of [
      ["burp_needed", "mdi:alert-outline", "warn", "status_burp_needed"],
      ["elevated", "mdi:water-alert-outline", "warn", "status_elevated"],
      ["in_band", "mdi:check-circle-outline", "ok", "status_in_band"],
      ["dry", "mdi:arrow-down-circle-outline", "info", "status_dry"],
      ["too_dry", "mdi:water-off-outline", "warn", "status_too_dry"],
      ["unavailable", "mdi:help-circle-outline", "muted", "status_unavailable"],
    ] as const) {
      assert.equal(jarStatusIcon(status), icon);
      assert.equal(jarStatusTone(status), tone);
      assert.equal(jarStatusLabelKey(status), key);
    }

    assert.equal(computeCuringWeek(1), 1);
    assert.equal(computeCuringWeek(7), 1);
    assert.equal(computeCuringWeek(8), 2);
    assert.equal(computeCuringWeek(15), 3);
    assert.equal(computeCuringWeek(null), 1);

    assert.equal(hasRelativeBurpTimestamp([], {}, null), false);
    assert.equal(hasRelativeBurpTimestamp([], {}, "not-a-date"), false);
    assert.equal(hasRelativeBurpTimestamp([], {}, "2026-12-18T19:50:00Z"), true);
    assert.equal(
      hasRelativeBurpTimestamp(
        [makeContainer({ last_burped_at: "2026-12-18T19:50:00Z" })],
        {},
        null,
      ),
      true,
    );
    assert.equal(
      hasRelativeBurpTimestamp([makeContainer()], { jar1: "2026-12-18T19:50:00Z" }, null),
      true,
    );

    const payloadContainers = makePayload().containers;
    assert.deepEqual(defaultBurpSelectionIds(payloadContainers), ["jar1"]);
    assert.deepEqual(
      defaultBurpSelectionIds([
        makeContainer({ container_id: "ok1", burp_needed: false, rh_status: "in_band" }),
        makeContainer({ container_id: "dry1", burp_needed: false, rh_status: "too_dry" }),
      ]),
      ["ok1"],
    );
    assert.deepEqual(
      defaultBurpSelectionIds([
        makeContainer({ container_id: "only1", burp_needed: false, rh_status: "too_dry" }),
      ]),
      ["only1"],
    );
    assert.deepEqual(
      defaultBurpSelectionIds([
        makeContainer({ container_id: "d1", burp_needed: false, rh_status: "too_dry" }),
        makeContainer({ container_id: "u1", burp_needed: false, rh_status: "unavailable" }),
      ]),
      ["d1", "u1"],
    );
  });

  test("formats numbers, temperatures, relative burp ages, and burp journal notes in EN and DE", () => {
    assert.equal(formatDecimal(14.5, 1, "en"), "14.5");
    assert.equal(formatDecimal(14.5, 1, "de"), "14,5");
    assert.equal(formatDecimal(Number.NaN, 1, "en"), "—");
    assert.equal(formatCompactNum(24.0, "de"), "24");
    assert.equal(formatCompactNum(14.5, "de"), "14,5");
    assert.equal(formatCompactNum(Number.NaN, "en"), "—");
    assert.equal(formatPercent(65.2, 1, "en"), "65.2%");
    assert.equal(formatPercent(65.2, 1, "de"), "65,2\u00a0%");
    assert.equal(formatPercent(Number.NaN, 1, "en"), "—");
    assert.equal(formatTemp(19.4, "en"), "19.4 °C");
    assert.equal(formatTemp(19.4, "de"), "19,4 °C");
    assert.equal(formatTemp(Number.NaN, "en"), "—");

    assert.equal(formatRelativeBurpAge(null, BASE_NOW_MS, CURING_CARD_I18N.en), null);
    assert.equal(formatRelativeBurpAge("not-a-date", BASE_NOW_MS, CURING_CARD_I18N.en), null);
    assert.equal(
      formatRelativeBurpAge("2026-12-18T19:59:35Z", BASE_NOW_MS, CURING_CARD_I18N.en),
      "just now",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-18T19:59:35Z", BASE_NOW_MS, CURING_CARD_I18N.de),
      "gerade eben",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-18T19:45:00Z", BASE_NOW_MS, CURING_CARD_I18N.en),
      "15 min ago",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-18T19:45:00Z", BASE_NOW_MS, CURING_CARD_I18N.de),
      "vor 15\u00a0Min.",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-18T16:00:00Z", BASE_NOW_MS, CURING_CARD_I18N.en),
      "4 h ago",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-18T16:00:00Z", BASE_NOW_MS, CURING_CARD_I18N.de),
      "vor 4\u00a0Std.",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-16T18:00:00Z", BASE_NOW_MS, CURING_CARD_I18N.en),
      "2 d ago",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-16T18:00:00Z", BASE_NOW_MS, CURING_CARD_I18N.de),
      "vor 2\u00a0T.",
    );

    const payloadContainers = makePayload().containers;
    assert.equal(
      buildBurpJournalNote(payloadContainers, "en", CURING_CARD_I18N.en),
      "Burped Jar 1 — Top Colas (65.2% RH)",
    );
    assert.equal(
      buildBurpJournalNote(payloadContainers, "en", CURING_CARD_I18N.en, ["jar2"]),
      "Burped Jar 2 — Mid Buds (60.4% RH)",
    );
    assert.equal(
      buildBurpJournalNote(payloadContainers, "en", CURING_CARD_I18N.en, new Set(["jar1", "jar2"])),
      "Burped curing containers (Jar 1 — Top Colas: 65.2% RH, Jar 2 — Mid Buds: 60.4% RH)",
    );

    // Jar names with `$` characters are treated literally (no String.replace pattern expansion)
    assert.equal(
      buildBurpJournalNote(
        [makeContainer({ container_id: "j$", name: "Jar $1 & $&", humidity_pct: 64.5 })],
        "en",
        CURING_CARD_I18N.en,
        ["j$"],
      ),
      "Burped Jar $1 & $& (64.5% RH)",
    );

    const allOkContainers = [
      makeContainer({ burp_needed: false, rh_status: "in_band", humidity_pct: 60.5 }),
      makeContainer({
        container_id: "j2",
        name: "Glas 2",
        burp_needed: false,
        rh_status: "unavailable",
        humidity_pct: null,
      }),
    ];
    assert.equal(
      buildBurpJournalNote(allOkContainers, "de", CURING_CARD_I18N.de),
      "Curing-Behälter gelüftet (Jar 1 — Top Colas: 60,5\u00a0% rF, Glas 2: —)",
    );
    assert.equal(buildBurpJournalNote([], "en", CURING_CARD_I18N.en), "Burped curing containers");
  });
});

describe("curing-card loading, empty, error, and not-found states", () => {
  test("renders calm pre-hass loading state, aria-busy WS skeleton, and default/custom not-found states", async () => {
    const card = new KrautControlCuringCard();
    assert.equal(card.getCardSize(), 3);
    card.setConfig({ growbox: "Drying Tent 60/60", show_header: true });

    await mountCard(card, { settle: false });
    await settle(card);

    const root = getShadowRoot(card);
    assert.equal(textOf(root, ".kc-empty-state"), CURING_CARD_I18N.en.loading);
    assert.equal((root.textContent ?? "").includes("Growbox not found"), false);

    // Pending WS request displays accessible loading skeleton
    const pendingPayload = createDeferred<CuringOverviewPayload>();
    card.hass = createMockHass<CuringOverviewPayload>({
      callWS: () => pendingPayload.promise,
    }).hass;
    await settle(card);

    const skeleton = requireHtmlEl(root, ".kc-skeleton");
    assert.equal(skeleton.getAttribute("role"), "status");
    assert.equal(skeleton.getAttribute("aria-busy"), "true");
    assert.equal(skeleton.getAttribute("aria-label"), CURING_CARD_I18N.en.loading);

    // Resolve with found: false and no empty_message -> falls back to localized not_found copy
    pendingPayload.resolve({ found: false, language: "en", containers: [] });
    await settle(card);
    assert.equal(root.querySelector(".kc-skeleton"), null);
    assert.equal(textOf(root, ".kc-empty-state"), CURING_CARD_I18N.en.not_found);

    // Custom empty_message in DE overrides fallback not_found copy
    card.hass = createMockHass<CuringOverviewPayload>({
      language: "de",
      payload: { found: false, language: "de", containers: [], empty_message: "Nicht gefunden" },
    }).hass;
    await settle(card);
    assert.equal(textOf(root, ".kc-empty-state"), "Nicht gefunden");
  });

  test("renders error box on initial WS failure and recovers on retry", async () => {
    let failInitial = true;
    const readyPayload = makePayload({
      language: "de",
      drying: makeDrying({
        equilibrium_ready: true,
        equilibrium_state: "ready",
        equilibrium_hours: 24,
        equilibrium_pct: 100,
      }),
      containers: [],
      burp_needed_count: 0,
    });

    const { hass, subMessages } = createMockHass<CuringOverviewPayload>({
      language: "de",
      subscribe: true,
      payload: () => {
        if (failInitial) {
          failInitial = false;
          throw new Error("ws_offline");
        }
        return readyPayload;
      },
      callWS: () => {
        throw new Error("ws_offline");
      },
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", show_header: false, language: "de" },
      hass,
    });

    const root = getShadowRoot(card);
    const errorBox = requireHtmlEl(root, ".kc-error-box");
    assert.ok((errorBox.textContent ?? "").includes(CURING_CARD_I18N.de.load_error));
    assert.ok((errorBox.textContent ?? "").includes("ws_offline"));

    const retryBtn = requireButton(root, '.kc-retry-btn[data-retry="true"]');
    assert.equal((retryBtn.textContent ?? "").trim(), CURING_CARD_I18N.de.retry);
    retryBtn.click();
    await settle(card);

    assert.equal(root.querySelector(".kc-error-box"), null);
    assert.equal(root.querySelector(".kc-card-header"), null);
    assert.equal(subMessages.length, 2);
    assert.equal(textOf(root, ".cur-eq-hours"), CURING_CARD_I18N.de.eq_ready_badge);
  });
});

describe("curing-card drying 60/60 equilibrium and phase gating", () => {
  test("renders all equilibrium states, climate checks, progressbar ARIA, and ready run handoff in DE", async () => {
    const navPaths = spyHistoryPushState();
    const initialReadyPayload = makePayload({
      language: "de",
      drying: makeDrying({
        equilibrium_ready: true,
        equilibrium_state: "ready",
        equilibrium_hours: 24,
        equilibrium_pct: 100,
        temp_check: {
          value: 21.8,
          band: [18, 20],
          unit: "°C",
          status: "high",
          entity_id: null,
        },
        rh_check: {
          value: 52.0,
          band: [55, 60],
          unit: "%",
          status: "low",
          entity_id: null,
        },
      }),
      containers: [],
      burp_needed_count: 0,
    });

    const { hass, pushEvent } = createMockHass<CuringOverviewPayload>({
      language: "de",
      subscribe: true,
      payload: initialReadyPayload,
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", show_header: false, language: "de" },
      hass,
    });
    const root = getShadowRoot(card);

    // Ready drying block in DE without header
    assert.equal(root.querySelector(".kc-card-header"), null);
    assert.equal(textOf(root, ".cur-drying-title"), "60/60-Gleichgewicht");
    assert.equal(textOf(root, ".cur-drying-sub"), CURING_CARD_I18N.de.eq_state_ready);
    assert.equal(textOf(root, ".cur-day-val"), "Tag 4");
    assert.equal(textOf(root, ".cur-day-ref"), "10–14 Tage");

    const progress = requireHtmlEl(root, '[role="progressbar"]');
    assert.equal(progress.getAttribute("aria-valuemin"), "0");
    assert.equal(progress.getAttribute("aria-valuemax"), "100");
    assert.equal(progress.getAttribute("aria-valuenow"), "100");
    assert.equal(progress.getAttribute("aria-valuetext"), "Bereit");
    assert.equal(
      progress.getAttribute("aria-label"),
      "Trocknungs-Gleichgewicht 24 von 24 Stunden (100\u00a0%)",
    );
    assert.ok(requireHtmlEl(root, ".cur-eq-hours").classList.contains("is-ok"));

    // DE climate check chips with out-of-band statuses and comma decimal formatting
    const tempChip = requireButton(root, '[data-climate-check="temp"]');
    assert.equal(tempChip.disabled, true);
    assert.ok(tempChip.classList.contains("is-high"));
    assert.equal(textOf(tempChip, ".cur-check-val"), "21,8 °C");
    assert.equal(textOf(tempChip, ".cur-check-band"), "Ziel 18–20 °C");

    const rhChip = requireButton(root, '[data-climate-check="rh"]');
    assert.equal(rhChip.disabled, true);
    assert.ok(rhChip.classList.contains("is-low"));
    assert.equal(textOf(rhChip, ".cur-check-val"), "52,0\u00a0%");
    assert.equal(textOf(rhChip, ".cur-check-band"), "Ziel 55–60\u00a0%");

    // Ready next-step CTA navigates to journal_path and stores lifecycle handoff
    const nextStepBtn = requireButton(root, '[data-open-run="true"]');
    nextStepBtn.click();
    assert.deepEqual(navPaths, ["/kraut-control/drying-tent-60-60-journal"]);
    assert.deepEqual(consumeRunHandoff("entry_dry_1"), {
      entryId: "entry_dry_1",
      tab: "overview",
      scrollTo: "lifecycle",
    });

    // paused_intervention with >0h shows 15 min reset warning
    pushEvent(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "paused_intervention",
          equilibrium_hours: 14.5,
          equilibrium_pct: 60.4,
        }),
        containers: [],
      }),
    );
    await settle(card);
    assert.equal(textOf(root, ".cur-drying-sub"), CURING_CARD_I18N.de.eq_state_paused_intervention);
    assert.equal(textOf(root, ".cur-eq-hours"), "14,5 / 24\u00a0Std.");
    assert.equal(root.querySelector('[data-open-run="true"]'), null);

    // paused_intervention at 0h uses distinct zero-hour wording
    pushEvent(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "paused_intervention",
          equilibrium_hours: 0,
          equilibrium_pct: 0,
        }),
        containers: [],
      }),
    );
    await settle(card);
    assert.equal(
      textOf(root, ".cur-drying-sub"),
      CURING_CARD_I18N.de.eq_state_paused_intervention_zero,
    );
    assert.equal(requireHtmlEl(root, '[role="progressbar"]').getAttribute("aria-valuenow"), "0");

    // reset_high_rh reports the 64% reset ceiling
    pushEvent(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "reset_high_rh",
          canopy_rh_pct: 66.4,
          equilibrium_hours: 0,
          equilibrium_pct: 0,
        }),
        containers: [],
      }),
    );
    await settle(card);
    assert.equal(
      textOf(root, ".cur-drying-sub"),
      "Zurückgesetzt auf 0\u00a0Std. – über 64\u00a0% rF (Fenster 58–62\u00a0%)",
    );

    // waiting_rh describes passive window without duplicating live canopy RH in subtext
    pushEvent(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "waiting_rh",
          canopy_rh_pct: 56.4,
        }),
        containers: [],
      }),
    );
    await settle(card);
    const waitingSub = textOf(root, ".cur-drying-sub");
    assert.equal(waitingSub, "Wartet auf passives Fenster (58–62\u00a0% rF)");
    assert.equal(waitingSub.includes("56,4"), false);

    // unavailable state renders muted sensor copy without duplicated "Nicht verf." in ARIA
    pushEvent(
      makePayload({
        language: "de",
        drying: makeDrying({
          equilibrium_state: "unavailable",
          canopy_rh_pct: null,
          temp_check: {
            value: null,
            band: [18, 20],
            unit: "°C",
            status: "unavailable",
            entity_id: null,
          },
          rh_check: {
            value: null,
            band: [55, 60],
            unit: "%",
            status: "unavailable",
            entity_id: null,
          },
        }),
        containers: [],
      }),
    );
    await settle(card);
    assert.equal(textOf(root, ".cur-drying-sub"), CURING_CARD_I18N.de.eq_state_unavailable);
    const unavailTemp = requireButton(root, '[data-climate-check="temp"]');
    assert.ok(unavailTemp.classList.contains("is-unavailable"));
    const tempChipAria = unavailTemp.getAttribute("aria-label") ?? "";
    assert.equal(tempChipAria.split("Nicht verf.").length - 1, 1);
  });

  test("distinguishes planned_drying_is_custom in EN/DE and enforces journal_path override precedence", async () => {
    const navPaths = spyHistoryPushState();

    // 1) planned_drying_is_custom: false displays typical 10–14 d band and payload journal_path: null hides CTA
    const defaultPlanPayload = makePayload({
      journal_path: null,
      drying: makeDrying({
        drying_day: 6,
        typical_days_band: [10, 14],
        planned_drying_days: 12,
        planned_drying_is_custom: false,
        equilibrium_ready: true,
        equilibrium_state: "ready",
        equilibrium_hours: 24,
        equilibrium_pct: 100,
      }),
    });
    const cardDefault = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({ payload: defaultPlanPayload }).hass,
    });
    const defaultRoot = getShadowRoot(cardDefault);
    assert.equal(textOf(defaultRoot, ".cur-day-ref"), "10–14 d");
    assert.equal(defaultRoot.querySelector('[data-open-run="true"]'), null);

    // 2) Explicit config journal_path: null hides CTA even when payload supplies journal_path
    const configNullCard = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en", journal_path: null },
      hass: createMockHass({
        payload: { ...defaultPlanPayload, journal_path: "/kraut-control/dry-journal" },
      }).hass,
    });
    assert.equal(getShadowRoot(configNullCard).querySelector('[data-open-run="true"]'), null);

    // 3) Config journal_path override enables CTA when payload journal_path is null and navigates there
    const configOverrideCard = await mountCard(KrautControlCuringCard, {
      config: {
        growbox: "Dry Box",
        language: "en",
        journal_path: "/custom-dashboard/my-journal",
      },
      hass: createMockHass({ payload: defaultPlanPayload }).hass,
    });
    const overrideBtn = requireButton(getShadowRoot(configOverrideCard), '[data-open-run="true"]');
    overrideBtn.click();
    assert.deepEqual(navPaths, ["/custom-dashboard/my-journal"]);
    assert.deepEqual(consumeRunHandoff("entry_dry_1"), {
      entryId: "entry_dry_1",
      tab: "overview",
      scrollTo: "lifecycle",
    });

    // 4) planned_drying_is_custom: true shows "Plan: 12 d" (EN) and "Plan: 12\u00a0T." (DE)
    const customPlanPayload = makePayload({
      drying: makeDrying({
        drying_day: 6,
        typical_days_band: [10, 14],
        planned_drying_days: 12,
        planned_drying_is_custom: true,
      }),
    });
    const cardEn = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({ payload: customPlanPayload }).hass,
    });
    assert.equal(textOf(getShadowRoot(cardEn), ".cur-day-ref"), "Plan: 12 d");

    const cardDe = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "de" },
      hass: createMockHass({ payload: customPlanPayload }).hass,
    });
    assert.equal(textOf(getShadowRoot(cardDe), ".cur-day-ref"), "Plan: 12\u00a0T.");
  });

  test("gates curing vs non-curing phases, early/late burp cadence, and admin-only container setup CTAs", async () => {
    const navPaths = spyHistoryPushState();

    const { hass, pushEvent } = createMockHass<CuringOverviewPayload>({
      language: "de",
      user: { is_admin: true },
      subscribe: true,
      payload: makePayload({
        language: "de",
        phase: "curing",
        phase_day: 9,
        drying: null,
        containers: [],
        burp_needed_count: 0,
      }),
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "de" },
      hass,
    });
    const root = getShadowRoot(card);

    // Empty curing phase -> renders curing context header (Week 2, early cadence) + empty state + admin CTA
    assert.ok(root.querySelector('[data-curing-context="true"]'));
    assert.equal(root.querySelector('[data-drying-block="true"]'), null);
    assert.equal(textOf(root, ".cur-day-val"), "Tag 9");
    assert.equal(textOf(root, ".cur-day-ref"), "Woche 2");
    assert.equal(textOf(root, ".cur-drying-sub"), CURING_CARD_I18N.de.curing_cadence_early);
    assert.ok(root.querySelector('[data-state="empty-curing"]'));

    const addBtnCuring = requireButton(root, '[data-add-curing-container="true"]');
    addBtnCuring.click();
    assert.deepEqual(navPaths, ["/config/integrations/integration/kraut_control"]);

    // Empty non-curing phase -> renders empty_no_data without drying or curing context
    pushEvent(
      makePayload({
        language: "de",
        phase: "late_flower",
        phase_day: 25,
        drying: null,
        containers: [],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    assert.equal(root.querySelector('[data-curing-context="true"]'), null);
    assert.equal(root.querySelector('[data-drying-block="true"]'), null);
    assert.equal(textOf(root, '[data-state="empty-curing"]'), CURING_CARD_I18N.de.empty_no_data);

    // Non-curing phase WITH configured containers renders jar list without drying/curing context header
    pushEvent(
      makePayload({
        language: "de",
        phase: "late_flower",
        phase_day: 25,
        drying: null,
        containers: [
          makeContainer({
            container_id: "jar_stored",
            name: "Vorratsglas",
            burp_needed: false,
            rh_status: "in_band",
            humidity_pct: 60.1,
          }),
        ],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    assert.equal(root.querySelector('[data-curing-context="true"]'), null);
    assert.equal(root.querySelector('[data-drying-block="true"]'), null);
    assert.equal(root.querySelectorAll(".cur-jar").length, 1);

    // Curing Week 3+ WITH container switches to late-curing cadence and renders jar age
    pushEvent(
      makePayload({
        language: "de",
        phase: "curing",
        phase_day: 16,
        drying: null,
        containers: [
          makeContainer({
            burp_needed: false,
            rh_status: "in_band",
            humidity_pct: 60.0,
            last_burped_at: isoMinutesBefore(120),
          }),
        ],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    assert.ok(root.querySelector('[data-curing-context="true"]'));
    assert.equal(textOf(root, ".cur-day-val"), "Tag 16");
    assert.equal(textOf(root, ".cur-day-ref"), "Woche 3");
    assert.equal(textOf(root, ".cur-drying-sub"), CURING_CARD_I18N.de.curing_cadence_late);
    assert.equal(
      textOf(root, '[data-jar-last-burped="jar1"]'),
      "Zuletzt gelüftet: vor 2\u00a0Std.",
    );

    // Admin in drying phase with 0 containers sees impersonal DE hint and integration CTA
    pushEvent(
      makePayload({
        language: "de",
        phase: "drying",
        drying: makeDrying(),
        containers: [],
        burp_needed_count: 0,
      }),
    );
    await settle(card);
    assert.ok(root.querySelector('[data-empty-drying-containers="true"]'));
    const hintText = textOf(root, ".cur-empty-jars-hint");
    assert.equal(hintText, CURING_CARD_I18N.de.empty_drying_containers_hint);
    assert.equal(/\b(du|dein|deine|deinen|deiner)\b/i.test(hintText), false);
    requireButton(root, '[data-add-curing-container="true"]').click();
    assert.equal(navPaths.length, 2);
    assert.equal(navPaths[1], "/config/integrations/integration/kraut_control");

    // Non-admin hides the integration CTA in both curing and drying empty states
    const curingEmptyPayload = makePayload({
      phase: "curing",
      phase_day: 5,
      drying: null,
      containers: [],
      burp_needed_count: 0,
    });
    const dryingEmptyPayload = makePayload({
      phase: "drying",
      containers: [],
      burp_needed_count: 0,
    });

    const nonAdminCuring = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({ user: { is_admin: false }, payload: curingEmptyPayload }).hass,
    });
    assert.equal(
      getShadowRoot(nonAdminCuring).querySelector('[data-add-curing-container="true"]'),
      null,
    );

    const nonAdminDrying = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({ user: { is_admin: false }, payload: dryingEmptyPayload }).hass,
    });
    const nonAdminDryingRoot = getShadowRoot(nonAdminDrying);
    assert.equal(nonAdminDryingRoot.querySelector('[data-add-curing-container="true"]'), null);
    assert.equal(nonAdminDryingRoot.querySelector('[data-empty-drying-containers="true"]'), null);
  });
});

describe("curing-card jar rows, badges, drill-downs, and alert suppression", () => {
  test("renders standalone header, burp live region, jar RH/temp/status badges, legend, and more-info drill-downs", async () => {
    const payload = makePayload();
    const card = new KrautControlCuringCard();
    card.setConfig({ growbox: "Drying Tent 60/60", show_header: true });
    const moreInfoEvents = collectMoreInfoEvents(card);

    await mountCard(card, {
      hass: createMockHass({
        payload,
        states: {
          "binary_sensor.drying_tent_drying_equilibrium_reached": { state: "off" },
          "sensor.jar_1_jar_humidity": { state: "65.2" },
        },
      }).hass,
    });

    const root = getShadowRoot(card);
    assert.equal(card.getCardSize(), 6);
    assert.equal(textOf(root, ".kc-card-header .kc-card-title"), CURING_CARD_I18N.en.title);
    assert.equal(textOf(root, ".kc-card-header .kc-badge"), "Drying Tent 60/60");

    // Top-first burp alert banner renders inside a persistent polite live region without duplicate ARIA roles
    const liveRegion = requireHtmlEl(root, ".kc-live-region");
    assert.equal(liveRegion.getAttribute("role"), "status");
    assert.equal(liveRegion.getAttribute("aria-live"), "polite");
    assert.equal(liveRegion.getAttribute("aria-atomic"), "true");
    assert.equal(liveRegion.classList.contains("is-empty"), false);

    const banner = requireHtmlEl(liveRegion, '[data-burp-banner="true"]');
    assert.ok(banner.classList.contains("is-warn"));
    assert.equal(banner.getAttribute("role"), null);
    assert.equal(banner.getAttribute("aria-live"), null);
    assert.equal(textOf(banner, ".cur-burp-banner-text"), "Burp needed: Jar 1 — Top Colas");

    // Drying block + tooltip + progressbar + climate checks
    assert.ok(root.querySelector('[data-drying-block="true"]'));
    const tip = requireEl(root, "kc-tooltip", KrautControlTooltip);
    assert.equal(tip.label, "About 60/60 equilibrium");
    assert.equal(textOf(root, ".cur-day-val"), "Day 4");
    assert.equal(textOf(root, ".cur-eq-hours"), "14.5 / 24 h");
    assert.equal(requireHtmlEl(root, '[role="progressbar"]').getAttribute("aria-valuenow"), "60");
    assert.equal(textOf(root, '[data-climate-check="temp"] .cur-check-val'), "19.2 °C");
    assert.equal(textOf(root, '[data-climate-check="rh"] .cur-check-val'), "59.5%");

    // Gauge legend
    const legendText = textOf(root, '[data-gauge-legend="true"]');
    assert.ok(legendText.includes("< 55% too dry"));
    assert.ok(legendText.includes("58–62% optimal"));
    assert.ok(legendText.includes("Burp zone"));

    // 3 jar rows: verify RH, temp, target/threshold labels, and status pills
    const jars = root.querySelectorAll(".cur-jar");
    assert.equal(jars.length, 3);

    const jar1Row = requireHtmlEl(root, '[data-jar-id="jar1"]');
    assert.equal(jar1Row.getAttribute("data-jar-status"), "burp_needed");
    assert.ok(jar1Row.classList.contains("is-burp-needed"));
    const jar1Pill = requireButton(root, '[data-jar-status-pill="jar1"]');
    assert.equal(jar1Pill.getAttribute("role"), null);
    assert.ok(jar1Pill.classList.contains("is-warn"));
    assert.equal((jar1Pill.textContent ?? "").trim(), "Burp needed");
    assert.equal(textOf(root, '[data-jar-rh="jar1"]'), "65.2%");
    assert.equal(textOf(root, '[data-jar-temp="jar1"]'), "19.4 °C");
    assert.ok(textOf(jar1Row, ".cur-jar-target").includes("Target 58–62%"));
    assert.ok(textOf(jar1Row, ".cur-jar-target-burp").includes("Burp ≥ 64%"));
    assert.ok(requireHtmlEl(jar1Row, ".cur-jar-target-burp").classList.contains("is-alert"));

    const jar2Row = requireHtmlEl(root, '[data-jar-id="jar2"]');
    assert.equal(jar2Row.getAttribute("data-jar-status"), "in_band");
    const jar2Pill = requireHtmlEl(root, '[data-jar-status-pill="jar2"]');
    assert.equal(jar2Pill.tagName, "SPAN");
    assert.ok(jar2Pill.classList.contains("is-ok"));
    assert.equal((jar2Pill.textContent ?? "").trim(), "Optimal");
    assert.equal(textOf(root, '[data-jar-rh="jar2"]'), "60.4%");
    const jar2Temp = requireButton(root, '[data-jar-temp="jar2"]');
    assert.ok(jar2Temp.classList.contains("is-unavailable"));
    assert.equal((jar2Temp.textContent ?? "").trim(), "—");
    const jar2TempAria = jar2Temp.getAttribute("aria-label") ?? "";
    assert.ok(jar2TempAria.includes("Temperature sensor unavailable"));
    assert.equal(jar2TempAria.includes("temperature Temperature"), false);

    const jar3Row = requireHtmlEl(root, '[data-jar-id="jar3"]');
    assert.equal(jar3Row.getAttribute("data-jar-status"), "too_dry");
    assert.equal(textOf(root, '[data-jar-rh="jar3"]'), "53.8%");
    assert.equal(root.querySelector('[data-jar-temp="jar3"]'), null);
    assert.equal(textOf(jar3Row, ".cur-jar-hint"), CURING_CARD_I18N.en.jar_too_dry_hint);

    // Clickable jar gauge uses semantic <button> when humidity entity is configured
    const jar1Gauge = requireButton(root, '[data-jar-id="jar1"] .cur-gauge');
    assert.equal(jar1Gauge.getAttribute("type"), "button");
    assert.equal(
      jar1Gauge.getAttribute("aria-label"),
      "Jar 1 — Top Colas humidity 65.2% (Burp needed), target 58–62%, burp alert at 64%",
    );

    // All drill-down controls emit hass-more-info with exact entity IDs
    requireButton(root, '[data-drying-eq-btn="true"]').click();
    requireButton(root, '[data-climate-check="temp"]').click();
    requireButton(root, '[data-jar-rh="jar1"]').click();
    jar1Gauge.click();
    jar1Pill.click();
    requireButton(root, '[data-jar-temp="jar1"]').click();
    assert.deepEqual(moreInfoEvents, [
      "binary_sensor.drying_tent_drying_equilibrium_reached",
      "sensor.drying_tent_canopy_temperature",
      "sensor.jar_1_jar_humidity",
      "sensor.jar_1_jar_humidity",
      "binary_sensor.jar_1_burp_jar_needed",
      "sensor.demo_jar_1_temperature",
    ]);
  });

  test("renders elevated, dry, and unavailable jar badges and excludes offline jars from burp alerts and defaults", async () => {
    const payload = makePayload({
      drying: null,
      phase: "curing",
      phase_day: 3,
      containers: [
        makeContainer({
          container_id: "jar_elev",
          name: "Elevated Jar",
          humidity_pct: 63.1,
          rh_status: "elevated",
          burp_needed: false,
        }),
        makeContainer({
          container_id: "jar_dry",
          name: "Slightly Dry Jar",
          humidity_pct: 56.5,
          rh_status: "dry",
          burp_needed: false,
        }),
        makeContainer({
          container_id: "jar_offline",
          name: "Offline Jar",
          humidity_pct: null,
          rh_status: "unavailable",
          // Stale burp_needed flag on an offline jar must never trigger banner or pre-selection
          burp_needed: true,
        }),
      ],
      burp_needed_count: 1,
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Curing Tent", language: "en" },
      hass: createMockHass({ payload }).hass,
    });
    const root = getShadowRoot(card);

    // Offline jar excluded from burp banner and due counter
    assert.equal(root.querySelector('[data-burp-banner="true"]'), null);
    assert.ok(requireHtmlEl(root, ".kc-live-region").classList.contains("is-empty"));
    assert.equal(textOf(root, '[data-log-burp="true"]'), "Log burp");

    const elevPill = requireHtmlEl(root, '[data-jar-status-pill="jar_elev"]');
    assert.ok(elevPill.classList.contains("is-warn"));
    assert.equal((elevPill.textContent ?? "").trim(), "Elevated");

    const dryPill = requireHtmlEl(root, '[data-jar-status-pill="jar_dry"]');
    assert.ok(dryPill.classList.contains("is-info"));
    assert.equal((dryPill.textContent ?? "").trim(), "Slightly dry");

    const offlineRow = requireHtmlEl(root, '[data-jar-id="jar_offline"]');
    assert.equal(offlineRow.classList.contains("is-burp-needed"), false);
    const offlinePill = requireHtmlEl(root, '[data-jar-status-pill="jar_offline"]');
    assert.ok(offlinePill.classList.contains("is-muted"));
    assert.equal((offlinePill.textContent ?? "").trim(), "Unavailable");
    const offlineRhBtn = requireButton(root, '[data-jar-rh="jar_offline"]');
    assert.ok(offlineRhBtn.classList.contains("is-muted"));
    assert.equal((offlineRhBtn.textContent ?? "").trim(), "—");

    // Opening burp picker selects healthy jars and skips the unavailable jar
    requireButton(root, '[data-log-burp="true"]').click();
    await settle(card);
    assert.equal(
      requireButton(root, '[data-burp-pick="jar_elev"]').getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      requireButton(root, '[data-burp-pick="jar_dry"]').getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      requireButton(root, '[data-burp-pick="jar_offline"]').getAttribute("aria-pressed"),
      "false",
    );
  });

  test("suppresses top burp banner when suppress_redundant_alerts is true while preserving jar-row indicators", async () => {
    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Drying Tent", suppress_redundant_alerts: true, language: "en" },
      hass: createMockHass({ payload: makePayload() }).hass,
    });
    const root = getShadowRoot(card);
    assert.equal(root.querySelector('[data-burp-banner="true"]'), null);
    assert.ok(requireHtmlEl(root, ".kc-live-region").classList.contains("is-empty"));
    assert.ok(root.querySelector('.cur-jar.is-burp-needed[data-jar-id="jar1"]'));
    assert.equal(textOf(root, '[data-log-burp="true"]'), "Log burp (1)");
  });

  test("reflects custom target_rh_band in curing tooltip and omits details ARIA on disabled jar buttons", async () => {
    const payload = makePayload({
      phase: "curing",
      phase_day: 6,
      drying: null,
      containers: [
        makeContainer({
          container_id: "jar_custom",
          name: "Custom Jar",
          target_rh_band: [56, 60],
          humidity_pct: 59.0,
          temperature_c: null,
          has_temp_sensor: true,
          burp_needed: false,
          rh_status: "in_band",
          entities: { humidity: null, burp_needed: null, temperature: null },
        }),
      ],
      burp_needed_count: 0,
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en", show_header: true },
      hass: createMockHass({ payload }).hass,
    });
    const root = getShadowRoot(card);

    const tip = requireEl(root, "kc-tooltip", KrautControlTooltip);
    assert.ok((tip.text ?? "").includes("56–60% RH"));

    const rhBtn = requireButton(root, '[data-jar-rh="jar_custom"]');
    assert.equal(rhBtn.disabled, true);
    assert.equal(rhBtn.getAttribute("title"), null);
    assert.equal(rhBtn.getAttribute("aria-label"), "Custom Jar humidity 59.0% (Optimal)");

    const tempBtn = requireButton(root, '[data-jar-temp="jar_custom"]');
    assert.equal(tempBtn.disabled, true);
    assert.equal(tempBtn.getAttribute("aria-label"), "Custom Jar: Temperature sensor unavailable");

    // Non-clickable gauge renders as <div> (not <button>) when humidity entity is absent
    const gauge = requireHtmlEl(root, '[data-jar-id="jar_custom"] .cur-gauge');
    assert.notEqual(gauge.tagName, "BUTTON");
  });
});

describe("curing-card burp picker, service calls, reconciliation, and error dismissal", () => {
  test("manages burp picker ARIA & focus, logs add_journal_entry with toast, and reconciles optimistic timestamps", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date(BASE_NOW_ISO));

    const notifications = captureWindowNotifications();
    const mock = createMockHass<CuringOverviewPayload>({
      payload: makePayload({ server_now_utc: BASE_NOW_ISO }),
      states: {
        "binary_sensor.drying_tent_drying_equilibrium_reached": { state: "off" },
        "sensor.jar_1_jar_humidity": { state: "65.2" },
      },
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Drying Tent 60/60", show_header: true, language: "en" },
      hass: mock.hass,
    });
    const root = getShadowRoot(card);

    const logBtn = requireButton(root, '[data-log-burp="true"]');
    assert.equal((logBtn.textContent ?? "").trim(), "Log burp (1)");
    assert.equal(logBtn.getAttribute("aria-expanded"), "false");
    assert.equal(logBtn.getAttribute("aria-controls"), null);

    // Open picker -> ARIA expanded/controls updated and focus moves into picker
    logBtn.click();
    await settle(card);
    const panel = requireHtmlEl(root, '[data-burp-panel="true"]');
    assert.equal(panel.getAttribute("role"), "region");
    assert.equal(panel.getAttribute("aria-labelledby"), "cur-burp-panel-title");
    assert.equal(logBtn.getAttribute("aria-expanded"), "true");
    assert.equal(logBtn.getAttribute("aria-controls"), "cur-burp-panel");
    assert.equal(root.activeElement, requireButton(root, '[data-burp-pick="jar1"]'));

    // Second click on toggle closes picker
    logBtn.click();
    await settle(card);
    assert.equal(root.querySelector('[data-burp-panel="true"]'), null);
    assert.equal(logBtn.getAttribute("aria-expanded"), "false");

    // Reopen and close via Cancel -> focus returns to trigger button
    logBtn.click();
    await settle(card);
    assert.equal(textOf(root, '[data-burp-preview="true"]'), "Burped Jar 1 — Top Colas (65.2% RH)");
    requireButton(root, '[data-burp-cancel="true"]').click();
    await settle(card);
    assert.equal(root.querySelector('[data-burp-panel="true"]'), null);
    assert.equal(root.activeElement, logBtn);

    // Reopen and close via document-level Escape -> focus returns to trigger button
    logBtn.click();
    await settle(card);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    assert.equal(root.querySelector('[data-burp-panel="true"]'), null);
    assert.equal(root.activeElement, logBtn);

    // Reopen, toggle selections, verify 0-selection disables confirm, then confirm jar1 only
    logBtn.click();
    await settle(card);
    const pickJar1 = requireButton(root, '[data-burp-pick="jar1"]');
    const pickJar2 = requireButton(root, '[data-burp-pick="jar2"]');
    const confirmBtn = requireButton(root, '[data-burp-confirm="true"]');

    pickJar2.click();
    await settle(card);
    assert.equal(pickJar2.getAttribute("aria-pressed"), "true");
    assert.equal(
      textOf(root, '[data-burp-preview="true"]'),
      "Burped curing containers (Jar 1 — Top Colas: 65.2% RH, Jar 2 — Mid Buds: 60.4% RH)",
    );

    pickJar2.click();
    await settle(card);
    assert.equal(pickJar2.getAttribute("aria-pressed"), "false");

    // Unselecting all containers hides preview and disables confirm button
    pickJar1.click();
    await settle(card);
    assert.equal(confirmBtn.disabled, true);
    assert.equal(root.querySelector('[data-burp-preview="true"]'), null);

    pickJar1.click();
    await settle(card);
    assert.equal(confirmBtn.disabled, false);

    confirmBtn.click();
    await settle(card);

    assert.equal(mock.serviceCalls.length, 1);
    assert.deepEqual(mock.serviceCalls[0], {
      domain: "kraut_control",
      service: "add_journal_entry",
      target: { entity_id: "sensor.drying_tent_status" },
      serviceData: {
        content: "Burped Jar 1 — Top Colas (65.2% RH)",
        tags: ["note"],
        curing_container_ids: ["jar1"],
      },
    });
    assert.deepEqual(notifications, [CURING_CARD_I18N.en.log_burp_toast]);
    assert.equal(root.querySelector('[data-burp-panel="true"]'), null);
    assert.equal(root.activeElement, logBtn);
    assert.equal(textOf(root, '[data-last-logged-hint="true"]'), "Logged just now");
    assert.equal(textOf(root, '[data-jar-last-burped="jar1"]'), "Last burped just now");

    // Older server last_burped_at (3 h earlier) preserves the newer optimistic local timestamp
    card.hass = createMockHass({
      payload: makePayload({
        server_now_utc: BASE_NOW_ISO,
        containers: [makeContainer({ last_burped_at: isoMinutesBefore(180) })],
      }),
      states: {
        ...mock.hass.states,
        "sensor.jar_1_jar_humidity": { state: "64.8" },
      },
    }).hass;
    await settle(card);
    assert.equal(textOf(root, '[data-jar-last-burped="jar1"]'), "Last burped just now");

    // Server confirmation at BASE_NOW_ISO reconciles optimistic entry so a later delete clears it
    card.hass = createMockHass({
      payload: makePayload({
        server_now_utc: BASE_NOW_ISO,
        containers: [makeContainer({ last_burped_at: BASE_NOW_ISO })],
      }),
      states: {
        ...mock.hass.states,
        "sensor.jar_1_jar_humidity": { state: "64.5" },
      },
    }).hass;
    await settle(card);
    assert.equal(textOf(root, '[data-jar-last-burped="jar1"]'), "Last burped just now");

    card.hass = createMockHass({
      payload: makePayload({
        server_now_utc: BASE_NOW_ISO,
        containers: [makeContainer({ last_burped_at: null })],
      }),
      states: {
        ...mock.hass.states,
        "sensor.jar_1_jar_humidity": { state: "64.1" },
      },
    }).hass;
    await settle(card);
    assert.equal(root.querySelector('[data-jar-last-burped="jar1"]'), null);

    // Display-only setConfig hides header; switching growbox target clears optimistic hint
    card.setConfig({ growbox: "Drying Tent 60/60", show_header: false, language: "en" });
    await settle(card);
    assert.equal(root.querySelector(".kc-card-header"), null);
    assert.ok(root.querySelector('[data-last-logged-hint="true"]'));

    card.setConfig({ growbox: "Other Drying Tent", show_header: false, language: "en" });
    await settle(card);
    assert.equal(root.querySelector('[data-last-logged-hint="true"]'), null);
  });

  test("reconciles open burp picker when jars are removed or status_entity_id becomes null", async () => {
    const twoJarPayload = makePayload({
      language: "de",
      phase: "curing",
      phase_day: 5,
      drying: null,
      containers: [
        makeContainer({
          container_id: "jar1",
          name: "Glas 1",
          burp_needed: true,
          rh_status: "burp_needed",
          humidity_pct: 66.0,
          last_burped_at: isoMinutesBefore(120),
        }),
        makeContainer({
          container_id: "jar2",
          name: "Glas 2",
          burp_needed: true,
          rh_status: "burp_needed",
          humidity_pct: 65.0,
        }),
      ],
      burp_needed_count: 2,
    });

    const { hass, pushEvent } = createMockHass<CuringOverviewPayload>({
      language: "de",
      subscribe: true,
      payload: twoJarPayload,
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "de" },
      hass,
    });
    const root = getShadowRoot(card);

    assert.equal(
      textOf(root, '[data-burp-banner="true"] .cur-burp-banner-text'),
      "Lüften nötig (2): Glas 1, Glas 2",
    );
    assert.equal(textOf(root, ".cur-day-ref"), "Woche 1");

    // Open picker with 2 jars selected
    requireButton(root, '[data-log-burp="true"]').click();
    await settle(card);
    assert.equal(root.querySelectorAll("[data-burp-pick]").length, 2);

    // Drop jar2 while picker is open -> selection reconciles to jar1 and preview updates
    const oneJarPayload: CuringOverviewPayload = {
      ...twoJarPayload,
      containers: [twoJarPayload.containers[0]],
      burp_needed_count: 1,
    };
    pushEvent(oneJarPayload);
    await settle(card);
    assert.ok(root.querySelector('[data-burp-panel="true"]'));
    assert.equal(root.querySelector('[data-burp-pick="jar2"]'), null);
    assert.equal(
      requireButton(root, '[data-burp-pick="jar1"]').getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(textOf(root, '[data-burp-preview="true"]'), "Glas 1 gelüftet (66,0\u00a0% rF)");

    // status_entity_id: null closes the open burp picker cleanly
    pushEvent({ ...oneJarPayload, status_entity_id: null });
    await settle(card);
    assert.equal(root.querySelector('[data-burp-panel="true"]'), null);

    // Reopen and push 0 containers -> closes picker
    pushEvent(oneJarPayload);
    await settle(card);
    requireButton(root, '[data-log-burp="true"]').click();
    await settle(card);
    assert.ok(root.querySelector('[data-burp-panel="true"]'));

    pushEvent({ ...oneJarPayload, containers: [], burp_needed_count: 0 });
    await settle(card);
    assert.equal(root.querySelector('[data-burp-panel="true"]'), null);
  });

  test("shows too_dry picker warning, applies server clock offset to relative burp age, and refreshes when unsubscribed", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    // Local clock is 20:00Z while server_now_utc is 10 min ahead (20:10Z)
    vi.setSystemTime(new Date("2026-12-18T20:00:00Z"));

    const payload = makePayload({
      server_now_utc: "2026-12-18T20:10:00+00:00",
      containers: [
        makeContainer({
          container_id: "jar_dry",
          name: "Dry Jar",
          humidity_pct: 51.2,
          rh_status: "too_dry",
          burp_needed: false,
          // 5 min before server_now_utc (and 5 min ahead of local clock)
          last_burped_at: "2026-12-18T20:05:00+00:00",
        }),
      ],
      burp_needed_count: 0,
    });

    const mock = createMockHass<CuringOverviewPayload>({
      payload,
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: mock.hass,
    });
    const root = getShadowRoot(card);

    // Server clock offset computes "5 min ago" instead of "just now"
    assert.equal(textOf(root, '[data-jar-last-burped="jar_dry"]'), "Last burped 5 min ago");

    const overviewCallsBeforeBurp = mock.wsCalls.filter(
      (msg) => msg.type === "kraut_control/curing_overview",
    ).length;

    // Single-jar too_dry setup displays the low-humidity warning inside the burp picker
    requireButton(root, '[data-log-burp="true"]').click();
    await settle(card);
    const dryWarn = requireHtmlEl(root, '[data-burp-too-dry-warn="true"]');
    assert.equal(dryWarn.getAttribute("role"), "status");
    assert.equal(textOf(dryWarn, ".kc-alert-body"), CURING_CARD_I18N.en.log_burp_too_dry_warn);

    // Deselecting jar_dry clears the warning and disables confirm; re-selecting restores both
    const pickDry = requireButton(root, '[data-burp-pick="jar_dry"]');
    pickDry.click();
    await settle(card);
    assert.equal(root.querySelector('[data-burp-too-dry-warn="true"]'), null);
    assert.equal(requireButton(root, '[data-burp-confirm="true"]').disabled, true);

    pickDry.click();
    await settle(card);
    assert.ok(root.querySelector('[data-burp-too-dry-warn="true"]'));

    // Confirming burp calls add_journal_entry, refreshes unsubscribed card, and updates optimistic age
    requireButton(root, '[data-burp-confirm="true"]').click();
    await settle(card);

    assert.equal(mock.serviceCalls.length, 1);
    assert.deepEqual(mock.serviceCalls[0].serviceData, {
      content: "Burped Dry Jar (51.2% RH)",
      tags: ["note"],
      curing_container_ids: ["jar_dry"],
    });
    const overviewCallsAfterBurp = mock.wsCalls.filter(
      (msg) => msg.type === "kraut_control/curing_overview",
    ).length;
    assert.equal(overviewCallsAfterBurp, overviewCallsBeforeBurp + 1);
    assert.equal(textOf(root, '[data-jar-last-burped="jar_dry"]'), "Last burped just now");
  });

  test("handles callWS fallback burp error, dismisses alert with focus return, and avoids polling on subscribed state updates", async () => {
    const payload = makePayload({
      language: "de",
      phase: "curing",
      phase_day: 16,
      drying: null,
      containers: [
        makeContainer({
          burp_needed: false,
          rh_status: "in_band",
          humidity_pct: 60.0,
          last_burped_at: isoMinutesBefore(120),
        }),
      ],
      burp_needed_count: 0,
    });

    const mock = createMockHass<CuringOverviewPayload>({
      language: "de",
      subscribe: true,
      payload,
      // Omit callService so callHaService falls back to hass.callWS({ type: "call_service" })
      callService: null,
      callWS: (msg) => {
        if (msg.type === "call_service") {
          throw new Error("journal_write_failed");
        }
        return payload;
      },
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "de" },
      hass: mock.hass,
    });
    const root = getShadowRoot(card);

    // Subscribed hass state update does not trigger redundant polling callWS
    card.hass = {
      ...mock.hass,
      states: { "sensor.jar_1_jar_humidity": { state: "60.2" } },
    };
    await settle(card);
    assert.equal(
      mock.wsCalls.filter((msg) => msg.type === "kraut_control/curing_overview").length,
      0,
    );

    const logBtn = requireButton(root, '[data-log-burp="true"]');
    logBtn.click();
    await settle(card);
    requireButton(root, '[data-burp-confirm="true"]').click();
    await settle(card);

    const alertEl = requireHtmlEl(root, '[role="alert"]');
    assert.ok((alertEl.textContent ?? "").includes(CURING_CARD_I18N.de.log_burp_error));
    assert.ok((alertEl.textContent ?? "").includes("journal_write_failed"));

    requireButton(root, '[data-dismiss-action-error="true"]').click();
    await settle(card);
    assert.equal(root.querySelector('[role="alert"]'), null);
    assert.equal(root.activeElement, logBtn);
  });
});

describe("curing-card timers, language sync, and in-flight lifecycle guards", () => {
  test("updates relative burp age on the 60s interval timer and immediately on visibilitychange", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date(BASE_NOW_ISO));

    const payload = makePayload({
      server_now_utc: BASE_NOW_ISO,
      containers: [
        makeContainer({
          container_id: "jar1",
          last_burped_at: isoMinutesBefore(10),
        }),
      ],
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", language: "en" },
      hass: createMockHass({ subscribe: true, payload }).hass,
    });
    const root = getShadowRoot(card);
    assert.equal(textOf(root, '[data-jar-last-burped="jar1"]'), "Last burped 10 min ago");

    // 60s interval timer advances relative burp age automatically
    vi.advanceTimersByTime(60_000);
    await settle(card);
    assert.equal(textOf(root, '[data-jar-last-burped="jar1"]'), "Last burped 11 min ago");

    // Returning to a visible tab after a longer gap refreshes relative age immediately
    vi.setSystemTime(new Date("2026-12-18T20:15:00Z"));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(card);
    assert.equal(textOf(root, '[data-jar-last-burped="jar1"]'), "Last burped 25 min ago");
  });

  test("re-subscribes without duplicate callWS on language switch and preserves open picker on display-only setConfig", async () => {
    const payload = makePayload({
      containers: [makeContainer({ last_burped_at: isoMinutesBefore(2) })],
    });
    const mock = createMockHass<CuringOverviewPayload>({
      language: "en",
      locale: undefined,
      subscribe: true,
      payload,
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Dry Box", show_header: true },
      hass: mock.hass,
    });
    const root = getShadowRoot(card);

    // Language switch re-subscribes with new language without firing parallel one-shot callWS
    card.hass = { ...mock.hass, language: "de" };
    await settle(card);
    assert.equal(mock.subMessages.length, 2);
    assert.equal(mock.subMessages[1].language, "de");
    assert.equal(mock.wsCalls.length, 0);

    // Display-only setConfig preserves open burp picker and avoids extra WS calls
    requireButton(root, '[data-log-burp="true"]').click();
    await settle(card);
    assert.ok(root.querySelector('[data-burp-panel="true"]'));

    card.setConfig({ growbox: "Dry Box", show_header: false });
    await settle(card);
    assert.equal(root.querySelector(".kc-card-header"), null);
    assert.ok(root.querySelector('[data-burp-panel="true"]'));
    assert.equal(mock.wsCalls.length, 0);
  });

  test("ignores stale in-flight burp completion on target switch and suppresses state, toast, and errors when detached", async () => {
    const notifications = captureWindowNotifications();
    const payload = makePayload({
      containers: [
        makeContainer({
          container_id: "jar_calm",
          name: "Calm Jar",
          burp_needed: false,
          rh_status: "in_band",
          humidity_pct: 60.0,
          last_burped_at: null,
        }),
      ],
      burp_needed_count: 0,
    });

    let currentCall = createDeferred<void>();
    const mock = createMockHass<CuringOverviewPayload>({
      payload,
      callService: () => currentCall.promise,
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Calm Tent", language: "en" },
      hass: mock.hass,
    });
    const root = getShadowRoot(card);

    // 1) Switching growbox while add_journal_entry is in flight ignores stale completion
    requireButton(root, '[data-log-burp="true"]').click();
    await settle(card);
    const confirmBtn = requireButton(root, '[data-burp-confirm="true"]');
    confirmBtn.click();
    await settle(card);

    // Verify busy ARIA state while service call is in flight
    assert.equal(requireHtmlEl(root, '[data-burp-panel="true"]').getAttribute("aria-busy"), "true");
    assert.equal(confirmBtn.getAttribute("aria-busy"), "true");
    assert.equal(confirmBtn.disabled, true);
    assert.equal(requireButton(root, '[data-log-burp="true"]').disabled, true);

    card.setConfig({ growbox: "Other Tent", language: "en" });
    await settle(card);
    currentCall.resolve();
    await settle(card);
    assert.equal(notifications.length, 0);
    assert.equal(root.querySelector('[data-last-logged-hint="true"]'), null);
    assert.equal(root.querySelector('[data-jar-last-burped="jar_calm"]'), null);

    // 2) Detaching mid-confirm (resolve) suppresses optimistic state, toast, and fallback WS refresh
    currentCall = createDeferred<void>();
    const wsBeforeDetach = mock.wsCalls.length;
    requireButton(root, '[data-log-burp="true"]').click();
    await settle(card);
    requireButton(root, '[data-burp-confirm="true"]').click();
    await settle(card);
    card.remove();
    currentCall.resolve();
    await settle(card);
    assert.equal(notifications.length, 0);
    assert.equal(mock.wsCalls.length, wsBeforeDetach);
    assert.equal(root.querySelector('[data-last-logged-hint="true"]'), null);
    assert.equal(root.querySelector('[data-jar-last-burped="jar_calm"]'), null);

    // 3) Reconnecting resets busy state; detaching mid-confirm (reject) suppresses _actionError
    currentCall = createDeferred<void>();
    document.body.appendChild(card);
    await settle(card);
    const reconnectedConfirm = requireButton(root, '[data-burp-confirm="true"]');
    assert.equal(reconnectedConfirm.disabled, false);
    reconnectedConfirm.click();
    await settle(card);
    card.remove();
    currentCall.reject(new Error("detached burp error"));
    await settle(card);
    assert.equal(root.querySelector(".cur-action-error"), null);
  });

  test("renders calibration offset badge, raw->corrected tooltip, and overdue reminder only on calibrated jars", async () => {
    const payload = makePayload({
      drying: null,
      phase: "curing",
      phase_day: 8,
      containers: [
        makeContainer({
          container_id: "jar_cal",
          name: "Calibrated Jar",
          humidity_pct: 60.5,
          rh_raw_pct: 63.0,
          rh_calibration_offset: -2.5,
          temperature_c: 19.8,
          temp_raw_c: 19.4,
          temp_calibration_offset: 0.4,
          calibration_due: true,
          burp_needed: false,
          rh_status: "in_band",
        }),
        makeContainer({
          container_id: "jar_plain",
          name: "Plain Jar",
          humidity_pct: 60.0,
          burp_needed: false,
          rh_status: "in_band",
        }),
      ],
      burp_needed_count: 0,
    });

    const card = await mountCard(KrautControlCuringCard, {
      config: { growbox: "Curing Tent", language: "en" },
      hass: createMockHass({ payload }).hass,
    });
    const root = getShadowRoot(card);

    const calRow = requireHtmlEl(root, '[data-jar-cal="jar_cal"]');
    assert.equal(textOf(calRow, '[data-jar-cal-offset="jar_cal"]'), "Cal −2.5% · +0.4 °C");
    const tip = requireEl(calRow, "kc-tooltip", KrautControlTooltip);
    assert.ok((tip.text ?? "").includes("Raw 63.0% → 60.5% (−2.5%)"));
    assert.ok((tip.text ?? "").includes("Raw 19.4 °C → 19.8 °C (+0.4 °C)"));
    assert.equal(textOf(calRow, '[data-jar-cal-due="jar_cal"]'), "Recalibration due");

    // Uncalibrated jar renders no calibration row at all
    assert.equal(root.querySelector('[data-jar-cal="jar_plain"]'), null);
  });

  test("makes Recalibration due badge clickable for admins with settings_path and static for non-admins", async () => {
    const payload = makePayload({
      entry_id: "entry_cure_1",
      containers: [
        makeContainer({
          container_id: "jar_due",
          name: "Due Jar",
          humidity_pct: 60.0,
          calibration_due: true,
          rh_status: "in_band",
        }),
      ],
    });
    const navEvents: string[] = [];
    const onLoc = () => navEvents.push(window.location.pathname);
    window.addEventListener("location-changed", onLoc);
    try {
      const adminCard = await mountCard(KrautControlCuringCard, {
        config: {
          growbox: "Curing Tent",
          settings_path: "/kraut-control/settings",
          language: "en",
        },
        hass: createMockHass({ payload, user: { is_admin: true } }).hass,
      });
      const adminRoot = getShadowRoot(adminCard);
      const dueBtn = requireButton(adminRoot, 'button[data-jar-cal-due="jar_due"]');
      assert.equal(dueBtn.getAttribute("data-action"), "open-calibration-settings");
      dueBtn.click();
      assert.equal(navEvents.at(-1), "/kraut-control/settings");
      const rawHandoff = window.sessionStorage.getItem("kraut_control_settings_handoff_v1");
      assert.ok(rawHandoff);
      const parsed = JSON.parse(rawHandoff) as { scopeId?: string; groupKey?: string };
      assert.equal(parsed.scopeId, "entry_cure_1");
      assert.equal(parsed.groupKey, "sensors_placement");

      // Non-admin renders static span + tooltip instead of button
      const userCard = await mountCard(KrautControlCuringCard, {
        config: {
          growbox: "Curing Tent",
          settings_path: "/kraut-control/settings",
          language: "en",
        },
        hass: createMockHass({ payload, user: { is_admin: false } }).hass,
      });
      const userRoot = getShadowRoot(userCard);
      const dueSpan = requireHtmlEl(userRoot, '[data-jar-cal-due="jar_due"]');
      assert.notEqual(dueSpan.tagName, "BUTTON");
      assert.ok(userRoot.querySelector(".cur-cal-due-wrap kc-tooltip"));
    } finally {
      window.removeEventListener("location-changed", onLoc);
    }
  });
});
