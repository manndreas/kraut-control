/**
 * Pure Lit template renderers for Grow Journal modal/collapsible panels:
 * - Edit Run Metadata panel (`renderEditRunPanel`)
 * - New Journal Entry composer (`renderComposer`)
 * - Full-screen Media Lightbox (`renderLightbox`)
 */

import { html, nothing, type TemplateResult } from "lit";

import type { JournalPayload, JournalRunSummary, JournalSnapshotItem } from "../types.ts";
import {
  CAT_COLORS,
  type LightboxMedia,
  type PhotoAttachMode,
  type RunMetadataDraft,
} from "./formatters.ts";

export interface EditRunPanelProps {
  open: boolean;
  draft: RunMetadataDraft | null;
  saving: boolean;
  run: JournalRunSummary;
  labels: Record<string, string>;
  onClose: () => void;
  onUpdateField: <K extends keyof RunMetadataDraft>(key: K, value: RunMetadataDraft[K]) => void;
  onSubmit: (ev: Event) => void;
}

export function renderEditRunPanel(props: EditRunPanelProps): TemplateResult | typeof nothing {
  if (!props.open || !props.draft) return nothing;
  const d = props.draft;
  const L = props.labels;

  return html`
    <form
      class="jr-panel"
      data-edit-run-panel="true"
      @submit=${props.onSubmit}
    >
      <div class="jr-panel-head">
        <span>${L.edit_run_btn || "Edit run"} · ${props.run.run_id}</span>
        <button
          type="button"
          class="jr-icon-btn"
          aria-label=${L.close || "Close"}
          @click=${props.onClose}
        >
          <ha-icon icon="mdi:close"></ha-icon>
        </button>
      </div>

      <div class="jr-form-grid">
        <div class="jr-field">
          <label for="jr-meta-name">${L.run_name_label || "Run name"}</label>
          <input
            id="jr-meta-name"
            class="jr-input"
            type="text"
            maxlength="120"
            .value=${d.runName}
            @input=${(ev: Event) =>
              props.onUpdateField("runName", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label for="jr-meta-cultivar">${L.cultivar_label || "Cultivar / Strain"}</label>
          <input
            id="jr-meta-cultivar"
            class="jr-input"
            type="text"
            maxlength="120"
            .value=${d.cultivar}
            @input=${(ev: Event) =>
              props.onUpdateField("cultivar", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label for="jr-meta-breeder">${L.breeder_label || "Breeder"}</label>
          <input
            id="jr-meta-breeder"
            class="jr-input"
            type="text"
            maxlength="120"
            .value=${d.breeder}
            @input=${(ev: Event) =>
              props.onUpdateField("breeder", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label for="jr-meta-genetics">${L.genetics_label || "Genetics"}</label>
          <select
            id="jr-meta-genetics"
            class="kc-select"
            .value=${d.geneticsType}
            @change=${(ev: Event) =>
              props.onUpdateField("geneticsType", (ev.target as HTMLSelectElement).value)}
          >
            <option value="photoperiod" ?selected=${d.geneticsType === "photoperiod"}>
              ${L.genetics_photoperiod || "Photoperiod"}
            </option>
            <option value="autoflower" ?selected=${d.geneticsType === "autoflower"}>
              ${L.genetics_autoflower || "Autoflower"}
            </option>
          </select>
        </div>
        <div class="jr-field">
          <label for="jr-meta-plants">${L.plant_count_label || "Plants"}</label>
          <input
            id="jr-meta-plants"
            class="jr-input"
            type="number"
            min="0"
            max="500"
            step="1"
            .value=${d.plantCount}
            @input=${(ev: Event) =>
              props.onUpdateField("plantCount", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label for="jr-meta-substrate">${L.substrate_note_label || "Substrate / Pot"}</label>
          <input
            id="jr-meta-substrate"
            class="jr-input"
            type="text"
            maxlength="160"
            .value=${d.substrateNote}
            @input=${(ev: Event) =>
              props.onUpdateField("substrateNote", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label for="jr-meta-yield">${L.dry_yield_label || "Dry yield (g)"}</label>
          <input
            id="jr-meta-yield"
            class="jr-input"
            type="number"
            min="0"
            max="10000"
            step="0.1"
            .value=${d.dryYieldGrams}
            @input=${(ev: Event) =>
              props.onUpdateField("dryYieldGrams", (ev.target as HTMLInputElement).value)}
          />
        </div>
      </div>

      <div class="jr-composer-foot">
        <div class="jr-form-btns">
          <button
            type="button"
            class="jr-chip-btn"
            @click=${props.onClose}
          >
            ${L.cancel_btn || "Cancel"}
          </button>
          <button
            type="submit"
            class="jr-submit-btn"
            data-save-run-meta="true"
            ?disabled=${props.saving}
          >
            ${props.saving ? L.saving || "Saving…" : L.save_changes_btn || "Save changes"}
          </button>
        </div>
      </div>
    </form>
  `;
}

