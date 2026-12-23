/**
 * Lit `ReactiveController` managing per-tent AI Grow Check state:
 * prompt focus, opt-in data sections, client-side photo resizing/drafts,
 * stateless multi-turn conversation (up to 6 turns over `ai_task.generate_data`),
 * cancelable requests, per-bubble copy, and explicit Save-to-Journal with opt-in photos.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { extractHaErrorMessage } from "../../errors.ts";
import type { HomeAssistant, JournalAiMetadata, TentContext } from "../../types.ts";
import { AI_MAX_PHOTOS, AI_MAX_TURNS } from "./constants.ts";
import { canCaptureAiSnapshotNow, readLiveTent } from "./live.ts";
import type {
  AiAnalysisResult,
  AiCameraScope,
  AiChatMessage,
  AiSaveMode,
  FieldGuideLocale,
  TentAiState,
} from "./types.ts";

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
  persistSession: () => void;
}

function makeMessageId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function truncateTitle(raw: string): string {
  return raw.length > 120 ? `${raw.slice(0, 117)}…` : raw;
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
  return userMsg && !userMsg.isGeneralCheck ? userMsg.content : fallbackFocus;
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
  const question = (r?.focus ?? opts.question).trim();
  const mediaMeta = opts.includeMediaMeta
    ? {
        cameraAttached: Boolean(r?.camera_attached),
        cameraCountAttached: Number(r?.camera_count_attached ?? 0),
        cameraSkippedReason: r?.camera_skipped_reason,
        userPhotosAttached: Number(r?.user_photos_attached ?? opts.fallbackUserPhotos ?? 0),
      }
    : {};
  const userMsg: AiChatMessage = {
    id: makeMessageId("usr"),
    role: "user",
    content: question,
    timestamp: opts.timestamp,
    isGeneralCheck: !question,
    includedSections: r?.included_sections,
    contextRefreshed: opts.contextRefreshed,
    ...mediaMeta,
  };
  const assistantMsg: AiChatMessage = {
    id: makeMessageId("ai"),
    role: "assistant",
    content: r?.analysis ?? "",
    timestamp: opts.timestamp,
    includedSections: r?.included_sections,
    aiTaskEntity: r?.ai_task_entity ?? opts.fallbackAiEntity ?? undefined,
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
      parts.push(`### ${userLabel} #${turnIdx}\n\n> ${qText.replace(/\n/g, "\n> ")}`);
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

function copyViaExecCommand(text: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") {
    return false;
  }
  const body = document.body;
  if (!body) return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  body.appendChild(textarea);
  try {
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return Boolean(document.execCommand("copy"));
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

async function writeTextToClipboard(text: string): Promise<boolean> {
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : null;
  if (clipboard && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback on HTTP / restricted clipboard permissions.
    }
  }
  return copyViaExecCommand(text);
}

export class FieldGuideAiController implements ReactiveController {
  private readonly _host: ReactiveControllerHost;
  private readonly _options: FieldGuideAiOptions;
  private readonly _stateByTent: Record<string, TentAiState> = {};
  private readonly _reqSeqByTent: Record<string, number> = {};
  private readonly _saveSeqByTent: Record<string, number> = {};
  private readonly _abortByTent: Record<string, AbortController> = {};
  private _disconnected = false;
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
    this._copySeq += 1;
    for (const key of Object.keys(this._abortByTent)) {
      this._abortTent(key);
    }
    for (const key of Object.keys(this._stateByTent)) {
      this._reqSeqByTent[key] = (this._reqSeqByTent[key] || 0) + 1;
      this._saveSeqByTent[key] = (this._saveSeqByTent[key] || 0) + 1;
      this._stateByTent[key].busy = false;
      this._stateByTent[key].saving = false;
    }
    this.clearCopyState();
  }

  private _abortTent(key: string): void {
    const ctrl = this._abortByTent[key];
    if (ctrl) {
      delete this._abortByTent[key];
      ctrl.abort();
    }
  }

  private _startAbortController(key: string): AbortController | null {
    this._abortTent(key);
    if (typeof AbortController !== "function") return null;
    const ctrl = new AbortController();
    this._abortByTent[key] = ctrl;
    return ctrl;
  }

  private _tentKey(ctx: TentContext | null): string {
    return ctx?.entry_id || ctx?.name || "default";
  }

  stateFor(ctx: TentContext | null): TentAiState {
    const key = this._tentKey(ctx);
    if (!this._stateByTent[key]) {
      this._stateByTent[key] = createEmptyTentAiState();
    }
    return this._stateByTent[key];
  }

  availableSections(ctx: TentContext): string[] {
    return Array.isArray(ctx.ai_sections) && ctx.ai_sections.length > 0
      ? ctx.ai_sections
      : ["live_climate", "statistics", "hardware"];
  }

  setFocus(ctx: TentContext, value: string): void {
    const ai = this.stateFor(ctx);
    ai.focus = value;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  setFollowupText(ctx: TentContext, value: string): void {
    const ai = this.stateFor(ctx);
    ai.followupText = value;
    this._host.requestUpdate();
  }

  setRefreshContext(ctx: TentContext, refresh: boolean): void {
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.refreshContext === refresh) return;
    ai.refreshContext = refresh;
    this._host.requestUpdate();
  }

  setCameraScope(ctx: TentContext, scope: AiCameraScope): void {
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.cameraScope === scope) return;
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
    const available = this.availableSections(ctx);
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
    const ai = this.stateFor(ctx);
    if (ai.busy || this._disconnected) return;
    const remaining = Math.max(0, AI_MAX_PHOTOS - ai.photos.length);
    if (remaining === 0) return;
    const list = Array.from(files).slice(0, remaining);
    const t = this._options.getLocale()?.ui;
    const { resizeImageFileToJpegBase64 } = await import("./image_resize.ts");
    if (this._disconnected || ai.busy) return;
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
    for (const file of list) {
      if (this._disconnected || ai.busy || ai.photos.length >= AI_MAX_PHOTOS) break;
      try {
        const prepared = await resizeImageFileToJpegBase64(
          file,
          undefined,
          undefined,
          resizeErrors,
        );
        // Re-check after async resize in case disconnect, AI run, or concurrent drops occurred.
        if (this._disconnected || ai.busy || ai.photos.length >= AI_MAX_PHOTOS) break;
        ai.photos.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name || "photo.jpg",
          previewUrl: prepared.previewUrl,
          base64: prepared.base64,
          mimeType: prepared.mimeType,
        });
        ai.photoError = null;
      } catch (err) {
        if (this._disconnected) break;
        const msg = extractHaErrorMessage(err);
        ai.photoError = `${t?.ai_photo_error || "Could not attach photo:"} ${msg}`;
      }
    }
    if (!this._disconnected) {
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
    if (ai.busy) return;
    ai.photos = ai.photos.filter((p) => p.id !== photoId);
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
      this._host.requestUpdate();
    }
  }

  async copyResult(ctx: TentContext, messageId?: string): Promise<boolean> {
    const ai = this.stateFor(ctx);
    const targetMsg = messageId ? ai.messages.find((m) => m.id === messageId) : null;
    const text = (targetMsg?.content || ai.result?.analysis || "").trim();
    if (!text) return false;
    this.clearCopyState();
    const seq = ++this._copySeq;
    const ok = await writeTextToClipboard(text);
    if (!ok || this._disconnected || seq !== this._copySeq) {
      return false;
    }
    this.copied = true;
    this.copiedMessageId = messageId ?? null;
    this._host.requestUpdate();
    this._copyTimer = setTimeout(() => {
      this._copyTimer = null;
      if (!this._disconnected && seq === this._copySeq) {
        this.copied = false;
        this.copiedMessageId = null;
        this._host.requestUpdate();
      }
    }, 2000);
    return true;
  }

  clearResult(ctx: TentContext): void {
    const key = this._tentKey(ctx);
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.saving) return;
    this._saveSeqByTent[key] = (this._saveSeqByTent[key] || 0) + 1;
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

  cancelRequest(ctx: TentContext): void {
    const key = this._tentKey(ctx);
    const ai = this.stateFor(ctx);
    if (!ai.busy) return;
    // Abort in-flight photo uploads / LLM invocation and bump sequence to drop any late response.
    this._reqSeqByTent[key] = (this._reqSeqByTent[key] || 0) + 1;
    this._abortTent(key);
    ai.busy = false;
    this._host.requestUpdate();
  }

  resetSections(ctx: TentContext): void {
    const ai = this.stateFor(ctx);
    if (ai.busy) return;
    ai.selectedSections = null;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  openSavePanel(ctx: TentContext, mode?: AiSaveMode, targetMessageId?: string | null): void {
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.saving) return;
    const fallbackTitle = this._options.getLocale()?.ui?.ai_title ?? "AI Grow Check";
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
    ai.saveOpen = false;
    ai.saveError = null;
    this._host.requestUpdate();
  }

  setSaveMode(ctx: TentContext, mode: AiSaveMode): void {
    const ai = this.stateFor(ctx);
    // Preserve saveTargetMessageId so toggling Selected -> Full thread -> Selected keeps the chosen turn.
    ai.saveMode = mode;
    this._host.requestUpdate();
  }

  setSaveTitle(ctx: TentContext, title: string): void {
    const ai = this.stateFor(ctx);
    ai.saveTitle = title;
    this._host.requestUpdate();
  }

  setSaveCameraPhoto(ctx: TentContext, checked: boolean): void {
    const ai = this.stateFor(ctx);
    const canCapture = canCaptureAiSnapshotNow(ctx, readLiveTent(ctx, this._options.getHass()));
    ai.saveCameraPhoto = Boolean(checked && canCapture);
    this._host.requestUpdate();
  }

  setSaveUploadedPhotos(ctx: TentContext, checked: boolean): void {
    const ai = this.stateFor(ctx);
    ai.saveUploadedPhotos = Boolean(checked && ai.lastRunPhotos.length > 0);
    this._host.requestUpdate();
  }

  async saveToJournal(ctx: TentContext | null): Promise<void> {
    const hass = this._options.getHass();
    if (!ctx || !hass) return;
    const ai = this.stateFor(ctx);
    if (ai.saving || ai.busy) return;

    const locUi = this._options.getLocale()?.ui;
    const fallbackTitle = locUi?.ai_title ?? "AI Grow Check";
    const { assistantMsgs, targetMsg } = resolveTargetAssistant(ai, ai.saveTargetMessageId);
    const saveThread = ai.saveMode === "thread" && ai.messages.length >= 2;
    const body = saveThread
      ? formatThreadMarkdown(
          ai.messages,
          locUi?.ai_user_label ?? "Question",
          locUi?.ai_general_check_label ?? "General check",
          locUi?.ai_assistant_label ?? "AI Grow Check",
        )
      : (targetMsg?.content ?? ai.result?.analysis ?? "").trim();
    if (!body) return;

    const turnCount = saveThread ? Math.max(1, assistantMsgs.length) : 1;
    const title = ai.saveTitle.trim() || fallbackTitle;
    const focusText = resolveQuestionForMessage(
      ai.messages,
      saveThread ? undefined : targetMsg,
      ai.result?.focus ?? ai.focus,
    );
    const canCaptureNow = canCaptureAiSnapshotNow(ctx, readLiveTent(ctx, hass));
    const effectiveSaveCamera = Boolean(ai.saveCameraPhoto && canCaptureNow);
    const aiMetadata: JournalAiMetadata = {
      source: "ai",
      ai_task_entity: targetMsg?.aiTaskEntity ?? ai.result?.ai_task_entity ?? ctx.ai_task_entity,
      language: targetMsg?.language ?? ai.result?.language ?? null,
      focus: focusText.trim() || null,
      included_sections: targetMsg?.includedSections ?? ai.result?.included_sections,
      camera_attached: Boolean(
        effectiveSaveCamera || targetMsg?.cameraAttached || ai.result?.camera_attached,
      ),
      user_photos_attached: ai.saveUploadedPhotos
        ? ai.lastRunPhotos.length
        : Number(ai.result?.user_photos_attached ?? 0),
      turn_count: turnCount,
    };

    const key = this._tentKey(ctx);
    const saveSeq = (this._saveSeqByTent[key] || 0) + 1;
    this._saveSeqByTent[key] = saveSeq;
    ai.saving = true;
    ai.saveError = null;
    this._host.requestUpdate();
    try {
      const { saveAiCheckToJournal } = await import("./ai_client.ts");
      const saved = await saveAiCheckToJournal(hass, {
        growbox: ctx.entry_id || ctx.name,
        entityId: ctx.entities?.status,
        text: title,
        body,
        aiMetadata,
        attachCameraSnapshot: effectiveSaveCamera,
        uploadedPhotos: ai.saveUploadedPhotos ? ai.lastRunPhotos : undefined,
      });
      if (
        this._disconnected ||
        this._saveSeqByTent[key] !== saveSeq ||
        this._stateByTent[key] !== ai
      ) {
        return;
      }
      ai.savedEntry = {
        entry_id: saved.entry_id,
        timestamp_utc: saved.timestamp_utc,
        run_day: saved.run_day,
        text: saved.text,
      };
      ai.savedCurrentThread = true;
      ai.saveOpen = false;
      ai.saveTargetMessageId = null;
      ai.saveCameraPhoto = false;
      ai.saveUploadedPhotos = false;
    } catch (err) {
      if (
        !this._disconnected &&
        this._saveSeqByTent[key] === saveSeq &&
        this._stateByTent[key] === ai
      ) {
        ai.saveError = extractHaErrorMessage(err);
      }
    } finally {
      if (this._saveSeqByTent[key] === saveSeq && this._stateByTent[key] === ai) {
        ai.saving = false;
        if (!this._disconnected) {
          this._host.requestUpdate();
        }
      }
    }
  }

  async runCheck(ctx: TentContext | null): Promise<void> {
    const hass = this._options.getHass();
    if (!ctx?.entities?.status || !hass) return;
    const key = this._tentKey(ctx);
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.saving) return;
    const seq = (this._reqSeqByTent[key] || 0) + 1;
    this._reqSeqByTent[key] = seq;
    const abortCtrl = this._startAbortController(key);

    this.sourcesOpen = false;
    this.clearCopyState();
    const photosToUpload = [...ai.photos];
    const uploadedPhotoIds = new Set(photosToUpload.map((p) => p.id));
    const submittedFocus = ai.focus.trim();
    const timeoutMessage = this._options.getLocale()?.ui?.ai_timeout_error;
    ai.busy = true;
    ai.error = null;
    ai.photoError = null;
    ai.saveOpen = false;
    ai.saveError = null;
    ai.savedCurrentThread = false;
    this._host.requestUpdate();
    try {
      const { isAbortError, runGrowboxAiAnalysis } = await import("./ai_client.ts");
      if (this._disconnected || this._reqSeqByTent[key] !== seq) return;
      try {
        const result = await runGrowboxAiAnalysis(hass, {
          statusEntityId: ctx.entities.status,
          focus: submittedFocus,
          selectedSections: ai.selectedSections,
          availableSections: this.availableSections(ctx),
          cameraScope: ai.cameraScope,
          cameraCount: ctx.camera_count ?? 0,
          photos: photosToUpload,
          timeoutMessage,
          signal: abortCtrl?.signal,
        });
        if (this._disconnected || this._reqSeqByTent[key] !== seq) return;
        ai.result = result;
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
        ai.turnCount = Number(result?.turn_number ?? 1);
        ai.maxTurns = Number(result?.max_turns ?? AI_MAX_TURNS);
        ai.followupText = "";
        // Retain turn-1 resized photos in memory only for optional user opt-in on Save to journal.
        ai.lastRunPhotos = photosToUpload;
        // Remove submitted drafts from the composer strip; retain on error for easy retry.
        ai.photos = ai.photos.filter((p) => !uploadedPhotoIds.has(p.id));
      } catch (err) {
        if (isAbortError(err) || this._disconnected || this._reqSeqByTent[key] !== seq) return;
        ai.error = extractHaErrorMessage(err);
      }
    } catch (err) {
      if (this._disconnected || this._reqSeqByTent[key] !== seq) return;
      ai.error = extractHaErrorMessage(err);
    } finally {
      if (abortCtrl && this._abortByTent[key] === abortCtrl) {
        delete this._abortByTent[key];
      }
      if (this._reqSeqByTent[key] === seq) {
        ai.busy = false;
        if (!this._disconnected) {
          this._options.persistSession();
          this._host.requestUpdate();
        }
      }
    }
  }

  async sendFollowup(ctx: TentContext | null, explicitPrompt?: string): Promise<void> {
    const hass = this._options.getHass();
    if (!ctx?.entities?.status || !hass) return;
    const key = this._tentKey(ctx);
    const ai = this.stateFor(ctx);
    if (ai.busy || ai.saving || ai.turnCount >= ai.maxTurns) return;

    const question = (explicitPrompt ?? ai.followupText).trim();
    if (!question) return;
    // Mirror chip prompts into followupText so Retry re-submits cleanly on transient errors.
    ai.followupText = question;

    const seq = (this._reqSeqByTent[key] || 0) + 1;
    this._reqSeqByTent[key] = seq;
    const abortCtrl = this._startAbortController(key);
    this.clearCopyState();

    const locUi = this._options.getLocale()?.ui;
    const generalLabel = locUi?.ai_general_check_label || "General check";
    const timeoutMessage = locUi?.ai_timeout_error;
    const history = ai.messages.map((m) => ({
      role: m.role,
      content: m.role === "user" && m.isGeneralCheck ? generalLabel : m.content,
    }));

    ai.busy = true;
    ai.error = null;
    ai.saveOpen = false;
    ai.saveError = null;
    this._host.requestUpdate();
    try {
      const { isAbortError, runGrowboxAiAnalysis } = await import("./ai_client.ts");
      if (this._disconnected || this._reqSeqByTent[key] !== seq) return;
      try {
        const result = await runGrowboxAiAnalysis(hass, {
          statusEntityId: ctx.entities.status,
          focus: question,
          selectedSections: ai.selectedSections,
          availableSections: this.availableSections(ctx),
          cameraScope: ai.cameraScope,
          cameraCount: ctx.camera_count ?? 0,
          photos: [],
          history,
          frozenContext: ai.frozenContext,
          refreshContext: ai.refreshContext,
          timeoutMessage,
          signal: abortCtrl?.signal,
        });
        if (this._disconnected || this._reqSeqByTent[key] !== seq) return;
        ai.result = result;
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
        ai.turnCount = Number(result?.turn_number ?? ai.turnCount + 1);
        ai.maxTurns = Number(result?.max_turns ?? ai.maxTurns);
        ai.followupText = "";
        ai.savedCurrentThread = false;
        // Reset one-shot refresh toggle after applying so subsequent turns stay fast/frozen.
        ai.refreshContext = false;
      } catch (err) {
        if (isAbortError(err) || this._disconnected || this._reqSeqByTent[key] !== seq) return;
        ai.error = extractHaErrorMessage(err);
      }
    } catch (err) {
      if (this._disconnected || this._reqSeqByTent[key] !== seq) return;
      ai.error = extractHaErrorMessage(err);
    } finally {
      if (abortCtrl && this._abortByTent[key] === abortCtrl) {
        delete this._abortByTent[key];
      }
      if (this._reqSeqByTent[key] === seq) {
        ai.busy = false;
        if (!this._disconnected) {
          this._options.persistSession();
          this._host.requestUpdate();
        }
      }
    }
  }

  /** Clear cached tent states when the card's `growbox` scope changes via `setConfig`. */
  resetScope(): void {
    for (const key of Object.keys(this._abortByTent)) {
      this._abortTent(key);
    }
    for (const key of Object.keys(this._stateByTent)) {
      delete this._stateByTent[key];
    }
    for (const key of Object.keys(this._reqSeqByTent)) {
      delete this._reqSeqByTent[key];
    }
    for (const key of Object.keys(this._saveSeqByTent)) {
      delete this._saveSeqByTent[key];
    }
    this.sourcesOpen = false;
    this.clearCopyState();
  }

  restore(saved: Record<string, SerializedTentAiState>): void {
    for (const key of Object.keys(this._stateByTent)) {
      delete this._stateByTent[key];
    }
    for (const [k, v] of Object.entries(saved)) {
      const base = createEmptyTentAiState();
      base.focus = v.focus;
      base.result = v.result;
      base.error = v.error;
      base.selectedSections = v.selectedSections ? [...v.selectedSections] : null;
      base.cameraScope = v.cameraScope === "all" ? "all" : "primary";
      if (Array.isArray(v.messages) && v.messages.length > 0) {
        base.messages = v.messages.map((m) => ({ ...m }));
        const assistantTurns = base.messages.filter((m) => m.role === "assistant").length;
        base.turnCount =
          typeof v.turnCount === "number" && v.turnCount > 0
            ? v.turnCount
            : Math.max(1, assistantTurns);
        base.maxTurns =
          typeof v.maxTurns === "number" && v.maxTurns > 0 ? v.maxTurns : AI_MAX_TURNS;
        base.frozenContext = v.result?.context_markdown ?? null;
      } else if (v.result?.analysis) {
        base.messages = buildTurnPair({
          result: v.result,
          question: v.focus,
          timestamp: v.result.generated_at ?? "",
          contextRefreshed: true,
          includeMediaMeta: true,
        });
        base.turnCount = 1;
        base.frozenContext = v.result.context_markdown ?? null;
      }
      this._stateByTent[k] = base;
    }
  }

  /** Persist compact multi-turn chat history without base64 photos or bulky context_markdown. */
  serialize(): Record<string, SerializedTentAiState> {
    const aiSafe: Record<string, SerializedTentAiState> = {};
    for (const [k, v] of Object.entries(this._stateByTent)) {
      let compactResult: AiAnalysisResult | null = null;
      if (v.result) {
        const { context_markdown: _omitted, ...rest } = v.result;
        compactResult = rest;
      }
      aiSafe[k] = {
        focus: v.focus || "",
        result: compactResult,
        messages: v.messages.length > 0 ? v.messages.map((m) => ({ ...m })) : undefined,
        turnCount: v.turnCount > 0 ? v.turnCount : undefined,
        maxTurns: v.turnCount > 0 ? v.maxTurns : undefined,
        error: v.error ?? null,
        selectedSections: v.selectedSections ? [...v.selectedSections] : null,
        cameraScope: v.cameraScope === "all" ? "all" : "primary",
      };
    }
    return aiSafe;
  }
}
