/**
 * Lit `ReactiveController` managing per-sensor calibration drafts, busy state,
 * salt-test drawer visibility, and `kraut_control/set_sensor_calibration` WS
 * mutations for `custom:kraut-control-settings-card`.
 */

import {
  nothing,
  type ReactiveController,
  type ReactiveControllerHost,
  type TemplateResult,
} from "lit";

import { extractHaErrorMessage } from "../../errors.ts";
import type { SettingsCardI18nKey } from "../../generated/i18n/settings_card.ts";
import { formatSignedOffset } from "../../shared/salt_test.ts";
import { showToast } from "../../toast.ts";
import type {
  CalibrationSensorInfo,
  HomeAssistant,
  SensorCalibrationUpdatePayload,
  SettingsGrowboxPayload,
} from "../../types.ts";
import { dispatchMoreInfo, unrefTimer } from "../shared.ts";
import { isAdminAccessBlocked } from "./helpers.ts";
import { renderSensorCalibrationSection } from "./render_calibration.ts";

/** Bounded client-side timeout for Settings Hub WS mutations (`update_setting` & calibration). */
export const UPDATE_SETTING_TIMEOUT_MS = 25_000;

/** Race a WebSocket promise against a cancellable timeout, unreffing the timer in Node/Vitest. */
export function callWsWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): { promise: Promise<T>; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const raced = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      timer = null;
      reject({ code: "timeout" });
    }, timeoutMs);
    unrefTimer(timer);
    promise.then(
      (value) => {
        cancel();
        resolve(value);
      },
      (err) => {
        cancel();
        reject(err);
      },
    );
  });
  return { promise: raced, cancel };
}

export interface SensorCalibrationHost extends ReactiveControllerHost, EventTarget {
  readonly isConnected: boolean;
}

export interface SensorCalibrationControllerDeps {
  readonly getHass: () => HomeAssistant | null;
  readonly getLang: () => string;
  readonly getActionGen: () => number;
  readonly isSubscribed: () => boolean;
  readonly refresh: () => void;
  readonly t: (
    key: SettingsCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ) => string;
  readonly onError: (msg: string | null) => void;
}

export class SensorCalibrationController implements ReactiveController {
  private readonly _host: SensorCalibrationHost;
  private readonly _deps: SensorCalibrationControllerDeps;
  private readonly _pendingTimeouts = new Set<() => void>();

  saltTestOpen = false;
  drafts = new Map<string, string>();
  busyIds = new Set<string>();

  constructor(host: SensorCalibrationHost, deps: SensorCalibrationControllerDeps) {
    this._host = host;
    this._deps = deps;
    host.addController(this);
  }

  hostConnected(): void {
    // Lifecycle managed via invalidateInFlight() / reset() / hostDisconnected().
  }

  hostDisconnected(): void {
    this.invalidateInFlight();
  }

  invalidateInFlight(): void {
    for (const cancel of this._pendingTimeouts) {
      cancel();
    }
    this._pendingTimeouts.clear();
    if (this.busyIds.size > 0) {
      this.busyIds = new Set();
      this._host.requestUpdate();
    }
  }

  reset(): void {
    this.invalidateInFlight();
    const hadUiState = this.saltTestOpen || this.drafts.size > 0;
    this.saltTestOpen = false;
    this.drafts = new Map();
    if (hadUiState) {
      this._host.requestUpdate();
    }
  }

  private _setBusy(entityId: string, busy: boolean): void {
    const next = new Set(this.busyIds);
    if (busy) {
      next.add(entityId);
    } else {
      next.delete(entityId);
    }
    this.busyIds = next;
    this._host.requestUpdate();
  }

  private _handleDraftInput = (entityId: string, raw: string): void => {
    const next = new Map(this.drafts);
    next.set(entityId, raw);
    this.drafts = next;
    this._host.requestUpdate();
  };

  private _handleSaltTestApplied = (): void => {
    if (!this._deps.isSubscribed()) {
      this._deps.refresh();
    }
  };