export interface ComposerProps {
  open: boolean;
  payload: JournalPayload;
  run: JournalRunSummary;
  entityId: string | undefined;
  category: string;
  noteText: string;
  noteTimestamp: string;
  photoMode: PhotoAttachMode;
  submitting: boolean;
  labels: Record<string, string>;
  onClose: () => void;
  onCategoryChange: (catId: string) => void;
  onNoteTextChange: (text: string) => void;
  onNoteTimestampChange: (ts: string) => void;
  onPhotoModeToggle: (mode: "capture" | "latest") => void;
  onSubmit: (ev: Event) => void;
}

export function renderComposer(props: ComposerProps): TemplateResult | typeof nothing {
  if (!props.open) return nothing;
  const { payload, run } = props;
  const L = props.labels;
  const categories = payload.categories || [];
  const isArchived = run.status === "completed";
  const isBackdated = isArchived || Boolean(props.noteTimestamp.trim());
  const canCapture = !isBackdated && Boolean(payload.can_capture_snapshot_now);
  const hasCamera = !isBackdated && Boolean(payload.has_camera);
  const hasLatest = !isBackdated && Boolean(payload.has_latest_snapshot);
  const submitDisabled = props.submitting || !props.noteText.trim() || !props.entityId;

  return html`
    <form class="jr-panel jr-composer" @submit=${props.onSubmit}>
      <div class="jr-panel-head">
        <span>${L.new_entry_btn || "New entry"}</span>
        <button
          type="button"
          class="jr-icon-btn"
          aria-label=${L.close || "Close"}
          @click=${props.onClose}
        >
          <ha-icon icon="mdi:close"></ha-icon>
        </button>
      </div>

      <div class="jr-cat-pills" role="group" aria-label=${L.category_label || "Category"}>
        ${categories.map((cat) => {
          const color = CAT_COLORS[cat.id] || "#607d8b";
          const selected = props.category === cat.id;
          return html`
            <button
              type="button"
              class="jr-cat-pill ${selected ? "is-selected" : ""}"
              style="--cat-color: ${color}"
              data-journal-cat=${cat.id}
              aria-pressed=${selected ? "true" : "false"}
              @click=${() => props.onCategoryChange(cat.id)}
            >
              <span class="jr-dot"></span>
              ${cat.label}
            </button>
          `;
        })}
      </div>

      <textarea
        class="jr-textarea"
        id="jr-note-input"
        aria-label=${L.note_placeholder || "Grow journal note"}
        maxlength="1000"
        placeholder=${L.note_placeholder || "Add a quick grow note (feeding, training, observation)…"}
        .value=${props.noteText}
        @input=${(ev: Event) =>
          props.onNoteTextChange((ev.target as HTMLTextAreaElement)?.value || "")}
      ></textarea>

      <div class="jr-field">
        <label for="jr-composer-ts">
          ${L.date_time_label || "Date & time (optional, for backdating)"}
        </label>
        <input
          id="jr-composer-ts"
          class="jr-input"
          type="datetime-local"
          data-composer-timestamp="true"
          .value=${props.noteTimestamp}
          @input=${(ev: Event) =>
            props.onNoteTimestampChange((ev.target as HTMLInputElement)?.value || "")}
        />
        <span class="jr-field-hint">
          ${
            isArchived
              ? L.backdate_archived_hint || "Select a date & time within this archived run"
              : L.date_time_now_hint || "Leave empty for now"
          }
        </span>
      </div>

      <div class="jr-composer-foot">
        <div class="jr-photo-opts">
          ${
            canCapture
              ? html`
                <button
                  type="button"
                  class="jr-chip-btn ${props.photoMode === "capture" ? "is-active" : ""}"
                  data-photo-mode="capture"
                  aria-pressed=${props.photoMode === "capture" ? "true" : "false"}
                  @click=${() => props.onPhotoModeToggle("capture")}
                >
                  <ha-icon icon="mdi:camera-outline"></ha-icon>
                  ${L.attach_live_photo || "Attach live photo"}
                </button>
              `
              : hasCamera
                ? html`
                  <span class="jr-guard-note" data-dark-guard="true">
                    <ha-icon icon="mdi:weather-night"></ha-icon>
                    ${
                      payload.dark_period_light_leak_guard
                        ? L.dark_guard_flowering ||
                          "Flowering dark period — live camera photo blocked"
                        : L.dark_guard_night || "Lights off — live photo disabled"
                    }
                  </span>
                `
                : nothing
          }
          ${
            hasLatest
              ? html`
                <button
                  type="button"
                  class="jr-chip-btn ${props.photoMode === "latest" ? "is-active" : ""}"
                  data-photo-mode="latest"
                  aria-pressed=${props.photoMode === "latest" ? "true" : "false"}
                  @click=${() => props.onPhotoModeToggle("latest")}
                >
                  <ha-icon icon="mdi:image-outline"></ha-icon>
                  ${L.link_latest_photo || "Link latest snapshot"}
                </button>
              `
              : nothing
          }
        </div>

        <div class="jr-form-btns">
          <button
            type="button"
            class="jr-chip-btn"
            @click=${props.onClose}
          >
            ${L.cancel_btn || "Cancel"}
          </button>
          <button type="submit" class="jr-submit-btn" ?disabled=${submitDisabled}>
            ${props.submitting ? L.saving || "Saving…" : L.add_btn || "Add entry"}
          </button>
        </div>
      </div>
    </form>
  `;
}

