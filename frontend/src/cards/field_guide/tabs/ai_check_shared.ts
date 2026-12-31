/**
 * Shared types, pure formatting/sanitization helpers, and prompt-chip builders
 * for the Field Guide AI Grow Check tab modules.
 */

import { html, type TemplateResult } from "lit";

import { formatDateTime } from "../../../shared/format.ts";
import { cleanString, isPlainRecord } from "../../../shared/guards.ts";
import type { TentContext } from "../../../types.ts";
import { escapeAttrValue, sanitizeNavigationPath } from "../../shared.ts";
import type { CameraSkippedReason, FieldGuideAiController } from "../ai_controller.ts";
import { normalizeCameraSkippedReason } from "../ai_sanitize.ts";
import { buildSymptomPromptText } from "../constants.ts";
import type {
  AiSaveMode,
  FieldGuideLocale,
  FieldGuideUiStrings,
  LiveTentReading,
  TentAiState,
  TriageSymptom,
} from "../types.ts";

export interface AiCheckTabActions {
  onRunAiCheck: () => void;
  onFocusId: (id: string) => void;
  onFocusSelectors: (selectors: readonly string[]) => void;
  onOpenJournalView: (path: string, entryKey?: string) => void;
  onOpenAiSettings?: () => void;
  aiSetupCtaKind?: "settings" | "integration";
}

export interface AiCheckTabArgs {
  loc: FieldGuideLocale;
  activeCtx: TentContext | null;
  live: LiveTentReading | null;
  aiCtrl: FieldGuideAiController;
  activeSymptom: TriageSymptom | null;
  actions: AiCheckTabActions;
}

export interface PromptChip {
  readonly id: string;
  readonly label: string;
  readonly text: string;
  readonly isSymptom?: boolean;
}

export interface FormattedTime {
  readonly label: string;
  readonly iso: string;
}

