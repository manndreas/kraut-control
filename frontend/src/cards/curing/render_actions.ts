/**
 * Burp alert banner, inline burp-container picker panel, footer action bar,
 * add-container button, and loading skeleton renderers for
 * `custom:kraut-control-curing-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { CuringCardLabels } from "../../generated/i18n/curing_card.ts";
import type { CuringContainerPayload } from "../../types.ts";
import { buildBurpJournalNote } from "./helpers.ts";
import { type CuringTranslate, displayJarName } from "./render_containers.ts";

export interface RenderBurpPickerPanelContext {
  containers: readonly CuringContainerPayload[];
  lang: string;
  labels: Readonly<CuringCardLabels>;
  selectedBurpIds: readonly string[];
  loggingBurp: boolean;
  t: CuringTranslate;
  onToggleContainer: (containerId: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export interface RenderCuringFooterContext {
  lastLoggedAge: string | null;
  burpCount: number;
  burpPanelOpen: boolean;
  loggingBurp: boolean;
  burpBtnLabel: string;
  t: CuringTranslate;
  onTogglePanel: () => void;
}

/** Render the top-first warning banner listing jars currently due for burping. */
export function renderBurpBanner(
  dueContainers: readonly CuringContainerPayload[],
  t: CuringTranslate,
): TemplateResult {
  const names = dueContainers.map((c) => displayJarName(c)).join(", ");
  const text =
    dueContainers.length === 1
      ? t("burp_banner_single", { names })
      : t("burp_banner_multi", { count: dueContainers.length, names });
  return html`
    <div
      class="kc-alert is-warn cur-burp-banner"
      data-burp-banner="true"
    >
      <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
      <span class="cur-burp-banner-text">${text}</span>
    </div>
  `;
}

/** Render the inline focus-managed burp container selector, preview note, and confirmation bar. */
export function renderBurpPickerPanel(ctx: RenderBurpPickerPanelContext): TemplateResult {
  const {
    containers,
    lang,
    labels,
    selectedBurpIds,
    loggingBurp,
    t,
    onToggleContainer,
    onCancel,
    onConfirm,
  } = ctx;
  const selectedSet = new Set(selectedBurpIds);
  const previewNote = buildBurpJournalNote(containers, lang, labels, selectedSet);
  const hasSelection = containers.some((jar) => selectedSet.has(jar.container_id));
  const hasTooDrySelected = containers.some(
    (jar) => selectedSet.has(jar.container_id) && jar.rh_status === "too_dry",
  );
  return html`
    <div
      id="cur-burp-panel"
      class="cur-burp-panel"
      role="region"
      aria-labelledby="cur-burp-panel-title"
      aria-busy=${loggingBurp ? "true" : nothing}
      data-burp-panel="true"
    >
      <span id="cur-burp-panel-title" class="cur-burp-panel-title">
        ${t("log_burp_picker_title")}
      </span>
      <div
        class="cur-burp-picks"
        role="group"
        aria-labelledby="cur-burp-panel-title"
      >
        ${containers.map((jar) => {
          const selected = selectedSet.has(jar.container_id);
          return html`
            <button
              type="button"
              class="kc-chip is-filter cur-burp-pick-chip"
              data-burp-pick=${jar.container_id}
              aria-pressed=${selected ? "true" : "false"}
              ?disabled=${loggingBurp}
              @click=${() => onToggleContainer(jar.container_id)}
            >
              <ha-icon
                icon=${selected ? "mdi:check-circle" : "mdi:circle-outline"}
                aria-hidden="true"
              ></ha-icon>
              <span>${displayJarName(jar)}</span>
            </button>
          `;
        })}
      </div>
      ${
        hasTooDrySelected
          ? html`
              <div class="kc-alert is-warn cur-burp-warn" role="status" data-burp-too-dry-warn="true">
                <span class="kc-alert-body">
                  <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                  <span>${t("log_burp_too_dry_warn")}</span>
                </span>
              </div>
            `
          : nothing
      }
      ${
        hasSelection
          ? html`<span class="cur-burp-preview" data-burp-preview="true">${previewNote}</span>`
          : nothing
      }
      <div class="cur-burp-panel-actions">
        <button
          type="button"
          class="kc-btn-secondary"
          data-burp-cancel="true"
          ?disabled=${loggingBurp}
          @click=${onCancel}
        >
          <span>${t("log_burp_cancel")}</span>
        </button>
        <button
          type="button"
          class="kc-btn-tonal"
          data-burp-confirm="true"
          aria-busy=${loggingBurp ? "true" : nothing}
          ?disabled=${!hasSelection || loggingBurp}
          @click=${onConfirm}
        >
          <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
          <span>${loggingBurp ? t("log_burp_saving") : t("log_burp_confirm")}</span>
        </button>
      </div>
    </div>
  `;
}

/** Render the admin-only shortcut button to add a curing container in HA integration settings. */
export function renderAddContainerButton(
  isAdmin: boolean,
  t: CuringTranslate,
  onOpenSettings: () => void,
): TemplateResult | typeof nothing {
  if (!isAdmin) return nothing;
  return html`
    <button
      type="button"
      class="kc-btn-secondary cur-add-jar-btn"
      data-add-curing-container="true"
      @click=${onOpenSettings}
    >
      <ha-icon icon="mdi:plus-circle-outline" aria-hidden="true"></ha-icon>
      <span>${t("add_container_btn")}</span>
      <ha-icon class="kc-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
    </button>
  `;
}

/** Render the card footer with optional last-logged hint and primary burp-logging toggle button. */
export function renderCuringFooter(ctx: RenderCuringFooterContext): TemplateResult {
  const { lastLoggedAge, burpCount, burpPanelOpen, loggingBurp, burpBtnLabel, t, onTogglePanel } =
    ctx;
  return html`
    <div class="kc-card-footer cur-footer">
      ${
        lastLoggedAge
          ? html`
              <span class="cur-footer-hint kc-tabular" data-last-logged-hint="true">
                <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
                <span>${t("log_burp_logged_hint", { age: lastLoggedAge })}</span>
              </span>
            `
          : nothing
      }
      <button
        type="button"
        class="${burpCount > 0 ? "kc-btn-tonal" : "kc-btn-secondary"} cur-burp-log-btn"
        data-log-burp="true"
        aria-expanded=${burpPanelOpen ? "true" : "false"}
        aria-controls=${burpPanelOpen ? "cur-burp-panel" : nothing}
        aria-busy=${loggingBurp ? "true" : nothing}
        ?disabled=${loggingBurp}
        @click=${onTogglePanel}
      >
        <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
        <span>${burpBtnLabel}</span>
      </button>
    </div>
  `;
}

/** Render the loading skeleton shown while the initial curing payload is in flight. */
export function renderCuringSkeleton(loadingLabel: string): TemplateResult {
  return html`
    <div class="kc-skeleton" role="status" aria-busy="true" aria-label=${loadingLabel}>
      <div class="kc-skel-row" aria-hidden="true">
        <span class="kc-skel-box" style="width:58%;height:20px"></span>
        <span class="kc-skel-box" style="width:54px;height:18px"></span>
      </div>
      <span class="kc-skel-box" style="width:100%;height:8px;border-radius:999px" aria-hidden="true"></span>
      <div class="kc-skel-row" aria-hidden="true">
        <span class="kc-skel-box" style="width:48%;height:42px"></span>
        <span class="kc-skel-box" style="width:48%;height:42px"></span>
      </div>
    </div>
  `;
}
