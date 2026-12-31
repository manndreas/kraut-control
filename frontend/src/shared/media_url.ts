/**
 * Centralized security-critical media path and `<img src>` URL sanitization
 * shared by `MediaLoaderController`, `<kc-media-lightbox>`, Camera, and
 * Grow Journal renderers.
 *
 * Enforces root-relative path validation with full `decodeURIComponent` segment
 * decoding, `.`/`..` traversal rejection, and ASCII control-character checks
 * uniformly across every media sink.
 */

// Forbid whitespace, backslashes, HTML-breaking chars, and ASCII control chars so
// WHATWG URL stripping (\t/\n/\r) or slash normalization (\) cannot forge an external host or scheme.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject ASCII control chars including NUL and CRLF
const _UNSAFE_MEDIA_URL_CHARS_RE = /[\s\\<>"'`\u0000-\u001f\u007f]/;
// Accept browser Object URLs (e.g. `blob:https://ha.local/uuid`) while rejecting `blob://` and nested active schemes.
const _SAFE_BLOB_URL_RE = /^blob:(?!\/\/)(?!(?:javascript|data|vbscript|file):).+$/i;
// Require http(s):// with a non-empty, userinfo-free authority to block credential URLs.
const _ABSOLUTE_HTTP_URL_RE = /^https?:\/\/[^/?#@]+(?:[/?#]|$)/i;
// Allow raster data URLs only; exclude image/svg+xml and text/html active content.
const _SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i;

export interface ResolveSafeMediaSrcOptions {
  /** Allow absolute `http(s)://` URLs with validated userinfo-free authority & paths (default `true`). */
  readonly allowExternalHttp?: boolean;
  /** Allow base64 raster `data:image/*` URLs (default `true`). */
  readonly allowRasterData?: boolean;
  /** Trim leading/trailing ASCII spaces before validation (default `false`). */
  readonly trim?: boolean;
}

function _hasAsciiControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function _hasUnsafePathSegments(rawPath: string): boolean {
  for (const segment of rawPath.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return true;
    }
    if (
      _hasAsciiControlChars(decoded) ||
      decoded.split(/[/\\]/).some((part) => part === "." || part === "..")
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validate a root-relative same-origin media path so `fetchWithAuth` never leaks
 * Home Assistant Bearer tokens to external origins and dot-segment/encoded-control
 * traversal payloads fail closed.
 */
export function isSafeMediaPath(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  if (!raw.startsWith("/") || raw.startsWith("//") || _UNSAFE_MEDIA_URL_CHARS_RE.test(raw)) {
    return false;
  }
  const queryOrHashIdx = raw.search(/[?#]/);
  const rawPath = queryOrHashIdx === -1 ? raw : raw.slice(0, queryOrHashIdx);
  return rawPath.length >= 2 && !_hasUnsafePathSegments(rawPath);
}

/**
 * Validate and return a safe media URL for `<img src>`, or `null` if unsafe.
 *
 * Always allows validated root-relative `/` paths and safe `blob:` object URLs.
 * By default also allows userinfo-free `http(s)://` URLs (with path-segment &
 * `URL` syntax validation) and base64 raster `data:image/*` URLs; pass
 * `{ allowExternalHttp: false, allowRasterData: false }` for strict same-origin
 * / Blob-only sinks.
 */
export function resolveSafeMediaSrc(
  raw: unknown,
  opts?: ResolveSafeMediaSrcOptions,
): string | null {
  if (typeof raw !== "string" || _hasAsciiControlChars(raw)) return null;
  const candidate = opts?.trim ? raw.trim() : raw;
  if (!candidate || _UNSAFE_MEDIA_URL_CHARS_RE.test(candidate)) return null;

  if (candidate.startsWith("/")) {
    return isSafeMediaPath(candidate) ? candidate : null;
  }

  if (_SAFE_BLOB_URL_RE.test(candidate)) {
    return candidate;
  }

  if (opts?.allowExternalHttp !== false && _ABSOLUTE_HTTP_URL_RE.test(candidate)) {
    const queryOrHashIdx = candidate.search(/[?#]/);
    const beforeQuery = queryOrHashIdx === -1 ? candidate : candidate.slice(0, queryOrHashIdx);
    const pathStart = beforeQuery.indexOf("/", beforeQuery.indexOf("://") + 3);
    const rawPath = pathStart === -1 ? "" : beforeQuery.slice(pathStart);
    if (_hasUnsafePathSegments(rawPath)) return null;
    try {
      new URL(candidate);
      return candidate;
    } catch {
      return null;
    }
  }

  if (opts?.allowRasterData !== false && _SAFE_RASTER_DATA_URL_RE.test(candidate)) {
    return candidate;
  }

  return null;
}
