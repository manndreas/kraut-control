import assert from "node:assert/strict";
import { describe, test } from "vitest";

import {
  buildBurpJournalNote,
  computeCuringWeek,
  computeJarGauge,
  computeSharedJarScale,
  defaultBurpSelectionIds,
  EQUILIBRIUM_RESET_RH_MARGIN_PCT,
  equilibriumIcon,
  equilibriumTone,
  formatCompactNum,
  formatDecimal,
  formatPercent,
  formatRelativeBurpAge,
  formatTemp,
  hasRelativeBurpTimestamp,
  type JarGaugeScale,
  jarStatusIcon,
  jarStatusLabelKey,
  jarStatusTone,
} from "../src/cards/curing/helpers.ts";
import { CURING_CARD_I18N } from "../src/generated/i18n/curing_card.ts";
import type {
  CuringContainerPayload,
  CuringEquilibriumState,
  CuringJarRhStatus,
  NumberBand,
} from "../src/types.ts";
import { makeCuringContainer } from "./fixtures/payloads.ts";

describe("curing helpers gauge scale and bullet geometry", () => {
  test("computeSharedJarScale handles empty lists, inverted/corrupt bands, non-finite inputs, and extremes without -0", () => {
    assert.deepEqual(computeSharedJarScale([]), { scaleMin: 45, scaleMax: 75 });

    // Inverted band swaps cleanly and matches backend normalization; unavailable jars never stretch the scale
    const containers: CuringContainerPayload[] = [
      makeCuringContainer({
        container_id: "inv",
        target_rh_band: [62, 58],
        burp_alert_rh_pct: 64,
        humidity_pct: 60,
        rh_status: "in_band",
      }),
      makeCuringContainer({
        container_id: "offline_stale",
        target_rh_band: [Number.NaN, 50],
        burp_alert_rh_pct: Number.POSITIVE_INFINITY,
        humidity_pct: 99,
        rh_status: "unavailable",
      }),
      makeCuringContainer({
        container_id: "bad_strings",
        target_rh_band: ["" as unknown as number, 62] as unknown as NumberBand,
        burp_alert_rh_pct: "" as unknown as number,
        humidity_pct: "" as unknown as number,
        rh_status: "in_band",
      }),
    ];
    const snapshot = structuredClone(containers);
    const shared = computeSharedJarScale(containers);
    assert.deepEqual(shared, { scaleMin: 45, scaleMax: 75 });
    assert.deepEqual(containers, snapshot);

    // Extreme low/high bands, -0, and ±Number.MAX_VALUE clamp cleanly to [0, 100] with +0
    const extremes = computeSharedJarScale([
      makeCuringContainer({
        container_id: "low",
        target_rh_band: [-0, 12],
        burp_alert_rh_pct: -5,
        humidity_pct: -0,
        rh_status: "too_dry",
      }),
      makeCuringContainer({
        container_id: "high",
        target_rh_band: [96, 120],
        burp_alert_rh_pct: 108,
        humidity_pct: Number.MAX_VALUE,
        rh_status: "burp_needed",
      }),
    ]);
    assert.equal(extremes.scaleMin, 0);
    assert.equal(extremes.scaleMax, 100);
    assert.equal(Object.is(extremes.scaleMin, 0), true);

    const negExtreme = computeSharedJarScale([
      makeCuringContainer({
        container_id: "neg",
        humidity_pct: -Number.MAX_VALUE,
        rh_status: "too_dry",
      }),
    ]);
    assert.equal(negExtreme.scaleMin, 0);
    assert.equal(Object.is(negExtreme.scaleMin, 0), true);
    assert.equal(negExtreme.scaleMax, 75);
  });

  test("computeJarGauge sanitizes inverted/corrupt bands, sharedScale edge cases, and clipping invariants", () => {
    // Inverted target band swaps to [58, 62]; -0 burp threshold clamps to +0
    const inv = computeJarGauge(60, [62, 58], -0, "burp_needed");
    assert.equal(inv.targetLow, 58);
    assert.equal(inv.targetHigh, 62);
    assert.equal(inv.burpThreshold, 0);
    assert.equal(Object.is(inv.burpThreshold, 0), true);
    assert.equal(inv.widthPct, 0);
    assert.equal(inv.burpPct, 0);

    // Half-corrupt bands fall back as a pair to [58, 62]
    for (const badBand of [
      null,
      undefined,
      [Number.NaN, 50] as NumberBand,
      [70, Number.NEGATIVE_INFINITY] as NumberBand,
      [] as unknown as NumberBand,
      "58-62" as unknown as NumberBand,
    ]) {
      const g = computeJarGauge(60, badBand, Number.POSITIVE_INFINITY, "in_band");
      assert.equal(g.targetLow, 58);
      assert.equal(g.targetHigh, 62);
      assert.equal(g.burpThreshold, 64);
    }

    // Status "unavailable" hides needle and never expands scale even when a stale reading lingers
    const offline = computeJarGauge(98, [58, 62], 64, "unavailable");
    assert.equal(offline.needlePct, null);
    assert.equal(offline.scaleMin, 45);
    assert.equal(offline.scaleMax, 75);

    // Non-finite or string-coerced humidity hides needle without Number("") === 0 leak
    for (const badHum of [
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "" as unknown as number,
    ]) {
      const g = computeJarGauge(badHum, [58, 62], 64, "in_band");
      assert.equal(g.needlePct, null);
    }

    // Malformed sharedScale: non-finite falls back to auto scale, inverted swaps, out-of-range clamps, never mutates input
    const badScaleMin: JarGaugeScale = { scaleMin: Number.NaN, scaleMax: 80 };
    const fromNanMin = computeJarGauge(60, [58, 62], 64, "in_band", badScaleMin);
    assert.equal(fromNanMin.scaleMin, 45);
    assert.equal(fromNanMin.scaleMax, 75);

    const badScaleMax: JarGaugeScale = { scaleMin: 40, scaleMax: Number.POSITIVE_INFINITY };
    const fromInfMax = computeJarGauge(60, [58, 62], 64, "in_band", badScaleMax);
    assert.equal(fromInfMax.scaleMin, 45);
    assert.equal(fromInfMax.scaleMax, 75);

    const invertedScale: JarGaugeScale = { scaleMin: 80, scaleMax: 40 };
    const fromInverted = computeJarGauge(60, [58, 62], 64, "in_band", invertedScale);
    assert.equal(fromInverted.scaleMin, 40);
    assert.equal(fromInverted.scaleMax, 80);
    assert.deepEqual(invertedScale, { scaleMin: 80, scaleMax: 40 });

    const outOfRangeScale: JarGaugeScale = { scaleMin: -25, scaleMax: 140 };
    const fromClamped = computeJarGauge(null, [58, 62], 64, "unavailable", outOfRangeScale);
    assert.equal(fromClamped.scaleMin, 0);
    assert.equal(fromClamped.scaleMax, 100);
    assert.equal(fromClamped.tooDryPct, 55);
    assert.equal(fromClamped.lowPct, 58);
    assert.equal(fromClamped.highPct, 62);
    assert.equal(fromClamped.burpPct, 64);

    // Zero-width sharedScale with no live reading stays finite and clamped without NaN
    const zeroSpan = computeJarGauge(null, [58, 62], 64, "unavailable", {
      scaleMin: 60,
      scaleMax: 60,
    });
    assert.equal(zeroSpan.scaleMin, 60);
    assert.equal(zeroSpan.scaleMax, 60);
    assert.equal(zeroSpan.tooDryPct, 0);
    assert.equal(zeroSpan.lowPct, 0);
    assert.equal(zeroSpan.highPct, 100);
    assert.equal(zeroSpan.burpPct, 100);
    assert.equal(zeroSpan.widthPct, 100);

    // Zero-span scale with a fractional band value exercises the middle pctOf branch cleanly
    const zeroSpanMid = computeJarGauge(null, [60, 60.5], 61, "unavailable", {
      scaleMin: 60,
      scaleMax: 60,
    });
    assert.equal(zeroSpanMid.highPct, 50);
    assert.equal(zeroSpanMid.burpPct, 100);

    // -0 scaleMin and -0 humidity produce +0 everywhere
    const negZeroGauge = computeJarGauge(-0, [58, 62], 64, "too_dry", {
      scaleMin: -0,
      scaleMax: 75,
    });
    assert.equal(Object.is(negZeroGauge.scaleMin, 0), true);
    assert.equal(Object.is(negZeroGauge.needlePct, 0), true);

    // Extreme finite humidity clamps needle to exact 0 / 100 without overflow
    const highNeedle = computeJarGauge(Number.MAX_VALUE, [58, 62], 64, "burp_needed");
    assert.equal(highNeedle.scaleMax, 100);
    assert.equal(highNeedle.needlePct, 100);

    const lowNeedle = computeJarGauge(-Number.MAX_VALUE, [58, 62], 64, "too_dry");
    assert.equal(lowNeedle.scaleMin, 0);
    assert.equal(lowNeedle.needlePct, 0);

    // Narrow band with burp === targetHigh applies minimum 2% width without overlapping burp tick
    const clippedAtHigh = computeJarGauge(60, [59.8, 60], 60, "burp_needed", {
      scaleMin: 0,
      scaleMax: 100,
    });
    assert.ok(clippedAtHigh.widthPct > 0);
    assert.ok(clippedAtHigh.lowPct + clippedAtHigh.widthPct <= clippedAtHigh.burpPct + 1e-9);

    // Collapsed equal band [60, 60] produces zero band width
    const collapsedBand = computeJarGauge(60, [60, 60], 64, "in_band");
    assert.equal(collapsedBand.widthPct, 0);
  });

  test("exports backend-matching drying equilibrium reset margin constant", () => {
    assert.equal(EQUILIBRIUM_RESET_RH_MARGIN_PCT, 2);
  });
});

