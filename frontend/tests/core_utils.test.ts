import { html, render } from "lit";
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
import { writeTextToClipboard } from "../src/shared/clipboard.ts";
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
  type StatusTimerKind,
} from "../src/shared/status.ts";
import type { CustomCardRegistration, HomeAssistant, OverviewAlertKind } from "../src/types.ts";

function restoreOwnProperty(
  target: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor);
  } else {
    Reflect.deleteProperty(target, key);
  }
}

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
    const prevCardsDesc = Object.getOwnPropertyDescriptor(window, "customCards");
    const readCards = (): CustomCardRegistration[] | undefined => window.customCards;
    try {
      Reflect.deleteProperty(window, "customCards");

      const firstCard: CustomCardRegistration = {
        type: "kc-test-card-a",
        name: "Test Card A",
        description: "First card",
      };
      registerCustomCard(firstCard);
      expect(readCards()).toHaveLength(1);
      expect(readCards()?.[0].type).toBe("kc-test-card-a");
      expect(readCards()?.[0]).not.toBe(firstCard);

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
      restoreOwnProperty(window, "customCards", prevCardsDesc);
    }
  });

  it("skips blank card types and prunes pre-existing duplicates in window.customCards", () => {
    const prevCardsDesc = Object.getOwnPropertyDescriptor(window, "customCards");
    try {
      window.customCards = [
        { type: "kc-dup-card", name: "Keep First", description: "Original" },
        { type: "kc-other-card", name: "Other", description: "Unrelated" },
        { type: "kc-dup-card", name: "Drop Second", description: "Duplicate" },
      ];

      registerCustomCard({ type: "   ", name: "Blank", description: "Ignored" });
      expect(window.customCards).toHaveLength(3);

      registerCustomCard({ type: "kc-dup-card", name: "New", description: "Ignored" });
      expect(window.customCards.map((c) => `${c.type}:${c.name}`)).toEqual([
        "kc-dup-card:Keep First",
        "kc-other-card:Other",
      ]);
    } finally {
      restoreOwnProperty(window, "customCards", prevCardsDesc);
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

    expect(resolveCardLang(hassWithLocale, "  en-GB  ")).toBe("en-GB");
    expect(resolveCardLang(hassWithLocale, "   ")).toBe("de-DE");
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
    const directCalls: Array<{
      domain: string;
      service: string;
      data?: Record<string, unknown>;
      target?: Record<string, unknown>;
      argCount: number;
    }> = [];
    const directHass: HomeAssistant = {
      callService: async (domain, service, data, target) => {
        directCalls.push({
          domain,
          service,
          data,
          target,
          argCount: target !== undefined ? 4 : 3,
        });
      },
      callWS: async () => ({}) as never,
    };
    await callHaService(directHass, "kraut_control", "resume_autopilot", {
      entity_id: "sensor.box",
    });
    await callHaService(
      directHass,
      "kraut_control",
      "pause",
      { duration_min: 15 },
      { entity_id: "sensor.box" },
    );
    expect(directCalls).toEqual([
      {
        domain: "kraut_control",
        service: "resume_autopilot",
        data: { entity_id: "sensor.box" },
        target: undefined,
        argCount: 3,
      },
      {
        domain: "kraut_control",
        service: "pause",
        data: { duration_min: 15 },
        target: { entity_id: "sensor.box" },
        argCount: 4,
      },
    ]);

    const wsCalls: Array<Record<string, unknown>> = [];
    const wsHass: HomeAssistant = {
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        wsCalls.push(msg);
        return {} as T;
      },
    };
    await callHaService(wsHass, "kraut_control", "resume_autopilot");
    await callHaService(
      wsHass,
      "kraut_control",
      "pause",
      { duration_min: 30 },
      { entity_id: "sensor.box" },
    );
    expect(wsCalls).toEqual([
      {
        type: "call_service",
        domain: "kraut_control",
        service: "resume_autopilot",
        service_data: {},
      },
      {
        type: "call_service",
        domain: "kraut_control",
        service: "pause",
        service_data: { duration_min: 30 },
        target: { entity_id: "sensor.box" },
      },
    ]);
    expect("target" in wsCalls[0]).toBe(false);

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

  it("safely unrefs Node timers and ignores browser, null, and throwing handles", () => {
    const unref = vi.fn();
    unrefTimer({ unref });
    expect(unref).toHaveBeenCalledTimes(1);

    expect(() =>
      unrefTimer({
        unref() {
          throw new Error("unref unavailable");
        },
      }),
    ).not.toThrow();
    expect(() => unrefTimer(42)).not.toThrow();
    expect(() => unrefTimer(null)).not.toThrow();
    expect(() => unrefTimer(undefined)).not.toThrow();
    expect(() => unrefTimer({})).not.toThrow();
  });

  it("quantizes finite numeric power states to 0.5 W buckets and preserves non-numeric states", () => {
    expect(quantizePowerState(undefined)).toBe("");
    expect(quantizePowerState("")).toBe("");
    expect(quantizePowerState("   ")).toBe("");
    expect(quantizePowerState("0")).toBe("0");
    expect(quantizePowerState("-0.1")).toBe("0");
    expect(quantizePowerState("10.2")).toBe("10");
    expect(quantizePowerState(" 10.26 ")).toBe("10.5");
    expect(quantizePowerState("10.74")).toBe("10.5");
    expect(quantizePowerState("10.76")).toBe("11");
    expect(quantizePowerState("unavailable")).toBe("unavailable");
    expect(quantizePowerState("unknown")).toBe("unknown");
    expect(quantizePowerState("NaN")).toBe("NaN");
    expect(quantizePowerState("Infinity")).toBe("Infinity");
  });

  it("dispatches hass-more-info events, trims entity IDs, and skips blank/nullish IDs", () => {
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
    dispatchMoreInfo(host, "   ");
    dispatchMoreInfo(host, null);
    dispatchMoreInfo(host, undefined);
    expect(received).toHaveLength(0);

    dispatchMoreInfo(host, " sensor.kraut_tent_vpd ");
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
    expect(tCard(NAV_CARD_I18N, "en", "day_count", { count: "$& {count}" })).toBe("Day $& {count}");
    expect(tCard(NAV_CARD_I18N, "en", "day_count", {})).toBe("Day {count}");

    // Returns the generated readonly catalog directly with zero copying
    const baseDe = resolveCardLabels(CLIMATE_CHART_I18N, "de");
    expect(baseDe).toBe(CLIMATE_CHART_I18N.de);
    expect(CLIMATE_CHART_I18N.de.heading).toBe("Klimaverlauf");
  });

  it("formats compact decimals, durations, and Intl locales cleanly", () => {
    expect(formatCompactDecimal(-0.0001, 1, "en")).toBe("0");
    expect(formatCompactDecimal(-0.0001, 2, "de")).toBe("0");
    expect(formatCompactDecimal(-1.5, 2, "en")).toBe("−1.5");
    expect(formatCompactDecimal(24.999, 1, "en")).toBe("25");
    expect(formatCompactDecimal(1.2, 3, "de")).toBe("1,2");
    expect(formatCompactDecimal(1.0, 2, "en")).toBe("1");
    expect(formatCompactDecimal(1.25, 2, "de")).toBe("1,25");
    expect(formatCompactDecimal(Number.NaN, 1, "en")).toBe("—");
    expect(formatDecimal(12.4, 1, "de")).toBe("12,4");
    expect(formatDecimal(-12.4, 1, "de")).toBe("−12,4");
    expect(formatPercent(54, 0, "en")).toBe("54%");
    expect(formatPercent(54, 0, "de")).toBe("54\u00a0%");
    expect(formatPercent(Number.NaN, 0, "en")).toBe("—");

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
    expect(formatInteger(null, "en-US")).toBe("—");
    expect(formatNumberIntl(1400, { maximumFractionDigits: 0 }, "de-invalid___tag")).toBe("1.400");
    expect(formatNumberIntl(-1400, { maximumFractionDigits: 0 }, "en-US")).toBe("−1,400");
    expect(
      formatNumberIntl(-0.001, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, "en-US"),
    ).toBe("0.00");

    // Pin timeZone: "UTC" so formatted calendar dates stay deterministic across host timezones.
    const sampleDate = Date.parse("2026-06-14T18:30:00.000Z");
    const utcDateOpts: Intl.DateTimeFormatOptions = {
      month: "short",
      day: "2-digit",
      timeZone: "UTC",
    };
    expect(formatDateTime(sampleDate, utcDateOpts, "en-US")).toBe("Jun 14");
    expect(formatDateTime(sampleDate, utcDateOpts, "de-DE")).toBe("14. Juni");
    expect(formatDateTime(sampleDate, utcDateOpts, "en-GB")).toBe("14 Jun");
    expect(formatDateTime(sampleDate, utcDateOpts, "de-invalid___tag")).toBe("14. Juni");
    expect(formatDateTime(sampleDate, utcDateOpts, "invalid___locale")).toBe("14 Jun");
    expect(formatDateTime(Number.NaN, utcDateOpts, "en-US")).toBe("—");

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
    expect(formatDuration(-5, "en", { style: "compact", includeSeconds: true })).toBe("0 s");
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
    expect(isSafeHttpUrl("https://user:pass@example.com/path")).toBe(false);
    expect(isSafeHttpUrl("https://example.com\\path")).toBe(false);
    expect(isSafeHttpUrl("//example.com/protocol-relative")).toBe(false);
    expect(isSafeHttpUrl("https://example.com/a\nb")).toBe(false);
    expect(isSafeHttpUrl("https://example.com/with space")).toBe(false);
    expect(isSafeHttpUrl('https://example.com/"quote')).toBe(false);
    expect(isSafeHttpUrl("https://example.com/'single")).toBe(false);
    expect(isSafeHttpUrl("https://example.com/<tag>")).toBe(false);
    expect(isSafeHttpUrl("")).toBe(false);
    expect(isSafeHttpUrl(null)).toBe(false);
    expect(isSafeHttpUrl(undefined)).toBe(false);
  });

  it("syncNativeDialogModal uses showModal, defers disconnected refs, and falls back to open attribute", async () => {
    syncNativeDialogModal(undefined);
    const dlg = document.createElement("dialog");
    document.body.appendChild(dlg);
    const deferredDlg = document.createElement("dialog");
    const noShowModalDlg = document.createElement("dialog");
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

      // Disconnected dialog defers showModal to microtask so Lit ref() fires after DOM insertion
      let deferredCalls = 0;
      deferredDlg.showModal = () => {
        deferredCalls += 1;
        deferredDlg.setAttribute("open", "");
      };
      syncNativeDialogModal(deferredDlg);
      expect(deferredCalls).toBe(0);
      document.body.appendChild(deferredDlg);
      await Promise.resolve();
      expect(deferredCalls).toBe(1);
      expect(deferredDlg.hasAttribute("open")).toBe(true);

      // Fallback when showModal is absent (e.g. jsdom)
      Object.defineProperty(noShowModalDlg, "showModal", { configurable: true, value: undefined });
      syncNativeDialogModal(noShowModalDlg);
      expect(noShowModalDlg.hasAttribute("open")).toBe(true);
    } finally {
      dlg.remove();
      deferredDlg.remove();
      noShowModalDlg.remove();
    }
  });

  it("trapDialogFocus traps Tab even with a single focusable button and wraps across multiple", () => {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    const dlg = document.createElement("dialog");
    root.appendChild(dlg);
    document.body.appendChild(host);
    try {
      // Null dialog and non-Tab keys are ignored without preventing default
      const nullDlgTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(root, null, nullDlgTab);
      expect(nullDlgTab.defaultPrevented).toBe(false);

      const nonTab = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
      trapDialogFocus(root, dlg, nonTab);
      expect(nonTab.defaultPrevented).toBe(false);

      // Empty dialog still prevents Tab escape
      const emptyTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(root, dlg, emptyTab);
      expect(emptyTab.defaultPrevented).toBe(true);

      // Single focusable element keeps focus pinned inside dialog (disabled/tabindex=-1 skipped)
      const onlyBtn = document.createElement("button");
      onlyBtn.textContent = "Close";
      const disabledBtn = document.createElement("button");
      disabledBtn.disabled = true;
      const negTabBtn = document.createElement("button");
      negTabBtn.tabIndex = -1;
      dlg.append(onlyBtn, disabledBtn, negTabBtn);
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
  it("uses navigator.clipboard when available and falls back to execCommand with focus restoration", async () => {
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const origExec = Object.getOwnPropertyDescriptor(document, "execCommand");
    const triggerBtn = document.createElement("button");
    document.body.appendChild(triggerBtn);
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

      // 2. Rejected Async Clipboard falls back to execCommand("copy"), cleans up textarea, and restores focus
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async () => {
            throw new Error("permission denied");
          },
        },
      });
      const copied: string[] = [];
      Object.defineProperty(document, "execCommand", {
        configurable: true,
        value: (cmd: string) => {
          const ta = document.querySelector("textarea");
          copied.push(`${cmd}:${ta?.value ?? ""}`);
          return true;
        },
      });
      triggerBtn.focus();
      expect(document.activeElement).toBe(triggerBtn);

      expect(await writeTextToClipboard("fallback-copy")).toBe(true);
      expect(copied).toEqual(["copy:fallback-copy"]);
      expect(document.querySelectorAll("textarea")).toHaveLength(0);
      expect(document.activeElement).toBe(triggerBtn);
    } finally {
      triggerBtn.remove();
      restoreOwnProperty(navigator, "clipboard", origClipboard);
      restoreOwnProperty(document, "execCommand", origExec);
    }
  });

  it("handles missing execCommand, failed/throwing execCommand, and null document.body safely", async () => {
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const origExec = Object.getOwnPropertyDescriptor(document, "execCommand");
    const origBody = Object.getOwnPropertyDescriptor(document, "body");
    try {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });

      // 1. Missing execCommand returns false
      Object.defineProperty(document, "execCommand", { configurable: true, value: undefined });
      expect(await writeTextToClipboard("no-exec")).toBe(false);

      // 2. execCommand returning false cleans up the temporary textarea
      Object.defineProperty(document, "execCommand", { configurable: true, value: () => false });
      expect(await writeTextToClipboard("declined")).toBe(false);
      expect(document.querySelectorAll("textarea")).toHaveLength(0);

      // 3. Throwing execCommand returns false and cleans up the temporary textarea
      Object.defineProperty(document, "execCommand", {
        configurable: true,
        value: () => {
          throw new Error("copy blocked");
        },
      });
      expect(await writeTextToClipboard("throws")).toBe(false);
      expect(document.querySelectorAll("textarea")).toHaveLength(0);

      // 4. Null document.body returns false safely
      Object.defineProperty(document, "execCommand", { configurable: true, value: () => true });
      Object.defineProperty(document, "body", { configurable: true, value: null });
      expect(await writeTextToClipboard("no-body")).toBe(false);
    } finally {
      restoreOwnProperty(document, "body", origBody);
      restoreOwnProperty(navigator, "clipboard", origClipboard);
      restoreOwnProperty(document, "execCommand", origExec);
    }
  });
});

