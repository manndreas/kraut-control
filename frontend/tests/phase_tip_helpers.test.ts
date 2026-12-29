import assert from "node:assert/strict";
import { test } from "vitest";

import {
  getPhaseVisualMeta,
  getTargetMetricIcon,
  parseInlineMarkdown,
  splitAdvanceTip,
  stripRecipeFromPhaseTitle,
} from "../src/cards/phase_tip/helpers.ts";
import { isSafeHttpUrl } from "../src/markdown.ts";
import { splitTrailingWordForWrap } from "../src/shared/format.ts";

test("parseInlineMarkdown handles empty, nullish, plain text, code, bold, italic, and backtick literals", () => {
  assert.deepEqual(parseInlineMarkdown(""), []);
  assert.deepEqual(parseInlineMarkdown(null), []);
  assert.deepEqual(parseInlineMarkdown(undefined), []);
  assert.deepEqual(parseInlineMarkdown("Plain guidance sentence."), [
    { kind: "text", text: "Plain guidance sentence." },
  ]);
  assert.deepEqual(
    parseInlineMarkdown("Keep VPD at `1.20–1.40 kPa` on **leaf bracts** before *Late Flower*."),
    [
      { kind: "text", text: "Keep VPD at " },
      { kind: "code", text: "1.20–1.40 kPa" },
      { kind: "text", text: " on " },
      { kind: "strong", text: "leaf bracts" },
      { kind: "text", text: " before " },
      { kind: "em", text: "Late Flower" },
      { kind: "text", text: "." },
    ],
  );
  // Delimiters inside backtick spans remain literal code tokens, and leading/trailing tokens work
  assert.deepEqual(parseInlineMarkdown("`12/12` and `**raw**` with `*lit*` ends **bold**"), [
    { kind: "code", text: "12/12" },
    { kind: "text", text: " and " },
    { kind: "code", text: "**raw**" },
    { kind: "text", text: " with " },
    { kind: "code", text: "*lit*" },
    { kind: "text", text: " ends " },
    { kind: "strong", text: "bold" },
  ]);
  // Inline code normalizes every ASCII <= and >= into typographic ≤ and ≥, while bold/italic keep them literal
  assert.deepEqual(
    parseInlineMarkdown("RH `<= 55% && <= 52%`, ΔT `>= 2,0 && >= 3,5 °C`, **<= 50%**, *>= 20 °C*"),
    [
      { kind: "text", text: "RH " },
      { kind: "code", text: "≤ 55% && ≤ 52%" },
      { kind: "text", text: ", ΔT " },
      { kind: "code", text: "≥ 2,0 && ≥ 3,5 °C" },
      { kind: "text", text: ", " },
      { kind: "strong", text: "<= 50%" },
      { kind: "text", text: ", " },
      { kind: "em", text: ">= 20 °C" },
    ],
  );
});

test("splitAdvanceTip extracts English and German milestone prefixes cleanly", () => {
  assert.deepEqual(splitAdvanceTip([]), { guidance: [], advanceTip: null });
  assert.deepEqual(splitAdvanceTip(null), { guidance: [], advanceTip: null });
  assert.deepEqual(splitAdvanceTip(undefined), { guidance: [], advanceTip: null });
  assert.deepEqual(splitAdvanceTip(["Keep airflow steady.", "Check runoff EC."]), {
    guidance: ["Keep airflow steady.", "Check runoff EC."],
    advanceTip: null,
  });

  const en = splitAdvanceTip([
    "  Keep VPD steady.  ",
    "  ",
    "**When to advance:** Switch to *Early Veg* after 10–14 days.",
  ]);
  assert.deepEqual(en, {
    guidance: ["Keep VPD steady."],
    advanceTip: "Switch to *Early Veg* after 10–14 days.",
  });

  const de = splitAdvanceTip([
    "Tipp 1",
    "**Wann weiter:** Auf *Späte Blüte* wechseln.",
    "**Wann weiter:** Zweiter Hinweis bleibt regulärer Punkt.",
  ]);
  assert.deepEqual(de, {
    guidance: ["Tipp 1", "**Wann weiter:** Zweiter Hinweis bleibt regulärer Punkt."],
    advanceTip: "Auf *Späte Blüte* wechseln.",
  });

  // Unanchored, colonless, or empty-body milestone markers stay in regular guidance
  assert.deepEqual(
    splitAdvanceTip([
      "Note: **When to advance:** Wait 7 days.",
      "**When to advance** Switch soon.",
      "**When to advance:**   ",
    ]),
    {
      guidance: [
        "Note: **When to advance:** Wait 7 days.",
        "**When to advance** Switch soon.",
        "**When to advance:**",
      ],
      advanceTip: null,
    },
  );
});