describe("curing helpers timestamp detection and relative age formatting", () => {
  test("hasRelativeBurpTimestamp guards against prototype keys, blank strings, and invalid values", () => {
    const validIso = "2026-12-18T19:50:00Z";

    assert.equal(hasRelativeBurpTimestamp([], {}, null), false);
    assert.equal(hasRelativeBurpTimestamp([], {}, undefined), false);
    assert.equal(hasRelativeBurpTimestamp([], {}, ""), false);
    assert.equal(hasRelativeBurpTimestamp([], {}, "   "), false);
    assert.equal(hasRelativeBurpTimestamp([], {}, "not-a-timestamp"), false);
    assert.equal(hasRelativeBurpTimestamp([], {}, 2026 as unknown as string), false);
    assert.equal(hasRelativeBurpTimestamp([], {}, validIso), true);

    // Prototype keys on recentBurpedAt never leak even when inherited properties hold valid ISO strings
    const inherited = Object.create({
      jar1: validIso,
      toString: validIso,
      constructor: validIso,
    }) as Record<string, string>;
    assert.equal(
      hasRelativeBurpTimestamp(
        [
          makeCuringContainer({ container_id: "jar1", last_burped_at: "   " }),
          makeCuringContainer({ container_id: "toString", last_burped_at: null }),
          makeCuringContainer({ container_id: "constructor", last_burped_at: "invalid" }),
          makeCuringContainer({ container_id: "__proto__", last_burped_at: undefined }),
          makeCuringContainer({ container_id: "hasOwnProperty", last_burped_at: null }),
        ],
        inherited,
        null,
      ),
      false,
    );

    // Null-prototype recentBurpedAt works with Object.hasOwn for own keys including "toString"
    const nullProtoMap = Object.create(null) as Record<string, string>;
    Object.defineProperty(nullProtoMap, "toString", { value: validIso, enumerable: true });
    assert.equal(
      hasRelativeBurpTimestamp(
        [makeCuringContainer({ container_id: "toString", last_burped_at: null })],
        nullProtoMap,
        null,
      ),
      true,
    );

    // Server-provided jar.last_burped_at triggers periodic relative-age refreshes
    assert.equal(
      hasRelativeBurpTimestamp(
        [makeCuringContainer({ container_id: "jar_srv", last_burped_at: validIso })],
        {},
        null,
      ),
      true,
    );

    // Unmatched own entries in recentBurpedAt do not trigger refreshes for unrendered containers
    assert.equal(
      hasRelativeBurpTimestamp(
        [makeCuringContainer({ container_id: "jar1", last_burped_at: null })],
        { other_jar: validIso, jar1: "bad-iso" },
        null,
      ),
      false,
    );
  });

  test("formatRelativeBurpAge handles clock skew, DST jumps, boundaries, and non-finite inputs", () => {
    const baseMs = Date.parse("2026-12-18T20:00:00.000Z");

    for (const badIso of [null, undefined, "", "   ", "bad-date", 2026 as unknown as string]) {
      assert.equal(formatRelativeBurpAge(badIso, baseMs, CURING_CARD_I18N.en), null);
    }
    for (const badNow of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.equal(
        formatRelativeBurpAge("2026-12-18T19:50:00.000Z", badNow, CURING_CARD_I18N.en),
        null,
      );
    }

    // Future clock skew clamps to "just now"
    assert.equal(
      formatRelativeBurpAge("2026-12-18T20:05:00.000Z", baseMs, CURING_CARD_I18N.en),
      "just now",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-18T20:05:00.000Z", baseMs, CURING_CARD_I18N.de),
      "gerade eben",
    );

    // Exact bucket boundaries (EN and DE NBSP)
    assert.equal(
      formatRelativeBurpAge("2026-12-18T19:59:00.001Z", baseMs, CURING_CARD_I18N.en),
      "just now",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-18T19:59:00.000Z", baseMs, CURING_CARD_I18N.en),
      "1 min ago",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-18T19:00:00.001Z", baseMs, CURING_CARD_I18N.de),
      "vor 59\u00a0Min.",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-18T19:00:00.000Z", baseMs, CURING_CARD_I18N.de),
      "vor 1\u00a0Std.",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-17T20:00:00.001Z", baseMs, CURING_CARD_I18N.en),
      "23 h ago",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-17T20:00:00.000Z", baseMs, CURING_CARD_I18N.en),
      "1 d ago",
    );
    assert.equal(
      formatRelativeBurpAge("2026-12-17T20:00:00.000Z", baseMs, CURING_CARD_I18N.de),
      "vor 1\u00a0T.",
    );

    // DST spring-forward and fall-back measure exact UTC elapsed hours
    const springNow = Date.parse("2026-03-29T03:30:00+02:00");
    assert.equal(
      formatRelativeBurpAge("2026-03-29T01:30:00+01:00", springNow, CURING_CARD_I18N.de),
      "vor 1\u00a0Std.",
    );
    const fallNow = Date.parse("2026-10-25T02:30:00+01:00");
    assert.equal(
      formatRelativeBurpAge("2026-10-25T02:30:00+02:00", fallNow, CURING_CARD_I18N.en),
      "1 h ago",
    );
  });
});

