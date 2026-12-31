import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  getPhaseVisualMeta,
  getTargetMetricIcon,
  parseInlineMarkdown,
  splitAdvanceTip,
  stripRecipeFromPhaseTitle,
} from "../src/cards/phase_tip/helpers.ts";
import { type GrowthPhaseKey, PHASE_COLORS } from "../src/shared/phases.ts";
import type { PhaseTipTarget } from "../src/types.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

const OBJECT_PROTOTYPE_KEYS: readonly string[] = [
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "__proto__",
];

const MALFORMED_NON_STRINGS: readonly unknown[] = [
  null,
  undefined,
  42,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -0,
  true,
  false,
  {},
  ["seedling"],
  Object.create(null),
  Symbol("kraut"),
];

interface LocaleGuideData {
  guide: {
    phase_guidance: Record<string, string[]>;
    substrates: Record<string, { tip?: string }>;
  };
}

function loadLocaleGuide(lang: "en" | "de"): LocaleGuideData {
  const filePath = path.join(REPO_ROOT, "custom_components/kraut_control/locale", `${lang}.json`);
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as LocaleGuideData;
}

describe("parseInlineMarkdown", () => {
  it("returns an empty token list for nullish and malformed non-string inputs without throwing", () => {
    expect(parseInlineMarkdown("")).toEqual([]);
    for (const bad of MALFORMED_NON_STRINGS) {
      expect(parseInlineMarkdown(bad as string)).toEqual([]);
    }
  });

  it("preserves whitespace-only text, single-character spans, and adjacent tokens", () => {
    expect(parseInlineMarkdown("   ")).toEqual([{ kind: "text", text: "   " }]);
    expect(parseInlineMarkdown("`N` **K** *P*")).toEqual([
      { kind: "code", text: "N" },
      { kind: "text", text: " " },
      { kind: "strong", text: "K" },
      { kind: "text", text: " " },
      { kind: "em", text: "P" },
    ]);
    expect(parseInlineMarkdown("`a`**b***c*")).toEqual([
      { kind: "code", text: "a" },
      { kind: "strong", text: "b" },
      { kind: "em", text: "c" },
    ]);
    expect(parseInlineMarkdown("**a****b**`c``d`")).toEqual([
      { kind: "strong", text: "a" },
      { kind: "strong", text: "b" },
      { kind: "code", text: "c" },
      { kind: "code", text: "d" },
    ]);
  });

  it("keeps spaced arithmetic and malformed emphasis delimiters as plain text", () => {
    for (const literal of [
      "2 * 3 * 4",
      "10 * 5 = 50 and 2 * 3",
      "* spaced *",
      "** spaced **",
      "a *b * c",
      "a * b* c",
      "`",
      "``",
      "*",
      "**",
      "****",
      "`unclosed code",
      "**unclosed bold",
      "*unclosed italic",
      "`line1\nline2`",
      "`line1\rline2`",
      "`line1\r\nline2`",
      "**line1\nline2**",
      "**line1\rline2**",
      "*line1\nline2*",
      "*line1\rline2*",
    ]) {
      expect(parseInlineMarkdown(literal)).toEqual([{ kind: "text", text: literal }]);
    }

    // Valid emphasis after stray spaced asterisks or inside punctuation/quotes still parses cleanly
    expect(parseInlineMarkdown("a * b* c *d*")).toEqual([
      { kind: "text", text: "a * b* c " },
      { kind: "em", text: "d" },
    ]);
    expect(parseInlineMarkdown("a *b *c*")).toEqual([
      { kind: "text", text: "a *b " },
      { kind: "em", text: "c" },
    ]);
    expect(parseInlineMarkdown("(**bracts**) and „*Kelche*“")).toEqual([
      { kind: "text", text: "(" },
      { kind: "strong", text: "bracts" },
      { kind: "text", text: ") and „" },
      { kind: "em", text: "Kelche" },
      { kind: "text", text: "“" },
    ]);
    expect(parseInlineMarkdown("***bold*** and **a* and *b**")).toEqual([
      { kind: "text", text: "*" },
      { kind: "strong", text: "bold" },
      { kind: "text", text: "* and *" },
      { kind: "em", text: "a" },
      { kind: "text", text: " and " },
      { kind: "em", text: "b" },
      { kind: "text", text: "*" },
    ]);
  });

  it("preserves German NBSP formatting, normalizes <=/>= only inside code, and keeps HTML literal", () => {
    expect(
      parseInlineMarkdown(
        "rF bei `42–48\u00a0%` (`<= 52\u00a0%`, `>= 3,5\u00a0°C`) vs <= plain >= and **55–60\u00a0% rF** / *10–15\u00a0Min.*",
      ),
    ).toEqual([
      { kind: "text", text: "rF bei " },
      { kind: "code", text: "42–48\u00a0%" },
      { kind: "text", text: " (" },
      { kind: "code", text: "≤ 52\u00a0%" },
      { kind: "text", text: ", " },
      { kind: "code", text: "≥ 3,5\u00a0°C" },
      { kind: "text", text: ") vs <= plain >= and " },
      { kind: "strong", text: "55–60\u00a0% rF" },
      { kind: "text", text: " / " },
      { kind: "em", text: "10–15\u00a0Min." },
    ]);

    expect(parseInlineMarkdown("`<script>alert(1)</script> <= 1 && >= 0`")).toEqual([
      { kind: "code", text: "<script>alert(1)</script> ≤ 1 && ≥ 0" },
    ]);
    expect(parseInlineMarkdown("<img src=x onerror=alert(1)>")).toEqual([
      { kind: "text", text: "<img src=x onerror=alert(1)>" },
    ]);
  });

  it("processes large adversarial inputs in linear time without regex state leakage", () => {
    const payloads: ReadonlyArray<readonly [string, string]> = [
      ["stars", "*".repeat(40_000)],
      ["spaced-stars", "*a ".repeat(20_000)],
      ["spaced-double-stars", "**a ".repeat(20_000)],
      ["unclosed-star-spaces", `*a${" ".repeat(40_000)}`],
      ["unclosed-double-star-tail", `**a${"b".repeat(40_000)}*`],
      ["backticks", "`".repeat(40_000)],
      ["unclosed-backtick", `\`${"a".repeat(40_000)}`],
    ];

    for (const [label, input] of payloads) {
      const started = performance.now();
      const tokens = parseInlineMarkdown(input);
      const elapsedMs = performance.now() - started;
      expect(Array.isArray(tokens)).toBe(true);
      expect(elapsedMs, `Unexpected slowdown for ${label}`).toBeLessThan(2500);
    }

    // Subsequent call after adversarial input still matches from index 0
    expect(parseInlineMarkdown("`ok` **bold** *em*")).toEqual([
      { kind: "code", text: "ok" },
      { kind: "text", text: " " },
      { kind: "strong", text: "bold" },
      { kind: "text", text: " " },
      { kind: "em", text: "em" },
    ]);
  });

  it("tokenizes every real EN and DE phase guidance and substrate tip without leftover backticks or bold markers", () => {
    for (const lang of ["en", "de"] as const) {
      const data = loadLocaleGuide(lang);
      for (const [phase, lines] of Object.entries(data.guide.phase_guidance)) {
        for (const line of lines) {
          const tokens = parseInlineMarkdown(line);
          expect(tokens.length, `${lang}:${phase}`).toBeGreaterThan(0);
          for (const tok of tokens) {
            if (tok.kind === "text") {
              expect(tok.text, `Unmatched backtick in ${lang}:${phase}`).not.toContain("`");
              expect(tok.text, `Unmatched bold delimiter in ${lang}:${phase}`).not.toContain("**");
            }
          }
        }
      }
      for (const [sub, entry] of Object.entries(data.guide.substrates)) {
        if (!entry.tip) continue;
        const tokens = parseInlineMarkdown(entry.tip);
        expect(tokens.length, `${lang}:${sub}`).toBeGreaterThan(0);
        for (const tok of tokens) {
          if (tok.kind === "text") {
            expect(tok.text, `Unmatched backtick in ${lang}:${sub}`).not.toContain("`");
            expect(tok.text, `Unmatched bold delimiter in ${lang}:${sub}`).not.toContain("**");
          }
        }
      }
    }
  });
});

