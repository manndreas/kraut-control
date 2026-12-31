import assert from "node:assert/strict";
import { render } from "lit";
import { describe, test, vi } from "vitest";

import { BULLET_GAUGE_STYLES, renderBulletGauge } from "../src/components/bullet_gauge.ts";
import { KC_BULLET_GAUGE_STYLES } from "../src/styles/tokens.ts";

function renderGauge(opts: Parameters<typeof renderBulletGauge>[0]): {
  host: HTMLDivElement;
  root: HTMLElement;
} {
  const host = document.createElement("div");
  render(renderBulletGauge(opts), host);
  const root = host.firstElementChild as HTMLElement;
  assert.ok(root);
  return { host, root };
}

describe("bullet_gauge numerical robustness", () => {
  test("hides needle on null or non-finite values and clamps finite values without negative zero", () => {
    for (const needlePct of [
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const { root } = renderGauge({
        wrapperClass: "g-needle",
        ariaLabel: "Sensor unavailable",
        needlePct,
      });
      assert.equal(root.querySelector(".kc-gauge-needle"), null);
    }

    const cases: readonly [number, string][] = [
      [-0, "left:clamp(6px, 0.00%, calc(100% - 6px))"],
      [-0.001, "left:clamp(6px, 0.00%, calc(100% - 6px))"],
      [-25, "left:clamp(6px, 0.00%, calc(100% - 6px))"],
      [50.126, "left:clamp(6px, 50.13%, calc(100% - 6px))"],
      [140, "left:clamp(6px, 100.00%, calc(100% - 6px))"],
    ];
    for (const [needlePct, expectedStyle] of cases) {
      const { root } = renderGauge({
        wrapperClass: "g-needle",
        ariaLabel: "Reading",
        needlePct,
      });
      const needle = root.querySelector<HTMLElement>(".kc-gauge-needle");
      assert.ok(needle);
      assert.equal(needle.getAttribute("style"), expectedStyle);
      assert.equal(needle.getAttribute("aria-hidden"), "true");
    }
  });

  test("omits invalid, inverted, or off-track target bands and clips straddling bands to [0, 100]", () => {
    const omittedBands = [
      null,
      undefined,
      { leftPct: Number.NaN, widthPct: 20 },
      { leftPct: Number.POSITIVE_INFINITY, widthPct: 20 },
      { leftPct: Number.NEGATIVE_INFINITY, widthPct: 20 },
      { leftPct: 20, widthPct: Number.NaN },
      { leftPct: 20, widthPct: Number.POSITIVE_INFINITY },
      { leftPct: 20, widthPct: Number.NEGATIVE_INFINITY },
      { leftPct: 20, widthPct: 0 },
      { leftPct: 20, widthPct: -0 },
      { leftPct: 20, widthPct: -15 },
      { leftPct: -30, widthPct: 20 },
      { leftPct: 100, widthPct: 10 },
      { leftPct: 115, widthPct: 10 },
      { leftPct: 1e308, widthPct: 1e308 },
      { leftPct: -1e308, widthPct: 1e308 },
    ];
    for (const band of omittedBands) {
      const { root } = renderGauge({
        wrapperClass: "g-band",
        ariaLabel: "Band check",
        band,
        needlePct: null,
      });
      assert.equal(root.querySelector(".kc-gauge-band"), null);
    }

    const clippedCases: readonly [
      { leftPct: number; widthPct: number; className?: string },
      string,
      string,
    ][] = [
      [{ leftPct: -10, widthPct: 30 }, "kc-gauge-band", "left:0.00%;width:20.00%"],
      [{ leftPct: 85, widthPct: 30, className: "  " }, "kc-gauge-band", "left:85.00%;width:15.00%"],
      [
        { leftPct: -20, widthPct: 150, className: " is-custom " },
        "kc-gauge-band is-custom",
        "left:0.00%;width:100.00%",
      ],
      [{ leftPct: -0, widthPct: 25.5 }, "kc-gauge-band", "left:0.00%;width:25.50%"],
    ];
    for (const [band, expectedClass, expectedStyle] of clippedCases) {
      const { root } = renderGauge({
        wrapperClass: "g-band",
        ariaLabel: "Band clip",
        band,
        needlePct: null,
      });
      const el = root.querySelector<HTMLElement>(".kc-gauge-band");
      assert.ok(el);
      assert.equal(el.getAttribute("class"), expectedClass);
      assert.equal(el.getAttribute("style"), expectedStyle);
    }
  });

  test("normalizes zones across all offset/width combinations and skips invalid spans", () => {
    const { root } = renderGauge({
      wrapperClass: "g-zones",
      ariaLabel: "Zones",
      needlePct: null,
      zones: [
        // Both leftPct and widthPct: invalid or off-track (skipped)
        { leftPct: Number.NaN, widthPct: 20, className: "z-skip-1" },
        { leftPct: 10, widthPct: Number.POSITIVE_INFINITY, className: "z-skip-2" },
        { leftPct: 10, widthPct: 0, className: "z-skip-3" },
        { leftPct: 10, widthPct: -5, className: "z-skip-4" },
        { leftPct: -25, widthPct: 20, className: "z-skip-5" },
        { leftPct: 105, widthPct: 10, className: "z-skip-6" },
        // Both leftPct and widthPct: clipped & valid
        { leftPct: -10, widthPct: 35, className: " z-both-left " },
        { leftPct: 80, widthPct: 40, className: "z-both-right" },
        // leftPct only: invalid or >= 100 (skipped)
        { leftPct: Number.NaN, className: "z-skip-7" },
        { leftPct: Number.NEGATIVE_INFINITY, className: "z-skip-8" },
        { leftPct: 100, className: "z-skip-9" },
        { leftPct: 120, className: "z-skip-10" },
        // leftPct only: clamped & valid
        { leftPct: -5, className: "z-left-neg" },
        { leftPct: 65, className: "z-left-valid" },
        // widthPct only: invalid or <= 0 (skipped)
        { widthPct: Number.NaN, className: "z-skip-11" },
        { widthPct: Number.POSITIVE_INFINITY, className: "z-skip-12" },
        { widthPct: 0, className: "z-skip-13" },
        { widthPct: -10, className: "z-skip-14" },
        // widthPct only: clamped & valid
        { widthPct: 130, className: "z-width-over" },
        { widthPct: 25, className: "z-width-valid" },
        // Neither leftPct nor widthPct: no empty style attribute
        { className: "z-css-only" },
      ],
    });

    const track = root.querySelector<HTMLElement>(".kc-gauge-track");
    assert.ok(track);
    for (let i = 1; i <= 14; i++) {
      assert.equal(track.querySelector(`.z-skip-${i}`), null);
    }
    assert.equal(
      track.querySelector(".z-both-left")?.getAttribute("style"),
      "left:0.00%;width:25.00%",
    );
    assert.equal(
      track.querySelector(".z-both-right")?.getAttribute("style"),
      "left:80.00%;width:20.00%",
    );
    assert.equal(track.querySelector(".z-left-neg")?.getAttribute("style"), "left:0.00%");
    assert.equal(track.querySelector(".z-left-valid")?.getAttribute("style"), "left:65.00%");
    assert.equal(track.querySelector(".z-width-over")?.getAttribute("style"), "width:100.00%");
    assert.equal(track.querySelector(".z-width-valid")?.getAttribute("style"), "width:25.00%");
    const cssOnly = track.querySelector<HTMLElement>(".z-css-only");
    assert.ok(cssOnly);
    assert.equal(cssOnly.getAttribute("style"), null);
  });

  test("skips non-finite ticks, clamps out-of-range ticks, and splits inner vs outer placement", () => {
    const { root } = renderGauge({
      wrapperClass: "g-ticks",
      ariaLabel: "Thresholds",
      needlePct: null,
      ticks: [
        { leftPct: Number.NaN, className: "t-skip-nan", insideTrack: true },
        { leftPct: Number.POSITIVE_INFINITY, className: "t-skip-inf" },
        { leftPct: Number.NEGATIVE_INFINITY, className: "t-skip-ninf" },
        { leftPct: -12, className: " t-inner-low ", insideTrack: true },
        { leftPct: 125, className: "t-inner-high", insideTrack: true },
        { leftPct: -0.001, className: "t-outer-zero" },
        { leftPct: 108, className: " t-outer-max " },
      ],
    });

    assert.equal(root.querySelector(".t-skip-nan"), null);
    assert.equal(root.querySelector(".t-skip-inf"), null);
    assert.equal(root.querySelector(".t-skip-ninf"), null);

    const innerLow = root.querySelector<HTMLElement>(".kc-gauge-track > .t-inner-low");
    const innerHigh = root.querySelector<HTMLElement>(".kc-gauge-track > .t-inner-high");
    assert.equal(innerLow?.getAttribute("style"), "left:0.00%");
    assert.equal(innerHigh?.getAttribute("style"), "left:100.00%");

    const outerZero = root.querySelector<HTMLElement>(":scope > .t-outer-zero");
    const outerMax = root.querySelector<HTMLElement>(":scope > .t-outer-max");
    assert.equal(outerZero?.getAttribute("style"), "left:0.00%");
    assert.equal(outerZero?.getAttribute("aria-hidden"), "true");
    assert.equal(outerMax?.getAttribute("style"), "left:100.00%");
    assert.equal(outerMax?.getAttribute("aria-hidden"), "true");
  });

  test("sanitizes decimals precision without throwing RangeError", () => {
    const cases: readonly [number | undefined, string][] = [
      [undefined, "50.12%"],
      [Number.NaN, "50.12%"],
      [Number.POSITIVE_INFINITY, "50.12%"],
      [Number.NEGATIVE_INFINITY, "50.12%"],
      [-3, "50%"],
      [-0, "50%"],
      [0, "50%"],
      [1.9, "50.1%"],
      [4, "50.1235%"],
      [200, "50.123457%"],
    ];
    for (const [decimals, expectedPct] of cases) {
      const { root } = renderGauge({
        wrapperClass: "g-dec",
        ariaLabel: "Precision",
        needlePct: 50.1234567,
        decimals,
      });
      const needle = root.querySelector<HTMLElement>(".kc-gauge-needle");
      assert.equal(
        needle?.getAttribute("style"),
        `left:clamp(6px, ${expectedPct}, calc(100% - 6px))`,
      );
    }
  });
});

describe("bullet_gauge accessibility and HTML5 semantics", () => {
  test("renders clickable button with optional title/style omitted when undefined or blank", () => {
    const onClick = vi.fn();
    const { root } = renderGauge({
      wrapperClass: "  irr-gauge  ",
      wrapperStyle: "   ",
      ariaLabel: "  VWC 55%  ",
      title: undefined,
      onClick,
      trackClass: "   ",
      needleClass: "   ",
      needlePct: 55,
    });

    assert.equal(root.tagName, "BUTTON");
    assert.equal(root.getAttribute("type"), "button");
    assert.equal(root.getAttribute("class"), "irr-gauge");
    assert.equal(root.getAttribute("style"), null);
    assert.equal(root.getAttribute("aria-label"), "VWC 55%");
    assert.equal(root.getAttribute("aria-hidden"), null);
    assert.equal(root.getAttribute("title"), null);
    assert.equal(root.querySelector("div"), null);

    const track = root.querySelector<HTMLElement>(".kc-gauge-track");
    assert.equal(track?.getAttribute("class"), "kc-gauge-track");
    assert.equal(track?.getAttribute("aria-hidden"), "true");

    const needle = root.querySelector<HTMLElement>(".kc-gauge-needle");
    assert.equal(needle?.getAttribute("class"), "kc-gauge-needle");

    root.click();
    assert.equal(onClick.mock.calls.length, 1);
  });

  test("omits empty aria-label and title on clickable button without setting aria-hidden", () => {
    const { root } = renderGauge({
      wrapperClass: "btn-gauge",
      wrapperStyle: " --cc-accent: #10b981 ",
      ariaLabel: "   ",
      title: "   ",
      onClick: () => {},
      trackClass: " custom-track ",
      needleClass: " custom-needle ",
      needlePct: 40,
    });

    assert.equal(root.tagName, "BUTTON");
    assert.equal(root.getAttribute("style"), "--cc-accent: #10b981");
    assert.equal(root.getAttribute("aria-label"), null);
    assert.equal(root.getAttribute("aria-hidden"), null);
    assert.equal(root.getAttribute("title"), null);
    assert.equal(
      root.querySelector(".kc-gauge-track")?.getAttribute("class"),
      "kc-gauge-track custom-track",
    );
    assert.equal(
      root.querySelector(".kc-gauge-needle")?.getAttribute("class"),
      "kc-gauge-needle custom-needle",
    );
  });

  test("renders read-only gauge with role=img when labeled and aria-hidden=true when blank", () => {
    const labeled = renderGauge({
      wrapperClass: "ro-gauge",
      wrapperStyle: "--cc-accent:#0ea5e9",
      ariaLabel: "Temperature 24 °C",
      title: "Temperature details",
      needlePct: 60,
    }).root;

    assert.equal(labeled.tagName, "DIV");
    assert.equal(labeled.getAttribute("role"), "img");
    assert.equal(labeled.getAttribute("aria-label"), "Temperature 24 °C");
    assert.equal(labeled.getAttribute("aria-hidden"), null);
    assert.equal(labeled.getAttribute("title"), "Temperature details");
    assert.equal(labeled.getAttribute("style"), "--cc-accent:#0ea5e9");
    assert.equal(labeled.querySelector(".kc-gauge-track")?.getAttribute("aria-hidden"), "true");

    const decorative = renderGauge({
      wrapperClass: "ro-deco",
      ariaLabel: "   ",
      title: "",
      needlePct: null,
    }).root;

    assert.equal(decorative.tagName, "DIV");
    assert.equal(decorative.getAttribute("role"), null);
    assert.equal(decorative.getAttribute("aria-label"), null);
    assert.equal(decorative.getAttribute("aria-hidden"), "true");
    assert.equal(decorative.getAttribute("title"), null);
    assert.equal(decorative.getAttribute("style"), null);
    assert.equal(labeled.querySelector(".kc-gauge-track")?.getAttribute("dir"), "ltr");
  });

  test("exports Material 3 borderless recessed track, AA band, Forced Colors, and reduced-motion styles in KC_BULLET_GAUGE_STYLES", () => {
    const cssText = KC_BULLET_GAUGE_STYLES.cssText;
    assert.ok(cssText.includes("background: var(--kc-surface-recessed)"));
    assert.ok(cssText.includes("box-shadow: none"));
    assert.ok(cssText.includes("border-inline: 1.5px solid var(--kc-ok-accent)"));
    assert.ok(cssText.includes("var(--kc-dur-normal, 160ms)"));
    assert.ok(cssText.includes("@media (forced-colors: active)"));
    assert.ok(cssText.includes("border-inline: 2px solid Highlight"));
    assert.ok(cssText.includes("@media (prefers-reduced-motion: reduce)"));
    assert.equal(BULLET_GAUGE_STYLES.cssText.trim(), "");
  });
});
