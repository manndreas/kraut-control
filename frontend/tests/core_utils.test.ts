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
import { syncNativeDialogModal, trapDialogFocus } from "../src/components/media_lightbox.ts";
import { CLIMATE_CHART_I18N } from "../src/generated/i18n/climate_chart.ts";
import { NAV_CARD_I18N } from "../src/generated/i18n/nav_card.ts";
import { isSafeHttpUrl } from "../src/markdown.ts";
import { defineElementOnce, registerCustomCard } from "../src/registry.ts";
import {
  formatCompactDecimal,
  formatDecimal,
  formatDuration,
  formatPercent,
  resolveIntlLocale,
} from "../src/shared/format.ts";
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

  it("resolves typed card i18n strings from per-card generated catalogs with params", () => {
    expect(normalizeCardLocale("de-AT")).toBe("de");
    expect(normalizeCardLocale("DE_CH")).toBe("de");
    expect(normalizeCardLocale("en-GB")).toBe("en");
    expect(normalizeCardLocale("fr")).toBe("en");
    expect(normalizeCardLocale(null)).toBe("en");

    expect(tCard(CLIMATE_CHART_I18N, "de-DE", "empty_growbox")).toBe("Keine Growbox gefunden.");
    expect(tCard(CLIMATE_CHART_I18N, "en", "empty_growbox")).toBe("No growbox found.");
    expect(tCard(NAV_CARD_I18N, "de", "day_count", { count: 14 })).toBe("Tag 14");

    // Returns the generated readonly catalog directly with zero copying
    const baseDe = resolveCardLabels(CLIMATE_CHART_I18N, "de");
    expect(baseDe).toBe(CLIMATE_CHART_I18N.de);
    expect(CLIMATE_CHART_I18N.de.heading).toBe("Klimaverlauf");
  });

  it("formats compact decimals, durations, and Intl locales cleanly", () => {
    expect(formatCompactDecimal(-0.0001, 1, "en")).toBe("0");
    expect(formatCompactDecimal(-0.0001, 2, "de")).toBe("0");
    expect(formatCompactDecimal(24.999, 1, "en")).toBe("25");
    expect(formatCompactDecimal(1.2, 3, "de")).toBe("1,2");
    expect(formatCompactDecimal(1.0, 2, "en")).toBe("1");
    expect(formatCompactDecimal(1.25, 2, "de")).toBe("1,25");
    expect(formatCompactDecimal(Number.NaN, 1, "en")).toBe("—");
    expect(formatDecimal(12.4, 1, "de")).toBe("12,4");
    expect(formatPercent(54, 0, "en")).toBe("54%");
    expect(formatPercent(54, 0, "de")).toBe("54\u00a0%");

    expect(resolveIntlLocale("de-AT")).toBe("de-DE");
    expect(resolveIntlLocale("en-US")).toBe("en-GB");

    expect(formatDuration(18 * 60, "en", { style: "spaced", includeDays: true })).toBe("18 min");
    expect(formatDuration(102 * 60, "de", { style: "spaced", includeDays: true })).toBe(
      "1\u00a0Std. 42\u00a0Min.",
    );
    expect(formatDuration(27 * 3600, "en", { style: "spaced", includeDays: true })).toBe("1 d 3 h");
    expect(formatDuration(24 * 3600, "de", { style: "spaced", includeDays: true })).toBe(
      "1\u00a0T.",
    );
    expect(formatDuration(45, "en", { style: "compact", includeSeconds: true })).toBe("45 s");
    expect(formatDuration(1840, "en", { style: "compact", includeSeconds: true })).toBe("30m 40s");
    expect(formatDuration(1840, "de", { style: "compact", includeSeconds: true })).toBe(
      "30\u00a0Min. 40\u00a0s",
    );
    expect(formatDuration(Number.NaN, "en", { style: "compact", includeSeconds: true })).toBe(
      "0 s",
    );
  });
});

