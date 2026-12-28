import { describe, expect, it } from "vitest";
import { matchesSearchTokens } from "../src/shared/search.ts";

describe("shared/search — matchesSearchTokens", () => {
  it("treats empty, whitespace-only, and separator-only queries as match-all and rejects non-empty queries on empty haystacks", () => {
    expect(matchesSearchTokens("Leaf VPD", "")).toBe(true);
    expect(matchesSearchTokens("", "")).toBe(true);
    expect(matchesSearchTokens("Leaf VPD", "   \t\n\u00a0\u202f  ")).toBe(true);
    expect(matchesSearchTokens("Leaf VPD", "--- / ___ – — \u2212 \u2010")).toBe(true);

    expect(matchesSearchTokens("", "vpd")).toBe(false);
    expect(matchesSearchTokens("   \t\u00a0  ", "vpd")).toBe(false);
    expect(matchesSearchTokens("---/___", "vpd")).toBe(false);
  });

  it("normalizes German umlauts, Eszett (ß/ẞ), digraph folding, ASCII stripping, and NFD inputs symmetrically", () => {
    // Case-insensitive exact matches including uppercase Eszett (U+1E9E)
    expect(matchesSearchTokens("Lüftung", "LÜFTUNG")).toBe(true);
    expect(matchesSearchTokens("Gießen", "GIEẞEN")).toBe(true);
    expect(matchesSearchTokens("GIEẞEN", "gießen")).toBe(true);
    expect(matchesSearchTokens("Äpfel Öl Übung", "äpfel öl übung")).toBe(true);

    // Bidirectional German digraph folding (ä/ö/ü/ß/ẞ <-> ae/oe/ue/ss)
    expect(matchesSearchTokens("Lüftung", "lueftung")).toBe(true);
    expect(matchesSearchTokens("Lueftung", "Lüftung")).toBe(true);
    expect(matchesSearchTokens("Gießen", "giessen")).toBe(true);
    expect(matchesSearchTokens("Giessen", "Gießen")).toBe(true);
    expect(matchesSearchTokens("GIEẞEN", "giessen")).toBe(true);
    expect(matchesSearchTokens("Giessen", "GIEẞEN")).toBe(true);
    expect(matchesSearchTokens("Nährstoffbrand (Blattspitzen)", "Naehrstoffbrand")).toBe(true);
    expect(matchesSearchTokens("Blätterdach Höhe", "blaetterdach hoehe")).toBe(true);

    // Plain ASCII stripping (ä/ö/ü -> a/o/u) including words combining umlauts and Eszett
    expect(matchesSearchTokens("Lüftung", "luftung")).toBe(true);
    expect(matchesSearchTokens("Blüten", "bluten")).toBe(true);
    expect(matchesSearchTokens("Zeltgröße", "zeltgroesse")).toBe(true);
    expect(matchesSearchTokens("Zeltgröße", "zeltgrosse")).toBe(true);
    expect(matchesSearchTokens("Grosse", "Größe")).toBe(true);
    expect(matchesSearchTokens("gleichmäßig", "gleichmassig")).toBe(true);
    expect(matchesSearchTokens("übermäßiges Wachstum", "ubermassig")).toBe(true);
    expect(matchesSearchTokens("großzügig ausschneiden", "grosszugig")).toBe(true);

    // Incremental prefix typing across umlaut + Eszett boundaries stays matched
    for (const prefix of ["zeltgr", "zeltgro", "zeltgros", "zeltgross", "zeltgrosse"]) {
      expect(matchesSearchTokens("Zeltgröße", prefix)).toBe(true);
    }

    // NFD-decomposed umlauts and accents in haystack and query (e.g. macOS clipboard text)
    expect(matchesSearchTokens("Lu\u0308ftung", "lueftung")).toBe(true);
    expect(matchesSearchTokens("Lu\u0308ftung", "luftung")).toBe(true);
    expect(matchesSearchTokens("Lu\u0308ftung", "Lüftung")).toBe(true);
    expect(matchesSearchTokens("Lueftung", "Lu\u0308ftung")).toBe(true);
    expect(matchesSearchTokens("U\u0308BERMA\u0308ẞIG", "uebermaessig")).toBe(true);
    expect(matchesSearchTokens("U\u0308BERMA\u0308ẞIG", "ubermassig")).toBe(true);
    expect(matchesSearchTokens("Zeltgro\u0308ße", "zeltgrosse")).toBe(true);
    expect(matchesSearchTokens("Zeltgröße", "Zeltgro\u0308sse")).toBe(true);

    // Non-German Latin diacritics
    expect(matchesSearchTokens("Crème brûlée Gélato Piña", "creme brulee gelato pina")).toBe(true);
    expect(matchesSearchTokens("E\u0301clair", "eclair")).toBe(true);

    // Avoid false positives when neither umlaut nor digraph matches
    expect(matchesSearchTokens("Bluten", "blueten")).toBe(false);
    expect(matchesSearchTokens("KrautControl", "blüte")).toBe(false);
  });

  it("normalizes Unicode compatibility glyphs such as subscripts, superscripts, units, ligatures, and fullwidth text", () => {
    expect(matchesSearchTokens("CO₂-Sensor", "co2")).toBe(true);
    expect(matchesSearchTokens("co2 ppm target", "CO₂")).toBe(true);
    expect(matchesSearchTokens("Bittersalz (MgSO₄)", "mgso4")).toBe(true);
    expect(matchesSearchTokens("Absolute Luftfeuchte (g/m³)", "g/m3")).toBe(true);
    expect(matchesSearchTokens("Absolute Luftfeuchte (g/m³)", "m3")).toBe(true);
    expect(matchesSearchTokens("DLI (mol/m²/d)", "mol/m2/d")).toBe(true);
    expect(matchesSearchTokens("Bindungsplätze Ca²⁺/Mg²⁺", "ca2+ mg2+")).toBe(true);
    expect(matchesSearchTokens("900 µmol/m²/s", "μmol m2")).toBe(true);
    expect(matchesSearchTokens("24 ℃ Zieltemperatur", "24 °c")).toBe(true);
    expect(matchesSearchTokens("24 °C Zieltemperatur", "24 ℃")).toBe(true);
    expect(matchesSearchTokens("Aktivkohleﬁlter", "filter")).toBe(true);
    expect(matchesSearchTokens("ＶＰＤ Target", "vpd")).toBe(true);
    expect(matchesSearchTokens("½ Stunde", "1/2 stunde")).toBe(true);
  });

  it("handles hyphen/dash/slash separators, multi-word ordering, and multi-token folding/stripping cache reuse", () => {
    expect(matchesSearchTokens("Pre-Dark Purge", "Pre-Dark-Purge")).toBe(true);
    expect(matchesSearchTokens("Pre\u2011Dark\u2011Purge", "pre dark purge")).toBe(true);
    expect(matchesSearchTokens("pre_dark/purge", "PRE—DARK–PURGE")).toBe(true);
    expect(matchesSearchTokens("60/60-Trocknung", "60-60 trocknung")).toBe(true);
    expect(matchesSearchTokens("typically \u22121.5 to \u22122.0 °C", "-1.5 -2.0")).toBe(true);

    // Out-of-order multi-token matching and short-circuit on missing token
    expect(matchesSearchTokens("Pre-Dark Purge vor Licht-aus", "licht purge pre")).toBe(true);
    expect(matchesSearchTokens("Pre-Dark Purge vor Licht-aus", "licht purge fehlt")).toBe(false);

    // Multiple tokens in one query exercising cached foldedHay and strippedHay reuse
    expect(matchesSearchTokens("Blätterdach Lüftung Gießen", "blaetterdach lueftung giessen")).toBe(
      true,
    );
    expect(matchesSearchTokens("Blüten Zeltgröße Lüftung", "bluten zeltgrosse luftung")).toBe(true);
    expect(
      matchesSearchTokens("CO₂-Sensor am Blätterdach (Zeltgröße)", "co2 blaetterdach zeltgrosse"),
    ).toBe(true);
  });

  it("handles lone combining marks, regex metacharacters, emojis, and very long queries safely", () => {
    // Lone combining marks must not vacuously match via empty folded tokens
    expect(matchesSearchTokens("Leaf VPD", "\u0308")).toBe(false);
    expect(matchesSearchTokens("Leaf VPD", "\u0301\u0308")).toBe(false);
    expect(matchesSearchTokens("Leaf VPD", "vpd \u0308")).toBe(false);
    expect(matchesSearchTokens("", "\u0308")).toBe(false);
    // "q" + combining diaeresis has no precomposed NFKC form, so exact matching still finds it
    expect(matchesSearchTokens("q\u0308", "\u0308")).toBe(true);

    // Regex special characters match literally without throwing or acting as patterns
    expect(
      matchesSearchTokens("Leaf-VPD (kPa) [0-9]+ a.*b c++ ^start$ foo\\bar a|b", "(kPa)"),
    ).toBe(true);
    expect(matchesSearchTokens("Leaf-VPD (kPa) [0-9]+ a.*b c++ ^start$ foo\\bar a|b", "a.*b")).toBe(
      true,
    );
    expect(matchesSearchTokens("axxxb", "a.*b")).toBe(false);
    expect(matchesSearchTokens("foo t bar", "[0-9]+")).toBe(false);
    expect(matchesSearchTokens("c++ foo\\bar ^start$", "c++ foo\\bar ^start$")).toBe(true);

    // Surrogate-pair emojis
    expect(matchesSearchTokens("🌱 Lüftung geprüft 💧", "🌱 lueftung")).toBe(true);
    expect(matchesSearchTokens("🌱 Lüftung geprüft 💧", "🔥")).toBe(false);

    // Very long queries and haystacks (deduplicated tokens + single haystack normalization)
    const longHaystack = `${"Blüten Zeltgröße CO₂-Sensor ".repeat(400)}Endmarke`;
    const repeatedQuery = `${"zeltgrosse ".repeat(2000)}endmarke`;
    expect(matchesSearchTokens(longHaystack, repeatedQuery)).toBe(true);

    const distinctTokens = Array.from({ length: 300 }, (_, i) => `tok${i}`);
    const distinctHaystack = distinctTokens.join(" ");
    expect(matchesSearchTokens(distinctHaystack, distinctTokens.join(" "))).toBe(true);
    expect(matchesSearchTokens(distinctHaystack, `${distinctTokens.join(" ")} missing`)).toBe(
      false,
    );
    expect(matchesSearchTokens("VPD", "-–—_/ ".repeat(2000))).toBe(true);
  });
});