describe("curing helpers status lookups, week calculation, and formatting", () => {
  test("equilibrium and jar status mappers resolve all canonical states and reject prototype keys safely", () => {
    const eqCases: readonly [CuringEquilibriumState, string, string][] = [
      ["ready", "mdi:check-decagram-outline", "ok"],
      ["holding", "mdi:timer-sand", "info"],
      ["paused_intervention", "mdi:pause-circle-outline", "warn"],
      ["reset_high_rh", "mdi:restart-alert", "warn"],
      ["waiting_rh", "mdi:water-sync", "warn"],
      ["unavailable", "mdi:help-circle-outline", "muted"],
    ];
    for (const [state, icon, tone] of eqCases) {
      assert.equal(equilibriumIcon(state), icon);
      assert.equal(equilibriumTone(state), tone);
    }

    const statusCases: readonly [CuringJarRhStatus, string, string, string][] = [
      ["burp_needed", "mdi:alert-outline", "warn", "status_burp_needed"],
      ["elevated", "mdi:water-alert-outline", "warn", "status_elevated"],
      ["in_band", "mdi:check-circle-outline", "ok", "status_in_band"],
      ["dry", "mdi:arrow-down-circle-outline", "info", "status_dry"],
      ["too_dry", "mdi:water-off-outline", "warn", "status_too_dry"],
      ["unavailable", "mdi:help-circle-outline", "muted", "status_unavailable"],
    ];
    for (const [status, icon, tone, labelKey] of statusCases) {
      assert.equal(jarStatusIcon(status), icon);
      assert.equal(jarStatusTone(status), tone);
      assert.equal(jarStatusLabelKey(status), labelKey);
    }

    const badKeys = [
      "unknown_state",
      "",
      "toString",
      "constructor",
      "__proto__",
      "hasOwnProperty",
      null,
      undefined,
      42,
    ];
    for (const raw of badKeys) {
      const eq = raw as unknown as CuringEquilibriumState;
      assert.equal(equilibriumIcon(eq), "mdi:help-circle-outline");
      assert.equal(equilibriumTone(eq), "muted");

      const st = raw as unknown as CuringJarRhStatus;
      assert.equal(jarStatusIcon(st), "mdi:help-circle-outline");
      assert.equal(jarStatusTone(st), "muted");
      assert.equal(jarStatusLabelKey(st), "status_unavailable");
    }
  });

  test("computeCuringWeek handles boundaries, fractions, large integers, and non-numeric values", () => {
    assert.equal(computeCuringWeek(undefined), 1);
    assert.equal(computeCuringWeek(null), 1);
    assert.equal(computeCuringWeek(Number.NaN), 1);
    assert.equal(computeCuringWeek(Number.POSITIVE_INFINITY), 1);
    assert.equal(computeCuringWeek(Number.NEGATIVE_INFINITY), 1);
    assert.equal(computeCuringWeek(-0), 1);
    assert.equal(computeCuringWeek(0), 1);
    assert.equal(computeCuringWeek(0.99), 1);
    assert.equal(computeCuringWeek(-14), 1);
    assert.equal(computeCuringWeek("" as unknown as number), 1);
    assert.equal(computeCuringWeek(true as unknown as number), 1);

    assert.equal(computeCuringWeek(1), 1);
    assert.equal(computeCuringWeek(7.9), 1);
    assert.equal(computeCuringWeek(8), 2);
    assert.equal(computeCuringWeek(14), 2);
    assert.equal(computeCuringWeek(15), 3);
    assert.equal(
      computeCuringWeek(Number.MAX_SAFE_INTEGER),
      Math.ceil(Number.MAX_SAFE_INTEGER / 7),
    );
  });

  test("numeric formatters preserve locale parity, DE NBSP, typographic minus, and -0 normalization", () => {
    assert.equal(formatDecimal(-0.04, 1, "en"), "0.0");
    assert.equal(formatDecimal(-0.04, 1, "de-AT"), "0,0");
    assert.equal(formatDecimal(-1.2, 1, "de_CH"), "−1,2");
    assert.equal(formatDecimal(Number.POSITIVE_INFINITY, 1, "en"), "—");

    assert.equal(formatPercent(62.5, 1, "en-US"), "62.5%");
    assert.equal(formatPercent(62.5, 1, "de-DE"), "62,5\u00a0%");
    assert.equal(formatPercent(-0.04, 1, "de_AT"), "0,0\u00a0%");
    assert.equal(formatPercent(Number.NEGATIVE_INFINITY, 1, "de"), "—");

    assert.equal(formatCompactNum(24.0, "en"), "24");
    assert.equal(formatCompactNum(14.5, "de-CH"), "14,5");
    assert.equal(formatCompactNum(-0.04, "de"), "0");
    assert.equal(formatCompactNum(-0.6, "de"), "−0,6");
    assert.equal(formatCompactNum(18.5, null), "18.5");
    assert.equal(formatCompactNum(18.5), "18.5");
    assert.equal(formatCompactNum(Number.POSITIVE_INFINITY, "en"), "—");

    assert.equal(formatTemp(19.4, "en"), "19.4 °C");
    assert.equal(formatTemp(19.4, "de-AT"), "19,4 °C");
    assert.equal(formatTemp(19.4, null), "19.4 °C");
    assert.equal(formatTemp(19.4), "19.4 °C");
    assert.equal(formatTemp(-0, "en"), "0.0 °C");
    assert.equal(formatTemp(-0.04, "de"), "0,0 °C");
    assert.equal(formatTemp(-0.06, "en"), "−0.1 °C");
    assert.equal(formatTemp(-2.5, "de"), "−2,5 °C");
    assert.equal(formatTemp(Number.NaN, "en"), "—");
    assert.equal(formatTemp(Number.POSITIVE_INFINITY, "de"), "—");
    assert.equal(formatTemp(Number.NEGATIVE_INFINITY, "en"), "—");
    assert.equal(formatTemp("" as unknown as number, "en"), "—");
  });
});

