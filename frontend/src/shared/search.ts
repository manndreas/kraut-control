/**
 * Shared client-side search normalization and matching across cards
 * (Field Guide, Settings Hub, and Journal).
 */

const GERMAN_DIGRAPHS: Readonly<Record<string, string>> = {
  ä: "ae",
  ö: "oe",
  ü: "ue",
  ß: "ss",
};

/**
 * Normalize text so compatibility glyphs, casing, and hyphen/dash/slash/space
 * variants match identically (e.g., "CO₂" == "co2", "Pre-Dark-Purge" == "Pre-Dark Purge",
 * "60-60" == "60/60").
 */
function normalizeSearchText(raw: string): string {
  // NFKC before toLowerCase so compatibility glyphs expanding to uppercase (e.g. "℃" -> "°C")
  // and NFD-decomposed umlauts ("u\u0308" -> "ü") normalize cleanly before case and digraph folding.
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[-–—\u2010\u2212_/\u2044]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function foldUmlautsAndDiacritics(normalized: string): string {
  return normalized
    .replace(/[äöüß]/g, (ch) => GERMAN_DIGRAPHS[ch])
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function stripDiacriticsAndSharpS(normalized: string): string {
  // Fold "ß" -> "ss" alongside plain diacritic stripping so ASCII queries like "zeltgrosse"
  // or "gleichmassig" match words combining umlauts and Eszett ("Zeltgröße", "gleichmäßig").
  return normalized
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * Match multi-word queries where every whitespace-separated token must appear
 * somewhere in the haystack (in any order).
 */
export function matchesSearchTokens(haystack: string, rawQuery: string): boolean {
  const normQuery = normalizeSearchText(rawQuery);
  if (!normQuery) return true;
  const normHay = normalizeSearchText(haystack);
  if (!normHay) return false;

  // Deduplicate repeated tokens and lazily cache folded/stripped haystack variants so
  // multi-token and long queries normalize the haystack at most once per tier.
  const tokens = new Set(normQuery.split(" "));
  let foldedHay: string | null = null;
  let strippedHay: string | null = null;

  for (const token of tokens) {
    if (normHay.includes(token)) continue;

    // Match both German digraph folding ("ü" -> "ue") and plain ASCII stripping ("ü" -> "u")
    // so users typing either "blueten" or "bluten" find "Blüten". Guard non-empty folded tokens
    // so lone combining marks never vacuously match via `includes("")`.
    const qFolded = foldUmlautsAndDiacritics(token);
    if (!qFolded) return false;
    foldedHay ??= foldUmlautsAndDiacritics(normHay);
    if (foldedHay.includes(qFolded)) continue;

    const qStripped = stripDiacriticsAndSharpS(token);
    strippedHay ??= stripDiacriticsAndSharpS(normHay);
    if (strippedHay.includes(qStripped)) continue;

    return false;
  }

  return true;
}
