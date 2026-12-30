/**
 * Ephemeral photo upload, stateless `kraut_control.analyze_growbox` conversation,
 * and `kraut_control/save_ai_check_to_journal` WebSocket client for the Field Guide AI tab.
 */

import { extractHaErrorMessage } from "../../errors.ts";
import { isGermanLang } from "../../shared/format.ts";
import { unrefTimer } from "../../shared/runtime.ts";
import type {
  AiUploadPhotoPayload,
  HomeAssistant,
  JournalAiMetadata,
  SaveAiCheckJournalPayload,
} from "../../types.ts";
import { AI_MAX_PHOTOS } from "./constants.ts";
import type { AiAnalysisResult, AiCameraScope, AiChatRole, AiPhotoDraft } from "./types.ts";

// Shared deadline covering all sequential photo uploads plus vision-LLM inference latency.
const AI_ANALYSIS_TIMEOUT_MS = 120_000;
const AI_SAVE_TIMEOUT_MS = 60_000;
// Clamp timer delays below 2^31 - 1 ms so huge finite timeoutMs values never overflow setTimeout to 1 ms.
const MAX_TIMER_DELAY_MS = 2_147_483_647;
// Matches backend kraut_control/ai_upload_photo 2 MB decoded limit and RFC 2397 header window.
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_BASE64_CHARS = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4;
const MAX_DATA_URI_PREFIX_CHARS = 128;
const DEFAULT_ATTACHMENT_MIME = "image/jpeg";
const ALLOWED_IMAGE_MIMES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/webp"]);
const PRINTABLE_ASCII_RE = /^[ -~]+$/;

export interface AiHistoryTurnPayload {
  readonly role: AiChatRole;
  readonly content: string;
}

class AiAbortError extends Error {
  constructor(cause?: unknown) {
    super("AI request aborted", cause !== undefined ? { cause } : undefined);
    this.name = "AbortError";
  }
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof AiAbortError) return true;
  if (!err || typeof err !== "object") return false;
  try {
    // Cross-realm Errors and non-Error DOMExceptions fail instanceof Error; fall back to toStringTag.
    const tag = Object.prototype.toString.call(err);
    const isErrorLike =
      err instanceof Error || tag === "[object Error]" || tag === "[object DOMException]";
    return isErrorLike && (err as { name?: unknown }).name === "AbortError";
  } catch {
    return false;
  }
}

export interface RunAiAnalysisOptions {
  readonly statusEntityId: string;
  readonly focus: string;
  readonly selectedSections: readonly string[] | null;
  readonly availableSections: readonly string[];
  readonly cameraScope?: AiCameraScope;
  readonly cameraCount?: number;
  readonly photos: readonly AiPhotoDraft[];
  readonly history?: readonly AiHistoryTurnPayload[];
  readonly frozenContext?: string | null;
  readonly refreshContext?: boolean;
  readonly timeoutMs?: number;
  readonly timeoutMessage?: string;
  readonly language?: string;
  readonly signal?: AbortSignal;
}

export interface SaveAiCheckJournalOptions {
  readonly growbox?: string;
  readonly entityId?: string | null;
  readonly title?: string | null;
  readonly content: string;
  readonly aiMetadata: JournalAiMetadata;
  readonly attachCameraSnapshot?: boolean;
  readonly uploadedPhotos?: readonly AiPhotoDraft[];
  readonly timeoutMs?: number;
  readonly timeoutMessage?: string;
  readonly language?: string;
  readonly signal?: AbortSignal;
}

