import { describe, expect, it } from "vitest";
import {
  akfDisplayPercent,
  formatClimateContext,
  formatCompactDecimal,
  formatDashSep,
  formatDateTime,
  formatDecimal,
  formatDuration,
  formatGeneticsLabel,
  formatInteger,
  formatJournalTimestamp,
  formatNumberIntl,
  formatPercent,
  formatQuotes,
  formatRelativeAge,
  formatRemainingFromIso,
  isGermanLang,
  resolveIntlLocale,
  splitTrailingWordForWrap,
} from "../src/shared/format.ts";

describe("shared/format language and typography helpers", () => {
  it("normalizes German and non-German language tags with regions, casing, and whitespace", () => {
    expect(isGermanLang("de")).toBe(true);
    expect(isGermanLang("DE")).toBe(true);
    expect(isGermanLang("de-DE")).toBe(true);
    expect(isGermanLang("de_AT")).toBe(true);
    expect(isGermanLang("de-CH")).toBe(true);
    expect(isGermanLang("  \tDE_ch\n ")).toBe(true);
    expect(isGermanLang("de-Latn-DE")).toBe(true);
    expect(isGermanLang("deu")).toBe(false);
    expect(isGermanLang("en-GB")).toBe(false);
    expect(isGermanLang("   ")).toBe(false);
    expect(isGermanLang("")).toBe(false);
    expect(isGermanLang(null)).toBe(false);
    expect(isGermanLang(undefined)).toBe(false);
  });

  it("resolves canonical BCP-47 Intl locales while preserving regional subtags", () => {
    expect(resolveIntlLocale("de")).toBe("de-DE");
    expect(resolveIntlLocale("  DE  ")).toBe("de-DE");
    expect(resolveIntlLocale("de-DE")).toBe("de-DE");
    expect(resolveIntlLocale("de_AT")).toBe("de-AT");
    expect(resolveIntlLocale("de-CH")).toBe("de-CH");
    expect(resolveIntlLocale("en")).toBe("en-GB");
    expect(resolveIntlLocale("EN")).toBe("en-GB");
    expect(resolveIntlLocale("en_US")).toBe("en-US");
    expect(resolveIntlLocale("fr-FR")).toBe("fr-FR");
    expect(resolveIntlLocale("")).toBe("en-GB");
    expect(resolveIntlLocale("   ")).toBe("en-GB");
    expect(resolveIntlLocale(null)).toBe("en-GB");
    expect(resolveIntlLocale(undefined)).toBe("en-GB");
  });

  it("formats locale-appropriate dash separators and typographic quotation marks", () => {
    expect(formatDashSep("de")).toBe(" – ");
    expect(formatDashSep("de_AT")).toBe(" – ");
    expect(formatDashSep("en")).toBe(" — ");
    expect(formatDashSep(null)).toBe(" — ");

    expect(formatQuotes("Kraut", "de")).toBe("„Kraut“");
    expect(formatQuotes("Kraut", "de-CH")).toBe("„Kraut“");
    expect(formatQuotes("Kraut", "en")).toBe("“Kraut”");
    expect(formatQuotes("Kraut", undefined)).toBe("“Kraut”");
  });
});

