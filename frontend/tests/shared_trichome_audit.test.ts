import { render } from "lit";
import { describe, expect, it } from "vitest";
import {
  KC_TRICHOME_STYLES,
  parseOptionalTrichomeDraft,
  parseTrichomeSplit,
  renderTrichomeBar,
  type TrichomeBarOptions,
} from "../src/shared/trichome.ts";

function renderBarToDiv(opts: TrichomeBarOptions): HTMLDivElement {
  const host = document.createElement("div");
  render(renderTrichomeBar(opts), host);
  const bar = host.querySelector<HTMLDivElement>(".kc-trichome-bar");
  expect(bar).not.toBeNull();
  return bar!;
}

describe("shared/trichome parsing and validation", () => {
  it("parses valid required splits including boundary 0/100 values and surrounding whitespace", () => {
    expect(parseTrichomeSplit("10", "75", "15")).toEqual({
      clear: 10,
      cloudy: 75,
      amber: 15,
      sum: 100,
      valid: true,
    });
    expect(parseTrichomeSplit("0", "100", "0")).toEqual({
      clear: 0,
      cloudy: 100,
      amber: 0,
      sum: 100,
      valid: true,
    });
    expect(parseTrichomeSplit(" 05 ", " 00 ", " 95 ")).toEqual({
      clear: 5,
      cloudy: 0,
      amber: 95,
      sum: 100,
      valid: true,
    });
    expect(parseTrichomeSplit("100", "0", "0").valid).toBe(true);
    expect(parseTrichomeSplit("0", "0", "100").valid).toBe(true);
  });

  it("rejects required splits when sum != 100 or any channel is empty/invalid while tracking partial sums", () => {
    expect(parseTrichomeSplit("10", "70", "15")).toEqual({
      clear: 10,
      cloudy: 70,
      amber: 15,
      sum: 95,
      valid: false,
    });
    expect(parseTrichomeSplit("40", "40", "30")).toEqual({
      clear: 40,
      cloudy: 40,
      amber: 30,
      sum: 110,
      valid: false,
    });
    expect(parseTrichomeSplit("", "50", "50")).toEqual({
      clear: 0,
      cloudy: 50,
      amber: 50,
      sum: 100,
      valid: false,
    });
    expect(parseTrichomeSplit("40", "", "60")).toEqual({
      clear: 40,
      cloudy: 0,
      amber: 60,
      sum: 100,
      valid: false,
    });
    expect(parseTrichomeSplit("30", "70", "")).toEqual({
      clear: 30,
      cloudy: 70,
      amber: 0,
      sum: 100,
      valid: false,
    });
    expect(parseTrichomeSplit("", "", "")).toEqual({
      clear: 0,
      cloudy: 0,
      amber: 0,
      sum: 0,
      valid: false,
    });
  });

  it("rejects -0, negatives, >100, fractions, scientific, hex/octal/binary, and non-finite tokens without emitting -0", () => {
    const negZero = parseTrichomeSplit("-0", "80", "20");
    expect(negZero).toEqual({ clear: 0, cloudy: 80, amber: 20, sum: 100, valid: false });
    expect(Object.is(negZero.clear, 0)).toBe(true);

    const allNegZero = parseTrichomeSplit("-0", "-0", "-0");
    expect(allNegZero.valid).toBe(false);
    expect(Object.is(allNegZero.clear, 0)).toBe(true);
    expect(Object.is(allNegZero.cloudy, 0)).toBe(true);
    expect(Object.is(allNegZero.amber, 0)).toBe(true);
    expect(Object.is(allNegZero.sum, 0)).toBe(true);

    const invalidInputs = [
      "-5",
      "+10",
      "101",
      "9".repeat(400),
      "10.5",
      "10.0",
      "10.",
      ".0",
      "1e2",
      "0x10",
      "0o12",
      "0b1010",
      "NaN",
      "Infinity",
      "-Infinity",
      "10%",
      "abc",
    ];
    for (const bad of invalidInputs) {
      expect(parseTrichomeSplit(bad, "50", "50").valid, `clear=${bad}`).toBe(false);
      expect(parseTrichomeSplit("50", bad, "50").valid, `cloudy=${bad}`).toBe(false);
      expect(parseTrichomeSplit("50", "50", bad).valid, `amber=${bad}`).toBe(false);
    }
  });

  it("parses optional drafts for empty, partial, valid, and invalid combinations", () => {
    expect(parseOptionalTrichomeDraft("", "  ", "\t")).toEqual({
      provided: false,
      valid: true,
      sum: 0,
      clear: 0,
      cloudy: 0,
      amber: 0,
    });
    expect(parseOptionalTrichomeDraft("10", "75", "15")).toEqual({
      provided: true,
      valid: true,
      sum: 100,
      clear: 10,
      cloudy: 75,
      amber: 15,
    });
    expect(parseOptionalTrichomeDraft("10", "70", "15")).toEqual({
      provided: true,
      valid: false,
      sum: 95,
      clear: 10,
      cloudy: 70,
      amber: 15,
    });

    const invalidDrafts: ReadonlyArray<readonly [string, string, string]> = [
      ["10", "", ""],
      ["", "70", ""],
      ["", "", "20"],
      ["10", "", "90"],
      ["10", "90", ""],
      ["", "90", "10"],
      ["-0", "80", "20"],
      ["10.0", "80", "10"],
      ["0x10", "84", "0"],
      ["1e2", "0", "0"],
      ["101", "0", "0"],
      ["Infinity", "50", "50"],
      ["NaN", "50", "50"],
    ];
    for (const [clearRaw, cloudyRaw, amberRaw] of invalidDrafts) {
      const parsed = parseOptionalTrichomeDraft(clearRaw, cloudyRaw, amberRaw);
      expect(parsed, `${clearRaw}/${cloudyRaw}/${amberRaw}`).toEqual({
        provided: true,
        valid: false,
        sum: 0,
        clear: 0,
        cloudy: 0,
        amber: 0,
      });
      expect(Object.is(parsed.clear, 0)).toBe(true);
      expect(Object.is(parsed.sum, 0)).toBe(true);
    }
  });
});

