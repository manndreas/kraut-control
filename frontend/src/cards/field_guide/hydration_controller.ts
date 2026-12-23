/**
 * Lit `ReactiveController` managing Field Guide backend WebSocket hydration
 * (`kraut_control/field_guide_config`), Hass state signature diffing, and
 * merged YAML/backend config resolution.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import type {
  FieldGuideConfig,
  HomeAssistant,
  PhaseReference,
  SubstrateReference,
  TentContext,
} from "../../types.ts";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "./fallbacks.ts";

export interface FieldGuideHydrationCallbacks {
  onScopeChanged: () => void;
  onConfigApplied: (config: FieldGuideConfig, rawConfig: FieldGuideConfig) => void;
  onLanguageChanged: (lang: string) => boolean;
  onLiveChanged: () => void;
}

export class FieldGuideHydrationController implements ReactiveController {
  private readonly _host: ReactiveControllerHost;
  private readonly _cb: FieldGuideHydrationCallbacks;
  private _rawConfig: FieldGuideConfig = {};
  private _config: FieldGuideConfig = {};
  private _hass: HomeAssistant | null = null;
  private _hydrated = false;
  private _hydrating = false;
  private _hydrateFailed = false;
  private _hydrateSeq = 0;
  private _disconnected = false;
  private _lastLiveSig = "";
  private _liveTick = 0;

  constructor(host: ReactiveControllerHost, callbacks: FieldGuideHydrationCallbacks) {
    this._host = host;
    this._cb = callbacks;
    host.addController(this);
  }

  get config(): FieldGuideConfig {
    return this._config;
  }

  get rawConfig(): FieldGuideConfig {
    return this._rawConfig;
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  get liveTick(): number {
    return this._liveTick;
  }

  get disconnected(): boolean {
    return this._disconnected;
  }

  needsConfigHydration(config: FieldGuideConfig): boolean {
    const hasTents = Array.isArray(config.tent_contexts) && config.tent_contexts.length > 0;
    const hasPhases = Array.isArray(config.phases) && config.phases.length > 0;
    return !hasTents && !hasPhases;
  }

  tentContexts(): TentContext[] {
    return Array.isArray(this._config.tent_contexts) ? this._config.tent_contexts : [];
  }

  withLivePhase(ctx: TentContext): TentContext {
    const phaseEid = ctx.entities?.phase;
    if (!phaseEid || !this._hass?.states) return ctx;
    const raw = this._hass.states[phaseEid]?.state;
    if (!raw || raw === "unavailable" || raw === "unknown" || raw === ctx.phase) {
      return ctx;
    }
    return { ...ctx, phase: raw };
  }

  phases(): readonly PhaseReference[] {
    return Array.isArray(this._config.phases) && this._config.phases.length > 0
      ? this._config.phases
      : FALLBACK_PHASES;
  }

  substrates(): readonly SubstrateReference[] {
    return Array.isArray(this._config.substrates) && this._config.substrates.length > 0
      ? this._config.substrates
      : FALLBACK_SUBSTRATES;
  }

  setConfig(config: FieldGuideConfig): void {
    const prevScope = String(this._rawConfig.growbox || "").trim();
    this._rawConfig = config || {};
    if (String(this._rawConfig.growbox || "").trim() !== prevScope) {
      this._cb.onScopeChanged();
    }
    this._hydrateSeq += 1;
    this._hydrating = false;
    this._hydrateFailed = false;
    this._hydrated = !this.needsConfigHydration(this._rawConfig);
    this._applyEffectiveConfig(this._rawConfig);
    if (!this._hydrated && this._hass) {
      void this.hydrateFromBackend();
    }
  }

  setHass(hass: HomeAssistant | null): void {
    this._hass = hass;
    if (!hass) {
      this._hydrateSeq += 1;
      this._hydrating = false;
      this._lastLiveSig = "";
      return;
    }
    // Skip retries on every hass tick after a failed WS hydration; reconnect/setConfig resets it.
    if (!this._hydrated && !this._hydrateFailed && !this._hydrating && !this._disconnected) {
      void this.hydrateFromBackend();
    }
    const raw = hass.locale?.language || hass.language;
    if (raw && this._cb.onLanguageChanged(raw)) {
      this._lastLiveSig = this.computeLiveSignature(hass);
      return;
    }
    const nextSig = this.computeLiveSignature(hass);
    if (nextSig !== this._lastLiveSig) {
      this._lastLiveSig = nextSig;
      this._liveTick += 1;
      this._cb.onLiveChanged();
      this._host.requestUpdate();
    }
  }

  // Flat signature of only card-relevant entities (and admin flag) so set hass skips unrelated ticks.
  computeLiveSignature(hass: HomeAssistant | null): string {
    if (!hass?.states) return "";
    const parts: string[] = [`admin=${hass.user?.is_admin === false ? "0" : "1"}`];
    for (const ctx of this.tentContexts()) {
      const e = ctx.entities;
      if (!e) continue;
      const ids: Array<string | null | undefined> = [
        e.status,
        e.phase,
        e.temp,
        e.rh,
        e.vpd,
        e.dp_spread,
        e.condensation_risk,
        e.dli,
        e.ppfd,
        e.drying_eq,
        e.room_temp,
        e.room_rh,
      ];
      for (const z of e.zones || []) {
        ids.push(z.vwc, z.ec, z.ph, z.water_temp);
      }
      for (const j of e.jars || []) {
        ids.push(j.rh);
      }
      for (const eid of ids) {
        if (!eid) continue;
        const st = hass.states[eid];
        const lights = eid === e.status ? String(st?.attributes?.is_lights_on ?? "") : "";
        parts.push(`${eid}=${st?.state ?? ""}:${lights}`);
      }
    }
    return parts.join("|");
  }

  private _applyEffectiveConfig(config: FieldGuideConfig): void {
    this._config = config;
    this._cb.onConfigApplied(config, this._rawConfig);
    this._host.requestUpdate();
  }

  async hydrateFromBackend(): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function" || this._hydrated) {
      return;
    }
    // Sequence token invalidates stale WS responses across setConfig() or disconnect cycles.
    const seq = ++this._hydrateSeq;
    this._hydrating = true;
    try {
      const wsMsg: Record<string, unknown> = {
        type: "kraut_control/field_guide_config",
      };
      const userLang =
        this._rawConfig.language || this._hass.locale?.language || this._hass.language;
      if (typeof userLang === "string" && userLang.trim()) {
        wsMsg.language = userLang.trim();
      }
      if (this._rawConfig.growbox) {
        wsMsg.growbox = this._rawConfig.growbox;
      }
      const hydrated = await this._hass.callWS<FieldGuideConfig>(wsMsg);
      if (seq !== this._hydrateSeq || this._disconnected) return;
      this._hydrated = true;
      this._hydrateFailed = false;
      if (hydrated && typeof hydrated === "object") {
        // Explicit YAML fields override hydrated backend defaults; omitted fields fall back.
        const merged: FieldGuideConfig = {
          ...hydrated,
          ...this._rawConfig,
          phases: this._rawConfig.phases ?? hydrated.phases,
          substrates: this._rawConfig.substrates ?? hydrated.substrates,
          tent_contexts: this._rawConfig.tent_contexts ?? hydrated.tent_contexts,
          setup_advisor: this._rawConfig.setup_advisor ?? hydrated.setup_advisor,
          active_entries: this._rawConfig.active_entries ?? hydrated.active_entries,
          live_telemetry: this._rawConfig.live_telemetry ?? hydrated.live_telemetry,
          settings_view_path: this._rawConfig.settings_view_path ?? hydrated.settings_view_path,
        };
        this._applyEffectiveConfig(merged);
        this._lastLiveSig = this.computeLiveSignature(this._hass);
      }
    } catch {
      if (seq !== this._hydrateSeq || this._disconnected) return;
      // Fall back cleanly to built-in offline FALLBACK_PHASES/FALLBACK_SUBSTRATES,
      // while allowing a retry on next connectedCallback() or setConfig().
      this._hydrateFailed = true;
    } finally {
      if (seq === this._hydrateSeq) {
        this._hydrating = false;
      }
    }
  }

  hostConnected(): void {
    this._disconnected = false;
    if (!this._hydrated && this._hass && !this._hydrating) {
      this._hydrateFailed = false;
      void this.hydrateFromBackend();
    }
  }

  hostDisconnected(): void {
    this._disconnected = true;
    this._hydrateSeq += 1;
    this._hydrating = false;
  }
}