describe("splitAdvanceTip", () => {
  it("handles nullish, non-array, and bare-string inputs without throwing or iterating characters", () => {
    const nonArrays: readonly unknown[] = [
      ...MALFORMED_NON_STRINGS.filter((value) => !Array.isArray(value)),
      "**When to advance:** Switch now.",
      new Set(["Tip 1"]),
    ];
    for (const bad of nonArrays) {
      expect(splitAdvanceTip(bad as readonly string[])).toEqual({
        guidance: [],
        advanceTip: null,
      });
    }
  });

  it("skips malformed array entries, sparse holes, and whitespace/NBSP-only bullets", () => {
    const sparse: unknown[] = [];
    sparse[0] = "  First tip.  ";
    sparse[2] = "\u00a0  \t\n";
    sparse[3] = null;
    sparse[4] = Object.create(null);
    sparse[5] = 123;
    sparse[6] = { text: "bad" };
    sparse[7] = Symbol("tip");
    sparse[8] = "**when to advance:**\u00a0Move to *Early veg*.";

    expect(splitAdvanceTip(sparse as readonly string[])).toEqual({
      guidance: ["First tip."],
      advanceTip: "Move to *Early veg*.",
    });
  });

  it("supports colon-inside and colon-outside bold prefixes and recovers after an empty prefix", () => {
    expect(
      splitAdvanceTip(["**When to advance**: Switch after 14 days.", "Keep airflow gentle."]),
    ).toEqual({
      guidance: ["Keep airflow gentle."],
      advanceTip: "Switch after 14 days.",
    });

    expect(splitAdvanceTip(["**WANN WEITER**: Auf *Späte Blüte* wechseln."])).toEqual({
      guidance: [],
      advanceTip: "Auf *Späte Blüte* wechseln.",
    });

    expect(
      splitAdvanceTip([
        "**When to advance:**   ",
        "**When to advance:** Switch once roots anchor the pot.",
      ]),
    ).toEqual({
      guidance: ["**When to advance:**"],
      advanceTip: "Switch once roots anchor the pot.",
    });
  });

  it("returns fresh arrays without mutating or aliasing the caller input", () => {
    const input = Object.freeze(["Tip A", "**When to advance:** Next phase."]);
    const first = splitAdvanceTip(input);
    first.guidance.push("mutated");
    const second = splitAdvanceTip(input);
    expect(second).toEqual({
      guidance: ["Tip A"],
      advanceTip: "Next phase.",
    });
  });

  it("extracts a milestone cue for every growth phase in EN and DE locale bundles", () => {
    const phases = Object.keys(PHASE_COLORS) as GrowthPhaseKey[];
    for (const lang of ["en", "de"] as const) {
      const data = loadLocaleGuide(lang);
      for (const phase of phases) {
        const result = splitAdvanceTip(data.guide.phase_guidance[phase]);
        expect(result.guidance.length, `${lang}:${phase} guidance`).toBeGreaterThan(0);
        expect(result.advanceTip, `${lang}:${phase} advanceTip`).toBeTruthy();
      }
    }
  });
});