describe("curing helpers default burp selection and journal note builder", () => {
  test("defaultBurpSelectionIds deduplicates IDs, handles empty/single lists, and never mutates input", () => {
    assert.deepEqual(defaultBurpSelectionIds([]), []);

    const dupDue = [
      makeCuringContainer({ container_id: "jar1", burp_needed: true }),
      makeCuringContainer({ container_id: "jar1", burp_needed: true }),
      makeCuringContainer({ container_id: "jar2", burp_needed: false, rh_status: "in_band" }),
    ];
    const dupDueCopy = structuredClone(dupDue);
    assert.deepEqual(defaultBurpSelectionIds(dupDue), ["jar1"]);
    assert.deepEqual(dupDue, dupDueCopy);

    const dupCandidates = [
      makeCuringContainer({ container_id: "ok1", burp_needed: false, rh_status: "in_band" }),
      makeCuringContainer({ container_id: "ok1", burp_needed: false, rh_status: "elevated" }),
      makeCuringContainer({ container_id: "dry1", burp_needed: false, rh_status: "too_dry" }),
    ];
    assert.deepEqual(defaultBurpSelectionIds(dupCandidates), ["ok1"]);

    const dupOnlyDry = [
      makeCuringContainer({ container_id: "d1", burp_needed: false, rh_status: "too_dry" }),
      makeCuringContainer({ container_id: "d1", burp_needed: false, rh_status: "too_dry" }),
    ];
    assert.deepEqual(defaultBurpSelectionIds(dupOnlyDry), ["d1"]);

    // Falls back to all deduplicated IDs when every container is too_dry or unavailable
    assert.deepEqual(
      defaultBurpSelectionIds([
        makeCuringContainer({ container_id: "d1", burp_needed: false, rh_status: "too_dry" }),
        makeCuringContainer({ container_id: "u1", burp_needed: false, rh_status: "unavailable" }),
        makeCuringContainer({ container_id: "d1", burp_needed: false, rh_status: "too_dry" }),
      ]),
      ["d1", "u1"],
    );
  });

  test("buildBurpJournalNote handles unavailable status, structural ReadonlySet, blank names/suffix, and literal $ tokens", () => {
    // Unavailable rh_status logs em-dash even when a stale humidity_pct value lingers
    const staleOffline = [
      makeCuringContainer({
        container_id: "jar_off",
        name: "Offline Jar",
        humidity_pct: 66.8,
        rh_status: "unavailable",
        burp_needed: false,
      }),
    ];
    assert.equal(
      buildBurpJournalNote(staleOffline, "en", CURING_CARD_I18N.en),
      "Burped Offline Jar (—)",
    );

    // Structural ReadonlySet (non-instanceof Set) works cleanly across realms
    const customSet: ReadonlySet<string> = {
      size: 1,
      has: (id: string) => id === "jar_b",
      forEach: () => {},
      entries: () => [][Symbol.iterator](),
      keys: () => [][Symbol.iterator](),
      values: () => [][Symbol.iterator](),
      [Symbol.iterator]: () => [][Symbol.iterator](),
    };
    const twoJars = [
      makeCuringContainer({ container_id: "jar_a", name: "Jar A", humidity_pct: 61.0 }),
      makeCuringContainer({
        container_id: "jar_b",
        name: "  Jar B  ",
        humidity_pct: -0.04,
        rh_status: "too_dry",
      }),
    ];
    assert.equal(
      buildBurpJournalNote(twoJars, "de-AT", CURING_CARD_I18N.de, customSet),
      "Jar B gelüftet (0,0\u00a0% rF)",
    );

    // Empty or unmatched selection falls back to prefix without trailing parentheses
    assert.equal(
      buildBurpJournalNote(twoJars, "en", CURING_CARD_I18N.en, []),
      "Burped curing containers",
    );
    assert.equal(
      buildBurpJournalNote(twoJars, "en", CURING_CARD_I18N.en, ["missing"]),
      "Burped curing containers",
    );

    // Blank / non-string names fall back to container_id; non-string container_id stays safe
    const blankNameJars = [
      makeCuringContainer({
        container_id: "jar_fallback",
        name: "   ",
        humidity_pct: 63.4,
        rh_status: "elevated",
        burp_needed: false,
      }),
      makeCuringContainer({
        container_id: undefined as unknown as string,
        name: undefined as unknown as string,
        humidity_pct: Number.NaN,
        rh_status: "in_band",
        burp_needed: false,
      }),
    ];
    assert.equal(
      buildBurpJournalNote(blankNameJars, "en", CURING_CARD_I18N.en, ["jar_fallback"]),
      "Burped jar_fallback (63.4% RH)",
    );
    assert.equal(
      buildBurpJournalNote(blankNameJars, null, CURING_CARD_I18N.en),
      "Burped curing containers (jar_fallback: 63.4% RH, : —)",
    );

    // Blank check_rh_label avoids trailing spaces, and repeated {name} + $ tokens stay literal
    const customLabels = {
      log_burp_note_prefix: "Burped jars",
      log_burp_note_single: "Burped {name} [{name}]",
      check_rh_label: "   ",
    } as const;
    assert.equal(
      buildBurpJournalNote(
        [
          makeCuringContainer({
            container_id: "j_special",
            name: "Jar $1 $& $$ $` $' {name}",
            humidity_pct: 64.5,
            rh_status: "burp_needed",
          }),
        ],
        "en",
        customLabels,
      ),
      "Burped Jar $1 $& $$ $` $' {name} [Jar $1 $& $$ $` $' {name}] (64.5%)",
    );
  });
});