function _nowMs(): number {
  // Prefer monotonic performance.now() so NTP wall-clock jumps cannot prematurely expire deadlines.
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function _asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function _ownProp(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function _trimStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function _parseNonNegInt(value: unknown, min: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min) {
    return null;
  }
  // Adding +0 normalizes -0 to +0 for strict equality assertions and JSON serialization.
  return Math.trunc(value) + 0;
}

function _normalizeStringList(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = _trimStr(item);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function _resolveHassLang(hass: HomeAssistant | null | undefined): string | undefined {
  const localeLang = _trimStr(hass?.locale?.language);
  if (localeLang) return localeLang;
  const directLang = _trimStr(hass?.language);
  return directLang || undefined;
}

function _resolveLang(
  hass: HomeAssistant | null | undefined,
  explicitLang?: string,
): string | undefined {
  const cleanExplicit = _trimStr(explicitLang);
  if (cleanExplicit) return cleanExplicit;
  return _resolveHassLang(hass);
}

function _assertWsTransport(
  hass: HomeAssistant | null | undefined,
  explicitLang?: string,
): HomeAssistant {
  if (!hass || typeof hass.callWS !== "function") {
    throw new Error(
      isGermanLang(_resolveLang(hass, explicitLang))
        ? "Home-Assistant-WebSocket-Verbindung nicht verfügbar."
        : "Home Assistant WebSocket connection unavailable.",
    );
  }
  return hass;
}

function _normalizeAiError(err: unknown, hass: HomeAssistant, explicitLang?: string): unknown {
  if (isAbortError(err)) return err;
  const message = extractHaErrorMessage(err, undefined, _resolveLang(hass, explicitLang));
  if (err instanceof Error && err.message === message) {
    return err;
  }
  return new Error(message, { cause: err });
}

function _resolveTimeoutMs(raw: unknown, defaultMs: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return defaultMs;
  }
  return Math.min(raw, MAX_TIMER_DELAY_MS);
}

function _formatTimeoutMessage(
  template: unknown,
  timeoutMs: number,
  defaultMessage: string,
): string {
  const cleaned = _trimStr(template);
  if (!cleaned) return defaultMessage;
  const timeoutSeconds = Math.max(1, Math.round(timeoutMs / 1000));
  return cleaned.replaceAll("{seconds}", String(timeoutSeconds));
}

function _normalizeImageMime(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const base = raw.split(";")[0].trim().toLowerCase();
  return ALLOWED_IMAGE_MIMES.has(base) ? base : null;
}

function _normalizePhotoData(rawBase64: unknown, hass: HomeAssistant): string | null {
  const trimmed = _trimStr(rawBase64);
  if (!trimmed) return null;
  const german = isGermanLang(_resolveHassLang(hass));
  const invalidFormatMsg = german
    ? "Ungültiges Bildformat."
    : "Unsupported image attachment format.";
  const tooLargeMsg = german
    ? "Bild überschreitet das Upload-Limit von 2 MB."
    : "Image exceeds the 2 MB upload limit.";

  if (trimmed.slice(0, 5).toLowerCase() === "data:") {
    const headerWindow = trimmed.slice(0, MAX_DATA_URI_PREFIX_CHARS);
    const commaIdx = headerWindow.indexOf(",");
    if (commaIdx === -1) {
      throw new Error(invalidFormatMsg);
    }
    const header = headerWindow.slice(5, commaIdx);
    const parts = header.split(";");
    const isBase64 = parts.length >= 2 && parts[parts.length - 1].trim().toLowerCase() === "base64";
    const mime = _normalizeImageMime(parts[0]);
    const body = trimmed.slice(commaIdx + 1).trim();
    if (!PRINTABLE_ASCII_RE.test(header) || !isBase64 || !mime || !body) {
      throw new Error(invalidFormatMsg);
    }
    if (body.length > MAX_BASE64_CHARS) {
      throw new Error(tooLargeMsg);
    }
    return `${headerWindow.slice(0, commaIdx + 1)}${body}`;
  }

  if (trimmed.length > MAX_BASE64_CHARS) {
    throw new Error(tooLargeMsg);
  }
  return trimmed;
}

function _collectValidPhotos(
  photos: readonly AiPhotoDraft[] | undefined,
  hass: HomeAssistant,
): Array<{ data: string; mimeType: string }> {
  if (!Array.isArray(photos)) return [];
  const valid: Array<{ data: string; mimeType: string }> = [];
  for (const photo of photos) {
    const rec = _asRecord(photo);
    if (!rec) continue;
    const data = _normalizePhotoData(_ownProp(rec, "base64"), hass);
    if (!data) continue;
    valid.push({
      data,
      mimeType: _normalizeImageMime(_ownProp(rec, "mimeType")) ?? DEFAULT_ATTACHMENT_MIME,
    });
    if (valid.length >= AI_MAX_PHOTOS) break;
  }
  return valid;
}

function _normalizeUploadedMediaId(raw: unknown): string | null {
  const cleaned = _trimStr(raw);
  if (!cleaned || _hasControlChars(cleaned)) return null;
  const lower = cleaned.toLowerCase();
  // User photo uploads must never resolve to live tent camera/image sources (dark-period guard).
  if (lower.startsWith("media-source://camera/") || lower.startsWith("media-source://image/")) {
    return null;
  }
  return cleaned;
}

function _sanitizeHistory(
  rawHistory: readonly AiHistoryTurnPayload[] | undefined,
): AiHistoryTurnPayload[] {
  if (!Array.isArray(rawHistory)) return [];
  const turns: AiHistoryTurnPayload[] = [];
  for (const item of rawHistory) {
    const rec = _asRecord(item);
    if (!rec) continue;
    const role = _ownProp(rec, "role");
    if (role !== "user" && role !== "assistant") continue;
    const content = _trimStr(_ownProp(rec, "content"));
    if (!content) continue;
    turns.push({ role, content });
  }
  return turns;
}

function _parseAnalysisResult(resp: unknown): AiAnalysisResult | null {
  const outer = _asRecord(resp);
  if (!outer) return null;
  let rec = _asRecord(_ownProp(outer, "response"));
  if (!rec) return null;

  // Multi-target analyze_growbox responses return { results: [...], analysis }; unwrap the first
  // entry so per-growbox metadata (turn_number, sections, camera flags) is preserved.
  const rawResults = _ownProp(rec, "results");
  if (Array.isArray(rawResults)) {
    const first = _asRecord(rawResults[0]);
    if (first) {
      rec = first;
    }
  }

  const out: {
    growbox?: string;
    ai_task_entity?: string;
    language?: string;
    focus?: string;
    generated_at?: string;
    turn_number?: number;
    max_turns?: number;
    context_refreshed?: boolean;
    context_markdown?: string;
    camera_attached?: boolean;
    camera_count_attached?: number;
    camera_scope?: AiCameraScope;
    camera_skipped_reason?: string;
    user_photos_attached?: number;
    included_sections?: string[];
    analysis?: string;
  } = {};

  for (const key of [
    "growbox",
    "ai_task_entity",
    "language",
    "focus",
    "generated_at",
    "context_markdown",
    "camera_skipped_reason",
    "analysis",
  ] as const) {
    const val = _ownProp(rec, key);
    if (typeof val === "string") {
      out[key] = val;
    }
  }

  for (const key of ["context_refreshed", "camera_attached"] as const) {
    const val = _ownProp(rec, key);
    if (typeof val === "boolean") {
      out[key] = val;
    }
  }

  const turnNumber = _parseNonNegInt(_ownProp(rec, "turn_number"), 1);
  if (turnNumber !== null) out.turn_number = turnNumber;

  const maxTurns = _parseNonNegInt(_ownProp(rec, "max_turns"), 1);
  if (maxTurns !== null) out.max_turns = maxTurns;

  const camCount = _parseNonNegInt(_ownProp(rec, "camera_count_attached"), 0);
  if (camCount !== null) out.camera_count_attached = camCount;

  const photoCount = _parseNonNegInt(_ownProp(rec, "user_photos_attached"), 0);
  if (photoCount !== null) out.user_photos_attached = photoCount;

  const rawScope = _ownProp(rec, "camera_scope");
  if (rawScope === "primary" || rawScope === "all") {
    out.camera_scope = rawScope;
  }

  const sections = _normalizeStringList(_ownProp(rec, "included_sections"));
  if (sections !== null) {
    out.included_sections = sections;
  }

  return out;
}

function _sanitizeNullableStr(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  return value.trim() || null;
}

function _sanitizeAiMetadata(raw: unknown): JournalAiMetadata {
  const out: JournalAiMetadata = { source: "ai" };
  const rec = _asRecord(raw);
  if (!rec) return out;

  for (const key of ["ai_task_entity", "language", "focus"] as const) {
    const val = _sanitizeNullableStr(_ownProp(rec, key));
    if (val !== undefined) {
      out[key] = val;
    }
  }
  const sections = _normalizeStringList(_ownProp(rec, "included_sections"));
  if (sections !== null) {
    out.included_sections = sections;
  }
  const cameraAttached = _ownProp(rec, "camera_attached");
  if (typeof cameraAttached === "boolean") {
    out.camera_attached = cameraAttached;
  }
  const photosAttached = _parseNonNegInt(_ownProp(rec, "user_photos_attached"), 0);
  if (photosAttached !== null) {
    out.user_photos_attached = photosAttached;
  }
  const turnCount = _parseNonNegInt(_ownProp(rec, "turn_count"), 1);
  if (turnCount !== null) {
    out.turn_count = turnCount;
  }
  return out;
}

function _parseSaveJournalResponse(
  resp: unknown,
  fallbackTitle: string | null,
  fallbackContent: string,
  hass: HomeAssistant,
): SaveAiCheckJournalPayload {
  const rec = _asRecord(resp);
  const entryId = rec ? _trimStr(_ownProp(rec, "entry_id")) : "";
  if (!rec || !entryId) {
    throw new Error(
      isGermanLang(_resolveHassLang(hass))
        ? "Ungültige Antwort beim Speichern ins Journal."
        : "Invalid journal save response from Home Assistant.",
    );
  }
  const rawRunId = _ownProp(rec, "run_id");
  const rawTs = _ownProp(rec, "timestamp_utc");
  const rawTitle = _ownProp(rec, "title");
  const rawContent = _ownProp(rec, "content");
  const rawSnapStatus = _ownProp(rec, "snapshot_status");
  const resolvedTitle =
    rawTitle === null
      ? null
      : typeof rawTitle === "string"
        ? _trimStr(rawTitle) || null
        : fallbackTitle;
  const payload: SaveAiCheckJournalPayload = {
    entry_id: entryId,
    run_id: typeof rawRunId === "string" ? rawRunId.trim() : "",
    timestamp_utc: typeof rawTs === "string" ? rawTs : "",
    run_day: _parseNonNegInt(_ownProp(rec, "run_day"), 0) ?? 0,
    content: typeof rawContent === "string" ? rawContent : fallbackContent,
    snapshot_status: typeof rawSnapStatus === "string" ? rawSnapStatus : null,
    snapshot_paths: _normalizeStringList(_ownProp(rec, "snapshot_paths")) ?? [],
  };
  if (resolvedTitle) {
    payload.title = resolvedTitle;
  }
  return payload;
}

async function callWithTimeout<T>(
  invoke: () => Promise<T>,
  remainingMs: number,
  timeoutMessage: string,
  hass: HomeAssistant,
  signal?: AbortSignal,
  explicitLang?: string,
): Promise<T> {
  if (signal?.aborted) {
    throw new AiAbortError(signal.reason);
  }
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    throw new Error(timeoutMessage);
  }

  let requestPromise: Promise<T>;
  try {
    requestPromise = Promise.resolve(invoke());
  } catch (err) {
    throw signal?.aborted
      ? new AiAbortError(signal.reason)
      : _normalizeAiError(err, hass, explicitLang);
  }

  // Catch signals aborted synchronously inside invoke() before attaching listeners, and suppress
  // any late rejection from the abandoned promise.
  if (signal?.aborted) {
    requestPromise.catch(() => {});
    throw new AiAbortError(signal.reason);
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let cleanupAbort: (() => void) | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (cb: () => void): void => {
        if (settled) return;
        settled = true;
        cb();
      };
      timer = setTimeout(
        () => finish(() => reject(new Error(timeoutMessage))),
        Math.min(remainingMs, MAX_TIMER_DELAY_MS),
      );
      unrefTimer(timer);
      if (signal) {
        const onAbort = (): void => finish(() => reject(new AiAbortError(signal.reason)));
        signal.addEventListener("abort", onAbort, { once: true });
        cleanupAbort = () => signal.removeEventListener("abort", onAbort);
      }
      requestPromise.then(
        (value) => finish(() => resolve(value)),
        (err: unknown) => finish(() => reject(_normalizeAiError(err, hass, explicitLang))),
      );
    });
  } finally {
    clearTimeout(timer);
    cleanupAbort?.();
  }
}