describe("stripRecipeFromPhaseTitle", () => {
  it("handles nullish and malformed non-string inputs safely", () => {
    for (const bad of MALFORMED_NON_STRINGS) {
      expect(stripRecipeFromPhaseTitle(bad as string, "Recipe")).toBe("");
      expect(stripRecipeFromPhaseTitle("Early Veg", bad as string)).toBe("Early Veg");
    }
  });

  it("strips a trailing recipe suffix across ASCII spaces, multiple spaces, NBSP, and special chars", () => {
    expect(stripRecipeFromPhaseTitle("  Early Veg (Custom Vegi)  ", "  Custom Vegi  ")).toBe(
      "Early Veg",
    );
    expect(stripRecipeFromPhaseTitle("Early Veg   (Custom Vegi)", "Custom Vegi")).toBe("Early Veg");
    expect(stripRecipeFromPhaseTitle("Späte Blüte\u00a0(Terpen-Finish)", "Terpen-Finish")).toBe(
      "Späte Blüte",
    );
    expect(stripRecipeFromPhaseTitle("Drying (60/60) (Cool Dry)", "Cool Dry")).toBe(
      "Drying (60/60)",
    );
    expect(
      stripRecipeFromPhaseTitle(
        "Stretch (Auto (18/6) + [Boost] $1.*?)",
        "Auto (18/6) + [Boost] $1.*?",
      ),
    ).toBe("Stretch");
    expect(stripRecipeFromPhaseTitle("Early Veg (Foo) (Foo)", "Foo")).toBe("Early Veg (Foo)");
  });

  it("preserves titles when recipe is the entire title, unseparated, or case-mismatched", () => {
    expect(stripRecipeFromPhaseTitle("(Custom Recipe)", "Custom Recipe")).toBe("(Custom Recipe)");
    expect(stripRecipeFromPhaseTitle("EarlyVeg(Custom Recipe)", "Custom Recipe")).toBe(
      "EarlyVeg(Custom Recipe)",
    );
    expect(stripRecipeFromPhaseTitle("Early Veg (Custom Recipe)", "custom recipe")).toBe(
      "Early Veg (Custom Recipe)",
    );
  });
});

