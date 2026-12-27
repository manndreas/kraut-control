/**
 * Shared camera snapshot URL resolver for Overview and Camera cards.
 */

import type { HassEntityState } from "../types.ts";

// Forbid whitespace, backslashes, HTML-breaking chars, and ASCII control chars so
// WHATWG URL stripping (\t/\n/\r) or slash normalization (\) cannot forge an external host.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject ASCII control chars including NUL and CRLF
const _UNSAFE_URL_CHARS_RE = /[\s\\<>"'`\u0000-\u001f\u007f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject percent-encoded ASCII control chars after path decoding
const _CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
// Require http(s):// with a non-empty, userinfo-free authority to block credential/phishing URLs.
const _ABSOLUTE_HTTP_RE = /^https?:\/\/[^/?#@]+(?:[/?#]|$)/i;
const _DUMMY_ORIGIN = "http://kraut.invalid";
const _CACHE_BUST_PARAM = "_kc_ts";

function _extractAbsolutePath(beforeQuery: string): string {
  const pathStart = beforeQuery.indexOf("/", beforeQuery.indexOf("://") + 3);
  return pathStart === -1 ? "" : beforeQuery.slice(pathStart);
}

function _hasUnsafePath(rawPath: string): boolean {
  for (const segment of rawPath.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return true;
    }
    if (
      _CONTROL_CHARS_RE.test(decoded) ||
      decoded.split(/[/\\]/).some((part) => part === "." || part === "..")
    ) {
      return true;
    }
  }
  return false;
}

/** Build a safe, cache-busted Home Assistant camera or image preview URL from `entity_picture`. */
export function resolveCameraPreviewUrl(
  stateObj: HassEntityState | null | undefined,
  refreshTick = 0,
): string | null {
  if (!stateObj || typeof stateObj.state !== "string") {
    return null;
  }
  const state = stateObj.state.trim().toLowerCase();
  if (!state || state === "unavailable" || state === "unknown") {
    return null;
  }
  const raw = stateObj.attributes?.entity_picture;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || _UNSAFE_URL_CHARS_RE.test(trimmed)) {
    return null;
  }

  const isRelative = trimmed.startsWith("/") && !trimmed.startsWith("//");
  if (!isRelative && !_ABSOLUTE_HTTP_RE.test(trimmed)) {
    return null;
  }

  // Validate raw dot-segments before `new URL()` silently collapses `..` traversal paths.
  const queryOrHashIdx = trimmed.search(/[?#]/);
  const beforeQuery = queryOrHashIdx === -1 ? trimmed : trimmed.slice(0, queryOrHashIdx);
  const rawPath = isRelative ? beforeQuery : _extractAbsolutePath(beforeQuery);
  if (_hasUnsafePath(rawPath)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = isRelative ? new URL(trimmed, _DUMMY_ORIGIN) : new URL(trimmed);
  } catch {
    return null;
  }

  const prefix = isRelative ? parsed.pathname : `${parsed.origin}${parsed.pathname}`;
  const tick = Number.isFinite(refreshTick) ? Math.trunc(refreshTick) : 0;
  if (tick <= 0) {
    return `${prefix}${parsed.search}${parsed.hash}`;
  }

  // Preserve existing query encoding verbatim (e.g. signed tokens) while replacing any prior
  // cache-bust param and keeping `#fragment` strictly after the query string.
  const params = parsed.search
    .slice(1)
    .split("&")
    .filter(
      (seg) => seg !== "" && seg !== _CACHE_BUST_PARAM && !seg.startsWith(`${_CACHE_BUST_PARAM}=`),
    );
  params.push(`${_CACHE_BUST_PARAM}=${encodeURIComponent(String(tick))}`);
  return `${prefix}?${params.join("&")}${parsed.hash}`;
}