describe("URL safety and native dialog lightbox helpers", () => {
  it("validates http/https URLs strictly via isSafeHttpUrl", () => {
    expect(isSafeHttpUrl("https://example.com/path?a=1#top")).toBe(true);
    expect(isSafeHttpUrl("http://homeassistant.local:8123/lovelace")).toBe(true);
    expect(isSafeHttpUrl("  https://example.com/trimmed  ")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("data:text/html,<script>1</script>")).toBe(false);
    expect(isSafeHttpUrl("https://example.com/with space")).toBe(false);
    expect(isSafeHttpUrl('https://example.com/"quote')).toBe(false);
    expect(isSafeHttpUrl("https://example.com/'single")).toBe(false);
    expect(isSafeHttpUrl("https://example.com/<tag>")).toBe(false);
    expect(isSafeHttpUrl("")).toBe(false);
  });

  it("syncNativeDialogModal uses showModal when available and falls back to open attribute", () => {
    syncNativeDialogModal(undefined);
    const dlg = document.createElement("dialog");
    document.body.appendChild(dlg);
    try {
      let showCalls = 0;
      dlg.showModal = () => {
        showCalls += 1;
        dlg.setAttribute("open", "");
      };

      syncNativeDialogModal(dlg);
      expect(showCalls).toBe(1);
      expect(dlg.hasAttribute("open")).toBe(true);

      // Calling again while already open is a no-op
      syncNativeDialogModal(dlg);
      expect(showCalls).toBe(1);

      // Fallback when showModal throws (e.g. non-modal edge case)
      dlg.removeAttribute("open");
      dlg.showModal = () => {
        throw new Error("not supported");
      };
      syncNativeDialogModal(dlg);
      expect(dlg.hasAttribute("open")).toBe(true);
    } finally {
      dlg.remove();
    }
  });

  it("trapDialogFocus traps Tab even with a single focusable button and wraps across multiple", () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    const dlg = document.createElement("dialog");
    root.appendChild(dlg);
    document.body.appendChild(host);
    try {
      // Empty dialog still prevents Tab escape
      const emptyTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(root, dlg, emptyTab);
      expect(emptyTab.defaultPrevented).toBe(true);

      // Single focusable element keeps focus pinned inside dialog
      const onlyBtn = document.createElement("button");
      onlyBtn.textContent = "Close";
      dlg.appendChild(onlyBtn);
      onlyBtn.focus();
      const singleTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(root, dlg, singleTab);
      expect(singleTab.defaultPrevented).toBe(true);
      expect(root.activeElement).toBe(onlyBtn);

      // Multiple focusable elements wrap forward and backward
      const secondBtn = document.createElement("button");
      secondBtn.textContent = "Next";
      dlg.appendChild(secondBtn);

      secondBtn.focus();
      const fwdTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(root, dlg, fwdTab);
      expect(fwdTab.defaultPrevented).toBe(true);
      expect(root.activeElement).toBe(onlyBtn);

      onlyBtn.focus();
      const backTab = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        cancelable: true,
      });
      trapDialogFocus(root, dlg, backTab);
      expect(backTab.defaultPrevented).toBe(true);
      expect(root.activeElement).toBe(secondBtn);
    } finally {
      host.remove();
    }
  });
});

describe("writeTextToClipboard", () => {
  it("uses navigator.clipboard when available and covers execCommand fallback and failure guards", async () => {
    const { writeTextToClipboard } = await import("../src/shared/clipboard.ts");
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const origExec = (document as unknown as Record<string, unknown>).execCommand;
    const origBody = Object.getOwnPropertyDescriptor(Document.prototype, "body");
    try {
      // 1. Primary Async Clipboard API path
      const written: string[] = [];
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            written.push(text);
          },
        },
      });
      expect(await writeTextToClipboard("hello")).toBe(true);
      expect(written).toEqual(["hello"]);

      // 2. Missing clipboard falls back to execCommand; missing execCommand returns false
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
      (document as unknown as Record<string, unknown>).execCommand = undefined;
      expect(await writeTextToClipboard("no-exec")).toBe(false);

      // 3. Throwing execCommand returns false and cleans up the temporary textarea
      (document as unknown as Record<string, unknown>).execCommand = () => {
        throw new Error("copy blocked");
      };
      expect(await writeTextToClipboard("throws")).toBe(false);
      expect(document.querySelectorAll("textarea").length).toBe(0);

      // 4. Null document.body returns false safely
      (document as unknown as Record<string, unknown>).execCommand = () => true;
      Object.defineProperty(document, "body", { configurable: true, value: null });
      expect(await writeTextToClipboard("no-body")).toBe(false);
    } finally {
      if (origBody) {
        delete (document as unknown as Record<string, unknown>).body;
      }
      if (origClipboard) {
        Object.defineProperty(navigator, "clipboard", origClipboard);
      } else {
        delete (navigator as unknown as Record<string, unknown>).clipboard;
      }
      if (origExec !== undefined) {
        (document as unknown as Record<string, unknown>).execCommand = origExec;
      } else {
        delete (document as unknown as Record<string, unknown>).execCommand;
      }
    }
  });
});
