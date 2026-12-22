/**
 * Lit `ReactiveController` managing per-tent AI Grow Check state:
 * prompt focus, opt-in data sections, client-side photo resizing/drafts,
 * clipboard copy feedback, sources disclosure, and `analyze_growbox` execution.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { extractHaErrorMessage } from "../../errors.ts";
import type {
  AiAnalysisResult,
  AiCameraScope,
  FieldGuideLocale,
  HomeAssistant,
  TentAiState,
  TentContext,
} from "../../types.ts";
import { AI_MAX_PHOTOS } from "./constants.ts";

export interface SerializedTentAiState {
  focus: string;
  result: AiAnalysisResult | null;
  error: string | null;
  selectedSections: string[] | null;
  cameraScope?: AiCameraScope;
}

export interface FieldGuideAiOptions {
  getHass: () => HomeAssistant | null;
  getLocale: () => FieldGuideLocale | null;
  persistSession: () => void;
}

export class FieldGuideAiController implements ReactiveController {
  private readonly _host: ReactiveControllerHost;
  private readonly _options: FieldGuideAiOptions;
  private readonly _stateByTent: Record<string, TentAiState> = {};
  private _disconnected = false;
  private _copyTimer: ReturnType<typeof setTimeout> | null = null;
  public sourcesOpen = false;
  public copied = false;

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
    this.clearCopyState();
  }

  stateFor(ctx: TentContext | null): TentAiState {
    const key = ctx?.entry_id || ctx?.name || "default";
    if (!this._stateByTent[key]) {
      this._stateByTent[key] = {
        focus: "",
        busy: false,
        result: null,
        error: null,
        selectedSections: null,
        cameraScope: "primary",
        photos: [],
      };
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
    for (const file of list) {
      if (this._disconnected || ai.busy || ai.photos.length >= AI_MAX_PHOTOS) break;
      try {
        const prepared = await resizeImageFileToJpegBase64(file);
        // Re-check after async resize in case disconnect, AI run, or concurrent drops occurred.
        if (this._disconnected || ai.busy || ai.photos.length >= AI_MAX_PHOTOS) break;
        ai.photos.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name || "photo.jpg",
          previewUrl: prepared.previewUrl,
          base64: prepared.base64,
          mimeType: prepared.mimeType,
        });
        ai.error = null;
      } catch (err) {
        if (this._disconnected) break;
        const msg = extractHaErrorMessage(err);
        ai.error = `${t?.ai_photo_error || "Could not attach photo:"} ${msg}`;
      }
    }
    if (!this._disconnected) {
      this._host.requestUpdate();
    }
  }

  removePhoto(ctx: TentContext, photoId: string): void {
    const ai = this.stateFor(ctx);
    if (ai.busy) return;
    ai.photos = ai.photos.filter((p) => p.id !== photoId);
    this._host.requestUpdate();
  }

  clearCopyState(): void {
    if (this._copyTimer !== null) {
      clearTimeout(this._copyTimer);
      this._copyTimer = null;
    }
    if (this.copied) {
      this.copied = false;
      this._host.requestUpdate();
    }
  }

  copyResult(ctx: TentContext): void {
    const text = this.stateFor(ctx).result?.analysis?.trim();
    if (!text) return;
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : null;
    if (clipboard && typeof clipboard.writeText === "function") {
      void clipboard.writeText(text).catch(() => {
        // Ignore clipboard permission errors in restricted contexts.
      });
    }
    this.clearCopyState();
    this.copied = true;
    this._host.requestUpdate();
    this._copyTimer = setTimeout(() => {
      this._copyTimer = null;
      if (!this._disconnected) {
        this.copied = false;
        this._host.requestUpdate();
      }
    }, 2000);
  }

  clearResult(ctx: TentContext): void {
    const ai = this.stateFor(ctx);
    if (ai.busy) return;
    ai.result = null;
    ai.error = null;
    this.clearCopyState();
    this._options.persistSession();
    this._host.requestUpdate();
  }

  resetSections(ctx: TentContext): void {
    const ai = this.stateFor(ctx);
    if (ai.busy) return;
    ai.selectedSections = null;
    this._options.persistSession();
    this._host.requestUpdate();
  }

  async runCheck(ctx: TentContext | null): Promise<void> {
    const hass = this._options.getHass();
    if (!ctx?.entities?.status || !hass) return;
    const ai = this.stateFor(ctx);
    if (ai.busy) return;
    this.sourcesOpen = false;
    this.clearCopyState();
    const photosToUpload = [...ai.photos];
    const uploadedPhotoIds = new Set(photosToUpload.map((p) => p.id));
    ai.busy = true;
    ai.error = null;
    this._host.requestUpdate();
    try {
      const { runGrowboxAiAnalysis } = await import("./ai_client.ts");
      if (this._disconnected) return;
      const result = await runGrowboxAiAnalysis(hass, {
        statusEntityId: ctx.entities.status,
        focus: ai.focus,
        selectedSections: ai.selectedSections,
        availableSections: this.availableSections(ctx),
        cameraScope: ai.cameraScope,
        cameraCount: ctx.camera_count ?? 0,
        photos: photosToUpload,
      });
      if (this._disconnected) return;
      ai.result = result;
      // Remove only the photos submitted in this run; retain drafts on error for easy retry.
      ai.photos = ai.photos.filter((p) => !uploadedPhotoIds.has(p.id));
    } catch (err) {
      if (this._disconnected) return;
      ai.error = extractHaErrorMessage(err);
    } finally {
      ai.busy = false;
      if (!this._disconnected) {
        this._options.persistSession();
        this._host.requestUpdate();
      }
    }
  }

  /** Clear cached tent states when the card's `growbox` scope changes via `setConfig`. */
  resetScope(): void {
    for (const key of Object.keys(this._stateByTent)) {
      delete this._stateByTent[key];
    }
    this.sourcesOpen = false;
    this.clearCopyState();
  }

  restore(saved: Record<string, SerializedTentAiState>): void {
    for (const key of Object.keys(this._stateByTent)) {
      delete this._stateByTent[key];
    }
    for (const [k, v] of Object.entries(saved)) {
      this._stateByTent[k] = {
        focus: v.focus,
        busy: false,
        result: v.result,
        error: v.error,
        selectedSections: v.selectedSections ? [...v.selectedSections] : null,
        cameraScope: v.cameraScope === "all" ? "all" : "primary",
        photos: [],
      };
    }
  }

  /** Exclude ephemeral base64 photo drafts so sessionStorage stays well below quota. */
  serialize(): Record<string, SerializedTentAiState> {
    const aiSafe: Record<string, SerializedTentAiState> = {};
    for (const [k, v] of Object.entries(this._stateByTent)) {
      aiSafe[k] = {
        focus: v.focus || "",
        result: v.result ?? null,
        error: v.error ?? null,
        selectedSections: v.selectedSections ? [...v.selectedSections] : null,
        cameraScope: v.cameraScope === "all" ? "all" : "primary",
      };
    }
    return aiSafe;
  }
}
