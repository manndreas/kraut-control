/**
 * Lit `ReactiveController` managing per-tent AI Grow Check state:
 * prompt focus, opt-in data sections, client-side photo resizing/drafts,
 * stateless multi-turn conversation (up to 6 turns over `ai_task.generate_data`),
 * cancelable analyze & journal-save requests, per-bubble copy, and explicit
 * Save-to-Journal with dark-period-guarded camera snapshot and opt-in photos.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { extractHaErrorMessage } from "../../errors.ts";
import { writeTextToClipboard } from "../../shared/clipboard.ts";
import { unrefTimer } from "../../shared/runtime.ts";
import type { HomeAssistant, JournalAiMetadata, TentContext } from "../../types.ts";
import type { AiHistoryTurnPayload } from "./ai_client.ts";
import { AI_MAX_PHOTOS, AI_MAX_TURNS, resolveAvailableAiSections } from "./constants.ts";
import { canCaptureAiSnapshotNow, readLiveTent } from "./live.ts";
import type {
  AiAnalysisResult,
  AiCameraScope,
  AiChatMessage,
  AiPhotoDraft,
  AiSaveMode,
  FieldGuideLocale,
  TentAiState,
} from "./types.ts";

export type CameraSkippedReason =
  "disabled" | "no_camera" | "dark_period_guard" | "camera_unavailable";

export interface SerializedTentAiState {
  focus: string;
  result: AiAnalysisResult | null;
  messages?: AiChatMessage[];
  turnCount?: number;
  maxTurns?: number;
  error: string | null;
  selectedSections: string[] | null;
  cameraScope?: AiCameraScope;
}

export interface FieldGuideAiOptions {
  getHass: () => HomeAssistant | null;
  getLocale: () => FieldGuideLocale | null;
  getLang?: () => string;
  persistSession: () => void;
}

const COPY_FEEDBACK_MS = 2000;
const MAX_TITLE_LENGTH = 120;
const UNSAFE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

let _idSeq = 0;

function makeUniqueId(prefix: string): string {
  _idSeq += 1;
  return `${prefix}-${Date.now()}-${_idSeq.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readOwnProp(record: Record<string, unknown>, key: string): unknown {
  if (!Object.hasOwn(record, key)) return undefined;
  try {
    return record[key];
  } catch {
    return undefined;
  }
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function parseNonNegInt(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < min
  ) {
    return null;
  }
  // Adding +0 normalizes -0 to +0 for strict equality assertions and JSON serialization.
  return Math.min(value, max) + 0;
}

function normalizeCameraSkippedReason(raw: unknown): CameraSkippedReason | undefined {
  const cleaned = cleanText(raw).toLowerCase();
  if (
    cleaned === "disabled" ||
    cleaned === "no_camera" ||
    cleaned === "dark_period_guard" ||
    cleaned === "camera_unavailable"
  ) {
    return cleaned;
  }
  return undefined;
}

function sanitizeSectionList(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const trimmed = cleanText(item);
    if (!trimmed || trimmed in Object.prototype) {
      continue;
    }
    const token = trimmed.toLowerCase();
    if (UNSAFE_KEYS.has(token) || seen.has(token)) {
      continue;
    }
    seen.add(token);
    out.push(token);
  }
  return out;
}

function sanitizeAnalysisResult(raw: unknown): AiAnalysisResult | null {
  if (!isRecord(raw)) return null;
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
    camera_skipped_reason?: CameraSkippedReason;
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
    "analysis",
  ] as const) {
    const val = readOwnProp(raw, key);
    if (typeof val === "string") {
      out[key] = val;
    }
  }

  for (const key of ["context_refreshed", "camera_attached"] as const) {
    const val = readOwnProp(raw, key);
    if (typeof val === "boolean") {
      out[key] = val;
    }
  }

  const maxTurns = parseNonNegInt(readOwnProp(raw, "max_turns"), 1, AI_MAX_TURNS);
  if (maxTurns !== null) {
    out.max_turns = maxTurns;
  }

  const turnNumber = parseNonNegInt(readOwnProp(raw, "turn_number"), 1, maxTurns ?? AI_MAX_TURNS);
  if (turnNumber !== null) {
    out.turn_number = turnNumber;
  }

  const camCount = parseNonNegInt(readOwnProp(raw, "camera_count_attached"), 0);
  if (camCount !== null) {
    out.camera_count_attached = out.camera_attached === false ? 0 : camCount;
  }

  const userPhotos = parseNonNegInt(readOwnProp(raw, "user_photos_attached"), 0, AI_MAX_PHOTOS);
  if (userPhotos !== null) {
    out.user_photos_attached = userPhotos;
  }

  const rawScope = readOwnProp(raw, "camera_scope");
  if (rawScope === "primary" || rawScope === "all") {
    out.camera_scope = rawScope;
  }

  if (out.camera_attached !== true) {
    const skipped = normalizeCameraSkippedReason(readOwnProp(raw, "camera_skipped_reason"));
    if (skipped !== undefined) {
      out.camera_skipped_reason = skipped;
    }
  }

  const sections = sanitizeSectionList(readOwnProp(raw, "included_sections"));
  if (sections !== null) {
    out.included_sections = sections;
  }

  return out;
}

function sanitizeRestoredMessage(item: unknown, seenIds: Set<string>): AiChatMessage | null {
  if (!isRecord(item)) return null;
  const role = readOwnProp(item, "role");
  if (role !== "user" && role !== "assistant") return null;
  const content = readOwnProp(item, "content");
  if (typeof content !== "string") return null;

  const rawId = cleanText(readOwnProp(item, "id"));
  const id = rawId && !seenIds.has(rawId) ? rawId : makeUniqueId(role === "user" ? "usr" : "ai");
  seenIds.add(id);

  const rawTs = readOwnProp(item, "timestamp");
  const msg: AiChatMessage = {
    id,
    role,
    content,
    timestamp: typeof rawTs === "string" ? rawTs : "",
  };

  const isGeneralCheck = readOwnProp(item, "isGeneralCheck");
  if (typeof isGeneralCheck === "boolean") {
    msg.isGeneralCheck = isGeneralCheck;
  } else if (role === "user" && !content.trim()) {
    msg.isGeneralCheck = true;
  }

  const sections = sanitizeSectionList(readOwnProp(item, "includedSections"));
  if (sections !== null) {
    msg.includedSections = sections;
  }

  const cameraAttached = readOwnProp(item, "cameraAttached");
  if (typeof cameraAttached === "boolean") {
    msg.cameraAttached = cameraAttached;
  }

  const camCount = parseNonNegInt(readOwnProp(item, "cameraCountAttached"), 0);
  if (camCount !== null) {
    msg.cameraCountAttached = msg.cameraAttached === false ? 0 : camCount;
  }

  if (msg.cameraAttached !== true) {
    const skipReason = normalizeCameraSkippedReason(readOwnProp(item, "cameraSkippedReason"));
    if (skipReason !== undefined) {
      msg.cameraSkippedReason = skipReason;
    }
  }

  const userPhotos = parseNonNegInt(readOwnProp(item, "userPhotosAttached"), 0, AI_MAX_PHOTOS);
  if (userPhotos !== null) {
    msg.userPhotosAttached = userPhotos;
  }

  const aiTaskEntity = cleanText(readOwnProp(item, "aiTaskEntity"));
  if (aiTaskEntity) {
    msg.aiTaskEntity = aiTaskEntity;
  }

  const language = cleanText(readOwnProp(item, "language"));
  if (language) {
    msg.language = language;
  }

  const contextRefreshed = readOwnProp(item, "contextRefreshed");
  if (typeof contextRefreshed === "boolean") {
    msg.contextRefreshed = contextRefreshed;
  }

  return msg;
}

function sanitizeRestoredMessages(raw: unknown, maxMessages: number): AiChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: AiChatMessage[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (out.length >= maxMessages) break;
    const sanitized = sanitizeRestoredMessage(item, seenIds);
    if (sanitized) {
      out.push(sanitized);
    }
  }
  return out;
}

function cloneMessage(msg: AiChatMessage): AiChatMessage {
  return {
    ...msg,
    ...(msg.includedSections ? { includedSections: [...msg.includedSections] } : {}),
  };
}

function truncateTitle(raw: string): string {
  if (raw.length <= MAX_TITLE_LENGTH) return raw;
  let end = MAX_TITLE_LENGTH - 3;
  // Avoid splitting a UTF-16 surrogate pair (e.g. emoji) at the truncation boundary.
  const lastCode = raw.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return `${raw.slice(0, end)}…`;
}

function deriveDefaultSaveTitle(focus: string, analysis: string, fallbackTitle: string): string {
  const cleanFocus = focus.replace(/\s+/g, " ").trim();
  if (cleanFocus) return truncateTitle(cleanFocus);
  const heading = /^#{1,6}\s+(.+)$/m.exec(analysis)?.[1]?.replace(/[*_`]/g, "").trim();
  return heading ? truncateTitle(heading) : fallbackTitle;
}

function resolveTargetAssistant(
  ai: TentAiState,
  targetMessageId?: string | null,
): { assistantMsgs: AiChatMessage[]; targetMsg: AiChatMessage | undefined } {
  const assistantMsgs = ai.messages.filter((m) => m.role === "assistant");
  const targetMsg =
    (targetMessageId ? assistantMsgs.find((m) => m.id === targetMessageId) : undefined) ??
    assistantMsgs.at(-1);
  return { assistantMsgs, targetMsg };
}

function resolveQuestionForMessage(
  messages: readonly AiChatMessage[],
  targetMsg: AiChatMessage | undefined,
  fallbackFocus: string,
): string {
  const idx = targetMsg ? messages.indexOf(targetMsg) : -1;
  const userMsg =
    idx > 0 && messages[idx - 1].role === "user"
      ? messages[idx - 1]
      : messages.find((m) => m.role === "user");
  return userMsg && !userMsg.isGeneralCheck && userMsg.content.trim()
    ? userMsg.content
    : fallbackFocus;
}

function buildTurnPair(opts: {
  result: AiAnalysisResult | null;
  question: string;
  timestamp: string;
  fallbackAiEntity?: string | null;
  fallbackUserPhotos?: number;
  contextRefreshed: boolean;
  includeMediaMeta?: boolean;
}): [AiChatMessage, AiChatMessage] {
  const r = opts.result;
  const question = cleanText(r?.focus) || cleanText(opts.question);
  const cameraAttached = Boolean(r?.camera_attached);
  const mediaMeta = opts.includeMediaMeta
    ? {
        cameraAttached,
        cameraCountAttached: cameraAttached
          ? (parseNonNegInt(r?.camera_count_attached, 0) ?? 0)
          : 0,
        cameraSkippedReason: cameraAttached
          ? undefined
          : normalizeCameraSkippedReason(r?.camera_skipped_reason),
        userPhotosAttached:
          parseNonNegInt(r?.user_photos_attached, 0, AI_MAX_PHOTOS) ??
          parseNonNegInt(opts.fallbackUserPhotos, 0, AI_MAX_PHOTOS) ??
          0,
      }
    : {};
  const sections = r?.included_sections;
  const userMsg: AiChatMessage = {
    id: makeUniqueId("usr"),
    role: "user",
    content: question,
    timestamp: opts.timestamp,
    isGeneralCheck: !question,
    includedSections: sections ? [...sections] : undefined,
    contextRefreshed: opts.contextRefreshed,
    ...mediaMeta,
  };
  const assistantMsg: AiChatMessage = {
    id: makeUniqueId("ai"),
    role: "assistant",
    content: r?.analysis ?? "",
    timestamp: opts.timestamp,
    includedSections: sections ? [...sections] : undefined,
    aiTaskEntity: cleanText(r?.ai_task_entity) || cleanText(opts.fallbackAiEntity) || undefined,
    language: r?.language,
    contextRefreshed: opts.contextRefreshed,
    ...mediaMeta,
  };
  return [userMsg, assistantMsg];
}

function formatThreadMarkdown(
  messages: readonly AiChatMessage[],
  userLabel: string,
  generalLabel: string,
  assistantLabel: string,
): string {
  const parts: string[] = [];
  let turnIdx = 0;
  for (const msg of messages) {
    if (msg.role === "user") {
      turnIdx += 1;
      const qText = msg.isGeneralCheck || !msg.content.trim() ? generalLabel : msg.content.trim();
      parts.push(`### ${userLabel} #${turnIdx}\n\n> ${qText.replace(/\r\n?|\n/g, "\n> ")}`);
    } else {
      parts.push(`### ${assistantLabel}\n\n${msg.content.trim()}`);
    }
  }
  return parts.join("\n\n---\n\n");
}

function createEmptyTentAiState(): TentAiState {
  return {
    focus: "",
    followupText: "",
    busy: false,
    result: null,
    messages: [],
    frozenContext: null,
    refreshContext: false,
    turnCount: 0,
    maxTurns: AI_MAX_TURNS,
    error: null,
    photoError: null,
    selectedSections: null,
    cameraScope: "primary",
    photos: [],
    lastRunPhotos: [],
    saveOpen: false,
    saveMode: "latest",
    saveTargetMessageId: null,
    saveTitle: "",
    saveCameraPhoto: false,
    saveUploadedPhotos: false,
    saving: false,
    saveError: null,
    savedEntry: null,
    savedCurrentThread: false,
  };
}

export class FieldGuideAiController implements ReactiveController {
  private readonly _host: ReactiveControllerHost;
  private readonly _options: FieldGuideAiOptions;
  private readonly _stateByTent = new Map<string, TentAiState>();
  private readonly _reqSeqByTent = new Map<string, number>();
  private readonly _saveSeqByTent = new Map<string, number>();
  private readonly _abortByTent = new Map<string, AbortController>();
  private readonly _saveAbortByTent = new Map<string, AbortController>();
  private _disconnected = false;
  private _disconnectSeq = 0;
  private _seqCounter = 0;
  private _copySeq = 0;
  private _copyTimer: ReturnType<typeof setTimeout> | null = null;
  public sourcesOpen = false;
  public copied = false;
  public copiedMessageId: string | null = null;

  constructor(host: ReactiveControllerHost, options: FieldGuideAiOptions) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  hostConnected(): void {
    this._disconnected = false;
  }

  hostDisconnected(): void {
    this._disconnected = true;
    this._disconnectSeq += 1;
    this._abortAllInMap(this._abortByTent);
    this._abortAllInMap(this._saveAbortByTent);
    for (const [key, ai] of this._stateByTent.entries()) {
      this._nextTentSeq(this._reqSeqByTent, key);
      this._nextTentSeq(this._saveSeqByTent, key);
      ai.busy = false;
      ai.saving = false;
    }
    this.clearCopyState();
  }

  private _nextTentSeq(map: Map<string, number>, key: string): number {
    // Strictly monotonic across resets so late responses can never collide with reused sequence numbers.
    const seq = ++this._seqCounter;
    map.set(key, seq);
    return seq;
  }

  private _abortKey(map: Map<string, AbortController>, key: string): void {
    const ctrl = map.get(key);
    if (ctrl) {
      map.delete(key);
      ctrl.abort();
    }
  }

  private _abortAllInMap(map: Map<string, AbortController>): void {
    for (const [key, ctrl] of [...map.entries()]) {
      map.delete(key);
      ctrl.abort();
    }
  }

  private _startAbort(map: Map<string, AbortController>, key: string): AbortController | null {
    this._abortKey(map, key);
    if (typeof AbortController !== "function") return null;
    const ctrl = new AbortController();
    map.set(key, ctrl);
    return ctrl;
  }

  private _isStaleAnalyze(key: string, seq: number): boolean {
    return this._disconnected || this._reqSeqByTent.get(key) !== seq;
  }

  private _isStaleSave(key: string, saveSeq: number): boolean {
    return this._disconnected || this._saveSeqByTent.get(key) !== saveSeq;
  }

  private _isStalePhotoOp(key: string, ai: TentAiState, disconnectSeq: number): boolean {
    return (
      this._disconnected ||
      disconnectSeq !== this._disconnectSeq ||
      this._stateByTent.get(key) !== ai ||
      ai.busy ||
      ai.saving
    );
  }

  private _formatError(err: unknown): string {
    return extractHaErrorMessage(
      err,
      undefined,
      this._options.getLang?.() ?? this._options.getLocale()?.number_locale,
    );
  }

  private _formatPhotoError(err: unknown, prefix?: string): string {
    const label = cleanText(prefix) || "Could not attach photo:";
    return `${label} ${this._formatError(err)}`;
  }

  private _tentKey(ctx: TentContext | null): string {
    if (!isRecord(ctx)) return "default";
    const entryId = cleanText(readOwnProp(ctx, "entry_id"));
    if (entryId) return entryId;
    const name = cleanText(readOwnProp(ctx, "name"));
    return name || "default";
  }

  stateFor(ctx: TentContext | null): TentAiState {
    const key = this._tentKey(ctx);
    const existing = this._stateByTent.get(key);
    if (existing) {
      return existing;
    }
    const created = createEmptyTentAiState();
    this._stateByTent.set(key, created);
    return created;
  }

  availableSections(ctx: TentContext): string[] {
    return resolveAvailableAiSections(ctx);
  }

  setFocus(ctx: TentContext, value: string): void {
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.focus === value) return;
    ai.focus = value;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  setFollowupText(ctx: TentContext, value: string): void {
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.saving || ai.followupText === value) return;
    ai.followupText = value;
    this._host.requestUpdate();
  }

  setRefreshContext(ctx: TentContext, refresh: boolean): void {
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.saving || ai.refreshContext === refresh) return;
    ai.refreshContext = refresh;
    this._host.requestUpdate();
  }

  setCameraScope(ctx: TentContext, scope: AiCameraScope): void {
    const ai = this.stateFor(ctx);
    if (ai.busy || (scope !== "primary" && scope !== "all") || ai.cameraScope === scope) return;
    ai.cameraScope = scope;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  setSourcesOpen(open: boolean): void {
    if (this.sourcesOpen === open) return;
    this.sourcesOpen = open;
    this._host.requestUpdate();
  }

  toggleSection(ctx: TentContext, sectionKey: string): void {
    const ai = this.stateFor(ctx);
    if (ai.busy) return;
    const available = this.availableSections(ctx);
    if (!available.includes(sectionKey)) return;
    const current = new Set(ai.selectedSections !== null ? ai.selectedSections : available);
    if (current.has(sectionKey)) {
      current.delete(sectionKey);
    } else {
      current.add(sectionKey);
    }
    const next = available.filter((sec) => current.has(sec));
    // Null means "use backend defaults (all sections)" so newly added sections stay enabled.
    ai.selectedSections = next.length === available.length ? null : next;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  async addPhotos(ctx: TentContext, files: FileList | File[]): Promise<void> {
    if (!files) return;
    const key = this._tentKey(ctx);
    const ai = this.stateFor(ctx);
    if (this._disconnected || ai.busy || ai.saving) return;
    const remaining = Math.max(0, AI_MAX_PHOTOS - ai.photos.length);
    if (remaining === 0) return;
    const list = Array.from(files).slice(0, remaining);
    if (list.length === 0) return;
    const disconnectSeq = this._disconnectSeq;
    const t = this._options.getLocale()?.ui;
    let resizeImageFileToJpegBase64: typeof import("./image_resize.ts").resizeImageFileToJpegBase64;
    try {
      ({ resizeImageFileToJpegBase64 } = await import("./image_resize.ts"));
    } catch (err) {
      if (this._isStalePhotoOp(key, ai, disconnectSeq)) return;
      ai.photoError = this._formatPhotoError(err, t?.ai_photo_error);
      this._host.requestUpdate();
      return;
    }
    if (this._isStalePhotoOp(key, ai, disconnectSeq)) return;
    const resizeErrors = t
      ? {
          empty: t.ai_photo_err_empty,
          read: t.ai_photo_err_read,
          decode: t.ai_photo_err_decode,
          type: t.ai_photo_err_type,
          typeHint: t.ai_photo_err_type_hint,
          tooLarge: t.ai_photo_err_too_large,
          encode: t.ai_photo_err_encode,
        }
      : undefined;
    let batchHadError = false;
    for (const file of list) {
      if (this._isStalePhotoOp(key, ai, disconnectSeq) || ai.photos.length >= AI_MAX_PHOTOS) break;
      try {
        const prepared = await resizeImageFileToJpegBase64(
          file,
          undefined,
          undefined,
          resizeErrors,
        );
        // Re-check after async resize in case disconnect, AI run, scope reset, or concurrent drops occurred.
        if (this._isStalePhotoOp(key, ai, disconnectSeq) || ai.photos.length >= AI_MAX_PHOTOS) {
          break;
        }
        ai.photos.push({
          id: makeUniqueId("img"),
          name: cleanText(file.name) || "photo.jpg",
          previewUrl: prepared.previewUrl,
          base64: prepared.base64,
          mimeType: prepared.mimeType,
        });
        if (!batchHadError) {
          ai.photoError = null;
        }
      } catch (err) {
        if (this._isStalePhotoOp(key, ai, disconnectSeq)) break;
        batchHadError = true;
        ai.photoError = this._formatPhotoError(err, t?.ai_photo_error);
      }
    }
    if (
      !this._disconnected &&
      disconnectSeq === this._disconnectSeq &&
      this._stateByTent.get(key) === ai
    ) {
      this._host.requestUpdate();
    }
  }

  clearPhotoError(ctx: TentContext): void {
    const ai = this.stateFor(ctx);
    if (!ai.photoError) return;
    ai.photoError = null;
    this._host.requestUpdate();
  }

  removePhoto(ctx: TentContext, photoId: string): void {
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.saving) return;
    const next = ai.photos.filter((p) => p.id !== photoId);
    if (next.length === ai.photos.length) return;
    ai.photos = next;
    this._host.requestUpdate();
  }

  clearCopyState(): void {
    this._copySeq += 1;
    if (this._copyTimer !== null) {
      clearTimeout(this._copyTimer);
      this._copyTimer = null;
    }
    if (this.copied || this.copiedMessageId !== null) {
      this.copied = false;
      this.copiedMessageId = null;
      if (!this._disconnected) {
        this._host.requestUpdate();
      }
    }
  }

  async copyResult(ctx: TentContext, messageId?: string): Promise<boolean> {
    if (this._disconnected) return false;
    const ai = this.stateFor(ctx);
    const rawText = messageId
      ? (ai.messages.find((m) => m.id === messageId)?.content ?? "")
      : ai.result?.analysis || resolveTargetAssistant(ai).targetMsg?.content || "";
    const text = rawText.trim();
    if (!text) return false;
    this.clearCopyState();
    const seq = ++this._copySeq;
    let ok = false;
    try {
      ok = Boolean(await writeTextToClipboard(text));
    } catch {
      ok = false;
    }
    if (!ok || this._disconnected || seq !== this._copySeq) {
      return false;
    }
    this.copied = true;
    this.copiedMessageId = messageId ?? null;
    this._host.requestUpdate();
    this._copyTimer = setTimeout(() => {
      this._copyTimer = null;
      this.copied = false;
      this.copiedMessageId = null;
      this._host.requestUpdate();
    }, COPY_FEEDBACK_MS);
    unrefTimer(this._copyTimer);
    return true;
  }

  clearResult(ctx: TentContext): void {
    const key = this._tentKey(ctx);
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.saving) return;
    this._nextTentSeq(this._reqSeqByTent, key);
    this._nextTentSeq(this._saveSeqByTent, key);
    this._abortKey(this._abortByTent, key);
    this._abortKey(this._saveAbortByTent, key);
    ai.result = null;
    ai.messages = [];
    ai.followupText = "";
    ai.frozenContext = null;
    ai.refreshContext = false;
    ai.turnCount = 0;
    ai.error = null;
    ai.photoError = null;
    ai.lastRunPhotos = [];
    ai.saveOpen = false;
    ai.saveTargetMessageId = null;
    ai.saveError = null;
    ai.savedCurrentThread = false;
    this.clearCopyState();
    this._options.persistSession();
    this._host.requestUpdate();
  }

  cancelRequest(ctx: TentContext | null): void {
    const key = this._tentKey(ctx);
    const ai = this._stateByTent.get(key);
    if (!ai?.busy) return;
    // Abort in-flight photo uploads / LLM invocation and bump sequence to drop any late response.
    this._nextTentSeq(this._reqSeqByTent, key);
    this._abortKey(this._abortByTent, key);
    ai.busy = false;
    this._host.requestUpdate();
  }

  cancelSave(ctx: TentContext | null): void {
    const key = this._tentKey(ctx);
    const ai = this._stateByTent.get(key);
    if (!ai?.saving) return;
    this._nextTentSeq(this._saveSeqByTent, key);
    this._abortKey(this._saveAbortByTent, key);
    ai.saving = false;
    this._host.requestUpdate();
  }

  resetSections(ctx: TentContext): void {
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.selectedSections === null) return;
    ai.selectedSections = null;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  openSavePanel(ctx: TentContext, mode?: AiSaveMode, targetMessageId?: string | null): void {
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.saving) return;
    const fallbackTitle = cleanText(this._options.getLocale()?.ui?.ai_title) || "AI Grow Check";
    const { assistantMsgs, targetMsg } = resolveTargetAssistant(ai, targetMessageId);
    const focusForTitle = resolveQuestionForMessage(
      ai.messages,
      targetMsg,
      ai.result?.focus ?? ai.focus,
    );
    const analysisForTitle = targetMsg?.content ?? ai.result?.analysis ?? "";

    ai.saveOpen = true;
    ai.saveMode = mode ?? (assistantMsgs.length >= 2 && !targetMessageId ? "thread" : "latest");
    ai.saveTargetMessageId = targetMessageId ?? null;
    ai.saveTitle = deriveDefaultSaveTitle(focusForTitle, analysisForTitle, fallbackTitle);
    ai.saveCameraPhoto = false;
    // Default OFF preserves the immediate-delete promise for user-uploaded photos.
    ai.saveUploadedPhotos = false;
    ai.saveError = null;
    this._host.requestUpdate();
  }

  closeSavePanel(ctx: TentContext): void {
    const ai = this.stateFor(ctx);
    if (ai.saving || (!ai.saveOpen && !ai.saveError)) return;
    ai.saveOpen = false;
    ai.saveError = null;
    this._host.requestUpdate();
  }

  setSaveMode(ctx: TentContext, mode: AiSaveMode): void {
    const ai = this.stateFor(ctx);
    if (ai.saving || (mode !== "latest" && mode !== "thread") || ai.saveMode === mode) return;
    // Preserve saveTargetMessageId so toggling Selected -> Full thread -> Selected keeps the chosen turn.
    ai.saveMode = mode;
    this._host.requestUpdate();
  }

  setSaveTitle(ctx: TentContext, title: string): void {
    const ai = this.stateFor(ctx);
    if (ai.saving || ai.saveTitle === title) return;
    ai.saveTitle = title;
    this._host.requestUpdate();
  }

  setSaveCameraPhoto(ctx: TentContext, checked: boolean): void {
    const ai = this.stateFor(ctx);
    if (ai.saving) return;
    const canCapture = canCaptureAiSnapshotNow(ctx, readLiveTent(ctx, this._options.getHass()));
    const next = Boolean(checked && canCapture);
    if (ai.saveCameraPhoto === next) return;
    ai.saveCameraPhoto = next;
    this._host.requestUpdate();
  }

  setSaveUploadedPhotos(ctx: TentContext, checked: boolean): void {
    const ai = this.stateFor(ctx);
    if (ai.saving) return;
    const next = Boolean(checked && ai.lastRunPhotos.length > 0);
    if (ai.saveUploadedPhotos === next) return;
    ai.saveUploadedPhotos = next;
    this._host.requestUpdate();
  }

  async saveToJournal(ctx: TentContext | null): Promise<void> {
    const hass = this._options.getHass();
    if (this._disconnected || !ctx || !hass) return;
    const ai = this.stateFor(ctx);
    if (ai.saving || ai.busy) return;

    const locUi = this._options.getLocale()?.ui;
    const fallbackTitle = cleanText(locUi?.ai_title) || "AI Grow Check";
    const { assistantMsgs, targetMsg } = resolveTargetAssistant(ai, ai.saveTargetMessageId);
    const saveThread = ai.saveMode === "thread" && ai.messages.length >= 2;
    const body = saveThread
      ? assistantMsgs.some((m) => m.content.trim().length > 0)
        ? formatThreadMarkdown(
            ai.messages,
            cleanText(locUi?.ai_user_label) || "Question",
            cleanText(locUi?.ai_general_check_label) || "General check",
            cleanText(locUi?.ai_assistant_label) || "AI Grow Check",
          )
        : ""
      : (targetMsg?.content ?? ai.result?.analysis ?? "").trim();
    if (!body) return;

    const turnCount = saveThread ? Math.min(AI_MAX_TURNS, Math.max(1, assistantMsgs.length)) : 1;
    const title = ai.saveTitle.trim() || fallbackTitle;
    const focusText = resolveQuestionForMessage(
      ai.messages,
      saveThread ? undefined : targetMsg,
      ai.result?.focus ?? ai.focus,
    );
    const canCaptureNow = canCaptureAiSnapshotNow(ctx, readLiveTent(ctx, hass));
    const effectiveSaveCamera = Boolean(ai.saveCameraPhoto && canCaptureNow);
    const uploadPhotos =
      ai.saveUploadedPhotos && ai.lastRunPhotos.length > 0
        ? ai.lastRunPhotos.slice(0, AI_MAX_PHOTOS)
        : undefined;
    const rawSections = targetMsg?.includedSections ?? ai.result?.included_sections;
    const aiMetadata: JournalAiMetadata = {
      source: "ai",
      ai_task_entity: targetMsg?.aiTaskEntity ?? ai.result?.ai_task_entity ?? ctx.ai_task_entity,
      language: targetMsg?.language ?? ai.result?.language ?? null,
      focus: focusText.trim() || null,
      included_sections: rawSections ? [...rawSections] : undefined,
      camera_attached: Boolean(
        effectiveSaveCamera || targetMsg?.cameraAttached || ai.result?.camera_attached,
      ),
      user_photos_attached: uploadPhotos
        ? uploadPhotos.length
        : (parseNonNegInt(targetMsg?.userPhotosAttached, 0, AI_MAX_PHOTOS) ??
          parseNonNegInt(ai.result?.user_photos_attached, 0, AI_MAX_PHOTOS) ??
          0),
      turn_count: turnCount,
    };

    const key = this._tentKey(ctx);
    const saveSeq = this._nextTentSeq(this._saveSeqByTent, key);
    this._abortKey(this._abortByTent, key);
    const abortCtrl = this._startAbort(this._saveAbortByTent, key);
    ai.saving = true;
    ai.saveError = null;
    this._host.requestUpdate();

    let client: typeof import("./ai_client.ts") | undefined;
    try {
      client = await import("./ai_client.ts");
      if (this._isStaleSave(key, saveSeq)) return;
      const saved = await client.saveAiCheckToJournal(hass, {
        growbox: cleanText(ctx.entry_id) || cleanText(ctx.name),
        entityId: cleanText(ctx.entities?.status) || undefined,
        title,
        content: body,
        aiMetadata,
        attachCameraSnapshot: effectiveSaveCamera,
        uploadedPhotos: uploadPhotos,
        language: this._options.getLang?.() ?? this._options.getLocale()?.number_locale,
        signal: abortCtrl?.signal,
      });
      if (this._isStaleSave(key, saveSeq)) return;
      ai.savedEntry = {
        entry_id: saved.entry_id,
        timestamp_utc: saved.timestamp_utc,
        run_day: saved.run_day,
        ...(saved.title ? { title: saved.title } : {}),
        content: saved.content,
      };
      ai.savedCurrentThread = true;
      ai.saveOpen = false;
      ai.saveTargetMessageId = null;
      ai.saveCameraPhoto = false;
      ai.saveUploadedPhotos = false;
    } catch (err) {
      if (client?.isAbortError(err) || this._isStaleSave(key, saveSeq)) return;
      ai.saveError = this._formatError(err);
    } finally {
      if (abortCtrl && this._saveAbortByTent.get(key) === abortCtrl) {
        this._saveAbortByTent.delete(key);
      }
      if (!this._isStaleSave(key, saveSeq)) {
        ai.saving = false;
        this._host.requestUpdate();
      }
    }
  }

  private async _executeAiTurn(
    hass: HomeAssistant,
    ctx: TentContext,
    statusEntityId: string,
    ai: TentAiState,
    opts: {
      focus: string;
      photos: readonly AiPhotoDraft[];
      history?: readonly AiHistoryTurnPayload[];
      frozenContext?: string | null;
      refreshContext?: boolean;
      beforeStart?: () => void;
      onSuccess: (result: AiAnalysisResult | null) => void;
    },
  ): Promise<void> {
    const key = this._tentKey(ctx);
    const seq = this._nextTentSeq(this._reqSeqByTent, key);
    this._abortKey(this._saveAbortByTent, key);
    const abortCtrl = this._startAbort(this._abortByTent, key);

    this.clearCopyState();
    opts.beforeStart?.();
    const timeoutMessage = this._options.getLocale()?.ui?.ai_timeout_error;
    ai.busy = true;
    ai.error = null;
    ai.saveOpen = false;
    ai.saveError = null;
    this._host.requestUpdate();

    let client: typeof import("./ai_client.ts") | undefined;
    try {
      client = await import("./ai_client.ts");
      if (this._isStaleAnalyze(key, seq)) return;
      const rawResult = await client.runGrowboxAiAnalysis(hass, {
        statusEntityId,
        focus: opts.focus,
        selectedSections: ai.selectedSections,
        availableSections: this.availableSections(ctx),
        cameraScope: ai.cameraScope,
        cameraCount: ctx.camera_count ?? 0,
        photos: opts.photos,
        history: opts.history,
        frozenContext: opts.frozenContext,
        refreshContext: opts.refreshContext,
        timeoutMessage,
        language: this._options.getLang?.() ?? this._options.getLocale()?.number_locale,
        signal: abortCtrl?.signal,
      });
      if (this._isStaleAnalyze(key, seq)) return;
      const result = sanitizeAnalysisResult(rawResult);
      ai.result = result;
      opts.onSuccess(result);
      ai.followupText = "";
      ai.savedCurrentThread = false;
    } catch (err) {
      if (client?.isAbortError(err) || this._isStaleAnalyze(key, seq)) return;
      ai.error = this._formatError(err);
    } finally {
      if (abortCtrl && this._abortByTent.get(key) === abortCtrl) {
        this._abortByTent.delete(key);
      }
      if (!this._isStaleAnalyze(key, seq)) {
        ai.busy = false;
        this._options.persistSession();
        this._host.requestUpdate();
      }
    }
  }

  async runCheck(ctx: TentContext | null): Promise<void> {
    const hass = this._options.getHass();
    const statusEntityId = cleanText(ctx?.entities?.status);
    if (this._disconnected || !ctx || !hass || !statusEntityId) return;
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.saving) return;
    const photosToUpload = ai.photos.slice(0, AI_MAX_PHOTOS);
    const uploadedPhotoIds = new Set(photosToUpload.map((p) => p.id));
    const submittedFocus = ai.focus.trim();
    await this._executeAiTurn(hass, ctx, statusEntityId, ai, {
      focus: submittedFocus,
      photos: photosToUpload,
      beforeStart: () => {
        this.sourcesOpen = false;
        ai.photoError = null;
      },
      onSuccess: (result) => {
        ai.messages = buildTurnPair({
          result,
          question: submittedFocus,
          timestamp: result?.generated_at ?? new Date().toISOString(),
          fallbackAiEntity: ctx.ai_task_entity,
          fallbackUserPhotos: photosToUpload.length,
          contextRefreshed: true,
          includeMediaMeta: true,
        });
        ai.frozenContext = result?.context_markdown ?? null;
        const maxTurns = parseNonNegInt(result?.max_turns, 1, AI_MAX_TURNS) ?? AI_MAX_TURNS;
        ai.maxTurns = maxTurns;
        ai.turnCount = parseNonNegInt(result?.turn_number, 1, maxTurns) ?? 1;
        // Retain turn-1 resized photos in memory only for optional user opt-in on Save to journal.
        ai.lastRunPhotos = photosToUpload;
        // Remove submitted drafts from the composer strip; retain on error for easy retry.
        ai.photos = ai.photos.filter((p) => !uploadedPhotoIds.has(p.id));
      },
    });
  }

  async sendFollowup(ctx: TentContext | null, explicitPrompt?: string): Promise<void> {
    const hass = this._options.getHass();
    const statusEntityId = cleanText(ctx?.entities?.status);
    if (this._disconnected || !ctx || !hass || !statusEntityId) return;
    const ai = this.stateFor(ctx);
    if (
      ai.busy ||
      ai.saving ||
      !Number.isFinite(ai.turnCount) ||
      !Number.isFinite(ai.maxTurns) ||
      ai.turnCount >= ai.maxTurns
    ) {
      return;
    }

    const question = (explicitPrompt ?? ai.followupText).trim();
    if (!question) return;
    // Mirror chip prompts into followupText so Retry re-submits cleanly on transient errors.
    ai.followupText = question;

    const generalLabel =
      cleanText(this._options.getLocale()?.ui?.ai_general_check_label) || "General check";
    const history: readonly AiHistoryTurnPayload[] = ai.messages.map((m) => ({
      role: m.role,
      content:
        m.role === "user" && (m.isGeneralCheck || !m.content.trim()) ? generalLabel : m.content,
    }));

    await this._executeAiTurn(hass, ctx, statusEntityId, ai, {
      focus: question,
      photos: [],
      history,
      frozenContext: ai.frozenContext,
      refreshContext: ai.refreshContext,
      onSuccess: (result) => {
        const refreshed = Boolean(result?.context_refreshed ?? ai.refreshContext);
        ai.messages = [
          ...ai.messages,
          ...buildTurnPair({
            result,
            question,
            timestamp: result?.generated_at ?? new Date().toISOString(),
            fallbackAiEntity: ctx.ai_task_entity,
            contextRefreshed: refreshed,
          }),
        ];
        if (result?.context_markdown) {
          ai.frozenContext = result.context_markdown;
        }
        const maxTurns = parseNonNegInt(result?.max_turns, 1, AI_MAX_TURNS) ?? ai.maxTurns;
        ai.maxTurns = maxTurns;
        ai.turnCount =
          parseNonNegInt(result?.turn_number, 1, maxTurns) ?? Math.min(maxTurns, ai.turnCount + 1);
        // Reset one-shot refresh toggle after applying so subsequent turns stay fast/frozen.
        ai.refreshContext = false;
      },
    });
  }

  private _resetAllActiveState(): void {
    this._abortAllInMap(this._abortByTent);
    this._abortAllInMap(this._saveAbortByTent);
    for (const ai of this._stateByTent.values()) {
      ai.busy = false;
      ai.saving = false;
    }
    this._stateByTent.clear();
    this._reqSeqByTent.clear();
    this._saveSeqByTent.clear();
    this.clearCopyState();
  }

  /** Clear cached tent states when the card's `growbox` scope changes via `setConfig`. */
  resetScope(): void {
    this._resetAllActiveState();
    this.sourcesOpen = false;
  }

  restore(saved: Record<string, SerializedTentAiState>): void {
    this._resetAllActiveState();
    if (!isRecord(saved)) return;
    for (const k of Object.keys(saved)) {
      if (!k.trim()) continue;
      const v = readOwnProp(saved, k);
      if (!isRecord(v)) continue;
      const base = createEmptyTentAiState();
      const rawFocus = readOwnProp(v, "focus");
      base.focus = typeof rawFocus === "string" ? rawFocus : "";
      const sanitizedResult = sanitizeAnalysisResult(readOwnProp(v, "result"));
      base.result = sanitizedResult;
      const rawError = readOwnProp(v, "error");
      base.error = typeof rawError === "string" && rawError.trim() ? rawError : null;
      base.selectedSections = sanitizeSectionList(readOwnProp(v, "selectedSections"));
      base.cameraScope = readOwnProp(v, "cameraScope") === "all" ? "all" : "primary";

      const restoredMaxTurns =
        parseNonNegInt(readOwnProp(v, "maxTurns"), 1, AI_MAX_TURNS) ??
        sanitizedResult?.max_turns ??
        AI_MAX_TURNS;
      base.maxTurns = restoredMaxTurns;

      const restoredMessages = sanitizeRestoredMessages(
        readOwnProp(v, "messages"),
        restoredMaxTurns * 2,
      );
      if (restoredMessages.length > 0) {
        base.messages = restoredMessages;
        const assistantTurns = restoredMessages.filter((m) => m.role === "assistant").length;
        const minTurns = Math.min(restoredMaxTurns, Math.max(1, assistantTurns));
        const parsedTurnCount = parseNonNegInt(readOwnProp(v, "turnCount"), 1, restoredMaxTurns);
        base.turnCount = parsedTurnCount !== null ? Math.max(parsedTurnCount, minTurns) : minTurns;
        base.frozenContext = sanitizedResult?.context_markdown ?? null;
      } else if (sanitizedResult?.analysis) {
        base.messages = buildTurnPair({
          result: sanitizedResult,
          question: base.focus,
          timestamp: sanitizedResult.generated_at ?? "",
          contextRefreshed: true,
          includeMediaMeta: true,
        });
        base.turnCount = Math.min(restoredMaxTurns, sanitizedResult.turn_number ?? 1);
        base.frozenContext = sanitizedResult.context_markdown ?? null;
      }
      this._stateByTent.set(k, base);
    }
  }

  /** Persist compact multi-turn chat history without base64 photos or bulky context_markdown. */
  serialize(): Record<string, SerializedTentAiState> {
    const aiSafe: Record<string, SerializedTentAiState> = {};
    for (const [k, v] of this._stateByTent.entries()) {
      const sanitizedResult = sanitizeAnalysisResult(v.result);
      let compactResult: AiAnalysisResult | null = null;
      if (sanitizedResult) {
        const { context_markdown: _omitted, ...rest } = sanitizedResult;
        compactResult = rest;
      }
      const validMaxTurns = parseNonNegInt(v.maxTurns, 1, AI_MAX_TURNS) ?? AI_MAX_TURNS;
      const validTurnCount = parseNonNegInt(v.turnCount, 1, validMaxTurns);
      const entry: SerializedTentAiState = {
        focus: v.focus || "",
        result: compactResult,
        messages: v.messages.length > 0 ? v.messages.map(cloneMessage) : undefined,
        turnCount: validTurnCount ?? undefined,
        maxTurns: validTurnCount !== null ? validMaxTurns : undefined,
        error: v.error ?? null,
        selectedSections: v.selectedSections ? [...v.selectedSections] : null,
        cameraScope: v.cameraScope === "all" ? "all" : "primary",
      };
      // Define own data property so tent keys like "__proto__" never mutate Object.prototype.
      Object.defineProperty(aiSafe, k, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return aiSafe;
  }
}
