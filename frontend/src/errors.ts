/**
 * Home Assistant WebSocket, REST/service-call, and native JavaScript error
 * normalization and localization helpers shared across KrautControl controllers
 * and cards.
 */

import { isGermanLang } from "./shared/format.ts";

// Bound recursion and list fan-out so adversarial error graphs cannot stall or overflow the stack.
const _MAX_EXTRACT_DEPTH = 8;
const _MAX_LIST_ITEMS = 10;
const _WHITESPACE_CTRL_RE = /[\r\n\t\v\f\u2028\u2029]+/g;
const _CONTROL_CHARS_RE = /\p{Cc}+/gu;
const _MULTI_SPACE_RE = / {2,}/g;
const _NESTED_CODE_KEYS = ["error", "body", "cause"] as const;

interface _LocalizedHaErrorSpec {
  readonly en: string;
  readonly de: string;
  readonly genericMessages?: readonly string[];
}

const _CANNOT_CONNECT_SPEC: _LocalizedHaErrorSpec = {
  en: "Cannot connect to Home Assistant",
  de: "Verbindung zu Home Assistant nicht möglich",
  genericMessages: ["cannot connect", "cannot_connect"],
};

const _INVALID_AUTH_SPEC: _LocalizedHaErrorSpec = {
  en: "Invalid authentication",
  de: "Ungültige Authentifizierung",
  genericMessages: ["invalid auth", "invalid authentication"],
};

const _CONNECTION_LOST_SPEC: _LocalizedHaErrorSpec = {
  en: "Connection to Home Assistant lost",
  de: "Verbindung zu Home Assistant verloren",
  genericMessages: ["connection lost", "disconnected", "connection closed"],
};

const _HASS_HOST_REQUIRED_SPEC: _LocalizedHaErrorSpec = {
  en: "Home Assistant host URL required",
  de: "Home-Assistant-Host-URL erforderlich",
  genericMessages: ["hass host required"],
};

const _TIMEOUT_SPEC: _LocalizedHaErrorSpec = {
  en: "Request timed out",
  de: "Zeitüberschreitung der Anfrage",
  genericMessages: ["timeout", "request timed out", "timed out"],
};

/**
 * Map `home-assistant-js-websocket` numeric connection error codes (`1`–`4`) to
 * canonical string codes so both `extractHaErrorCode` and `localizeHaErrorCode`
 * handle numeric and string forms consistently.
 */
const _NUMERIC_WS_ERROR_CODES: Readonly<Record<number, string>> = Object.freeze({
  1: "cannot_connect",
  2: "invalid_auth",
  3: "connection_lost",
  4: "hass_host_required",
});

