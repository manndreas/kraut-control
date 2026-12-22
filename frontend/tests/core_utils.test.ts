import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dispatchMoreInfo,
  isGermanLang,
  normalizeCardLocale,
  quantizePowerState,
  resolveCardLabels,
  resolveCardLang,
  tCard,
  unrefTimer,
} from "../src/cards/shared.ts";
import { CLIMATE_CHART_I18N, NAV_CARD_I18N } from "../src/generated/card_i18n.ts";
import { defineElementOnce, registerCustomCard } from "../src/registry.ts";
import { formatCompactDecimal, formatDecimal, formatPercent } from "../src/shared/format.ts";
import type { CustomCardRegistration, HomeAssistant } from "../src/types.ts";

describe("registry helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defines a custom element once and ignores duplicate registrations", () => {
    const tag = "kc-core-utils-once-el";
    class FirstEl extends HTMLElement {}
    class SecondEl extends HTMLElement {}

    defineElementOnce(tag, FirstEl);
    expect(customElements.get(tag)).toBe(FirstEl);

    defineElementOnce(tag, SecondEl);
    expect(customElements.get(tag)).toBe(FirstEl);
  });

  it("no-ops defineElementOnce when customElements is unavailable", () => {
    class SsrEl extends HTMLElement {}
    vi.stubGlobal("customElements", undefined);
    expect(() => defineElementOnce("kc-core-utils-ssr-el", SsrEl)).not.toThrow();
  });

  it("initializes window.customCards, adds unique entries, and deduplicates by type", () => {
    const prevCards = window.customCards;
    const readCards = (): CustomCardRegistration[] | undefined => window.customCards;
    try {
      window.customCards = undefined;

      registerCustomCard({
        type: "kc-test-card-a",
        name: "Test Card A",
        description: "First card",
      });
      expect(readCards()).toHaveLength(1);
      expect(readCards()?.[0].type).toBe("kc-test-card-a");

      registerCustomCard({
        type: "kc-test-card-a",
        name: "Test Card A Duplicate",
        description: "Ignored",
      });
      expect(readCards()).toHaveLength(1);
      expect(readCards()?.[0].name).toBe("Test Card A");

      registerCustomCard({
        type: "kc-test-card-b",
        name: "Test Card B",
        description: "Second card",
        preview: true,
      });
      expect(readCards()).toHaveLength(2);
      expect(readCards()?.[1].type).toBe("kc-test-card-b");
    } finally {
      window.customCards = prevCards;
    }
  });

  it("no-ops registerCustomCard when window is unavailable", () => {
    vi.stubGlobal("window", undefined);
    expect(() =>
      registerCustomCard({
        type: "kc-ssr-card",
        name: "SSR Card",
        description: "No window",
      }),
    ).not.toThrow();
  });
});