export async function runGrowboxAiAnalysis(
  hass: HomeAssistant,
  opts: RunAiAnalysisOptions,
): Promise<AiAnalysisResult | null> {
  if (opts.signal?.aborted) {
    throw new AiAbortError(opts.signal.reason);
  }
  const safeHass = _assertWsTransport(hass, opts.language);
  const lang = _resolveLang(safeHass, opts.language);
  const statusEntityId = _trimStr(opts.statusEntityId);
  if (!statusEntityId) {
    throw new Error(
      isGermanLang(lang) ? "Growbox-Statusentität fehlt." : "Missing growbox status entity.",
    );
  }

  const validPhotos = _collectValidPhotos(opts.photos, safeHass);
  const timeoutMs = _resolveTimeoutMs(opts.timeoutMs, AI_ANALYSIS_TIMEOUT_MS);
  const deadline = _nowMs() + timeoutMs;
  const defaultTimeoutMsg = isGermanLang(lang)
    ? "KI-Analyse abgelaufen. Bitte erneut versuchen."
    : "AI analysis timed out. Please try again.";
  const timeoutMsg = _formatTimeoutMessage(opts.timeoutMessage, timeoutMs, defaultTimeoutMsg);

  const uploadedAttachments: Array<{
    media_content_id: string;
    media_content_type: string;
  }> = [];
  const seenMediaIds = new Set<string>();

  for (const photo of validPhotos) {
    const up = await callWithTimeout(
      () =>
        safeHass.callWS<AiUploadPhotoPayload>({
          type: "kraut_control/ai_upload_photo",
          data: photo.data,
        }),
      deadline - _nowMs(),
      timeoutMsg,
      safeHass,
      opts.signal,
      lang,
    );
    const upRec = _asRecord(up);
    if (!upRec) continue;
    const mediaId = _normalizeUploadedMediaId(_ownProp(upRec, "media_content_id"));
    if (mediaId && !seenMediaIds.has(mediaId)) {
      seenMediaIds.add(mediaId);
      const upMime = _normalizeImageMime(_ownProp(upRec, "media_content_type"));
      uploadedAttachments.push({
        media_content_id: mediaId,
        media_content_type: upMime ?? photo.mimeType,
      });
    }
  }

  const sanitizedHistory = _sanitizeHistory(opts.history);
  const isFollowup = sanitizedHistory.length > 0;
  const svcData: Record<string, unknown> = {};
  const focus = _trimStr(opts.focus);
  if (focus) {
    svcData.focus = focus;
  }

  const availableSections = _normalizeStringList(opts.availableSections) ?? [];
  const selectedSections = _normalizeStringList(opts.selectedSections);
  const cameraIncluded =
    !isFollowup &&
    availableSections.includes("camera") &&
    (selectedSections === null || selectedSections.includes("camera"));
  // Send canonical include_sections when user customized sources; never include "camera" on follow-ups.
  if (selectedSections !== null) {
    const picked = new Set(selectedSections);
    svcData.include_sections = availableSections.filter(
      (sec) => picked.has(sec) && (sec !== "camera" || cameraIncluded),
    );
  }
  if (
    cameraIncluded &&
    typeof opts.cameraCount === "number" &&
    Number.isFinite(opts.cameraCount) &&
    opts.cameraCount >= 2 &&
    (opts.cameraScope === "primary" || opts.cameraScope === "all")
  ) {
    svcData.camera_scope = opts.cameraScope;
  }
  if (uploadedAttachments.length > 0) {
    svcData.attachments = uploadedAttachments;
  }
  if (isFollowup) {
    svcData.history = sanitizedHistory;
    if (opts.refreshContext) {
      svcData.refresh_context = true;
    } else {
      const frozenContext = _trimStr(opts.frozenContext);
      if (frozenContext) {
        svcData.frozen_context = frozenContext;
      }
    }
  }

  const resp = await callWithTimeout(
    () =>
      safeHass.callWS<unknown>({
        type: "call_service",
        domain: "kraut_control",
        service: "analyze_growbox",
        target: { entity_id: statusEntityId },
        service_data: svcData,
        return_response: true,
      }),
    deadline - _nowMs(),
    timeoutMsg,
    safeHass,
    opts.signal,
    lang,
  );
  return _parseAnalysisResult(resp);
}