const _LOCALIZED_HA_ERRORS: Readonly<Record<string, _LocalizedHaErrorSpec>> = Object.freeze({
  "1": _CANNOT_CONNECT_SPEC,
  "2": _INVALID_AUTH_SPEC,
  "3": _CONNECTION_LOST_SPEC,
  "4": _HASS_HOST_REQUIRED_SPEC,
  cannot_connect: _CANNOT_CONNECT_SPEC,
  invalid_auth: _INVALID_AUTH_SPEC,
  connection_lost: _CONNECTION_LOST_SPEC,
  disconnected: _CONNECTION_LOST_SPEC,
  econnreset: _CONNECTION_LOST_SPEC,
  network_error: _CONNECTION_LOST_SPEC,
  networkerror: _CONNECTION_LOST_SPEC,
  hass_host_required: _HASS_HOST_REQUIRED_SPEC,
  timeout: _TIMEOUT_SPEC,
  timeouterror: _TIMEOUT_SPEC,
  unauthorized: {
    en: "Unauthorized",
    de: "Nicht autorisiert",
    genericMessages: ["unauthorized"],
  },
  not_found: {
    en: "Not found",
    de: "Nicht gefunden",
    genericMessages: ["not found", "entity not found", "service not found"],
  },
  invalid_format: {
    en: "Invalid request format",
    de: "Ungültiges Anfrageformat",
    genericMessages: ["invalid format", "message incorrectly formatted"],
  },
  home_assistant_error: {
    en: "Home Assistant error",
    de: "Home-Assistant-Fehler",
    genericMessages: ["home assistant error"],
  },
  unknown_error: {
    en: "Unknown error",
    de: "Unbekannter Fehler",
    genericMessages: ["unknown error"],
  },
  unknown_command: {
    en: "Unknown command",
    de: "Unbekannter Befehl",
    genericMessages: ["unknown command"],
  },
  service_validation_error: {
    en: "Invalid service parameters",
    de: "Ungültige Dienstparameter",
    genericMessages: ["service validation error"],
  },
  too_many_subscriptions: {
    en: "Maximum KrautControl subscriptions per connection reached",
    de: "Maximale Anzahl an KrautControl-Abonnements pro Verbindung erreicht",
    genericMessages: ["maximum krautcontrol subscriptions per connection reached"],
  },
  growbox_not_found: {
    en: "Growbox not found",
    de: "Growbox nicht gefunden",
    genericMessages: ["growbox not found"],
  },
  unknown_setting: {
    en: "Unknown setting",
    de: "Unbekannte Einstellung",
    genericMessages: ["unknown setting"],
  },
  not_editable: {
    en: "Setting cannot be edited inline",
    de: "Einstellung kann nicht direkt bearbeitet werden",
    genericMessages: ["not editable"],
  },
  invalid_type: {
    en: "Invalid value type",
    de: "Ungültiger Werttyp",
    genericMessages: ["invalid type"],
  },
  invalid_option: {
    en: "Option not allowed",
    de: "Option nicht zulässig",
    genericMessages: ["invalid option"],
  },
  invalid_time: {
    en: "Invalid time format",
    de: "Ungültiges Zeitformat",
    genericMessages: ["invalid time"],
  },
  out_of_range: {
    en: "Value out of allowed range",
    de: "Wert außerhalb des zulässigen Bereichs",
    genericMessages: ["out of range"],
  },
  validation_error: {
    en: "Invalid input",
    de: "Ungültige Eingabe",
    genericMessages: ["validation error"],
  },
  photo_size_exceeded: {
    en: "Photo exceeds maximum file size",
    de: "Foto überschreitet die maximale Dateigröße",
    genericMessages: ["photo size exceeded"],
  },
  photo_limit_exceeded: {
    en: "Photo limit reached",
    de: "Fotolimit erreicht",
    genericMessages: ["photo limit exceeded"],
  },
  invalid_base64: {
    en: "Invalid image data",
    de: "Ungültige Bilddaten",
    genericMessages: ["invalid base64"],
  },
  invalid_image_format: {
    en: "Unsupported image format",
    de: "Nicht unterstütztes Bildformat",
    genericMessages: ["invalid image format"],
  },
  invalid_action_hint_code: {
    en: "Invalid action hint code",
    de: "Ungültiger Aktionshinweis-Code",
    genericMessages: ["invalid action hint code"],
  },
  fire_detector_still_active: {
    en: "Cannot acknowledge fire shutdown while a bound detector is still alarming",
    de: "Brand-Notabschaltung kann nicht quittiert werden, solange ein Melder noch auslöst",
    genericMessages: ["fire detector still active", "fire_detector_still_active"],
  },
  fire_detector_unavailable_ack_blocked: {
    en: "Cannot acknowledge fire shutdown while a triggering detector is unavailable",
    de: "Brand-Notabschaltung kann nicht quittiert werden, solange ein auslösender Melder nicht verfügbar ist",
    genericMessages: [
      "fire detector unavailable ack blocked",
      "fire_detector_unavailable_ack_blocked",
    ],
  },
});

/** Return a localized fallback error label when an error carries no message. */
export function defaultErrorFallback(lang?: string | null): string {
  return isGermanLang(lang) ? "Unbekannter Fehler" : "Unknown error";
}

function _normalizeText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(_WHITESPACE_CTRL_RE, " ")
    .replace(_CONTROL_CHARS_RE, "")
    .replace(_MULTI_SPACE_RE, " ")
    .trim();
  if (!cleaned || cleaned === "[object Object]") return null;
  return cleaned;
}

function _normalizeCode(value: unknown): string | null {
  if (typeof value === "number" && Object.hasOwn(_NUMERIC_WS_ERROR_CODES, value)) {
    return _NUMERIC_WS_ERROR_CODES[value];
  }
  return _normalizeText(value);
}