export interface LightboxProps {
  lightbox: LightboxMedia | null;
  snapshots: JournalSnapshotItem[];
  mediaUrls: Record<string, string>;
  confirmDelete: boolean;
  submitting: boolean;
  labels: Record<string, string>;
  onClose: () => void;
  onToggleConfirmDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: (filePath: string) => void;
  onStep: (delta: number) => void;
  onImageError: (path: string) => void;
}

export function renderLightbox(props: LightboxProps): TemplateResult | typeof nothing {
  const lb = props.lightbox;
  if (!lb) return nothing;
  const L = props.labels;
  const canNav = lb.snapshotIndex != null && props.snapshots.length > 1;
  const canDelete = Boolean(lb.filePath);

  return html`
    <div
      class="jr-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="jr-lb-title"
      @click=${(ev: Event) => {
        if (ev.target === ev.currentTarget) props.onClose();
      }}
    >
      <div class="jr-lightbox-dialog">
        <div class="jr-lightbox-head">
          <div>
            <div class="jr-lightbox-title" id="jr-lb-title">${lb.title}</div>
            ${lb.subtitle ? html`<div class="jr-lightbox-sub">${lb.subtitle}</div>` : nothing}
          </div>
          <div class="jr-lightbox-head-actions">
            ${
              canDelete
                ? html`
                  <button
                    type="button"
                    class="jr-chip-btn is-danger"
                    data-lightbox-delete="true"
                    aria-label=${L.delete_snapshot_btn || "Delete photo"}
                    @click=${props.onToggleConfirmDelete}
                  >
                    <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                    ${L.delete_snapshot_btn || "Delete photo"}
                  </button>
                `
                : nothing
            }
            <button
              type="button"
              class="jr-chip-btn"
              data-close-lightbox="true"
              @click=${props.onClose}
            >
              ✕ ${L.close || "Close"}
            </button>
          </div>
        </div>

        ${
          canDelete && props.confirmDelete
            ? html`
              <div class="jr-lightbox-confirm">
                <div class="jr-confirm-bar" data-confirm-lightbox-delete="true">
                  <span>${L.confirm_delete_snapshot || "Delete this photo permanently?"}</span>
                  <span class="jr-confirm-actions">
                    <button
                      type="button"
                      class="jr-chip-btn"
                      @click=${props.onCancelDelete}
                    >
                      ${L.cancel_btn || "Cancel"}
                    </button>
                    <button
                      type="button"
                      class="jr-chip-btn is-danger"
                      data-confirm-lightbox-yes="true"
                      ?disabled=${props.submitting}
                      @click=${() => {
                        if (lb.filePath) props.onConfirmDelete(lb.filePath);
                      }}
                    >
                      ${L.confirm_yes || "Delete"}
                    </button>
                  </span>
                </div>
              </div>
            `
            : nothing
        }

        <div class="jr-lightbox-stage">
          ${
            props.mediaUrls[lb.path]
              ? html`<img
                src=${props.mediaUrls[lb.path]}
                alt=${lb.title}
                @error=${() => props.onImageError(lb.path)}
              />`
              : html`<div class="jr-thumb-placeholder">
                <ha-icon icon="mdi:camera-outline"></ha-icon>
              </div>`
          }
        </div>
        ${
          canNav
            ? html`
              <div class="jr-lightbox-nav">
                <button
                  type="button"
                  class="jr-chip-btn"
                  @click=${() => props.onStep(-1)}
                >
                  ← ${L.prev || "Previous"}
                </button>
                <span class="jr-lightbox-sub">
                  ${(lb.snapshotIndex ?? 0) + 1} / ${props.snapshots.length}
                </span>
                <button
                  type="button"
                  class="jr-chip-btn"
                  @click=${() => props.onStep(1)}
                >
                  ${L.next || "Next"} →
                </button>
              </div>
            `
            : nothing
        }
      </div>
    </div>
  `;
}
