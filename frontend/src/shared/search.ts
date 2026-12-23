/**
 * Shared client-side search normalization and matching across cards
 * (Field Guide Handbook/Glossary/Settings Finder and Settings Hub).
 */

/**
 * Normalize text so hyphen/dash/slash/space variants match identically
 * (e.g., "Pre-Dark-Purge" == "Pre-Dark Purge", "60-60" == "60/60").
 */
export function normalizeSearchText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[-–—_/\u00a0]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function foldUmlautsAndDiacritics(raw: string): string {
  return raw
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function stripDiacriticsOnly(raw: string): string {
  return raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function matchesSearchQuery(haystack: string, rawQuery: string): boolean {
  const q = normalizeSearchText(rawQuery);
  if (!q) return true;
  const normHay = normalizeSearchText(haystack);
  if (normHay.includes(q)) return true;
  // Match both German digraph folding ("ü" -> "ue") and plain ASCII stripping ("ü" -> "u")
  // so users typing either "blueten" or "bluten" find "Blüten".
  const qFolded = foldUmlautsAndDiacritics(q);
  if (foldUmlautsAndDiacritics(normHay).includes(qFolded)) return true;
  const qStripped = stripDiacriticsOnly(q);
  return stripDiacriticsOnly(normHay).includes(qStripped);
}

/**
 * Match multi-word queries where every whitespace-separated token must appear
 * somewhere in the haystack (in any order).
 */
export function matchesSearchTokens(haystack: string, rawQuery: string): boolean {
  const norm = normalizeSearchText(rawQuery);
  if (!norm) return true;
  const tokens = norm.split(" ");
  return tokens.every((token) => matchesSearchQuery(haystack, token));
}
