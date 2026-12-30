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

/**
 * Headline-first relevance tier returned by `rankSearchMatch`:
 * - `0`: exact headline/title match (or empty query)
 * - `1`: prefix headline/title match
 * - `2`: contiguous substring match inside headline/title
 * - `3`: all query tokens present in headline/title (non-contiguous / reordered)
 * - `4`: match only in secondary keywords/body text
 * - `-1`: no match
 */
export type SearchMatchRank = -1 | 0 | 1 | 2 | 3 | 4;

interface NormalizedQueryForms {
  readonly raw: string;
  readonly norm: string;
  readonly folded: string;
  readonly stripped: string;
}

function _buildQueryForms(rawQuery: string): NormalizedQueryForms | null {
  const norm = normalizeSearchText(rawQuery);
  if (!norm) return null;
  return {
    raw: rawQuery,
    norm,
    folded: foldUmlautsAndDiacritics(norm),
    stripped: stripDiacriticsAndSharpS(norm),
  };
}

function _rankSingleTitle(rawTitle: string, q: NormalizedQueryForms): SearchMatchRank {
  const normTitle = normalizeSearchText(rawTitle);
  if (!normTitle) return -1;

  const foldedTitle = q.folded ? foldUmlautsAndDiacritics(normTitle) : "";
  const strippedTitle = q.stripped ? stripDiacriticsAndSharpS(normTitle) : "";

  if (
    normTitle === q.norm ||
    (q.folded && foldedTitle === q.folded) ||
    (q.stripped && strippedTitle === q.stripped)
  ) {
    return 0;
  }
  if (
    normTitle.startsWith(q.norm) ||
    (q.folded && foldedTitle.startsWith(q.folded)) ||
    (q.stripped && strippedTitle.startsWith(q.stripped))
  ) {
    return 1;
  }
  if (
    normTitle.includes(q.norm) ||
    (q.folded && foldedTitle.includes(q.folded)) ||
    (q.stripped && strippedTitle.includes(q.stripped))
  ) {
    return 2;
  }
  if (matchesSearchTokens(rawTitle, q.raw)) {
    return 3;
  }
  return -1;
}

/**
 * Score an item against `rawQuery` so headline/title matches always rank ahead
 * of keyword/body matches (`0` exact -> `1` prefix -> `2` substring -> `3` all-tokens
 * in headline -> `4` body/keyword match; `-1` when unmatched).
 */
export function rankSearchMatch(
  titles: string | readonly string[],
  body: string,
  rawQuery: string,
): SearchMatchRank {
  const q = _buildQueryForms(rawQuery);
  if (!q) return 0;

  const titleList = typeof titles === "string" ? [titles] : titles;
  let bestTitleRank: SearchMatchRank = -1;
  for (const title of titleList) {
    const rank = _rankSingleTitle(title, q);
    if (rank !== -1 && (bestTitleRank === -1 || rank < bestTitleRank)) {
      bestTitleRank = rank;
      if (bestTitleRank === 0) return 0;
    }
  }
  if (bestTitleRank !== -1) {
    return bestTitleRank;
  }

  const combined = [...titleList, body].filter(Boolean).join(" ");
  return matchesSearchTokens(combined, rawQuery) ? 4 : -1;
}

/**
 * Filter and sort `items` by headline-first search relevance while preserving the
 * caller's existing order as a deterministic tie-break within every tier.
 */
export function filterAndRankBySearch<T>(
  items: readonly T[],
  rawQuery: string,
  getFields: (item: T) => { readonly titles: string | readonly string[]; readonly body: string },
): T[] {
  const q = _buildQueryForms(rawQuery);
  if (!q) return [...items];

  const scored: Array<{ readonly item: T; readonly rank: SearchMatchRank; readonly idx: number }> =
    [];
  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    const { titles, body } = getFields(item);
    const rank = rankSearchMatch(titles, body, rawQuery);
    if (rank !== -1) {
      scored.push({ item, rank, idx });
    }
  }
  scored.sort((a, b) => a.rank - b.rank || a.idx - b.idx);
  return scored.map((entry) => entry.item);
}