describe("shared/format numeric formatters", () => {
  it("handles non-finite values, -0, rounded negative zero, and typographic minus in formatNumberIntl", () => {
    expect(formatNumberIntl(Number.NaN, {}, "en")).toBe("—");
    expect(formatNumberIntl(Number.POSITIVE_INFINITY, {}, "en")).toBe("—");
    expect(formatNumberIntl(Number.NEGATIVE_INFINITY, {}, "de")).toBe("—");

    const twoDecimals: Intl.NumberFormatOptions = {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    };
    expect(formatNumberIntl(0, twoDecimals, "en")).toBe("0.00");
    expect(formatNumberIntl(-0, twoDecimals, "de")).toBe("0,00");
    expect(formatNumberIntl(-0.001, twoDecimals, "en")).toBe("0.00");
    expect(formatNumberIntl(-0.001, twoDecimals, "de")).toBe("0,00");
    expect(formatNumberIntl(-0.4, { maximumFractionDigits: 0 }, "en")).toBe("0");

    expect(formatNumberIntl(-1400, { maximumFractionDigits: 0 }, "en-GB")).toBe("−1,400");
    expect(formatNumberIntl(-1400, { maximumFractionDigits: 0 }, "de-DE")).toBe("−1.400");
    expect(formatNumberIntl(999, { maximumFractionDigits: 0 }, "de-DE")).toBe("999");
    expect(formatNumberIntl(1000, { maximumFractionDigits: 0 }, "de-DE")).toBe("1.000");

    // Currency locales that place the sign after the currency code still normalize `-` to `−`
    const chfOpts: Intl.NumberFormatOptions = {
      style: "currency",
      currency: "CHF",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    };
    expect(formatNumberIntl(-59.07, chfOpts, "de-CH")).toContain("−");
    expect(formatNumberIntl(-59.07, chfOpts, "de-CH")).not.toContain("-");
    expect(formatNumberIntl(-0.001, chfOpts, "de-CH")).toBe(formatNumberIntl(0, chfOpts, "de-CH"));

    const eurOpts: Intl.NumberFormatOptions = {
      style: "currency",
      currency: "EUR",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    };
    expect(formatNumberIntl(-0.001, eurOpts, "de-DE")).toBe(formatNumberIntl(0, eurOpts, "de-DE"));
    expect(formatNumberIntl(-59.07, eurOpts, "nl-NL")).toContain("−");
    expect(formatNumberIntl(-59.07, eurOpts, "nl-NL")).not.toContain("-");

    // Invalid locale tag falls back cleanly; invalid currency still throws to caller fallback
    expect(formatNumberIntl(-1400, { maximumFractionDigits: 0 }, "de-invalid___tag")).toBe(
      "−1.400",
    );
    expect(formatNumberIntl(1400, { maximumFractionDigits: 0 }, "invalid___locale")).toBe("1,400");
    expect(() =>
      formatNumberIntl(10, { style: "currency", currency: "INVALID_CUR" }, "en"),
    ).toThrow(RangeError);
  });

  it("evicts _numberFmtCache cleanly when exceeding the 64-entry cap", () => {
    let distinctCount = 0;
    for (let minInt = 1; minInt <= 4; minInt += 1) {
      for (let maxFrac = 0; maxFrac < 20; maxFrac += 1) {
        const formatted = formatNumberIntl(
          1234.5,
          { minimumIntegerDigits: minInt, maximumFractionDigits: maxFrac },
          "en-GB",
        );
        expect(formatted.length).toBeGreaterThan(0);
        distinctCount += 1;
      }
    }
    expect(distinctCount).toBeGreaterThan(64);
    expect(formatNumberIntl(1400, { maximumFractionDigits: 0 }, "de-DE")).toBe("1.400");
  });

  it("formats integers symmetrically across rounding, -0, nullish, and grouping boundaries", () => {
    expect(formatInteger(null, "en")).toBe("—");
    expect(formatInteger(undefined, "de")).toBe("—");
    expect(formatInteger(Number.NaN, "en")).toBe("—");
    expect(formatInteger(Number.POSITIVE_INFINITY, "en")).toBe("—");
    expect(formatInteger(Number.NEGATIVE_INFINITY, "de")).toBe("—");
    expect(formatInteger(-0, "en")).toBe("0");
    expect(formatInteger(-0.4, "de")).toBe("0");
    expect(formatInteger(0.5, "en")).toBe("1");
    expect(formatInteger(-0.5, "en")).toBe("−1");
    expect(formatInteger(999, "en-GB")).toBe("999");
    expect(formatInteger(1000, "en-GB")).toBe("1,000");
    expect(formatInteger(1000, "de-DE")).toBe("1.000");
    expect(formatInteger(-10000, "de-DE")).toBe("−10.000");
  });

  it("formats fixed decimals, compact decimals, and percentages safely for bad decimals and signs", () => {
    expect(formatDecimal(Number.NaN, 1, "en")).toBe("—");
    expect(formatDecimal(Number.POSITIVE_INFINITY, 1, "de")).toBe("—");
    expect(formatDecimal(Number.NEGATIVE_INFINITY, 1, "en")).toBe("—");
    expect(formatDecimal(-0, 1, "en")).toBe("0.0");
    expect(formatDecimal(-0.04, 1, "en")).toBe("0.0");
    expect(formatDecimal(-0.04, 1, "de")).toBe("0,0");
    expect(formatDecimal(-0.06, 1, "en")).toBe("−0.1");
    expect(formatDecimal(-12.4, 1, "de_AT")).toBe("−12,4");
    expect(formatDecimal(12.4, -2, "en")).toBe("12");
    expect(formatDecimal(12.4, Number.NaN, "de")).toBe("12");
    expect(formatDecimal(12.4, Number.POSITIVE_INFINITY, "en")).toBe("12");
    expect(formatDecimal(12.46, 1.9, "en")).toBe("12.5");
    expect(formatDecimal(1.5, 150, "en").startsWith("1.500")).toBe(true);
    expect(formatDecimal(12.4, 1, null)).toBe("12.4");

    expect(formatCompactDecimal(Number.NaN, 2, "en")).toBe("—");
    expect(formatCompactDecimal(Number.NEGATIVE_INFINITY, 2, "de")).toBe("—");
    expect(formatCompactDecimal(-0, 2, "en")).toBe("0");
    expect(formatCompactDecimal(-0.0001, 2, "en")).toBe("0");
    expect(formatCompactDecimal(-0.0001, 0, "de")).toBe("0");
    expect(formatCompactDecimal(-1.5, 2, "de")).toBe("−1,5");
    expect(formatCompactDecimal(-1.5, 2, "en")).toBe("−1.5");
    expect(formatCompactDecimal(1.05, 4, "en")).toBe("1.05");
    expect(formatCompactDecimal(100, 2, "de")).toBe("100");
    expect(formatCompactDecimal(12.4, -3, "en")).toBe("12");
    expect(formatCompactDecimal(12.4, Number.NaN, "de")).toBe("12");

    expect(formatPercent(Number.NaN, 1, "en")).toBe("—");
    expect(formatPercent(Number.POSITIVE_INFINITY, 1, "de")).toBe("—");
    expect(formatPercent(-0.04, 1, "en")).toBe("0.0%");
    expect(formatPercent(-0.04, 1, "de")).toBe("0,0\u00a0%");
    expect(formatPercent(-5.2, 1, "en")).toBe("−5.2%");
    expect(formatPercent(-5.2, 1, "de-CH")).toBe("−5,2\u00a0%");
    expect(formatPercent(54.4, -1, "en")).toBe("54%");
  });

  it("floors AKF display percent safely without crossing thresholds prematurely", () => {
    expect(akfDisplayPercent(Number.NaN)).toBe(0);
    expect(akfDisplayPercent(Number.POSITIVE_INFINITY)).toBe(0);
    expect(akfDisplayPercent(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(akfDisplayPercent(-5)).toBe(0);
    expect(Object.is(akfDisplayPercent(-0), 0)).toBe(true);
    expect(akfDisplayPercent(79.99)).toBe(79);
    expect(akfDisplayPercent(94.99)).toBe(94);
    expect(akfDisplayPercent(105.8)).toBe(105);
  });
});

describe("shared/format date, time, duration, and countdown formatters", () => {
  it("handles Date(NaN), out-of-range timestamps, UTC vs DST time zones, and cache eviction in formatDateTime", () => {
    const timeOpts: Intl.DateTimeFormatOptions = {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: "UTC",
    };

    expect(formatDateTime(new Date(Number.NaN), timeOpts, "en")).toBe("—");
    expect(formatDateTime(Number.NaN, timeOpts, "en")).toBe("—");
    expect(formatDateTime(Number.POSITIVE_INFINITY, timeOpts, "de")).toBe("—");
    expect(formatDateTime(Number.NEGATIVE_INFINITY, timeOpts, "en")).toBe("—");
    // Finite epoch ms outside ECMAScript ±8.64e15 range must return "—" instead of throwing RangeError
    expect(formatDateTime(1e16, timeOpts, "en")).toBe("—");
    expect(formatDateTime(-1e16, timeOpts, "de")).toBe("—");

    const epoch = new Date("2026-03-29T00:30:00.000Z");
    expect(formatDateTime(epoch, timeOpts, "en")).toBe("00:30");

    // Europe/Berlin spring-forward (2026-03-29 01:00Z: 01:30 CET -> 03:30 CEST)
    const berlinOpts: Intl.DateTimeFormatOptions = {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZone: "Europe/Berlin",
    };
    expect(formatDateTime(Date.parse("2026-03-29T00:30:00.000Z"), berlinOpts, "de-DE")).toBe(
      "01:30",
    );
    expect(formatDateTime(Date.parse("2026-03-29T01:30:00.000Z"), berlinOpts, "de-DE")).toBe(
      "03:30",
    );
    // Europe/Berlin fall-back (2026-10-25 01:00Z: 02:30 CEST -> 02:30 CET)
    expect(formatDateTime(Date.parse("2026-10-25T00:30:00.000Z"), berlinOpts, "de-DE")).toBe(
      "02:30",
    );
    expect(formatDateTime(Date.parse("2026-10-25T01:30:00.000Z"), berlinOpts, "de-DE")).toBe(
      "02:30",
    );

    // Fill _dateFmtCache past 64 distinct keys to verify safe eviction
    const sampleTs = Date.parse("2026-06-14T18:30:00.000Z");
    const tzOffsets = ["UTC", "Europe/Berlin", "America/New_York", "Asia/Tokyo"];
    const styles: Array<"numeric" | "2-digit"> = ["numeric", "2-digit"];
    const hourCycles: Array<"h11" | "h12" | "h23" | "h24"> = ["h11", "h12", "h23", "h24"];
    let count = 0;
    for (const timeZone of tzOffsets) {
      for (const hour of styles) {
        for (const minute of styles) {
          for (const hourCycle of hourCycles) {
            for (const locale of ["en-GB", "de-DE"]) {
              const out = formatDateTime(sampleTs, { hour, minute, hourCycle, timeZone }, locale);
              expect(out.length).toBeGreaterThan(0);
              count += 1;
            }
          }
        }
      }
    }
    expect(count).toBeGreaterThan(64);
  });

  it("formats durations across zero, negative, non-finite, huge, and 59.9s rollover boundaries", () => {
    expect(formatDuration(0, "en")).toBe("0 min");
    expect(formatDuration(0, "de")).toBe("0\u00a0Min.");
    expect(formatDuration(0, "en", { style: "compact" })).toBe("0m");
    expect(formatDuration(-15, "en")).toBe("0 min");
    expect(formatDuration(Number.NaN, "en")).toBe("0 min");
    expect(formatDuration(Number.POSITIVE_INFINITY, "de")).toBe("0\u00a0Min.");
    expect(formatDuration(Number.NEGATIVE_INFINITY, "en", { includeSeconds: true })).toBe("0 s");
    expect(formatDuration(-0, "de", { includeSeconds: true })).toBe("0\u00a0s");

    // 59.9s rollover cleanly transitions to 1 min / 1m instead of 60 s or 1m 0s
    expect(formatDuration(59.4, "en", { style: "compact", includeSeconds: true })).toBe("59 s");
    expect(formatDuration(59.4, "de", { style: "compact", includeSeconds: true })).toBe(
      "59\u00a0s",
    );
    expect(formatDuration(59.9, "en", { style: "compact", includeSeconds: true })).toBe("1m");
    expect(formatDuration(59.9, "en", { style: "spaced", includeSeconds: true })).toBe("1 min");
    expect(formatDuration(59.9, "de", { style: "compact", includeSeconds: true })).toBe(
      "1\u00a0Min.",
    );
    expect(formatDuration(119.6, "en", { style: "compact", includeSeconds: true })).toBe("2m");
    expect(formatDuration(3599, "en", { style: "compact", includeSeconds: true })).toBe("59m 59s");
    expect(formatDuration(3599.6, "en", { style: "compact", includeSeconds: true })).toBe("1h");

    // Exact hours, >= 24h without vs with includeDays, and very large durations
    expect(formatDuration(7200, "en")).toBe("2 h");
    expect(formatDuration(7200, "de")).toBe("2\u00a0Std.");
    expect(formatDuration(27 * 3600, "en")).toBe("27 h");
    expect(formatDuration(27 * 3600, "en", { includeDays: true })).toBe("1 d 3 h");
    expect(formatDuration(24 * 3600, "en", { includeDays: true })).toBe("1 d");
    expect(formatDuration(27 * 3600, "de", { includeDays: true })).toBe("1\u00a0T. 3\u00a0Std.");
    expect(formatDuration(1e12, "en", { includeDays: true })).toBe("11574074 d 1 h");
  });

  it("formats relative ages across all buckets, invalid inputs, future skew, and DST", () => {
    const baseMs = Date.parse("2026-06-14T12:00:00.000Z");
    const templates = {
      justNow: "just now",
      minutes: "{m} min ago",
      hours: "{h} h ago",
      hoursMinutes: "{h} h {m} min ago",
      days: "{d} d ago",
    };
    const templatesNoHm = {
      justNow: "just now",
      minutes: "{m} min ago",
      hours: "{h} h ago",
      days: "{d} d ago",
    };

    expect(formatRelativeAge(null, baseMs, templates)).toBeNull();
    expect(formatRelativeAge(undefined, baseMs, templates)).toBeNull();
    expect(formatRelativeAge("", baseMs, templates)).toBeNull();
    expect(formatRelativeAge("not-an-iso", baseMs, templates)).toBeNull();
    expect(formatRelativeAge("2026-06-14T11:50:00.000Z", Number.NaN, templates)).toBeNull();
    expect(
      formatRelativeAge("2026-06-14T11:50:00.000Z", Number.POSITIVE_INFINITY, templates),
    ).toBeNull();
    expect(
      formatRelativeAge("2026-06-14T11:50:00.000Z", Number.NEGATIVE_INFINITY, templates),
    ).toBeNull();

    expect(formatRelativeAge("2026-06-14T12:05:00.000Z", baseMs, templates)).toBe("just now");
    expect(formatRelativeAge("2026-06-14T11:59:01.000Z", baseMs, templates)).toBe("just now");
    expect(formatRelativeAge("2026-06-14T11:59:00.000Z", baseMs, templates)).toBe("1 min ago");
    expect(formatRelativeAge("2026-06-14T10:00:00.000Z", baseMs, templates)).toBe("2 h ago");
    expect(formatRelativeAge("2026-06-14T10:15:00.000Z", baseMs, templates)).toBe("1 h 45 min ago");
    expect(formatRelativeAge("2026-06-14T10:15:00.000Z", baseMs, templatesNoHm)).toBe("1 h ago");
    expect(formatRelativeAge("2026-06-12T12:00:00.000Z", baseMs, templates)).toBe("2 d ago");

    // Across Europe/Berlin spring-forward DST jump, elapsed UTC time is still 1 h (not 2 h)
    const dstNow = Date.parse("2026-03-29T03:30:00+02:00");
    expect(formatRelativeAge("2026-03-29T01:30:00+01:00", dstNow, templates)).toBe("1 h ago");
  });

  it("formats journal timestamps and falls back safely for blank or malformed strings", () => {
    expect(formatJournalTimestamp(null, "en")).toBe("");
    expect(formatJournalTimestamp(undefined, "de")).toBe("");
    expect(formatJournalTimestamp("", "en")).toBe("");
    expect(formatJournalTimestamp("   ", "de")).toBe("");
    expect(formatJournalTimestamp("2026-99-99T18:30:00Z", "en")).toBe("2026-99-99 18:30");

    const formatted = formatJournalTimestamp(" 2026-06-14T18:30:00.000Z ", "de");
    expect(formatted.length).toBeGreaterThan(0);
    expect(formatJournalTimestamp("2026-06-14T18:30:00.000Z", null)).toBe(
      formatJournalTimestamp("2026-06-14T18:30:00.000Z", "en"),
    );
  });

  it("formats remaining ISO countdowns cleanly across invalid clocks, sub-minute rollovers, and DST", () => {
    const baseMs = Date.parse("2026-06-14T12:00:00.000Z");
    expect(formatRemainingFromIso(null, baseMs, "en")).toBeNull();
    expect(formatRemainingFromIso("bad-iso", baseMs, "en")).toBeNull();
    expect(formatRemainingFromIso("2026-06-14T12:00:00.000Z", baseMs, "en")).toBeNull();
    expect(formatRemainingFromIso("2026-06-14T11:59:59.000Z", baseMs, "en")).toBeNull();
    expect(formatRemainingFromIso("2026-06-14T12:05:00.000Z", Number.NaN, "en")).toBeNull();
    expect(
      formatRemainingFromIso("2026-06-14T12:05:00.000Z", Number.NEGATIVE_INFINITY, "en"),
    ).toBeNull();
    expect(
      formatRemainingFromIso("2026-06-14T12:05:00.000Z", Number.POSITIVE_INFINITY, "en"),
    ).toBeNull();

    // 1 ms remaining still rounds up to 1 s with includeSeconds instead of showing 0 s
    expect(
      formatRemainingFromIso("2026-06-14T12:00:00.001Z", baseMs, "en", {
        style: "compact",
        includeSeconds: true,
      }),
    ).toBe("1 s");
    // 59.5 s rolls over cleanly to 1m when seconds are displayed
    expect(
      formatRemainingFromIso("2026-06-14T12:00:59.500Z", baseMs, "en", {
        style: "compact",
        includeSeconds: true,
      }),
    ).toBe("1m");
    // lessThanMinuteLabel triggers below 60_000 ms and yields to formatted duration at >= 60_000 ms
    expect(
      formatRemainingFromIso("2026-06-14T12:00:59.500Z", baseMs, "en", {
        lessThanMinuteLabel: "< 1 min",
      }),
    ).toBe("< 1 min");
    expect(
      formatRemainingFromIso("2026-06-14T12:01:00.000Z", baseMs, "en", {
        lessThanMinuteLabel: "< 1 min",
      }),
    ).toBe("1 min");

    // DST fall-back: 02:30+02:00 to 02:30+01:00 is 1 real hour
    const dstStart = Date.parse("2026-10-25T02:30:00+02:00");
    expect(formatRemainingFromIso("2026-10-25T02:30:00+01:00", dstStart, "de")).toBe("1\u00a0Std.");
  });
});

describe("shared/format climate context, text wrapping, and genetics helpers", () => {
  it("formats climate context with default language, empty units, and rounded -0 values", () => {
    expect(formatClimateContext({ canopy_temp_c: -0.04, canopy_rh_pct: -0.4 })).toBe(
      "0.0\u00a0°C · 0% RH",
    );
    expect(formatClimateContext({ canopy_rh_pct: 58 }, "en", "")).toBe("58%");
    expect(formatClimateContext({ canopy_rh_pct: 58 }, "de", "")).toBe("58\u00a0%");
    expect(
      formatClimateContext(
        { canopy_temp_c: Number.NaN, canopy_rh_pct: null, leaf_vpd_kpa: 1.12 },
        null,
      ),
    ).toBe("1.12\u00a0kPa");
  });

  it("splits trailing words cleanly for inline icons", () => {
    expect(splitTrailingWordForWrap("")).toEqual({ prefix: "", tail: "" });
    expect(splitTrailingWordForWrap("   ")).toEqual({ prefix: "", tail: "" });
    expect(splitTrailingWordForWrap("Optimal")).toEqual({ prefix: "", tail: "Optimal" });
    expect(splitTrailingWordForWrap("Line one\nLine two")).toEqual({
      prefix: "Line one\nLine ",
      tail: "two",
    });
  });

  it("formats autoflower, photoperiod, blank, and trimmed custom genetics identifiers", () => {
    const labels = {
      genetics_autoflower: "Autoflower",
      genetics_photoperiod: "Photoperiodisch",
    } as const;

    expect(formatGeneticsLabel(null, labels)).toBeNull();
    expect(formatGeneticsLabel(undefined, labels)).toBeNull();
    expect(formatGeneticsLabel("", labels)).toBeNull();
    expect(formatGeneticsLabel("   ", labels)).toBeNull();
    expect(formatGeneticsLabel("  AutoFlower ", labels)).toBe("Autoflower");
    expect(formatGeneticsLabel("PHOTOPERIOD", labels)).toBe("Photoperiodisch");
    expect(formatGeneticsLabel("  Fast Version  ", labels)).toBe("Fast Version");
  });
});