describe("cards/shared utilities", () => {
  it("resolves card language from config, hass.locale, hass.language, and fallback", () => {
    const hassWithLocale: HomeAssistant = {
      locale: { language: "de-DE" },
      language: "fr",
      callWS: async () => ({}) as never,
    };
    const hassWithLangOnly: HomeAssistant = {
      language: "de_AT",
      callWS: async () => ({}) as never,
    };
    const hassEmpty: HomeAssistant = {
      callWS: async () => ({}) as never,
    };

    expect(resolveCardLang(hassWithLocale, "en-GB")).toBe("en-GB");
    expect(resolveCardLang(hassWithLocale)).toBe("de-DE");
    expect(resolveCardLang(hassWithLangOnly)).toBe("de_AT");
    expect(resolveCardLang(hassEmpty)).toBe("en");
    expect(resolveCardLang(null)).toBe("en");
    expect(resolveCardLang(undefined)).toBe("en");
  });

  it("detects German language tags with region hyphens and underscores", () => {
    expect(isGermanLang("de")).toBe(true);
    expect(isGermanLang("de-DE")).toBe(true);
    expect(isGermanLang("de_AT")).toBe(true);
    expect(isGermanLang("  DE  ")).toBe(true);
    expect(isGermanLang("en")).toBe(false);
    expect(isGermanLang("en-US")).toBe(false);
    expect(isGermanLang("deu")).toBe(false);
    expect(isGermanLang("")).toBe(false);
    expect(isGermanLang(null)).toBe(false);
    expect(isGermanLang(undefined)).toBe(false);
  });

  it("safely unrefs Node timers and ignores browser/null handles", () => {
    const unref = vi.fn();
    unrefTimer({ unref });
    expect(unref).toHaveBeenCalledTimes(1);

    expect(() => unrefTimer(42)).not.toThrow();
    expect(() => unrefTimer(null)).not.toThrow();
    expect(() => unrefTimer(undefined)).not.toThrow();
    expect(() => unrefTimer({})).not.toThrow();
  });

  it("quantizes finite numeric power states to 0.5 W buckets and preserves non-numeric states", () => {
    expect(quantizePowerState(undefined)).toBe("");
    expect(quantizePowerState("0")).toBe("0");
    expect(quantizePowerState("10.2")).toBe("10");
    expect(quantizePowerState("10.26")).toBe("10.5");
    expect(quantizePowerState("10.74")).toBe("10.5");
    expect(quantizePowerState("10.76")).toBe("11");
    expect(quantizePowerState("unavailable")).toBe("unavailable");
    expect(quantizePowerState("unknown")).toBe("unknown");
    expect(quantizePowerState("Infinity")).toBe("Infinity");
  });

  it("dispatches hass-more-info events and skips empty entity IDs", () => {
    const host = document.createElement("div");
    const received: Array<{ entityId: string; bubbles: boolean; composed: boolean }> = [];
    host.addEventListener("hass-more-info", (ev: Event) => {
      const custom = ev as CustomEvent<{ entityId: string }>;
      received.push({
        entityId: custom.detail.entityId,
        bubbles: custom.bubbles,
        composed: custom.composed,
      });
    });

    dispatchMoreInfo(host, "");
    expect(received).toHaveLength(0);

    dispatchMoreInfo(host, "sensor.kraut_tent_vpd");
    expect(received).toEqual([
      {
        entityId: "sensor.kraut_tent_vpd",
        bubbles: true,
        composed: true,
      },
    ]);
  });

  it("resolves typed card i18n strings from generated catalogs with overrides and params (XB-04)", () => {
    expect(normalizeCardLocale("de-AT")).toBe("de");
    expect(normalizeCardLocale("DE_CH")).toBe("de");
    expect(normalizeCardLocale("en-GB")).toBe("en");
    expect(normalizeCardLocale("fr")).toBe("en");
    expect(normalizeCardLocale(null)).toBe("en");

    expect(tCard(CLIMATE_CHART_I18N, "de-DE", "empty_growbox")).toBe("Keine Growbox gefunden.");
    expect(tCard(CLIMATE_CHART_I18N, "en", "empty_growbox")).toBe("No growbox found.");
    expect(tCard(NAV_CARD_I18N, "de", "day_count", undefined, { count: 14 })).toBe("Tag 14");
    expect(
      tCard(NAV_CARD_I18N, "de", "day_count", { day_count: "Custom {count}" }, { count: 7 }),
    ).toBe("Custom 7");

    // Without overrides returns the generated readonly catalog directly
    const baseDe = resolveCardLabels(CLIMATE_CHART_I18N, "de");
    expect(baseDe).toBe(CLIMATE_CHART_I18N.de);

    // With overrides merges non-empty keys without mutating the source catalog
    const merged = resolveCardLabels(CLIMATE_CHART_I18N, "de", {
      heading: "Mein Klima",
      loading: "",
    });
    expect(merged.heading).toBe("Mein Klima");
    expect(merged.loading).toBe(CLIMATE_CHART_I18N.de.loading);
    expect(CLIMATE_CHART_I18N.de.heading).toBe("Klimaverlauf");
  });

  it("formats compact decimals cleanly without negative zero or trailing zeros", () => {
    expect(formatCompactDecimal(-0.0001, 1, "en")).toBe("0");
    expect(formatCompactDecimal(-0.0001, 2, "de")).toBe("0");
    expect(formatCompactDecimal(24.999, 1, "en")).toBe("25");
    expect(formatCompactDecimal(1.2, 3, "de")).toBe("1,2");
    expect(formatCompactDecimal(1.0, 2, "en")).toBe("1");
    expect(formatCompactDecimal(1.25, 2, "de")).toBe("1,25");
    expect(formatCompactDecimal(Number.NaN, 1, "en")).toBe("—");
    expect(formatDecimal(12.4, 1, "de")).toBe("12,4");
    expect(formatPercent(54, 0, "en")).toBe("54%");
    expect(formatPercent(54, 0, "de")).toBe("54 %");
  });
});