test("stripRecipeFromPhaseTitle deduplicates trailing recipe suffix safely", () => {
  assert.equal(stripRecipeFromPhaseTitle("", "Recipe"), "");
  assert.equal(stripRecipeFromPhaseTitle("   ", "Recipe"), "");
  assert.equal(stripRecipeFromPhaseTitle(null, "Recipe"), "");
  assert.equal(stripRecipeFromPhaseTitle(undefined, "Recipe"), "");
  assert.equal(
    stripRecipeFromPhaseTitle("Späte Blüte (Terpen-Finish)", "Terpen-Finish"),
    "Späte Blüte",
  );
  assert.equal(stripRecipeFromPhaseTitle("Early Flower", "Other Recipe"), "Early Flower");
  assert.equal(stripRecipeFromPhaseTitle("  Early Flower  ", null), "Early Flower");
  assert.equal(stripRecipeFromPhaseTitle("Early Flower", "   "), "Early Flower");
  // Non-trailing recipe matches stay intact
  assert.equal(
    stripRecipeFromPhaseTitle("Early Veg (Custom) Indoor", "Custom"),
    "Early Veg (Custom) Indoor",
  );
});

test("getPhaseVisualMeta maps all growth phases and fallback to MDI icons and tones", () => {
  assert.deepEqual(getPhaseVisualMeta("seedling"), { icon: "mdi:sprout", tone: "veg" });
  assert.deepEqual(getPhaseVisualMeta("early_veg"), { icon: "mdi:leaf", tone: "veg" });
  assert.deepEqual(getPhaseVisualMeta("late_veg"), { icon: "mdi:leaf", tone: "veg" });
  assert.deepEqual(getPhaseVisualMeta("stretch"), {
    icon: "mdi:arrow-up-bold-circle-outline",
    tone: "flower",
  });
  assert.deepEqual(getPhaseVisualMeta("early_flower"), {
    icon: "mdi:flower-outline",
    tone: "flower",
  });
  assert.deepEqual(getPhaseVisualMeta("late_flower"), {
    icon: "mdi:flower-outline",
    tone: "flower",
  });
  assert.deepEqual(getPhaseVisualMeta("drying"), { icon: "mdi:weather-windy", tone: "post" });
  assert.deepEqual(getPhaseVisualMeta("curing"), {
    icon: "mdi:bottle-tonic-outline",
    tone: "post",
  });
  assert.deepEqual(getPhaseVisualMeta(undefined), { icon: "mdi:sprout", tone: "veg" });
  assert.deepEqual(getPhaseVisualMeta(null), { icon: "mdi:sprout", tone: "veg" });
  assert.deepEqual(getPhaseVisualMeta("unknown_phase"), { icon: "mdi:sprout", tone: "veg" });
});

test("getTargetMetricIcon maps target metric keys and nullish fallback to MDI icons", () => {
  assert.equal(getTargetMetricIcon("temp"), "mdi:thermometer");
  assert.equal(getTargetMetricIcon("rh"), "mdi:water-percent");
  assert.equal(getTargetMetricIcon("vpd"), "mdi:gauge");
  assert.equal(getTargetMetricIcon("dli"), "mdi:white-balance-sunny");
  assert.equal(getTargetMetricIcon(null), "mdi:target");
  assert.equal(getTargetMetricIcon(undefined), "mdi:target");
});

test("isSafeHttpUrl validates chapter link protocols and rejects unsafe schemes", () => {
  assert.equal(isSafeHttpUrl("https://example.invalid/ch05.md"), true);
  assert.equal(isSafeHttpUrl("  HTTP://example.invalid/doc  "), true);
  assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(isSafeHttpUrl("data:text/html,hi"), false);
  assert.equal(isSafeHttpUrl("//example.invalid/ch05.md"), false);
  assert.equal(isSafeHttpUrl(null), false);
  assert.equal(isSafeHttpUrl(undefined), false);
});

test("splitTrailingWordForWrap trims whitespace and separates the trailing word for wrap-safe links", () => {
  assert.deepEqual(splitTrailingWordForWrap(""), { prefix: "", tail: "" });
  assert.deepEqual(splitTrailingWordForWrap("   "), { prefix: "", tail: "" });
  assert.deepEqual(splitTrailingWordForWrap("  Kapitel  "), { prefix: "", tail: "Kapitel" });
  assert.deepEqual(splitTrailingWordForWrap("  Read chapter  "), {
    prefix: "Read ",
    tail: "chapter",
  });
  assert.deepEqual(
    splitTrailingWordForWrap("Vollständiges Kapitel lesen: 08 — Ernte, Trocknung & Curing"),
    {
      prefix: "Vollständiges Kapitel lesen: 08 — Ernte, Trocknung & ",
      tail: "Curing",
    },
  );
});
