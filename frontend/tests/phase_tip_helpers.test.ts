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

test("parseInlineMarkdown handles empty, plain text, code, bold, italic, and preserves backtick literals", () => {
  assert.deepEqual(parseInlineMarkdown(""), []);
  assert.deepEqual(parseInlineMarkdown("Plain guidance sentence."), [
    { kind: "text", text: "Plain guidance sentence." },
  ]);
  assert.deepEqual(
    parseInlineMarkdown("Keep VPD at `1.20–1.40 kPa` on **bracts** before *Late Flower*."),
    [
      { kind: "text", text: "Keep VPD at " },
      { kind: "code", text: "1.20–1.40 kPa" },
      { kind: "text", text: " on " },
      { kind: "strong", text: "bracts" },
      { kind: "text", text: " before " },
      { kind: "em", text: "Late Flower" },
      { kind: "text", text: "." },
    ],
  );
  // Delimiters inside backtick spans remain literal code tokens, and leading/trailing tokens work
  assert.deepEqual(parseInlineMarkdown("`12/12` and `**raw**` ends **bold**"), [
    { kind: "code", text: "12/12" },
    { kind: "text", text: " and " },
    { kind: "code", text: "**raw**" },
    { kind: "text", text: " ends " },
    { kind: "strong", text: "bold" },
  ]);
  assert.equal(stripRecipeFromPhaseTitle("", "Recipe"), "");
  // Inline code normalizes ASCII <= and >= into typographic ≤ and ≥ operators
  assert.deepEqual(parseInlineMarkdown("RH `<= 52%`, ΔT `>= 3,5 °C`"), [
    { kind: "text", text: "RH " },
    { kind: "code", text: "≤ 52%" },
    { kind: "text", text: ", ΔT " },
    { kind: "code", text: "≥ 3,5 °C" },
  ]);
});

test("splitAdvanceTip extracts English and German milestone prefixes cleanly", () => {
  const en = splitAdvanceTip([
    "Keep VPD steady.",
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

  // Prefix with nothing following stays in guidance without creating empty milestone
  const emptyAfterPrefix = splitAdvanceTip(["**When to advance:**   "]);
  assert.deepEqual(emptyAfterPrefix, {
    guidance: ["**When to advance:**"],
    advanceTip: null,
  });
});

test("stripRecipeFromPhaseTitle deduplicates trailing recipe suffix safely", () => {
  assert.equal(
    stripRecipeFromPhaseTitle("Späte Blüte (Terpen-Finish)", "Terpen-Finish"),
    "Späte Blüte",
  );
  assert.equal(stripRecipeFromPhaseTitle("Early Flower", "Other Recipe"), "Early Flower");
  assert.equal(stripRecipeFromPhaseTitle("Early Flower", null), "Early Flower");
  assert.equal(stripRecipeFromPhaseTitle("Early Flower", "   "), "Early Flower");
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
});

test("getTargetMetricIcon and isSafeHttpUrl validate keys and protocols", () => {
  assert.equal(getTargetMetricIcon("temp"), "mdi:thermometer");
  assert.equal(getTargetMetricIcon("rh"), "mdi:water-percent");
  assert.equal(getTargetMetricIcon("vpd"), "mdi:gauge");
  assert.equal(getTargetMetricIcon("dli"), "mdi:white-balance-sunny");

  assert.equal(isSafeHttpUrl("https://example.invalid/ch05.md"), true);
  assert.equal(isSafeHttpUrl("  HTTP://example.invalid/doc  "), true);
  assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(isSafeHttpUrl("data:text/html,hi"), false);
  assert.equal(isSafeHttpUrl(undefined), false);

  assert.deepEqual(splitTrailingWordForWrap(""), { prefix: "", tail: "" });
  assert.deepEqual(splitTrailingWordForWrap("   "), { prefix: "", tail: "" });
  assert.deepEqual(splitTrailingWordForWrap("Kapitel"), { prefix: "", tail: "Kapitel" });
  assert.deepEqual(
    splitTrailingWordForWrap("Vollständiges Kapitel lesen: 08 — Ernte, Trocknung & Curing"),
    {
      prefix: "Vollständiges Kapitel lesen: 08 — Ernte, Trocknung & ",
      tail: "Curing",
    },
  );
});