describe("getPhaseVisualMeta", () => {
  it("maps every canonical GrowthPhaseKey to a valid MDI icon and semantic accent tone", () => {
    const validTones = new Set(["veg", "flower", "post"]);
    for (const phase of Object.keys(PHASE_COLORS) as GrowthPhaseKey[]) {
      const meta = getPhaseVisualMeta(phase);
      expect(meta.icon).toMatch(/^mdi:[a-z0-9-]+$/);
      expect(validTones.has(meta.tone)).toBe(true);
    }
  });

  it("falls back safely for prototype keys, unknown strings, and malformed runtime inputs", () => {
    const fallback = { icon: "mdi:sprout", tone: "veg" };
    for (const key of [
      ...OBJECT_PROTOTYPE_KEYS,
      "",
      "   ",
      "SEEDLING",
      " drying ",
      "recipe:subentry_1",
      "unknown_phase",
    ]) {
      expect(getPhaseVisualMeta(key)).toEqual(fallback);
    }
    for (const bad of MALFORMED_NON_STRINGS) {
      expect(getPhaseVisualMeta(bad as string)).toEqual(fallback);
    }
  });

  it("returns fresh objects on each call so caller mutations cannot alias shared entries", () => {
    const first = getPhaseVisualMeta("drying");
    first.icon = "mdi:broken";
    first.tone = "veg";
    const second = getPhaseVisualMeta("drying");
    expect(second).toEqual({ icon: "mdi:weather-windy", tone: "post" });
    expect(second).not.toBe(first);

    const fbFirst = getPhaseVisualMeta(undefined);
    fbFirst.icon = "mdi:broken";
    fbFirst.tone = "post";
    expect(getPhaseVisualMeta(undefined)).toEqual({ icon: "mdi:sprout", tone: "veg" });
  });
});

describe("getTargetMetricIcon", () => {
  it("maps every structured target metric key to its expected MDI icon", () => {
    const expected: Readonly<Record<PhaseTipTarget["key"], string>> = {
      temp: "mdi:thermometer",
      rh: "mdi:water-percent",
      vpd: "mdi:gauge",
      dli: "mdi:white-balance-sunny",
    };
    for (const [key, icon] of Object.entries(expected) as Array<[PhaseTipTarget["key"], string]>) {
      expect(getTargetMetricIcon(key)).toBe(icon);
    }
  });

  it("returns a safe fallback MDI icon for unknown, prototype, nullish, and non-string keys", () => {
    for (const key of [...OBJECT_PROTOTYPE_KEYS, "", "   ", "ppfd", "co2", "TEMP", " temp "]) {
      expect(getTargetMetricIcon(key as PhaseTipTarget["key"])).toBe("mdi:target");
    }
    for (const bad of MALFORMED_NON_STRINGS) {
      expect(getTargetMetricIcon(bad as PhaseTipTarget["key"])).toBe("mdi:target");
    }
  });
});