export async function saveAiCheckToJournal(
  hass: HomeAssistant,
  opts: SaveAiCheckJournalOptions,
): Promise<SaveAiCheckJournalPayload> {
  if (opts.signal?.aborted) {
    throw new AiAbortError(opts.signal.reason);
  }
  const safeHass = _assertWsTransport(hass, opts.language);
  const lang = _resolveLang(safeHass, opts.language);
  const title = _trimStr(opts.title);
  const content = _trimStr(opts.content);
  if (!title && !content) {
    throw new Error(
      isGermanLang(lang)
        ? "Journal-Eintrag darf nicht leer sein."
        : "Journal entry title and content cannot both be empty.",
    );
  }

  const validPhotos = _collectValidPhotos(opts.uploadedPhotos, safeHass);
  const msg: Record<string, unknown> = {
    type: "kraut_control/save_ai_check_to_journal",
    content,
    ai_metadata: _sanitizeAiMetadata(opts.aiMetadata),
    attach_camera_snapshot: Boolean(opts.attachCameraSnapshot),
  };
  if (title) {
    msg.title = title;
  }
  const growbox = _trimStr(opts.growbox);
  if (growbox) {
    msg.growbox = growbox;
  }
  const entityId = _trimStr(opts.entityId);
  if (entityId) {
    msg.entity_id = entityId;
  }
  if (validPhotos.length > 0) {
    msg.uploaded_photos = validPhotos.map((p) => p.data);
  }

  const timeoutMs = _resolveTimeoutMs(opts.timeoutMs, AI_SAVE_TIMEOUT_MS);
  const defaultTimeoutMsg = isGermanLang(lang)
    ? "Speichern ins Journal abgelaufen. Bitte erneut versuchen."
    : "Saving AI check to journal timed out. Please try again.";
  const timeoutMsg = _formatTimeoutMessage(opts.timeoutMessage, timeoutMs, defaultTimeoutMsg);

  const resp = await callWithTimeout(
    () => safeHass.callWS<unknown>(msg),
    timeoutMs,
    timeoutMsg,
    safeHass,
    opts.signal,
    lang,
  );
  return _parseSaveJournalResponse(resp, title || null, content, safeHass);
}
