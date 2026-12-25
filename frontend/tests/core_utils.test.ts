import { render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildStandardWsParams,
  callHaService,
  dispatchMoreInfo,
  focusAfterUpdate,
  focusFirstAvailable,
  handleRovingTabKeydown,
  isGermanLang,
  normalizeCardLocale,
  quantizePowerState,
  renderCardHeader,
  renderDismissibleAlert,
  resolveCardLabels,
  resolveCardLang,
  resolveFieldGuidePath,
  resolveNextTabIndex,
  tCard,
  unrefTimer,
} from "../src/cards/shared.ts";
import { renderBulletGauge } from "../src/components/bullet_gauge.ts";
import { syncNativeDialogModal, trapDialogFocus } from "../src/components/media_lightbox.ts";
import { renderHorizontalAxis } from "../src/components/x_axis.ts";
import { CLIMATE_CHART_I18N } from "../src/generated/i18n/climate_chart.ts";
import { NAV_CARD_I18N } from "../src/generated/i18n/nav_card.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import { escapeHtml, isSafeHttpUrl } from "../src/markdown.ts";
import { defineElementOnce, registerCustomCard } from "../src/registry.ts";
import {
  formatClimateContext,
  formatCompactDecimal,
  formatDateTime,
  formatDecimal,
  formatDuration,
  formatInteger,
  formatNumberIntl,
  formatPercent,
  formatRemainingFromIso,
  resolveIntlLocale,
  splitTrailingWordForWrap,
} from "../src/shared/format.ts";
import {
  escalateStatusTone,
  resolveAlertMeta,
  resolveStatusSubtitle,
  resolveStatusTimerMeta,
} from "../src/shared/status.ts";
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

  it("calls HA services via callService/callWS and throws localized DE/EN errors when transport is missing", async () => {
    const directCalls: Array<{ domain: string; service: string; data?: Record<string, unknown> }> =
      [];
    await callHaService(
      {
        callService: async (domain, service, data) => {
          directCalls.push({ domain, service, data });
        },
        callWS: async () => ({}) as never,
      },
      "kraut_control",
      "resume_autopilot",
      { entity_id: "sensor.box" },
    );
    expect(directCalls).toEqual([
      { domain: "kraut_control", service: "resume_autopilot", data: { entity_id: "sensor.box" } },
    ]);

    const wsCalls: Array<Record<string, unknown>> = [];
    await callHaService(
      {
        callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
          wsCalls.push(msg);
          return {} as T;
        },
      },
      "kraut_control",
      "pause",
      { duration_min: 30 },
      { entity_id: "sensor.box" },
    );
    expect(wsCalls).toEqual([
      {
        type: "call_service",
        domain: "kraut_control",
        service: "pause",
        service_data: { duration_min: 30 },
        target: { entity_id: "sensor.box" },
      },
    ]);

    await expect(callHaService({} as HomeAssistant, "kraut_control", "pause")).rejects.toThrow(
      "Home Assistant service transport unavailable.",
    );
    await expect(
      callHaService({ locale: { language: "en-US" } } as HomeAssistant, "kraut_control", "pause"),
    ).rejects.toThrow("Home Assistant service transport unavailable.");
    await expect(
      callHaService({ locale: { language: "de-DE" } } as HomeAssistant, "kraut_control", "pause"),
    ).rejects.toThrow("Home-Assistant-Diensttransport nicht verfügbar.");
    await expect(
      callHaService({ language: "de" } as HomeAssistant, "kraut_control", "pause"),
    ).rejects.toThrow("Home-Assistant-Diensttransport nicht verfügbar.");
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

    expect(resolveIntlLocale("de")).toBe("de-DE");
    expect(resolveIntlLocale("de-AT")).toBe("de-AT");
    expect(resolveIntlLocale("de_CH")).toBe("de-CH");
    expect(resolveIntlLocale("en")).toBe("en-GB");
    expect(resolveIntlLocale("en-US")).toBe("en-US");
    expect(resolveIntlLocale("fr-FR")).toBe("fr-FR");
    expect(resolveIntlLocale("")).toBe("en-GB");
    expect(resolveIntlLocale(null)).toBe("en-GB");

    // Regional BCP-47 tags format via Intl and malformed tags fall back safely without throwing
    expect(formatInteger(1400, "en-US")).toBe("1,400");
    expect(formatInteger(1400, "de-DE")).toBe("1.400");
    expect(formatInteger(1400, "invalid___locale")).toBe("1,400");
    expect(formatNumberIntl(1400, { maximumFractionDigits: 0 }, "de-invalid___tag")).toBe("1.400");
    const sampleDate = Date.parse("2026-06-14T18:30:00.000Z");
    expect(
      formatDateTime(sampleDate, { month: "short", day: "2-digit" }, "en-US").length,
    ).toBeGreaterThan(0);
    expect(formatDateTime(sampleDate, { month: "short", day: "2-digit" }, "de-invalid___tag")).toBe(
      formatDateTime(sampleDate, { month: "short", day: "2-digit" }, "de-DE"),
    );
    expect(formatDateTime(sampleDate, { month: "short", day: "2-digit" }, "invalid___locale")).toBe(
      formatDateTime(sampleDate, { month: "short", day: "2-digit" }, "en-GB"),
    );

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
    const origBody = Object.getOwnPropertyDescriptor(document, "body");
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
        Object.defineProperty(document, "body", origBody);
      } else {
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

describe("shared card and runtime primitives (format, status, cards/shared, markdown, bullet_gauge)", () => {
  it("formats remaining ISO durations, climate context, and wrap-safe trailing words", () => {
    const baseMs = Date.parse("2026-06-01T12:00:00Z");
    expect(formatRemainingFromIso(null, baseMs, "en")).toBeNull();
    expect(formatRemainingFromIso("not-a-date", baseMs, "en")).toBeNull();
    expect(formatRemainingFromIso("2026-06-01T11:59:00Z", baseMs, "en")).toBeNull();
    expect(
      formatRemainingFromIso("2026-06-01T12:00:30Z", baseMs, "en", {
        lessThanMinuteLabel: "< 1 min",
      }),
    ).toBe("< 1 min");
    expect(
      formatRemainingFromIso("2026-06-01T12:05:30Z", baseMs, "en", {
        style: "compact",
        includeSeconds: true,
      }),
    ).toBe("5m 30s");
    expect(
      formatRemainingFromIso("2026-06-01T13:15:00Z", baseMs, "de", {
        style: "spaced",
        includeDays: true,
      }),
    ).toBe("1\u00a0Std. 15\u00a0Min.");

    expect(
      formatClimateContext({ canopy_temp_c: 24.5, canopy_rh_pct: 61.6, leaf_vpd_kpa: 1.05 }, "en"),
    ).toBe("24.5\u00a0°C · 62% RH · 1.05\u00a0kPa");
    expect(
      formatClimateContext({ canopy_temp_c: 24.5, canopy_rh_pct: 61.6, leaf_vpd_kpa: 1.05 }, "de"),
    ).toBe("24,5\u00a0°C · 62\u00a0% rF · 1,05\u00a0kPa");
    expect(formatClimateContext({ canopy_rh_pct: 55 }, "en", "RH%")).toBe("55% RH%");
    expect(formatClimateContext({}, "en")).toBe("");

    expect(splitTrailingWordForWrap("  ")).toEqual({ prefix: "", tail: "" });
    expect(splitTrailingWordForWrap("Optimal")).toEqual({ prefix: "", tail: "Optimal" });
    expect(splitTrailingWordForWrap("Cooling active")).toEqual({
      prefix: "Cooling ",
      tail: "active",
    });

    expect(escapeHtml(`<a href="x">&'test'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&amp;&#39;test&#39;&lt;/a&gt;",
    );
    expect(escapeHtml(null)).toBe("");
  });

  it("resolves shared status alert metadata, tone escalation, timer metadata, and subtitles", () => {
    expect(resolveAlertMeta("dark_period_light_leak")).toEqual({
      severity: "error",
      icon: "mdi:lightbulb-alert-outline",
    });
    expect(resolveAlertMeta(undefined)).toEqual({
      severity: "warning",
      icon: "mdi:alert-outline",
    });

    expect(escalateStatusTone("green", [])).toBe("green");
    expect(escalateStatusTone("blue", [{ severity: "error" }])).toBe("red");
    expect(escalateStatusTone("green", [{ severity: "warning" }])).toBe("amber");
    expect(escalateStatusTone("orange", [{ severity: "warning" }])).toBe("orange");

    const en = STATUS_CARD_I18N.en;
    expect(resolveStatusTimerMeta("maintenance_pause", en)).toEqual({
      icon: "mdi:pause-circle-outline",
      label: en.timer_maintenance_pause,
    });
    expect(resolveStatusTimerMeta("manual_hold", en).icon).toBe("mdi:hand-back-left-outline");
    expect(resolveStatusTimerMeta("inspection_light", en).icon).toBe("mdi:flashlight");

    expect(
      resolveStatusSubtitle({
        state: "advisor_observing",
        title: "Advisor Mode",
        advisorRecommendation: "Increase exhaust",
        reason: "ignored",
        labels: en,
      }),
    ).toBe("Increase exhaust");
    expect(
      resolveStatusSubtitle({
        state: "manual_override",
        title: "Manual Override",
        manualOverrideNames: ["Exhaust", ""],
        labels: en,
      }),
    ).toBe(`${en.held_prefix} Exhaust`);
    expect(
      resolveStatusSubtitle({
        state: "optimal",
        title: "Optimal",
        reason: "Optimal",
        labels: en,
      }),
    ).toBe("");
    expect(
      resolveStatusSubtitle({
        state: "unavailable",
        title: "Unavailable",
        labels: en,
        fallbackUnavailable: true,
      }),
    ).toBe(en.unavailable_detail);
  });

  it("handles buildStandardWsParams, resolveFieldGuidePath, focus helpers, and roving tab navigation", async () => {
    expect(buildStandardWsParams("de", {})).toEqual({ language: "de" });
    expect(buildStandardWsParams("en", { growbox: "Tent 1", entity: "sensor.s" })).toEqual({
      language: "en",
      growbox: "Tent 1",
      entity_id: "sensor.s",
    });

    expect(resolveFieldGuidePath({ field_guide_path: " /custom/guide " }, "fallback")).toBe(
      "/custom/guide",
    );
    expect(resolveFieldGuidePath({ field_guide_path: null }, "fallback")).toBeNull();
    expect(resolveFieldGuidePath({ field_guide_path: "   " }, "fallback")).toBeNull();
    expect(resolveFieldGuidePath({}, { field_guide_path: "  field-guide  " })).toBe("field-guide");
    expect(resolveFieldGuidePath({}, { field_guide_path: null })).toBeNull();
    expect(resolveFieldGuidePath({}, {})).toBeUndefined();
    expect(resolveFieldGuidePath({}, "hydrated-guide")).toBe("hydrated-guide");

    expect(resolveNextTabIndex("ArrowRight", 0, 3)).toBe(1);
    expect(resolveNextTabIndex("ArrowLeft", 0, 3)).toBe(2);
    expect(resolveNextTabIndex("ArrowRight", 0, 3, "horizontal", true)).toBe(2);
    expect(resolveNextTabIndex("ArrowLeft", 0, 3, "horizontal", true)).toBe(1);
    expect(resolveNextTabIndex("ArrowDown", 1, 3, "vertical")).toBe(2);
    expect(resolveNextTabIndex("ArrowUp", 0, 3, "both")).toBe(2);
    expect(resolveNextTabIndex("Home", 2, 3)).toBe(0);
    expect(resolveNextTabIndex("End", 0, 3)).toBe(2);
    expect(resolveNextTabIndex("Enter", 0, 3)).toBeNull();
    expect(resolveNextTabIndex("ArrowRight", 0, 0)).toBeNull();
    expect(resolveNextTabIndex("ArrowRight", -1, 3)).toBe(0);
    expect(resolveNextTabIndex("ArrowLeft", -1, 3)).toBe(2);

    const selected: string[] = [];
    const ev = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
    expect(handleRovingTabKeydown(ev, ["a", "b", "c"], "a", (next) => selected.push(next))).toBe(
      true,
    );
    expect(ev.defaultPrevented).toBe(true);
    expect(selected).toEqual(["b"]);

    // RTL mirroring via explicit flag, ancestor dir="rtl", computed direction, and document dir
    const rtlSelected: string[] = [];
    const rtlEv = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true });
    expect(
      handleRovingTabKeydown(
        rtlEv,
        ["a", "b", "c"],
        "a",
        (next) => rtlSelected.push(next),
        "horizontal",
        true,
      ),
    ).toBe(true);
    expect(rtlSelected).toEqual(["b"]);

    const rtlWrap = document.createElement("div");
    rtlWrap.setAttribute("dir", "rtl");
    const rtlBtn = document.createElement("button");
    rtlWrap.appendChild(rtlBtn);
    document.body.appendChild(rtlWrap);
    try {
      rtlBtn.addEventListener("keydown", (keyEv) => {
        handleRovingTabKeydown(keyEv, ["a", "b", "c"], "a", (next) => rtlSelected.push(next));
      });
      rtlBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
      expect(rtlSelected).toEqual(["b", "b"]);

      rtlWrap.removeAttribute("dir");
      rtlBtn.style.direction = "rtl";
      rtlBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
      expect(rtlSelected).toEqual(["b", "b", "c"]);
    } finally {
      rtlWrap.remove();
    }

    const origDocDir = document.documentElement.dir;
    document.documentElement.dir = "rtl";
    try {
      const docRtlEv = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true });
      handleRovingTabKeydown(docRtlEv, ["a", "b", "c"], "a", (next) => rtlSelected.push(next));
      expect(rtlSelected).toEqual(["b", "b", "c", "b"]);
    } finally {
      document.documentElement.dir = origDocDir;
    }
    expect(
      handleRovingTabKeydown(
        new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true }),
        ["a", "b"],
        "a",
        (next) => selected.push(next),
      ),
    ).toBe(false);
    expect(
      handleRovingTabKeydown(
        new KeyboardEvent("keydown", { key: "ArrowRight" }),
        ["a", "b"],
        "z" as "a",
        (next) => selected.push(next),
      ),
    ).toBe(false);
    expect(
      handleRovingTabKeydown(
        new KeyboardEvent("keydown", { key: "Tab" }),
        ["a", "b"],
        "a",
        (next) => selected.push(next),
      ),
    ).toBe(false);

    const container = document.createElement("div");
    const shadow = container.attachShadow({ mode: "open" });
    const btn1 = document.createElement("button");
    btn1.className = "first";
    btn1.disabled = true;
    const btn2 = document.createElement("button");
    btn2.className = "second";
    shadow.append(btn1, btn2);
    const focused: string[] = [];
    btn1.focus = () => focused.push("first");
    btn2.focus = () => focused.push("second");
    const host = {
      isConnected: true,
      shadowRoot: shadow,
      addController() {},
      removeController() {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
    };
    focusAfterUpdate(host, ".second");
    focusAfterUpdate(host, ".second", () => false);
    focusFirstAvailable(host, [".first", ".second"]);
    focusFirstAvailable(host, [".second"], () => false);
    await Promise.resolve();
    expect(focused).toEqual(["second", "second"]);
  });

  it("renders renderCardHeader, renderDismissibleAlert, and renderBulletGauge templates", () => {
    const host = document.createElement("div");

    render(
      renderCardHeader({
        icon: "mdi:sprout",
        title: "Phase Tip",
        growboxBadge: "Tent 1",
      }),
      host,
    );
    expect(host.querySelector(".kc-card-header")).not.toBeNull();
    expect(host.querySelector(".kc-badge")?.textContent).toBe("Tent 1");

    render(renderCardHeader({ icon: "mdi:sprout", title: "Plain Header" }), host);
    expect(host.querySelector(".kc-card-header-badges")).toBeNull();

    let dismissed = 0;
    render(
      renderDismissibleAlert({
        message: "Saved",
        dismissLabel: "Close",
        tone: "ok",
        onDismiss: () => {
          dismissed += 1;
        },
      }),
      host,
    );
    expect(host.querySelector(".kc-alert")?.getAttribute("role")).toBe("status");
    host.querySelector<HTMLButtonElement>(".kc-alert-dismiss")?.click();
    expect(dismissed).toBe(1);

    render(
      renderDismissibleAlert({
        message: "Warning",
        dismissLabel: "Close",
        tone: "warn",
        onDismiss: () => {},
      }),
      host,
    );
    expect(host.querySelector(".kc-alert.is-warn")).not.toBeNull();

    render(
      renderDismissibleAlert({
        message: "Info",
        dismissLabel: "Close",
        tone: "info",
        onDismiss: () => {},
      }),
      host,
    );
    expect(host.querySelector(".kc-alert.is-info")).not.toBeNull();

    let gaugeClicked = 0;
    render(
      renderBulletGauge({
        wrapperClass: "test-gauge is-clickable",
        ariaLabel: "RH 60%",
        title: "Open RH",
        onClick: () => {
          gaugeClicked += 1;
        },
        trackClass: "test-track",
        zones: [
          { leftPct: 0, widthPct: 30, className: "z-low" },
          { leftPct: 70, className: "z-high" },
        ],
        band: { leftPct: 30, widthPct: 40, className: "z-band" },
        ticks: [
          { leftPct: 80, className: "t-inner", insideTrack: true },
          { leftPct: 85, className: "t-outer" },
        ],
        needlePct: 50,
        needleClass: "is-ok",
        decimals: 1,
      }),
      host,
    );
    const gaugeBtn = host.querySelector<HTMLButtonElement>("button.test-gauge");
    expect(gaugeBtn).not.toBeNull();
    expect(host.querySelector(".kc-gauge-track.test-track .t-inner")).not.toBeNull();
    expect(host.querySelector("button.test-gauge > .t-outer")).not.toBeNull();
    expect(host.querySelector(".kc-gauge-needle.is-ok")).not.toBeNull();
    gaugeBtn?.click();
    expect(gaugeClicked).toBe(1);

    render(
      renderBulletGauge({
        wrapperClass: "test-gauge-ro",
        ariaLabel: "Read only",
        needlePct: null,
      }),
      host,
    );
    expect(host.querySelector('div.test-gauge-ro[role="img"]')).not.toBeNull();
    expect(host.querySelector(".kc-gauge-needle")).toBeNull();

    render(
      renderHorizontalAxis([
        { pct: 0, label: "00:00", align: "start" },
        { pct: 50, label: "12:00", align: "mid" },
        { pct: 100, label: "24:00", align: "end" },
      ]),
      host,
    );
    expect(host.querySelectorAll(".kc-x-tick").length).toBe(3);
    expect(host.querySelector(".kc-x-tick.is-end")).not.toBeNull();
    expect(host.querySelectorAll(".kc-x-lbl").length).toBe(3);
  });
});
