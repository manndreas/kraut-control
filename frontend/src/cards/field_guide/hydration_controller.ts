/**
 * Lit `ReactiveController` managing Field Guide backend WebSocket hydration
 * (`kraut_control/field_guide_config`), Hass state signature diffing, and
 * merged YAML/backend config resolution.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import type {
  FieldGuideConfig,
  HassConnection,
  HomeAssistant,
  PhaseReference,
  SubstrateReference,
  TentContext,
} from "../../types.ts";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "./fallbacks.ts";

const _UNSAFE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
const _EMPTY_TENTS: readonly TentContext[] = Object.freeze([]);

const _SCALAR_ENTITY_KEYS = [
  "status",
  "phase",
  "temp",
  "rh",
  "vpd",
  "dp_spread",
  "condensation_risk",
  "dli",
  "ppfd",
  "drying_eq",
  "room_temp",
  "room_rh",
] as const;

const _ZONE_ENTITY_KEYS = ["vwc", "ec", "ph", "water_temp"] as const;

function _isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function _cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function _isValidPhaseRef(value: unknown): value is PhaseReference {
  return _isRecord(value) && _isNonEmptyString(value.phase);
}

function _isValidSubstrateRef(value: unknown): value is SubstrateReference {
  return _isRecord(value) && _isNonEmptyString(value.substrate);
}

function _copySafeRecord(source: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    if (_UNSAFE_KEYS.has(key)) continue;
    const val = source[key];
    // Omit null/undefined and whitespace-only strings so unset YAML fields never clobber hydrated values.
    if (val === undefined || val === null) continue;
    if (typeof val === "string" && !val.trim()) continue;
    out[key] = val;
  }
  return out;
}

function _sanitizeFilteredArray<T>(
  out: Record<string, unknown>,
  key: string,
  predicate: (item: unknown) => item is T,
  deleteWhenEmpty: boolean,
): void {
  if (!Object.hasOwn(out, key)) return;
  const raw = out[key];
  if (!Array.isArray(raw)) {
    delete out[key];
    return;
  }
  const filtered = raw.filter(predicate);
  if (deleteWhenEmpty && filtered.length === 0) {
    delete out[key];
  } else {
    out[key] = filtered;
  }
}

function _sanitizeConfig(input: unknown): FieldGuideConfig {
  if (!_isRecord(input)) return {};
  const out = _copySafeRecord(input);
  _sanitizeFilteredArray(out, "tent_contexts", _isRecord, true);
  // Preserve deeply frozen fallback singletons untouched if passed directly.
  if (out.phases !== FALLBACK_PHASES) {
    _sanitizeFilteredArray(out, "phases", _isValidPhaseRef, true);
  }
  if (out.substrates !== FALLBACK_SUBSTRATES) {
    _sanitizeFilteredArray(out, "substrates", _isValidSubstrateRef, true);
  }
  _sanitizeFilteredArray(out, "setup_advisor", _isRecord, false);
  _sanitizeFilteredArray(out, "active_entries", _isRecord, false);
  _sanitizeFilteredArray(out, "available_locales", _isNonEmptyString, true);
  if (Object.hasOwn(out, "live_telemetry") && !_isRecord(out.live_telemetry)) {
    delete out.live_telemetry;
  }
  return out as FieldGuideConfig;
}

function _pushNonEmptyString(target: string[], value: unknown): void {
  if (typeof value === "string" && value.length > 0) {
    target.push(value);
  }
}

function _collectTentEntityIds(entities: Record<string, unknown>): string[] {
  const ids: string[] = [];
  for (const key of _SCALAR_ENTITY_KEYS) {
    if (Object.hasOwn(entities, key)) {
      _pushNonEmptyString(ids, entities[key]);
    }
  }
  if (Object.hasOwn(entities, "zones") && Array.isArray(entities.zones)) {
    for (const zone of entities.zones) {
      if (!_isRecord(zone)) continue;
      for (const key of _ZONE_ENTITY_KEYS) {
        if (Object.hasOwn(zone, key)) {
          _pushNonEmptyString(ids, zone[key]);
        }
      }
    }
  }
  if (Object.hasOwn(entities, "jars") && Array.isArray(entities.jars)) {
    for (const jar of entities.jars) {
      if (_isRecord(jar) && Object.hasOwn(jar, "rh")) {
        _pushNonEmptyString(ids, jar.rh);
      }
    }
  }
  return ids;
}

function _formatEntitySignature(
  states: Record<string, unknown>,
  eid: string,
  includeLights: boolean,
): string {
  const st = Object.hasOwn(states, eid) ? states[eid] : undefined;
  if (!_isRecord(st)) {
    return `${eid}=:`;
  }
  const stateStr = Object.hasOwn(st, "state") && st.state != null ? String(st.state) : "";
  let lights = "";
  if (includeLights && Object.hasOwn(st, "attributes") && _isRecord(st.attributes)) {
    const rawLights = Object.hasOwn(st.attributes, "is_lights_on")
      ? st.attributes.is_lights_on
      : undefined;
    if (rawLights != null) {
      lights = String(rawLights);
    }
  }
  return `${eid}=${stateStr}:${lights}`;
}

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
  private _connection: HassConnection | null = null;
  private _readyConn: HassConnection | null = null;
  private _hydrated = false;
  private _hydrating = false;
  private _hydrateFailed = false;
  private _hydrateSeq = 0;
  private _disconnected = false;
  private _dirtyWhileDisconnected = false;
  private _lastLiveSig = "";
  private _liveTick = 0;

  private readonly _onConnectionReady = (): void => {
    if (this._disconnected || !this._hass || this._hydrated) return;
    this._hydrateFailed = false;
    void this._runHydration(true);
  };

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

  get isHydrating(): boolean {
    return this._hydrating;
  }

  needsConfigHydration(config: FieldGuideConfig): boolean {
    if (!_isRecord(config)) return true;
    const hasTents = Array.isArray(config.tent_contexts) && config.tent_contexts.some(_isRecord);
    const hasPhases = Array.isArray(config.phases) && config.phases.some(_isValidPhaseRef);
    return !hasTents && !hasPhases;
  }

  tentContexts(): readonly TentContext[] {
    return this._config.tent_contexts ?? _EMPTY_TENTS;
  }

  withLivePhase(ctx: TentContext): TentContext {
    const entities = ctx.entities;
    const phaseEid =
      _isRecord(entities) && Object.hasOwn(entities, "phase") ? entities.phase : undefined;
    const states = this._hass?.states;
    if (
      typeof phaseEid !== "string" ||
      !phaseEid ||
      !_isRecord(states) ||
      !Object.hasOwn(states, phaseEid)
    ) {
      return ctx;
    }
    const st = states[phaseEid];
    const raw = _isRecord(st) && Object.hasOwn(st, "state") ? st.state : undefined;
    if (
      typeof raw !== "string" ||
      !raw.trim() ||
      raw === "unavailable" ||
      raw === "unknown" ||
      raw === ctx.phase
    ) {
      return ctx;
    }
    return { ...ctx, phase: raw };
  }

  phases(): readonly PhaseReference[] {
    return this._config.phases ?? FALLBACK_PHASES;
  }

  substrates(): readonly SubstrateReference[] {
    return this._config.substrates ?? FALLBACK_SUBSTRATES;
  }

  private _detachReadyListener(): void {
    if (this._readyConn && typeof this._readyConn.removeEventListener === "function") {
      this._readyConn.removeEventListener("ready", this._onConnectionReady);
    }
    this._readyConn = null;
  }

  private _attachReadyListener(conn: HassConnection | null): void {
    if (this._readyConn === conn) return;
    this._detachReadyListener();
    if (conn && typeof conn.addEventListener === "function") {
      conn.addEventListener("ready", this._onConnectionReady);
      this._readyConn = conn;
    }
  }

  private _mergeHydrated(
    hydrated: FieldGuideConfig,
    raw: FieldGuideConfig,
    preferFreshBackendData = false,
  ): FieldGuideConfig {
    // Both inputs are pre-sanitized (null/undefined and empty tent_contexts/phases/substrates
    // stripped), so spreading raw over hydrated overrides only explicit YAML fields.
    if (!preferFreshBackendData) {
      return {
        ...hydrated,
        ...raw,
      };
    }
    // After an explicit backend mutation (e.g. resetting Setup Advisor counters), fresh backend
    // snapshots supersede strategy-baked arrays while preserving user display/path overrides.
    const merged: FieldGuideConfig = { ...hydrated, ...raw };
    if (Array.isArray(hydrated.setup_advisor)) {
      merged.setup_advisor = hydrated.setup_advisor;
    }
    if (Array.isArray(hydrated.tent_contexts)) {
      merged.tent_contexts = hydrated.tent_contexts;
    }
    if (Array.isArray(hydrated.active_entries)) {
      merged.active_entries = hydrated.active_entries;
    }
    return merged;
  }

  setConfig(config: FieldGuideConfig): void {
    const prevScope = _cleanString(this._rawConfig.growbox);
    const nextRaw = _sanitizeConfig(config);
    const nextScope = _cleanString(nextRaw.growbox);
    const nextLang = _cleanString(nextRaw.language);
    const nextNeedsHydration = this.needsConfigHydration(nextRaw);
    // Assign _rawConfig before onScopeChanged() so host session restore reads the new scope.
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
      nextLang === this._hydratedLang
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
    if (!this._hydrated && !this._hydrating && this._hass && !this._disconnected) {
      void this._runHydration(false);
    }
  }

  setHass(hass: HomeAssistant | null | undefined): void {
    const nextHass = hass ?? null;
    if (!nextHass) {
      const hadHass = this._hass !== null;
      this._hass = null;
      this._connection = null;
      this._detachReadyListener();
      this._hydrateSeq += 1;
      this._hydrating = false;
      this._hydrateFailed = false;
      this._lastLiveSig = "";
      if (hadHass) {
        this._liveTick += 1;
        if (this._disconnected) {
          this._dirtyWhileDisconnected = true;
        } else {
          this._cb.onLiveChanged();
          this._host.requestUpdate();
        }
      }
      return;
    }
    this._hass = nextHass;
    if (this._disconnected) {
      return;
    }
    const nextConn = nextHass.connection ?? null;
    const prevConn = this._connection;
    this._connection = nextConn;
    this._attachReadyListener(nextConn);
    const connectionChanged = nextConn !== null && nextConn !== prevConn;

    let startedUpdate = false;
    if (!this._hydrated) {
      // Skip retries on every hass tick after a failed WS hydration unless a new connection arrives.
      if (connectionChanged && (this._hydrateFailed || this._hydrating)) {
        this._hydrateFailed = false;
        const wasHydrating = this._hydrating;
        void this._runHydration(true);
        startedUpdate = !wasHydrating && this._hydrating;
      } else if (!this._hydrateFailed && !this._hydrating) {
        void this._runHydration(true);
        startedUpdate = this._hydrating;
      }
    }
    this._syncHassLiveState(nextHass, startedUpdate);
  }

  private _syncHassLiveState(hass: HomeAssistant, alreadyUpdated: boolean): boolean {
    const rawLang = _cleanString(hass.locale?.language) || _cleanString(hass.language);
    if (rawLang && this._cb.onLanguageChanged(rawLang)) {
      this._lastLiveSig = this.computeLiveSignature(hass);
      return true;
    }
    const nextSig = this.computeLiveSignature(hass);
    if (nextSig !== this._lastLiveSig) {
      this._lastLiveSig = nextSig;
      this._liveTick += 1;
      this._cb.onLiveChanged();
      if (!alreadyUpdated) {
        this._host.requestUpdate();
      }
      return true;
    }
    return false;
  }

  // Flat signature of only card-relevant entities (and admin flag) so set hass skips unrelated ticks.
  computeLiveSignature(hass: HomeAssistant | null): string {
    if (!hass) return "";
    const parts: string[] = [`admin=${hass.user?.is_admin === false ? "0" : "1"}`];
    const states = hass.states;
    if (!_isRecord(states)) return parts.join("|");
    for (const ctx of this.tentContexts()) {
      const e = ctx.entities;
      if (!_isRecord(e)) continue;
      const statusEid = Object.hasOwn(e, "status") && typeof e.status === "string" ? e.status : "";
      for (const eid of _collectTentEntityIds(e)) {
        parts.push(_formatEntitySignature(states, eid, eid === statusEid));
      }
    }
    return parts.join("|");
  }

  private _applyEffectiveConfig(config: FieldGuideConfig): void {
    this._config = config;
    this._lastLiveSig = this._hass ? this.computeLiveSignature(this._hass) : "";
    this._cb.onConfigApplied(config, this._rawConfig);
    if (this._disconnected) {
      this._dirtyWhileDisconnected = true;
      return;
    }
    this._host.requestUpdate();
  }

  async hydrateFromBackend(): Promise<void> {
    await this._runHydration(true);
  }

  /**
   * Force a background refresh of `kraut_control/field_guide_config` without resetting the
   * card into a loading skeleton (e.g. after resetting Setup Advisor counters).
   */
  async refreshFromBackend(): Promise<boolean> {
    const hass = this._hass;
    if (this._disconnected || !hass || typeof hass.callWS !== "function") {
      return false;
    }
    const seq = ++this._hydrateSeq;
    try {
      const wsMsg: Record<string, unknown> = {
        type: "kraut_control/field_guide_config",
      };
      const userLang =
        _cleanString(this._rawConfig.language) ||
        _cleanString(hass.locale?.language) ||
        _cleanString(hass.language);
      if (userLang) {
        wsMsg.language = userLang;
      }
      const growbox = _cleanString(this._rawConfig.growbox);
      if (growbox) {
        wsMsg.growbox = growbox;
      }
      const hydrated = await hass.callWS<FieldGuideConfig>(wsMsg);
      if (seq !== this._hydrateSeq || this._disconnected || !_isRecord(hydrated)) {
        return false;
      }
      const sanitized = _sanitizeConfig(hydrated);
      this._hydrating = false;
      this._hydrated = true;
      this._hydrateFailed = false;
      this._lastHydrated = sanitized;
      this._hydratedScope = growbox;
      this._hydratedLang = _cleanString(this._rawConfig.language);
      this._applyEffectiveConfig(this._mergeHydrated(sanitized, this._rawConfig, true));
      return true;
    } catch {
      return false;
    }
  }

  private async _runHydration(notifyStart: boolean): Promise<void> {
    const hass = this._hass;
    if (this._disconnected || !hass || typeof hass.callWS !== "function" || this._hydrated) {
      return;
    }
    // Sequence token invalidates stale WS responses across setConfig(), reconnect, or disconnect.
    const wasHydrating = this._hydrating;
    const seq = ++this._hydrateSeq;
    this._hydrating = true;
    this._hydrateFailed = false;
    if (notifyStart && !wasHydrating) {
      this._host.requestUpdate();
    }
    try {
      const wsMsg: Record<string, unknown> = {
        type: "kraut_control/field_guide_config",
      };
      const userLang =
        _cleanString(this._rawConfig.language) ||
        _cleanString(hass.locale?.language) ||
        _cleanString(hass.language);
      if (userLang) {
        wsMsg.language = userLang;
      }
      const growbox = _cleanString(this._rawConfig.growbox);
      if (growbox) {
        wsMsg.growbox = growbox;
      }
      const hydrated = await hass.callWS<FieldGuideConfig>(wsMsg);
      if (seq !== this._hydrateSeq) return;
      if (!_isRecord(hydrated)) {
        this._hydrateFailed = true;
        return;
      }
      const sanitized = _sanitizeConfig(hydrated);
      // Clear _hydrating before notifying host so callbacks/renders see the hydrated state immediately.
      this._hydrating = false;
      this._hydrated = true;
      this._hydrateFailed = false;
      this._lastHydrated = sanitized;
      this._hydratedScope = growbox;
      this._hydratedLang = _cleanString(this._rawConfig.language);
      this._applyEffectiveConfig(this._mergeHydrated(sanitized, this._rawConfig));
    } catch {
      if (seq !== this._hydrateSeq) return;
      // Fall back cleanly to built-in offline FALLBACK_PHASES/FALLBACK_SUBSTRATES,
      // while allowing a retry on next hostConnected(), connection change, or setConfig().
      this._hydrateFailed = true;
    } finally {
      if (seq === this._hydrateSeq && this._hydrating) {
        this._hydrating = false;
        this._host.requestUpdate();
      }
    }
  }

  hostConnected(): void {
    this._disconnected = false;
    const dirty = this._dirtyWhileDisconnected;
    this._dirtyWhileDisconnected = false;
    const hass = this._hass;
    if (!hass) {
      if (dirty) {
        this._host.requestUpdate();
      }
      return;
    }
    this._connection = hass.connection ?? null;
    this._attachReadyListener(this._connection);
    let updated = false;
    if (!this._hydrated && !this._hydrating) {
      this._hydrateFailed = false;
      void this._runHydration(true);
      updated = this._hydrating;
    }
    if (this._syncHassLiveState(hass, updated)) {
      updated = true;
    }
    if (dirty && !updated) {
      this._host.requestUpdate();
    }
  }

  hostDisconnected(): void {
    this._disconnected = true;
    this._detachReadyListener();
    this._hydrateSeq += 1;
    this._hydrating = false;
  }
}