function _lookupLocalizedSpec(code: string | null | undefined): _LocalizedHaErrorSpec | null {
  const normalized = _normalizeText(code)?.toLowerCase();
  if (!normalized || !Object.hasOwn(_LOCALIZED_HA_ERRORS, normalized)) {
    return null;
  }
  return _LOCALIZED_HA_ERRORS[normalized];
}

function _formatSpec(spec: _LocalizedHaErrorSpec, lang?: string | null): string {
  return isGermanLang(lang) ? spec.de : spec.en;
}

function _isGenericMessageForSpec(message: string, spec: _LocalizedHaErrorSpec): boolean {
  if (!spec.genericMessages) return false;
  const normalized = message.toLowerCase().replace(/\.+$/, "").trim();
  return spec.genericMessages.includes(normalized);
}

function _localizeBareConnectionMessage(message: string, lang?: string | null): string {
  if (_isGenericMessageForSpec(message, _CONNECTION_LOST_SPEC)) {
    return _formatSpec(_CONNECTION_LOST_SPEC, lang);
  }
  return message;
}

function _safeRead(obj: object, key: string): unknown {
  try {
    return (obj as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function _isArraySafe(value: object): value is readonly unknown[] {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

// Cross-realm Errors and non-Error DOMExceptions fail instanceof Error; fall back to toStringTag.
function _isErrorLike(value: object): boolean {
  try {
    if (value instanceof Error) return true;
    const tag = Object.prototype.toString.call(value);
    return tag === "[object Error]" || tag === "[object DOMException]";
  } catch {
    return false;
  }
}

function _directCode(value: object): string | null {
  return _normalizeCode(_safeRead(value, "code"));
}

function _directErrorName(value: object): string | null {
  return _isErrorLike(value) ? _normalizeText(_safeRead(value, "name")) : null;
}

function _walkNested(
  value: object,
  extractDirect: (obj: object) => string | null,
  seen: WeakSet<object> = new WeakSet(),
  depth = 0,
): string | null {
  if (depth > _MAX_EXTRACT_DEPTH || seen.has(value)) return null;
  seen.add(value);

  const direct = extractDirect(value);
  if (direct) return direct;

  for (const key of _NESTED_CODE_KEYS) {
    const nested = _safeRead(value, key);
    if (nested && typeof nested === "object") {
      const found = _walkNested(nested, extractDirect, seen, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function _extractFromArray(
  items: readonly unknown[],
  seen: WeakSet<object>,
  depth: number,
  lang?: string | null,
): string | null {
  const rawLen = _safeRead(items, "length");
  const limit = typeof rawLen === "number" && rawLen > 0 ? Math.min(rawLen, _MAX_LIST_ITEMS) : 0;
  const parts: string[] = [];
  for (let i = 0; i < limit; i += 1) {
    const extracted = _extractStructured(_safeRead(items, String(i)), seen, depth, lang);
    if (extracted && !parts.includes(extracted)) {
      parts.push(extracted);
    }
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

function _extractMessage(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
  lang?: string | null,
): string | null {
  if (typeof value === "string") return _normalizeText(value);
  if (!value || typeof value !== "object") return null;
  if (depth > _MAX_EXTRACT_DEPTH || seen.has(value)) return null;
  seen.add(value);

  if (_isArraySafe(value)) {
    return _extractFromArray(value, seen, depth + 1, lang);
  }

  const directMsg = _safeRead(value, "message");
  if (directMsg !== undefined) {
    const extracted = _extractMessage(directMsg, seen, depth + 1, lang);
    if (extracted) return extracted;
  }

  const nestedError = _safeRead(value, "error");
  if (nestedError && typeof nestedError === "object") {
    const nestedMsg = _extractMessage(nestedError, seen, depth + 1, lang);
    if (nestedMsg) return nestedMsg;
  }

  // HA REST / `callApi` failures attach `{ error: "Response error: 400", body: { message } }`;
  // prefer a structured or textual `body` detail over the generic string `error` header.
  const body = _safeRead(value, "body");
  if (body !== undefined) {
    const bodyMsg = _extractMessage(body, seen, depth + 1, lang);
    if (bodyMsg) return bodyMsg;
  }

  const stringError = _normalizeText(nestedError);
  if (stringError) return stringError;

  const errorsList = _safeRead(value, "errors");
  if (errorsList !== undefined) {
    const listMsg = _extractMessage(errorsList, seen, depth + 1, lang);
    if (listMsg) return listMsg;
  }

  const cause = _safeRead(value, "cause");
  if (cause !== undefined) {
    const causeMsg = _extractMessage(cause, seen, depth + 1, lang);
    if (causeMsg) return causeMsg;
  }

  return null;
}

function _extractStructured(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
  lang?: string | null,
): string | null {
  if (typeof value === "number") {
    const numCode = _normalizeCode(value);
    return numCode ? (localizeHaErrorCode(numCode, lang) ?? numCode) : null;
  }
  if (typeof value === "string") {
    const clean = _normalizeText(value);
    return clean ? _localizeBareConnectionMessage(clean, lang) : null;
  }
  if (!value || typeof value !== "object") return null;
  if (depth > _MAX_EXTRACT_DEPTH || seen.has(value)) return null;

  if (_isArraySafe(value)) {
    seen.add(value);
    return _extractFromArray(value, seen, depth + 1, lang);
  }

  const code = _walkNested(value, _directCode, new WeakSet<object>(), depth);
  const codeSpec = _lookupLocalizedSpec(code);
  const msg = _extractMessage(value, seen, depth, lang);
  if (msg) {
    if (codeSpec && _isGenericMessageForSpec(msg, codeSpec)) {
      return _formatSpec(codeSpec, lang);
    }
    return _localizeBareConnectionMessage(msg, lang);
  }
  if (code) {
    return codeSpec ? _formatSpec(codeSpec, lang) : code;
  }

  const errName = _walkNested(value, _directErrorName, new WeakSet<object>(), depth);
  if (errName) {
    const nameSpec = _lookupLocalizedSpec(errName);
    return nameSpec ? _formatSpec(nameSpec, lang) : errName;
  }

  return null;
}

function _serializeFallback(value: object): string | null {
  try {
    const serialized = JSON.stringify(value);
    if (
      !serialized ||
      serialized === "{}" ||
      serialized === "[]" ||
      serialized === "null" ||
      serialized.includes("[object Object]")
    ) {
      return null;
    }
    if (serialized.startsWith('"')) {
      return _normalizeText(JSON.parse(serialized));
    }
    return _normalizeText(serialized);
  } catch {
    // Circular, BigInt, or hostile-getter error object — fall through to fallback.
    return null;
  }
}

/**
 * Extract a normalized Home Assistant WebSocket or API error code
 * (e.g. `"unknown_command"`, `"invalid_format"`, `"connection_lost"`) from
 * direct, nested, or numeric (`1`–`4`) error values.
 */
export function extractHaErrorCode(err: unknown): string | null {
  if (typeof err === "number") {
    return _normalizeCode(err);
  }
  if (!err || typeof err !== "object") return null;
  return _walkNested(err, _directCode);
}

/**
 * Return a localized human-readable message for a known Home Assistant WebSocket,
 * core, network, or KrautControl error code, or `null` when `code` is unrecognized.
 */
export function localizeHaErrorCode(
  code: string | number | null | undefined,
  lang?: string | null,
): string | null {
  const normalized = _normalizeCode(code);
  const spec = _lookupLocalizedSpec(normalized);
  return spec ? _formatSpec(spec, lang) : null;
}

/**
 * Extract a human-readable, localized error message from Home Assistant WebSocket,
 * REST/service-call, or native JavaScript error values.
 *
 * Home Assistant's `hass.callWS()` / `hass.callService()` often rejects with a
 * plain object `{ code: "home_assistant_error", message: "..." }` or a numeric
 * connection error code (`1`–`4`) instead of an `Error` instance.
 */
export function extractHaErrorMessage(
  err: unknown,
  fallback?: string | null,
  lang?: string | null,
): string {
  const resolvedFallback = _normalizeText(fallback) ?? defaultErrorFallback(lang);
  const extracted = _extractStructured(err, new WeakSet<object>(), 0, lang);
  if (extracted) return extracted;
  // Cleared Error.name becomes an own enumerable property; skip JSON fallback for Error/Array values.
  if (err && typeof err === "object" && !_isErrorLike(err) && !_isArraySafe(err)) {
    const serialized = _serializeFallback(err);
    if (serialized) return serialized;
  }
  return resolvedFallback;
}
