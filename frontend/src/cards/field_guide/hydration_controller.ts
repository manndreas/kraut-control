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
  private _lastHydrated: FieldGuideConfig | null = null;
  private _hydratedScope = "";
  private _hydratedLang = "";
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

  private _mergeHydrated(hydrated: FieldGuideConfig, raw: FieldGuideConfig): FieldGuideConfig {
    // Explicit YAML fields override hydrated backend defaults; omitted fields fall back.
    return {
      ...hydrated,
      ...raw,
      phases: raw.phases ?? hydrated.phases,
      substrates: raw.substrates ?? hydrated.substrates,
      tent_contexts: raw.tent_contexts ?? hydrated.tent_contexts,
      setup_advisor: raw.setup_advisor ?? hydrated.setup_advisor,
      active_entries: raw.active_entries ?? hydrated.active_entries,
      live_telemetry: raw.live_telemetry ?? hydrated.live_telemetry,
      settings_view_path: raw.settings_view_path ?? hydrated.settings_view_path,
    };
  }

  setConfig(config: FieldGuideConfig): void {
    const prevScope = String(this._rawConfig.growbox || "").trim();
    const prevLang = String(this._rawConfig.language || "").trim();
    const nextRaw = config || {};
    const nextScope = String(nextRaw.growbox || "").trim();
    const nextLang = String(nextRaw.language || "").trim();
    const nextNeedsHydration = this.needsConfigHydration(nextRaw);
    this._rawConfig = nextRaw;
    if (nextScope !== prevScope) {
      this._cb.onScopeChanged();
    }
    // Preserve hydrated tents/setup across display-only setConfig() edits (e.g. initial_tab).
    if (
      nextNeedsHydration &&
      this._hydrated &&
      this._lastHydrated !== null &&
      nextScope === this._hydratedScope &&
      nextLang === this._hydratedLang &&
      prevScope === nextScope &&
      prevLang === nextLang
    ) {
      this._applyEffectiveConfig(this._mergeHydrated(this._lastHydrated, this._rawConfig));
      return;
    }
    this._lastHydrated = null;
    this._hydratedScope = "";
    this._hydratedLang = "";
    this._hydrateSeq += 1;
    this._hydrating = false;
    this._hydrateFailed = false;
    this._hydrated = !nextNeedsHydration;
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
    if (!hass) return "";
    const parts: string[] = [`admin=${hass.user?.is_admin === false ? "0" : "1"}`];
    if (!hass.states) return parts.join("|");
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

  get isHydrating(): boolean {
    return this._hydrating;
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
    this._host.requestUpdate();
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
        this._lastHydrated = hydrated;
        this._hydratedScope = String(this._rawConfig.growbox || "").trim();
        this._hydratedLang = String(this._rawConfig.language || "").trim();
        this._applyEffectiveConfig(this._mergeHydrated(hydrated, this._rawConfig));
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
        this._host.requestUpdate();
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