describe("shared/trichome bar rendering and accessibility", () => {
  it("renders accessible role=img bar with custom class and exact segment widths", () => {
    const bar = renderBarToDiv({
      clearPct: 10,
      cloudyPct: 75,
      amberPct: 15,
      ariaLabel: "  10% clear · 75% cloudy · 15% amber  ",
      barClass: "  run-trichome-bar  ",
    });
    expect(bar.className).toBe("kc-trichome-bar run-trichome-bar");
    expect(bar.getAttribute("role")).toBe("img");
    expect(bar.getAttribute("aria-label")).toBe("10% clear · 75% cloudy · 15% amber");
    expect(bar.hasAttribute("aria-hidden")).toBe(false);

    const segs = Array.from(bar.querySelectorAll<HTMLSpanElement>(".kc-tri-seg"));
    expect(segs).toHaveLength(3);
    expect(segs[0].className).toBe("kc-tri-seg is-clear");
    expect(segs[0].style.width).toBe("10%");
    expect(segs[1].className).toBe("kc-tri-seg is-cloudy");
    expect(segs[1].style.width).toBe("75%");
    expect(segs[2].className).toBe("kc-tri-seg is-amber");
    expect(segs[2].style.width).toBe("15%");
  });

  it("marks bar aria-hidden without role=img when ariaLabel is omitted or whitespace-only", () => {
    const omitted = renderBarToDiv({ clearPct: 0, cloudyPct: 100, amberPct: 0 });
    expect(omitted.className).toBe("kc-trichome-bar");
    expect(omitted.hasAttribute("role")).toBe(false);
    expect(omitted.hasAttribute("aria-label")).toBe(false);
    expect(omitted.getAttribute("aria-hidden")).toBe("true");
    expect(omitted.querySelectorAll(".kc-tri-seg")).toHaveLength(1);
    expect(omitted.querySelector<HTMLSpanElement>(".is-cloudy")?.style.width).toBe("100%");

    const blankLabel = renderBarToDiv({
      clearPct: 25,
      cloudyPct: 0,
      amberPct: 75,
      ariaLabel: "   ",
      barClass: "   ",
    });
    expect(blankLabel.className).toBe("kc-trichome-bar");
    expect(blankLabel.hasAttribute("role")).toBe(false);
    expect(blankLabel.hasAttribute("aria-label")).toBe(false);
    expect(blankLabel.getAttribute("aria-hidden")).toBe("true");
    expect(blankLabel.querySelectorAll(".kc-tri-seg")).toHaveLength(2);
    expect(blankLabel.querySelector<HTMLSpanElement>(".is-clear")?.style.width).toBe("25%");
    expect(blankLabel.querySelector<HTMLSpanElement>(".is-amber")?.style.width).toBe("75%");
  });

  it("sanitizes non-finite, negative, -0, partial, rounding-dust, and >100% segment widths safely", () => {
    const emptyBar = renderBarToDiv({
      clearPct: Number.NaN,
      cloudyPct: -10,
      amberPct: -0,
    });
    expect(emptyBar.querySelectorAll(".kc-tri-seg")).toHaveLength(0);

    const infiniteBar = renderBarToDiv({
      clearPct: Number.POSITIVE_INFINITY,
      cloudyPct: 50,
      amberPct: Number.NEGATIVE_INFINITY,
    });
    const infSegs = Array.from(infiniteBar.querySelectorAll<HTMLSpanElement>(".kc-tri-seg"));
    expect(infSegs).toHaveLength(1);
    expect(infSegs[0].className).toBe("kc-tri-seg is-cloudy");
    expect(infSegs[0].style.width).toBe("50%");

    const singleClamped = renderBarToDiv({ clearPct: 150, cloudyPct: 0, amberPct: 0 });
    expect(singleClamped.querySelector<HTMLSpanElement>(".is-clear")?.style.width).toBe("100%");

    const scaledOverflow = renderBarToDiv({ clearPct: 100, cloudyPct: 60, amberPct: 20 });
    expect(scaledOverflow.querySelector<HTMLSpanElement>(".is-clear")?.style.width).toBe("55.56%");
    expect(scaledOverflow.querySelector<HTMLSpanElement>(".is-cloudy")?.style.width).toBe("33.33%");
    expect(scaledOverflow.querySelector<HTMLSpanElement>(".is-amber")?.style.width).toBe("11.11%");

    const maxValueOverflow = renderBarToDiv({
      clearPct: Number.MAX_VALUE,
      cloudyPct: Number.MAX_VALUE,
      amberPct: 0,
    });
    expect(maxValueOverflow.querySelector<HTMLSpanElement>(".is-clear")?.style.width).toBe("50%");
    expect(maxValueOverflow.querySelector<HTMLSpanElement>(".is-cloudy")?.style.width).toBe("50%");

    const partial = renderBarToDiv({ clearPct: 10, cloudyPct: 20, amberPct: 0 });
    expect(partial.querySelector<HTMLSpanElement>(".is-clear")?.style.width).toBe("10%");
    expect(partial.querySelector<HTMLSpanElement>(".is-cloudy")?.style.width).toBe("20%");
    expect(partial.querySelector(".is-amber")).toBeNull();

    const roundingDust = renderBarToDiv({ clearPct: 0.004, cloudyPct: 50, amberPct: 50 });
    expect(roundingDust.querySelector(".is-clear")).toBeNull();
    expect(roundingDust.querySelectorAll(".kc-tri-seg")).toHaveLength(2);
  });

  it("exports contrast-safe Material 3 CSS rules for all bar segments with forced-colors and reduced-motion guards", () => {
    const cssText = KC_TRICHOME_STYLES.cssText;
    expect(cssText).toContain(".kc-trichome-bar");
    expect(cssText).toContain("background: var(--kc-surface-recessed)");
    expect(cssText).toContain(".kc-tri-seg.is-clear");
    expect(cssText).toContain(".kc-tri-seg.is-cloudy");
    expect(cssText).toContain(".kc-tri-seg.is-amber");
    expect(cssText).toContain(
      "color-mix(in srgb, #f59e0b 72%, var(--primary-text-color, #212121))",
    );
    expect(cssText).toContain("@media (forced-colors: active)");
    expect(cssText).toContain("@media (prefers-reduced-motion: reduce)");
  });
});
