/**
 * Lit `ReactiveController` managing the gradual lights-on shift inline panel,
 * two-step confirmation (`ConfirmActionController`), and service execution for
 * `custom:kraut-control-settings-card`.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import type { SettingsCardI18nKey } from "../../generated/i18n/settings_card.ts";
import { cleanString } from "../../shared/guards.ts";
import { showToast } from "../../toast.ts";
import type { HomeAssistant, SettingsCatalogPayload, SettingsGrowboxPayload } from "../../types.ts";
import { callHaService, escapeAttrValue, focusAfterUpdate } from "../shared.ts";
import { DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES, isAdminAccessBlocked } from "./helpers.ts";
import type { SettingsLightsOnShiftContext } from "./render_controls.ts";

export interface LightsOnShiftHost extends ReactiveControllerHost, EventTarget {
  readonly isConnected: boolean;
  readonly renderRoot: HTMLElement | DocumentFragment;
  readonly shadowRoot: ShadowRoot | null;
}

export interface LightsOnShiftControllerDeps {
  readonly getHass: () => HomeAssistant | null;
  readonly getLang: () => string;
  readonly getActionGen: () => number;
  readonly isSubscribed: () => boolean;
  readonly refresh: () => void;
  readonly closeOptionConfirm: () => void;
  readonly t: (
    key: SettingsCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ) => string;
  readonly onError: (msg: string | null) => void;
}

interface ShiftConfirmPending {
  readonly kind: "schedule" | "cancel";
  readonly entryId: string;
}

export class LightsOnShiftController implements ReactiveController {
  private readonly _host: LightsOnShiftHost;
  private readonly _deps: LightsOnShiftControllerDeps;
  private readonly _confirm: ConfirmActionController<ShiftConfirmPending>;
  private _shiftActionGen = 0;

  open = false;
  entryId: string | null = null;
  targetTime = "";
  stepMinutes = String(DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES);
  busy = false;

  constructor(host: LightsOnShiftHost, deps: LightsOnShiftControllerDeps) {
    this._host = host;
    this._deps = deps;
    this._confirm = new ConfirmActionController<ShiftConfirmPending>(host, {
      requireConnected: false,
      isEqual: (a, b) => a.kind === b.kind && a.entryId === b.entryId,
      isBusy: () => this.busy,
    });
    host.addController(this);
  }

  hostConnected(): void {
    // Lifecycle managed via explicit reset() / hostDisconnected().
  }

  hostDisconnected(): void {
    this.reset();
  }

  closeConfirm(restoreFocus = false): void {
    this._confirm.close(restoreFocus);
  }

  reset(): void {
    this._shiftActionGen += 1;
    const hadState =
      this.open ||
      this.entryId !== null ||
      this.targetTime !== "" ||
      this.stepMinutes !== String(DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES) ||
      this.busy;
    this.open = false;
    this.entryId = null;
    this.targetTime = "";
    this.stepMinutes = String(DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES);
    this._confirm.close(false);
    this.busy = false;
    if (hadState) {
      this._host.requestUpdate();
    }
  }

  shiftToggleSelector(entryId: string | null): string {
    if (!entryId) return '[data-settings-shift-toggle="true"]';
    return `[data-shift-entry="${escapeAttrValue(entryId)}"] [data-settings-shift-toggle="true"]`;
  }

  reconcileWithCatalog(payload: SettingsCatalogPayload): void {
    if (this.open && this.entryId) {
      const openBox = payload.found
        ? payload.growboxes.find((b) => b.entry_id === this.entryId)
        : undefined;
      if (!cleanString(openBox?.status_entity_id)) {
        this.reset();
        return;
      }
    }
    this._confirm.reconcile((pending) => {
      if (!payload.found) return false;
      const box = payload.growboxes.find((b) => b.entry_id === pending.entryId);
      if (!box || !cleanString(box.status_entity_id)) return false;
      if (pending.kind === "cancel") {
        return Boolean(box.active_lights_on_shift);
      }
      return this.open && this.entryId === pending.entryId;
    });
  }

  async executeShift(
    box: SettingsGrowboxPayload,
    targetTime: string,
    stepMinutes: number,
    currentTime: string,
  ): Promise<void> {
    const hass = this._deps.getHass();
    const statusEid = cleanString(box.status_entity_id);
    if (
      !hass ||
      !this._host.isConnected ||
      !statusEid ||
      isAdminAccessBlocked(hass, null) ||
      this.busy
    ) {
      return;
    }
    const gen = this._deps.getActionGen();
    const shiftGen = this._shiftActionGen;
    this.busy = true;
    this._deps.onError(null);
    this._host.requestUpdate();
    try {
      await callHaService(
        hass,
        "kraut_control",
        "shift_lights_on_time",
        {
          target_time: targetTime,
          max_minutes_per_day: stepMinutes,
          cancel: false,
        },
        { entity_id: statusEid },
      );
      if (
        !this._host.isConnected ||
        gen !== this._deps.getActionGen() ||
        shiftGen !== this._shiftActionGen
      ) {
        return;
      }
      this._confirm.close(false);
      this.open = false;
      this.entryId = null;
      this._host.requestUpdate();
      showToast(
        this._deps.t("lights_on_shift_started_toast", {
          current: currentTime,
          target: targetTime,
        }),
        { host: this._host, kind: "success" },
      );
      focusAfterUpdate(this._host, this.shiftToggleSelector(box.entry_id));
      if (!this._deps.isSubscribed()) {
        this._deps.refresh();
      }
    } catch (err) {
      if (
        !this._host.isConnected ||
        gen !== this._deps.getActionGen() ||
        shiftGen !== this._shiftActionGen
      ) {
        return;
      }
      this._deps.onError(
        `${this._deps.t("lights_on_shift_error")} ${extractHaErrorMessage(err, undefined, this._deps.getLang())}`,
      );
    } finally {
      if (gen === this._deps.getActionGen() && shiftGen === this._shiftActionGen) {
        this.busy = false;
        this._host.requestUpdate();
      }
    }
  }

  async cancelShift(box: SettingsGrowboxPayload): Promise<void> {
    const hass = this._deps.getHass();
    const statusEid = cleanString(box.status_entity_id);
    if (
      !hass ||
      !this._host.isConnected ||
      !statusEid ||
      isAdminAccessBlocked(hass, null) ||
      this.busy
    ) {
      return;
    }
    const gen = this._deps.getActionGen();
    const shiftGen = this._shiftActionGen;
    this.busy = true;
    this._deps.onError(null);
    this._host.requestUpdate();
    try {
      await callHaService(
        hass,
        "kraut_control",
        "shift_lights_on_time",
        { cancel: true },
        { entity_id: statusEid },
      );
      if (
        !this._host.isConnected ||
        gen !== this._deps.getActionGen() ||
        shiftGen !== this._shiftActionGen
      ) {
        return;
      }
      this._confirm.close(false);
      showToast(this._deps.t("lights_on_shift_cancelled_toast"), {
        host: this._host,
        kind: "success",
      });
      focusAfterUpdate(this._host, this.shiftToggleSelector(box.entry_id));
      if (!this._deps.isSubscribed()) {
        this._deps.refresh();
      }
    } catch (err) {
      if (
        !this._host.isConnected ||
        gen !== this._deps.getActionGen() ||
        shiftGen !== this._shiftActionGen
      ) {
        return;
      }
      this._deps.onError(
        `${this._deps.t("lights_on_shift_error")} ${extractHaErrorMessage(err, undefined, this._deps.getLang())}`,
      );
    } finally {
      if (gen === this._deps.getActionGen() && shiftGen === this._shiftActionGen) {
        this.busy = false;
        this._host.requestUpdate();
      }
    }
  }

  buildContext(box: SettingsGrowboxPayload | null): SettingsLightsOnShiftContext | null {
    const statusEid = cleanString(box?.status_entity_id);
    if (!box || !statusEid || isAdminAccessBlocked(this._deps.getHass(), null)) {
      return null;
    }
    const isPanelForBox = this.open && this.entryId === box.entry_id;
    const isScheduleConfirm = this._confirm.is({ kind: "schedule", entryId: box.entry_id });
    const isCancelConfirm = this._confirm.is({ kind: "cancel", entryId: box.entry_id });
    const safeEntry = escapeAttrValue(box.entry_id);
    return {
      entryId: box.entry_id,
      statusEntityId: statusEid,
      activeShift: box.active_lights_on_shift ?? null,
      open: isPanelForBox,
      targetTime: isPanelForBox ? this.targetTime : "",
      stepMinutes: isPanelForBox ? this.stepMinutes : String(DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES),
      confirming: isPanelForBox && isScheduleConfirm,
      cancelConfirming: isCancelConfirm,
      busy: this.busy,
      onToggleOpen: (defaultTargetTime, defaultStepMinutes) => {
        if (this.busy) return;
        this._deps.onError(null);
        if (this.open && this.entryId === box.entry_id) {
          this.open = false;
          this.entryId = null;
          if (this._confirm.pending?.kind === "schedule") {
            this._confirm.close(false);
          }
          this._host.requestUpdate();
          return;
        }
        this.entryId = box.entry_id;
        this.targetTime = defaultTargetTime;
        this.stepMinutes = String(defaultStepMinutes);
        this._confirm.close(false);
        this.open = true;
        this._host.requestUpdate();
        focusAfterUpdate(
          this._host,
          `[data-shift-entry="${safeEntry}"] [data-shift-target-time="true"]`,
        );
      },
      onTargetTimeChange: (value) => {
        if (this.busy) return;
        this.entryId = box.entry_id;
        this.targetTime = value;
        if (this._confirm.pending?.kind === "schedule") {
          this._confirm.close(false);
        }
        this._host.requestUpdate();
      },
      onStepMinutesChange: (value) => {
        if (this.busy) return;
        this.entryId = box.entry_id;
        this.stepMinutes = value;
        if (this._confirm.pending?.kind === "schedule") {
          this._confirm.close(false);
        }
        this._host.requestUpdate();
      },
      onRequestConfirm: () => {
        if (this.busy) return;
        this._deps.onError(null);
        this._deps.closeOptionConfirm();
        this._confirm.open(
          { kind: "schedule", entryId: box.entry_id },
          {
            open: '[data-shift-confirm-cancel="true"]',
            returnPrimary: `[data-shift-entry="${safeEntry}"] [data-shift-schedule-btn="true"]`,
            returnFallback: this.shiftToggleSelector(box.entry_id),
          },
        );
      },
      onCancelConfirm: () => {
        this._confirm.cancel();
      },
      onConfirmShift: (targetTime, stepMinutes, currentTime) =>
        void this.executeShift(box, targetTime, stepMinutes, currentTime),
      onRequestCancelActiveShift: () => {
        if (this.busy) return;
        this._deps.onError(null);
        this._deps.closeOptionConfirm();
        this._confirm.open(
          { kind: "cancel", entryId: box.entry_id },
          {
            open: '[data-shift-cancel-confirm-cancel="true"]',
            returnPrimary: `[data-shift-entry="${safeEntry}"] [data-settings-cancel-shift="true"]`,
            returnFallback: this.shiftToggleSelector(box.entry_id),
          },
        );
      },
      onDismissCancelConfirm: () => {
        this._confirm.cancel();
      },
      onConfirmCancelActiveShift: () => void this.cancelShift(box),
    };
  }

  handleKeydown(ev: KeyboardEvent): boolean {
    if (this._confirm.isOpen) {
      this._confirm.handleKeydown(ev);
      return true;
    }
    if (
      ev.key === "Escape" &&
      !ev.defaultPrevented &&
      !ev.isComposing &&
      !ev.altKey &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      this.open &&
      !this.busy
    ) {
      if (this._host.renderRoot.querySelector('[data-settings-shift-panel="true"]')) {
        ev.preventDefault();
        ev.stopPropagation();
        const toggleSel = this.shiftToggleSelector(this.entryId);
        this.open = false;
        this.entryId = null;
        this._host.requestUpdate();
        focusAfterUpdate(this._host, toggleSel);
        return true;
      }
    }
    return false;
  }
}