// Reject ASCII/C1 control characters (including NUL, CR, LF) in preview URLs and HTML meta-chars in nav paths.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly block control characters in URLs/paths
const _CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;
const _UNSAFE_HTML_META_RE = /[<>"'`]/;
const _SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(?:jpeg|jpg|png|webp|gif|avif)(?:;[a-z0-9.+-]+=[a-z0-9.+-]+)*;base64,[a-z0-9+/=]+$/i;
const _SAFE_BLOB_URL_RE = /^blob:[^\s\\<>"'`]+$/i;

const _FOLLOWUP_DEFS = [
  ["first_check", "first_check_label", "first_check_text"],
  ["prioritize", "prioritize_label", "prioritize_text"],
  ["simplify", "simplify_label", "simplify_text"],
  ["risks", "risks_label", "risks_text"],
] as const;

export function readOwn(obj: unknown, key: string): unknown {
  return isPlainRecord(obj) && Object.hasOwn(obj, key) ? obj[key] : undefined;
}

export function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function readOwnString(obj: unknown, key: string): string {
  return cleanString(readOwn(obj, key));
}

export function uiText(
  ui: FieldGuideUiStrings | undefined,
  key: keyof FieldGuideUiStrings,
  fallback: string,
): string {
  return readOwnString(ui, key) || fallback;
}

export function formatTemplate(
  template: string,
  params: Readonly<Record<string, string | number>>,
): string {
  // Single-pass callback replacer prevents String.replace `$` pattern expansion and cross-token substitution.
  return template.replace(/\{([^{}]+)\}/g, (match, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : match,
  );
}

export function toNonNegInt(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  // Adding +0 normalizes -0 to +0.
  return Math.trunc(value) + 0;
}

export function toPositiveInt(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return fallback;
  }
  return Math.trunc(value) + 0;
}

export function resolveSafeNavPath(raw: unknown): string | null {
  if (typeof raw !== "string" || _CONTROL_CHAR_RE.test(raw)) return null;
  const safe = sanitizeNavigationPath(raw);
  return safe && !_UNSAFE_HTML_META_RE.test(safe) ? safe : null;
}

export function resolveSafePreviewUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || _CONTROL_CHAR_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (_SAFE_RASTER_DATA_URL_RE.test(trimmed) || _SAFE_BLOB_URL_RE.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function onEnterSubmit(submit: () => void): (ev: KeyboardEvent) => void {
  return (ev: KeyboardEvent) => {
    if (
      ev.defaultPrevented ||
      ev.key !== "Enter" ||
      ev.shiftKey ||
      ev.altKey ||
      ev.ctrlKey ||
      ev.metaKey
    ) {
      return;
    }
    // Guard both standard IME composition and Safari's out-of-order confirming Enter keydown (WebKit bug 165004).
    if (ev.isComposing || ev.keyCode === 229) {
      return;
    }
    ev.preventDefault();
    submit();
  };
}

export function renderPrivacyNote(text: string, inline = false): TemplateResult {
  const inner = html`
    <ha-icon icon="mdi:cloud-lock-outline" aria-hidden="true"></ha-icon>
    <span>${text}</span>
  `;
  return inline
    ? html`<span class="ai-privacy-note">${inner}</span>`
    : html`<p class="ai-privacy-note">${inner}</p>`;
}

export function resolveSelectedSections(available: readonly string[], ai: TentAiState): string[] {
  // null means "not customized yet" (select all), distinct from [] (explicitly none);
  // filtering against available also drops sections unsupported by the active tent.
  if (!Array.isArray(ai.selectedSections)) {
    return [...available];
  }
  const picked = new Set(ai.selectedSections);
  return available.filter((sec) => picked.has(sec));
}

export function buildPromptChips(
  ctx: TentContext,
  photoCount: number,
  available: readonly string[],
  symptom: TriageSymptom | null,
  t: FieldGuideUiStrings | undefined,
): PromptChip[] {
  const p = readOwn(t, "ai_prompts");
  if (!isPlainRecord(p)) return [];
  const chips: PromptChip[] = [];

  const pushPair = (id: string, labelKey: string, textKey: string): void => {
    const label = readOwnString(p, labelKey);
    const text = readOwnString(p, textKey);
    if (label && text) {
      chips.push({ id, label, text });
    }
  };

  pushPair("overall", "overall_label", "overall_text");
  pushPair("climate", "climate_label", "climate_text");
  if (available.includes("camera") || photoCount > 0) {
    pushPair("leaf_photo", "leaf_photo_label", "leaf_photo_text");
  }
  if (ctx.phase === "drying" || ctx.phase === "curing") {
    pushPair("drying", "drying_label", "drying_text");
  } else {
    pushPair("phase", "phase_label", "phase_text");
  }
  if (available.includes("energy")) {
    pushPair("energy", "energy_label", "energy_text");
  }

  const symptomLabelTpl = readOwnString(p, "symptom_label");
  const symptomTextTpl = readOwnString(p, "symptom_text");
  const cause = symptom ? cleanString(symptom.cause) : "";
  if (symptom && symptomLabelTpl && symptomTextTpl && cause) {
    const symptomId = cleanString(symptom.id) || "active";
    chips.push({
      id: `symptom_${symptomId}`,
      label: formatTemplate(symptomLabelTpl, { cause }),
      text: buildSymptomPromptText(symptom, t),
      isSymptom: true,
    });
  }
  return chips;
}

export function buildFollowupChips(t: FieldGuideUiStrings | undefined): PromptChip[] {
  const f = readOwn(t, "ai_followups");
  if (!isPlainRecord(f)) return [];
  const chips: PromptChip[] = [];
  for (const [id, labelKey, textKey] of _FOLLOWUP_DEFS) {
    const label = readOwnString(f, labelKey);
    const text = readOwnString(f, textKey);
    if (label && text) {
      chips.push({ id, label, text });
    }
  }
  return chips;
}

export function formatShortTime(
  iso: unknown,
  numberLocale: string | undefined,
): FormattedTime | null {
  const raw = cleanString(iso);
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return {
    iso: raw,
    label: formatDateTime(
      ms,
      { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
      numberLocale,
    ),
  };
}

export function formatLastSavedLabel(
  info: Readonly<Record<string, unknown>>,
  t: FieldGuideUiStrings | undefined,
): string {
  const ms = Date.parse(readOwnString(info, "timestamp_utc"));
  const diffDays = Number.isFinite(ms)
    ? Math.max(0, Math.floor((Date.now() - ms) / 86_400_000))
    : 0;
  const runDay = toNonNegInt(readOwn(info, "run_day"), -1);
  const dayStr = runDay >= 0 ? String(runDay) : "—";
  if (diffDays === 0) {
    return formatTemplate(
      uiText(t, "ai_last_saved_today", "Last saved analysis: today (Day {day})"),
      { day: dayStr },
    );
  }
  return formatTemplate(
    uiText(t, "ai_last_saved_days", "Last saved analysis: {days}d ago (Day {day})"),
    { days: diffDays, day: dayStr },
  );
}

export function resolveCameraMeta(
  msg: {
    cameraAttached?: boolean;
    cameraCountAttached?: number;
    cameraSkippedReason?: CameraSkippedReason | string | null;
  },
  t: FieldGuideUiStrings | undefined,
): { label: string; icon: string; tone: string } {
  if (msg.cameraAttached === true) {
    const camAttachedCount = toNonNegInt(msg.cameraCountAttached, 0);
    const label =
      camAttachedCount >= 2
        ? formatTemplate(uiText(t, "ai_cam_yes_multi", "{count} lights-on photos attached"), {
            count: camAttachedCount,
          })
        : uiText(t, "ai_cam_yes", "Lights-on photo attached");
    return { label, icon: "mdi:camera-outline", tone: "is-ok" };
  }
  const skippedReason = normalizeCameraSkippedReason(msg.cameraSkippedReason) ?? null;
  switch (skippedReason) {
    case "dark_period_guard":
      return {
        label: uiText(t, "ai_cam_dark", "Dark period — photo skipped"),
        icon: "mdi:weather-night",
        tone: "is-night",
      };
    case "disabled":
      return {
        label: uiText(t, "ai_cam_disabled", "Tent camera excluded"),
        icon: "mdi:camera-off-outline",
        tone: "",
      };
    case "camera_unavailable":
      return {
        label: uiText(t, "ai_cam_unavailable", "Tent camera unavailable — skipped"),
        icon: "mdi:camera-off-outline",
        tone: "",
      };
    case "no_camera":
    case null:
      return {
        label: uiText(t, "ai_cam_no", "Telemetry only (no camera)"),
        icon: "mdi:camera-off-outline",
        tone: "",
      };
  }
}

export function closeSavePanelAndRestoreFocus(
  ctx: TentContext,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
): void {
  const targetId = cleanString(aiCtrl.stateFor(ctx).saveTargetMessageId);
  aiCtrl.closeSavePanel(ctx);
  if (targetId) {
    actions.onFocusSelectors([
      `[data-ai-save-msg="${escapeAttrValue(targetId)}"]`,
      "[data-ai-save-open]",
    ]);
  } else {
    actions.onFocusSelectors(["[data-ai-save-open]"]);
  }
}

export function openSavePanelWithFocus(
  ctx: TentContext,
  aiCtrl: FieldGuideAiController,
  actions: AiCheckTabActions,
  mode?: AiSaveMode,
  msgId?: string | null,
): void {
  aiCtrl.openSavePanel(ctx, mode, msgId);
  actions.onFocusId("in-ai-save-title");
}