describe("shared card and runtime primitives (format, status, cards/shared, markdown, bullet_gauge, x_axis)", () => {
  it("formats remaining ISO durations, climate context, and wrap-safe trailing words", () => {
    const baseMs = Date.parse("2026-06-01T12:00:00Z");
    expect(formatRemainingFromIso(null, baseMs, "en")).toBeNull();
    expect(formatRemainingFromIso("not-a-date", baseMs, "en")).toBeNull();
    expect(formatRemainingFromIso("2026-06-01T11:59:00Z", baseMs, "en")).toBeNull();
    expect(formatRemainingFromIso("2026-06-01T12:00:00Z", baseMs, "en")).toBeNull();
    expect(formatRemainingFromIso("2026-06-01T12:05:00Z", Number.NaN, "en")).toBeNull();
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
    expect(formatClimateContext({ canopy_rh_pct: 55 }, "en", "")).toBe("55%");
    expect(
      formatClimateContext(
        { canopy_temp_c: Number.NaN, canopy_rh_pct: null, leaf_vpd_kpa: Number.POSITIVE_INFINITY },
        "en",
      ),
    ).toBe("");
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
    expect(resolveAlertMeta("toString" as unknown as OverviewAlertKind)).toEqual({
      severity: "warning",
      icon: "mdi:alert-outline",
    });

    expect(escalateStatusTone("green", [])).toBe("green");
    expect(escalateStatusTone("green", undefined)).toBe("green");
    expect(escalateStatusTone("blue", [{ severity: "error" }])).toBe("red");
    expect(escalateStatusTone("green", [{ severity: "warning" }])).toBe("amber");
    expect(escalateStatusTone("orange", [{ severity: "warning" }])).toBe("orange");
    expect(escalateStatusTone("red", [{ severity: "warning" }])).toBe("red");

    const en = STATUS_CARD_I18N.en;
    expect(resolveStatusTimerMeta("maintenance_pause", en)).toEqual({
      icon: "mdi:pause-circle-outline",
      label: en.timer_maintenance_pause,
    });
    expect(resolveStatusTimerMeta("manual_hold", en)).toEqual({
      icon: "mdi:hand-back-left-outline",
      label: en.timer_manual_hold,
    });
    expect(resolveStatusTimerMeta("inspection_light", en)).toEqual({
      icon: "mdi:flashlight",
      label: en.timer_inspection_light,
    });
    expect(resolveStatusTimerMeta("custom_timer" as StatusTimerKind, en)).toEqual({
      icon: "mdi:timer-outline",
      label: "custom_timer",
    });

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
        manualOverrideNames: ["Exhaust", "", "Heater"],
        labels: en,
      }),
    ).toBe(`${en.held_prefix} Exhaust, Heater`);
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
        state: "cooling_passive",
        title: "Passive Cooling",
        reason: "Exhaust ramping up",
        labels: en,
      }),
    ).toBe("Exhaust ramping up");
    expect(
      resolveStatusSubtitle({
        state: "unavailable",
        title: "Unavailable",
        labels: en,
        fallbackUnavailable: true,
      }),
    ).toBe(en.unavailable_detail);
    expect(
      resolveStatusSubtitle({
        state: "unavailable",
        title: "Unavailable",
        labels: en,
        fallbackUnavailable: false,
      }),
    ).toBe("");
  });

  it("builds standard WS params and resolves field_guide_path precedence", () => {
    expect(buildStandardWsParams("de", {})).toEqual({ language: "de" });
    expect(buildStandardWsParams("en", { growbox: "  ", entity: " sensor.s " })).toEqual({
      language: "en",
      entity_id: "sensor.s",
    });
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
    expect(resolveFieldGuidePath({}, "   ")).toBeNull();
    expect(resolveFieldGuidePath({}, null)).toBeNull();
  });

  it("handles roving tab navigation, RTL mirroring, and post-update focus helpers", async () => {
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

    const prevDocDirAttr = document.documentElement.getAttribute("dir");
    document.documentElement.setAttribute("dir", "rtl");
    try {
      const docRtlEv = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true });
      handleRovingTabKeydown(docRtlEv, ["a", "b", "c"], "a", (next) => rtlSelected.push(next));
      expect(rtlSelected).toEqual(["b", "b", "c", "b"]);
    } finally {
      if (prevDocDirAttr === null) {
        document.documentElement.removeAttribute("dir");
      } else {
        document.documentElement.setAttribute("dir", prevDocDirAttr);
      }
    }

    const twoKeys: readonly string[] = ["a", "b"];
    expect(
      handleRovingTabKeydown(
        new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true }),
        twoKeys,
        "a",
        (next) => selected.push(next),
      ),
    ).toBe(false);
    expect(
      handleRovingTabKeydown(
        new KeyboardEvent("keydown", { key: "ArrowRight" }),
        twoKeys,
        "z",
        (next) => selected.push(next),
      ),
    ).toBe(false);
    expect(
      handleRovingTabKeydown(new KeyboardEvent("keydown", { key: "Tab" }), twoKeys, "a", (next) =>
        selected.push(next),
      ),
    ).toBe(false);
    expect(selected).toEqual(["b"]);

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
    focusAfterUpdate({ ...host, isConnected: false }, ".second");
    focusFirstAvailable({ ...host, isConnected: false }, [".second"]);
    focusAfterUpdate({ ...host, updateComplete: Promise.reject(new Error("aborted")) }, ".second");
    focusFirstAvailable({ ...host, updateComplete: Promise.reject(new Error("aborted")) }, [
      ".second",
    ]);
    await Promise.resolve();
    await Promise.resolve();
    expect(focused).toEqual(["second", "second"]);
  });

  it("renders renderCardHeader and renderDismissibleAlert templates", () => {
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

    render(
      renderCardHeader({
        icon: "mdi:sprout",
        title: "Custom Badges",
        growboxBadge: "Ignored",
        badges: html`<span class="custom-badge">Live</span>`,
      }),
      host,
    );
    expect(host.querySelector(".custom-badge")?.textContent).toBe("Live");
    expect(host.querySelector(".kc-badge")).toBeNull();

    render(
      renderCardHeader({ icon: "mdi:sprout", title: "Plain Header", growboxBadge: "   " }),
      host,
    );
    expect(host.querySelector(".kc-card-header-badges")).toBeNull();

    let dismissed = 0;
    render(
      renderDismissibleAlert({
        message: "Failed",
        dismissLabel: "Close",
        onDismiss: () => {
          dismissed += 1;
        },
      }),
      host,
    );
    expect(host.querySelector(".kc-alert.is-error")?.getAttribute("role")).toBe("alert");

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
  });

  it("renders renderBulletGauge and renderHorizontalAxis templates with clamping and edge alignment", () => {
    const host = document.createElement("div");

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
    expect(host.querySelector(".kc-gauge-needle.is-ok")?.getAttribute("style")).toContain("50.0%");
    gaugeBtn?.click();
    expect(gaugeClicked).toBe(1);

    render(
      renderBulletGauge({
        wrapperClass: "test-gauge-clamped",
        ariaLabel: "Clamped",
        needlePct: 120,
        decimals: 1,
      }),
      host,
    );
    expect(host.querySelector(".kc-gauge-needle")?.getAttribute("style")).toContain("100.0%");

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
      renderBulletGauge({
        wrapperClass: "test-gauge-decorative",
        ariaLabel: "   ",
        needlePct: Number.NaN,
      }),
      host,
    );
    const decorative = host.querySelector("div.test-gauge-decorative");
    expect(decorative?.getAttribute("role")).toBeNull();
    expect(decorative?.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelector(".kc-gauge-needle")).toBeNull();

    render(
      renderHorizontalAxis([
        { pct: 0, label: "00:00", align: "start" },
        { pct: 25, label: "   ", align: "mid" },
        { pct: 50, label: "12:00", align: "mid" },
        { pct: Number.NaN, label: "bad", align: "mid" },
        { pct: 100, label: "24:00", align: "end" },
      ]),
      host,
    );
    expect(host.querySelectorAll(".kc-x-tick")).toHaveLength(4);
    expect(host.querySelector(".kc-x-tick.is-end")).not.toBeNull();
    const labels = Array.from(host.querySelectorAll(".kc-x-lbl")).map((el) => ({
      text: el.textContent,
      cls: el.className,
    }));
    expect(labels).toEqual([
      { text: "00:00", cls: "kc-x-lbl is-start" },
      { text: "12:00", cls: "kc-x-lbl is-mid" },
      { text: "24:00", cls: "kc-x-lbl is-end" },
    ]);
  });
});
