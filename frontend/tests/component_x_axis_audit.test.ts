import { render } from "lit";
import { describe, expect, it } from "vitest";
import {
  type HorizontalAxisTick,
  renderHorizontalAxis,
  X_AXIS_STYLES,
} from "../src/components/x_axis.ts";
import { KC_X_AXIS_STYLES } from "../src/styles/tokens.ts";

function renderAxisToHost(ticks: readonly HorizontalAxisTick[]): HTMLDivElement {
  const host = document.createElement("div");
  render(renderHorizontalAxis(ticks), host);
  return host;
}

describe("components/x_axis rendering, positioning, and edge cases", () => {
  it("renders standard 5-tick axis with clean classes, trimmed labels, and aria-hidden containers", () => {
    const host = renderAxisToHost([
      { pct: 0, label: " 00:00 ", align: "start" },
      { pct: 25, label: "06:00", align: "mid" },
      { pct: 50, label: "12:00", align: "mid" },
      { pct: 75, label: "18:00", align: "mid" },
      { pct: 100, label: " 24:00 ", align: "end" },
    ]);

    const ticksRow = host.querySelector<HTMLDivElement>(".kc-x-ticks");
    const axisRow = host.querySelector<HTMLDivElement>(".kc-x-axis");
    expect(ticksRow?.getAttribute("aria-hidden")).toBe("true");
    expect(ticksRow?.getAttribute("dir")).toBe("ltr");
    expect(axisRow?.getAttribute("aria-hidden")).toBe("true");
    expect(axisRow?.getAttribute("dir")).toBe("ltr");

    const tickEls = Array.from(host.querySelectorAll<HTMLSpanElement>(".kc-x-tick"));
    expect(tickEls).toHaveLength(5);
    expect(tickEls.map((el) => el.className)).toEqual([
      "kc-x-tick",
      "kc-x-tick",
      "kc-x-tick",
      "kc-x-tick",
      "kc-x-tick is-end",
    ]);
    expect(tickEls.map((el) => el.style.left)).toEqual([
      "0.0%",
      "25.0%",
      "50.0%",
      "75.0%",
      "100.0%",
    ]);

    const lblEls = Array.from(host.querySelectorAll<HTMLSpanElement>(".kc-x-lbl"));
    expect(lblEls).toHaveLength(5);
    expect(lblEls.map((el) => el.textContent)).toEqual([
      "00:00",
      "06:00",
      "12:00",
      "18:00",
      "24:00",
    ]);
    expect(lblEls.map((el) => el.className)).toEqual([
      "kc-x-lbl is-start",
      "kc-x-lbl is-mid",
      "kc-x-lbl is-mid",
      "kc-x-lbl is-mid",
      "kc-x-lbl is-end",
    ]);
    expect(lblEls[0].hasAttribute("style")).toBe(false);
    expect(lblEls[1].style.left).toBe("25.0%");
    expect(lblEls[2].style.left).toBe("50.0%");
    expect(lblEls[3].style.left).toBe("75.0%");
    expect(lblEls[4].hasAttribute("style")).toBe(false);
  });

  it("drops non-finite positions and clamps <0, -0, >100, and boundary-rounding values safely", () => {
    const host = renderAxisToHost([
      { pct: Number.NaN, label: "nan", align: "mid" },
      { pct: Number.POSITIVE_INFINITY, label: "pos-inf", align: "end" },
      { pct: Number.NEGATIVE_INFINITY, label: "neg-inf", align: "start" },
      { pct: -15, label: "left-clamped", align: "mid" },
      { pct: 50, label: "center", align: "mid" },
      { pct: 125, label: "right-clamped", align: "start" },
    ]);

    const tickEls = Array.from(host.querySelectorAll<HTMLSpanElement>(".kc-x-tick"));
    const lblEls = Array.from(host.querySelectorAll<HTMLSpanElement>(".kc-x-lbl"));
    expect(tickEls).toHaveLength(3);
    expect(lblEls).toHaveLength(3);

    expect(tickEls[0].style.left).toBe("0.0%");
    expect(tickEls[0].className).toBe("kc-x-tick");
    expect(lblEls[0].className).toBe("kc-x-lbl is-start");
    expect(lblEls[0].hasAttribute("style")).toBe(false);
    expect(lblEls[0].textContent).toBe("left-clamped");

    expect(tickEls[1].style.left).toBe("50.0%");
    expect(lblEls[1].className).toBe("kc-x-lbl is-mid");
    expect(lblEls[1].style.left).toBe("50.0%");

    expect(tickEls[2].style.left).toBe("100.0%");
    expect(tickEls[2].className).toBe("kc-x-tick is-end");
    expect(lblEls[2].className).toBe("kc-x-lbl is-end");
    expect(lblEls[2].hasAttribute("style")).toBe(false);
    expect(lblEls[2].textContent).toBe("right-clamped");

    // Negative zero and sub-0.05/99.95 values normalize cleanly without "-0.0%" or right overflow.
    const edgeRoundHost = renderAxisToHost([
      { pct: -0, label: "neg-zero", align: "end" },
      { pct: 99.96, label: "near-end", align: "mid" },
    ]);
    const edgeTicks = Array.from(edgeRoundHost.querySelectorAll<HTMLSpanElement>(".kc-x-tick"));
    const edgeLbls = Array.from(edgeRoundHost.querySelectorAll<HTMLSpanElement>(".kc-x-lbl"));
    expect(edgeTicks[0].style.left).toBe("0.0%");
    expect(edgeTicks[0].getAttribute("style")).not.toContain("-0");
    expect(edgeLbls[0].className).toBe("kc-x-lbl is-start");
    expect(edgeTicks[1].style.left).toBe("100.0%");
    expect(edgeTicks[1].className).toBe("kc-x-tick is-end");
    expect(edgeLbls[1].className).toBe("kc-x-lbl is-end");
    expect(edgeLbls[1].hasAttribute("style")).toBe(false);

    const maxValHost = renderAxisToHost([
      { pct: -Number.MAX_VALUE, label: "min-extreme", align: "mid" },
      { pct: Number.MAX_VALUE, label: "max-extreme", align: "mid" },
    ]);
    const extremeTicks = Array.from(maxValHost.querySelectorAll<HTMLSpanElement>(".kc-x-tick"));
    expect(extremeTicks.map((el) => el.style.left)).toEqual(["0.0%", "100.0%"]);
  });

  it("renders empty zero-CLS axis shells for empty or all-invalid tick arrays and handles single ticks", () => {
    const emptyHost = renderAxisToHost([]);
    expect(emptyHost.querySelector(".kc-x-ticks")?.getAttribute("aria-hidden")).toBe("true");
    expect(emptyHost.querySelector(".kc-x-axis")?.getAttribute("aria-hidden")).toBe("true");
    expect(emptyHost.querySelectorAll(".kc-x-tick")).toHaveLength(0);
    expect(emptyHost.querySelectorAll(".kc-x-lbl")).toHaveLength(0);

    const invalidOnlyHost = renderAxisToHost([
      { pct: Number.NaN, label: "bad", align: "mid" },
      { pct: Number.POSITIVE_INFINITY, label: "inf", align: "end" },
    ]);
    expect(invalidOnlyHost.querySelectorAll(".kc-x-tick")).toHaveLength(0);
    expect(invalidOnlyHost.querySelectorAll(".kc-x-lbl")).toHaveLength(0);

    const singleMid = renderAxisToHost([{ pct: 50, label: "12:00", align: "mid" }]);
    expect(singleMid.querySelectorAll(".kc-x-tick")).toHaveLength(1);
    expect(singleMid.querySelector<HTMLSpanElement>(".kc-x-lbl")?.style.left).toBe("50.0%");

    const singleStart = renderAxisToHost([{ pct: 0, label: "00:00", align: "mid" }]);
    expect(singleStart.querySelector<HTMLSpanElement>(".kc-x-lbl")?.className).toBe(
      "kc-x-lbl is-start",
    );
    expect(singleStart.querySelector<HTMLSpanElement>(".kc-x-lbl")?.hasAttribute("style")).toBe(
      false,
    );

    const singleEnd = renderAxisToHost([{ pct: 100, label: "24:00", align: "start" }]);
    expect(singleEnd.querySelector<HTMLSpanElement>(".kc-x-tick")?.className).toBe(
      "kc-x-tick is-end",
    );
    expect(singleEnd.querySelector<HTMLSpanElement>(".kc-x-lbl")?.className).toBe(
      "kc-x-lbl is-end",
    );
  });

  it("aligns interior start, mid, and end labels to their exact tick percentages", () => {
    const host = renderAxisToHost([
      { pct: 20, label: "Start20", align: "start" },
      { pct: 50, label: "Mid50", align: "mid" },
      { pct: 75.3, label: "End75", align: "end" },
    ]);

    const tickEls = Array.from(host.querySelectorAll<HTMLSpanElement>(".kc-x-tick"));
    const lblEls = Array.from(host.querySelectorAll<HTMLSpanElement>(".kc-x-lbl"));

    expect(tickEls[0].className).toBe("kc-x-tick");
    expect(tickEls[0].style.left).toBe("20.0%");
    expect(lblEls[0].className).toBe("kc-x-lbl is-start");
    expect(lblEls[0].style.left).toBe("20.0%");

    expect(tickEls[1].className).toBe("kc-x-tick");
    expect(tickEls[1].style.left).toBe("50.0%");
    expect(lblEls[1].className).toBe("kc-x-lbl is-mid");
    expect(lblEls[1].style.left).toBe("50.0%");

    expect(tickEls[2].className).toBe("kc-x-tick is-end");
    expect(tickEls[2].style.left).toBe("75.3%");
    expect(lblEls[2].className).toBe("kc-x-lbl is-end");
    expect(lblEls[2].style.right).toBe("24.7%");
  });

  it("sorts unsorted ticks, deduplicates colliding slots, and preserves identical labels at distinct positions", () => {
    const host = renderAxisToHost([
      { pct: 120, label: "clamped-end", align: "end" },
      { pct: 100, label: "12:00", align: "end" },
      { pct: 50.04, label: "approx-mid", align: "mid" },
      { pct: 50, label: "exact-mid", align: "mid" },
      { pct: 50, label: "dup-mid", align: "mid" },
      { pct: -10, label: "clamped-start", align: "start" },
      { pct: 0, label: "12:00", align: "start" },
      { pct: -5, label: "later-clamped-start", align: "start" },
    ]);

    const tickEls = Array.from(host.querySelectorAll<HTMLSpanElement>(".kc-x-tick"));
    const lblEls = Array.from(host.querySelectorAll<HTMLSpanElement>(".kc-x-lbl"));
    expect(tickEls.map((el) => el.style.left)).toEqual(["0.0%", "50.0%", "100.0%"]);
    expect(lblEls.map((el) => el.textContent)).toEqual(["12:00", "exact-mid", "12:00"]);
  });

  it("keeps tick marks for unlabeled ticks, omits empty label spans, and prefers labeled ticks on slot ties", () => {
    const host = renderAxisToHost([
      { pct: 0, label: "00:00", align: "start" },
      { pct: 25, label: "   ", align: "mid" },
      { pct: 25, label: "", align: "mid" },
      { pct: 50, label: "", align: "mid" },
      { pct: 50, label: "12:00", align: "mid" },
      { pct: 100, label: "24:00", align: "end" },
    ]);

    const tickEls = Array.from(host.querySelectorAll<HTMLSpanElement>(".kc-x-tick"));
    const lblEls = Array.from(host.querySelectorAll<HTMLSpanElement>(".kc-x-lbl"));
    expect(tickEls.map((el) => el.style.left)).toEqual(["0.0%", "25.0%", "50.0%", "100.0%"]);
    expect(lblEls.map((el) => el.textContent)).toEqual(["00:00", "12:00", "24:00"]);
  });

  it("pairs with KC_X_AXIS_STYLES edge-alignment and exports Material 3 X_AXIS_STYLES with Forced Colors", () => {
    const cssText = KC_X_AXIS_STYLES.cssText;
    expect(cssText).toContain(".kc-x-ticks");
    expect(cssText).toContain(".kc-x-tick.is-end");
    expect(cssText).toContain("transform: translateX(-1px)");
    expect(cssText).toContain(".kc-x-lbl.is-start");
    expect(cssText).toContain(".kc-x-lbl.is-mid");
    expect(cssText).toContain(".kc-x-lbl.is-end");

    const m3Css = X_AXIS_STYLES.cssText;
    expect(m3Css).toContain("background: var(--kc-border-strong)");
    expect(m3Css).toContain("color: var(--kc-subtle-muted)");
    expect(m3Css).toContain("@media (forced-colors: active)");
    expect(m3Css).toContain("CanvasText");
  });
});