  async saveCalibration(
    entryId: string,
    sensor: CalibrationSensorInfo,
    offset: number | null,
    clear: boolean,
  ): Promise<void> {
    const hass = this._deps.getHass();
    if (
      !hass ||
      !this._host.isConnected ||
      isAdminAccessBlocked(hass, null) ||
      this.busyIds.has(sensor.entity_id)
    ) {
      return;
    }
    const gen = this._deps.getActionGen();
    this._deps.onError(null);
    this._setBusy(sensor.entity_id, true);

    const lang = this._deps.getLang();
    const msg: Record<string, unknown> = {
      type: "kraut_control/set_sensor_calibration",
      entry_id: entryId,
      entity_id: sensor.entity_id,
      clear,
      language: lang,
    };
    if (!clear && offset !== null) {
      msg.offset = offset;
    }

    const timed = callWsWithTimeout(
      hass.callWS<SensorCalibrationUpdatePayload>(msg),
      UPDATE_SETTING_TIMEOUT_MS,
    );
    this._pendingTimeouts.add(timed.cancel);
    try {
      const res = await timed.promise;
      if (!this._host.isConnected || gen !== this._deps.getActionGen()) return;
      const nextDrafts = new Map(this.drafts);
      nextDrafts.delete(sensor.entity_id);
      this.drafts = nextDrafts;
      this._host.requestUpdate();

      let toastMsg = clear
        ? this._deps.t("cal_cleared_toast", { name: sensor.name })
        : this._deps.t("cal_saved_toast", {
            name: sensor.name,
            offset: formatSignedOffset(offset ?? 0, sensor.unit, lang, 1),
          });
      if (res && typeof res.synced_entries === "number" && res.synced_entries > 1) {
        const tents = sensor.shared_tents?.join(", ") || String(res.synced_entries);
        toastMsg = `${toastMsg} ${this._deps.t("cal_shared_room_note", { tents })}`;
      }
      showToast(toastMsg, { host: this._host, kind: "success", lang });
      if (!this._deps.isSubscribed()) {
        this._deps.refresh();
      }
    } catch (err) {
      if (!this._host.isConnected || gen !== this._deps.getActionGen()) return;
      this._deps.onError(
        `${this._deps.t("cal_error")} ${extractHaErrorMessage(err, undefined, this._deps.getLang())}`,
      );
    } finally {
      timed.cancel();
      this._pendingTimeouts.delete(timed.cancel);
      if (gen === this._deps.getActionGen()) {
        this._setBusy(sensor.entity_id, false);
      }
    }
  }

  renderSection(
    entryId: string,
    sensors: readonly CalibrationSensorInfo[],
  ): TemplateResult | typeof nothing {
    if (!entryId || !Array.isArray(sensors) || sensors.length === 0) return nothing;
    return renderSensorCalibrationSection({
      hass: this._deps.getHass(),
      lang: this._deps.getLang(),
      entryId,
      sensors,
      drafts: this.drafts,
      busyEntityIds: this.busyIds,
      saltTestOpen: this.saltTestOpen,
      t: this._deps.t,
      onToggleSaltTest: () => {
        this.saltTestOpen = !this.saltTestOpen;
        this._host.requestUpdate();
      },
      onDraftInput: this._handleDraftInput,
      onSave: (sensor, offset) => void this.saveCalibration(entryId, sensor, offset, false),
      onClear: (sensor) => void this.saveCalibration(entryId, sensor, null, true),
      onSaltTestApplied: this._handleSaltTestApplied,
      onOpenMoreInfo: (entityId) => dispatchMoreInfo(this._host, entityId),
    });
  }

  renderForGroup(
    box: SettingsGrowboxPayload | null,
    groupKey: string,
  ): TemplateResult | typeof nothing {
    if (!box || groupKey !== "sensors_placement") return nothing;
    const sensors = box.sensor_calibrations;
    if (!Array.isArray(sensors) || sensors.length === 0) return nothing;
    return this.renderSection(box.entry_id, sensors);
  }
}
