/**
 * Unified Lit-free session handoff bus, active-growbox memory, Settings Hub
 * view persistence, and cross-Shadow-DOM Run jump event helpers.
 *
 * All storage and event calls are guarded for SSR, private browsing, and
 * quota-restricted environments, and one-shot handoffs carry a 30 s TTL so
 * stale clicks or clock skew can never hijack later tab visits.
 */

export {
  consumeFieldGuideDeepLink,
  FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
  type FieldGuideDeepLink,
  type HandbookMode,
  requestFieldGuideDeepLink,
  VALID_FIELD_GUIDE_TABS,
} from "./field_guide_links.ts";

export const HANDOFF_TTL_MS = 30_000;

export const ACTIVE_GROWBOX_STORAGE_KEY = "kraut_control_active_growbox_v1";
export const RUN_HANDOFF_STORAGE_KEY = "kraut_control_run_handoff_v1";
export const JOURNAL_HANDOFF_STORAGE_KEY = "kraut_control_journal_handoff_v1";
export const SETTINGS_HANDOFF_STORAGE_KEY = "kraut_control_settings_handoff_v1";
export const SETTINGS_VIEW_STATE_STORAGE_KEY = "kraut_control_settings_state_v1";

export const KC_SCROLL_TO_RUN_EVENT = "kc-scroll-to-run";
export const RUN_CARD_REGISTRY_EVENT = "kc-run-card-registry-changed";

export interface ActiveGrowboxMemory {
  entryId: string;
  growbox?: string;
}

export type RunHandoffTab = "overview" | "plan" | "energy";
export type RunHandoffSection = "akf" | "lifecycle" | "plan" | "harvest" | "energy";

export const VALID_RUN_TABS: readonly RunHandoffTab[] = Object.freeze([
  "overview",
  "plan",
  "energy",
]);
export const VALID_RUN_SECTIONS: readonly RunHandoffSection[] = Object.freeze([
  "akf",
  "lifecycle",
  "plan",
  "harvest",
  "energy",
]);

export interface RunHandoff {
  entryId?: string;
  tab?: RunHandoffTab;
  scrollTo?: RunHandoffSection;
}

export type JournalHandoffTab = "all" | "photos";

export const VALID_JOURNAL_TABS: readonly JournalHandoffTab[] = Object.freeze(["all", "photos"]);

export interface JournalHandoff {
  entryId?: string;
  tab?: JournalHandoffTab;
  cameraId?: string;
  tag?: string;
  entryKey?: string;
}

export interface SettingsHandoff {
  scopeId?: string;
  groupKey?: string;
  rowKey?: string;
  query?: string;
  openLimits?: boolean;
}

export interface SettingsViewState {
  scopeId?: string | null;
  navKey?: string | null;
  showExpert?: boolean;
}

export interface ScrollToRunDetail {
  entryId?: string;
}

function _sessionStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? (window.sessionStorage ?? null) : null;
  } catch {
    return null;
  }
}

function _nonEmptyStr(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed || undefined;
}

function _isExpired(ts: unknown): boolean {
  if (typeof ts !== "number" || !Number.isFinite(ts)) return true;
  // Reject both expired and far-future timestamps so clock jumps or crafted storage never bypass TTL.
  return Math.abs(Date.now() - ts) > HANDOFF_TTL_MS;
}

function _isRecord(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);
}

function _inList<T extends string>(value: unknown, list: readonly T[]): value is T {
  return typeof value === "string" && list.includes(value as T);
}

function _writeStorageJson(key: string, payload: object): void {
  try {
    const storage = _sessionStorage();
    if (typeof storage?.setItem !== "function") return;
    storage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}

function _removeStorageKey(storage: Storage, key: string): void {
  if (typeof storage.removeItem === "function") {
    storage.removeItem(key);
  }
}

function _readPersistent<T>(key: string, normalize: (raw: unknown) => T | null): T | null {
  try {
    const storage = _sessionStorage();
    if (typeof storage?.getItem !== "function") return null;
    const raw = storage.getItem(key);
    if (!raw) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      _removeStorageKey(storage, key);
      return null;
    }
    const normalized = normalize(parsed);
    if (!normalized) {
      _removeStorageKey(storage, key);
      return null;
    }
    return normalized;
  } catch {
    return null;
  }
}

function _requestHandoff<T extends object>(
  key: string,
  raw: unknown,
  normalize: (raw: unknown) => T | null,
): void {
  const normalized = normalize(raw);
  if (!normalized) return;
  _writeStorageJson(key, { ...normalized, _ts: Date.now() });
}

function _consumeHandoff<T>(
  key: string,
  normalize: (raw: unknown) => T | null,
  scoped?: { callerEntryId: string | null | undefined },
): T | null {
  try {
    const storage = _sessionStorage();
    if (typeof storage?.getItem !== "function") return null;
    const raw = storage.getItem(key);
    if (!raw) return null;
    if (!scoped) {
      // Remove before parsing so malformed or expired payloads never stick in sessionStorage.
      _removeStorageKey(storage, key);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      if (scoped) _removeStorageKey(storage, key);
      return null;
    }
    const record = _isRecord(parsed) ? parsed : null;
    const normalized = record && !_isExpired(record._ts) ? normalize(record) : null;
    if (!record || !normalized) {
      if (scoped) _removeStorageKey(storage, key);
      return null;
    }
    if (scoped) {
      const targetEntryId = _nonEmptyStr(record.entryId);
      const callerEntryId = _nonEmptyStr(scoped.callerEntryId);
      if (targetEntryId && targetEntryId !== callerEntryId) {
        // Leave intact for the matching growbox card; TTL expires stale entries automatically.
        return null;
      }
      _removeStorageKey(storage, key);
    }
    return normalized;
  } catch {
    return null;
  }
}

function _normalizeActiveGrowbox(raw: unknown): ActiveGrowboxMemory | null {
  if (!_isRecord(raw)) return null;
  const entryId = _nonEmptyStr(raw.entryId);
  if (!entryId) return null;
  const growbox = _nonEmptyStr(raw.growbox);
  return growbox ? { entryId, growbox } : { entryId };
}

function _normalizeRunHandoff(raw: unknown): RunHandoff | null {
  if (!_isRecord(raw)) return null;
  const result: RunHandoff = {};
  const entryId = _nonEmptyStr(raw.entryId);
  if (entryId) result.entryId = entryId;
  if (_inList(raw.tab, VALID_RUN_TABS)) {
    result.tab = raw.tab;
  }
  if (_inList(raw.scrollTo, VALID_RUN_SECTIONS)) {
    result.scrollTo = raw.scrollTo;
  }
  return result.tab || result.scrollTo ? result : null;
}

function _normalizeJournalHandoff(raw: unknown): JournalHandoff | null {
  if (!_isRecord(raw)) return null;
  const result: JournalHandoff = {};
  const entryId = _nonEmptyStr(raw.entryId);
  if (entryId) result.entryId = entryId;
  if (_inList(raw.tab, VALID_JOURNAL_TABS)) {
    result.tab = raw.tab;
  }
  const cameraId = _nonEmptyStr(raw.cameraId);
  if (cameraId) result.cameraId = cameraId;
  const tag = _nonEmptyStr(raw.tag);
  if (tag) result.tag = tag;
  const entryKey = _nonEmptyStr(raw.entryKey);
  if (entryKey) result.entryKey = entryKey;
  return result.tab || result.cameraId || result.tag || result.entryKey ? result : null;
}

function _normalizeSettingsHandoff(raw: unknown): SettingsHandoff | null {
  if (!_isRecord(raw)) return null;
  const result: SettingsHandoff = {};
  const scopeId = _nonEmptyStr(raw.scopeId);
  if (scopeId) result.scopeId = scopeId;
  const groupKey = _nonEmptyStr(raw.groupKey);
  if (groupKey) result.groupKey = groupKey;
  const rowKey = _nonEmptyStr(raw.rowKey);
  if (rowKey) result.rowKey = rowKey;
  const query = _nonEmptyStr(raw.query);
  if (query) result.query = query;
  if (raw.openLimits === true) {
    result.openLimits = true;
  }
  return result.scopeId || result.groupKey || result.rowKey || result.query || result.openLimits
    ? result
    : null;
}

function _normalizeSettingsViewState(raw: unknown): SettingsViewState | null {
  if (!_isRecord(raw)) return null;
  const result: SettingsViewState = {};
  let hasField = false;
  const scopeId = raw.scopeId === null ? null : _nonEmptyStr(raw.scopeId);
  if (scopeId !== undefined) {
    result.scopeId = scopeId;
    hasField = true;
  }
  const navKey = raw.navKey === null ? null : _nonEmptyStr(raw.navKey);
  if (navKey !== undefined) {
    result.navKey = navKey;
    hasField = true;
  }
  if (typeof raw.showExpert === "boolean") {
    result.showExpert = raw.showExpert;
    hasField = true;
  }
  return hasField ? result : null;
}

/** Remember the most recently visited growbox across operational cards. */
export function rememberActiveGrowbox(
  entryId: string | null | undefined,
  growboxName?: string | null,
): void {
  const cleanId = _nonEmptyStr(entryId);
  if (!cleanId) return;
  const cleanName = _nonEmptyStr(growboxName);
  const payload: ActiveGrowboxMemory = cleanName
    ? { entryId: cleanId, growbox: cleanName }
    : { entryId: cleanId };
  _writeStorageJson(ACTIVE_GROWBOX_STORAGE_KEY, payload);
}

/** Read the last active growbox remembered in this browser session. */
export function readLastActiveGrowbox(): ActiveGrowboxMemory | null {
  return _readPersistent(ACTIVE_GROWBOX_STORAGE_KEY, _normalizeActiveGrowbox);
}

/** Queue a one-shot deep-link handoff into `custom:kraut-control-run-card`. */
export function requestRunHandoff(handoff: RunHandoff): void {
  _requestHandoff(RUN_HANDOFF_STORAGE_KEY, handoff, _normalizeRunHandoff);
}

/** Consume a pending `run-card` handoff matching `entryId` (strict when targeted). */
export function consumeRunHandoff(entryId?: string | null): RunHandoff | null {
  return _consumeHandoff(RUN_HANDOFF_STORAGE_KEY, _normalizeRunHandoff, { callerEntryId: entryId });
}

/** Queue a one-shot deep-link handoff into `custom:kraut-control-journal-card`. */
export function requestJournalHandoff(handoff: JournalHandoff): void {
  _requestHandoff(JOURNAL_HANDOFF_STORAGE_KEY, handoff, _normalizeJournalHandoff);
}

/** Consume a pending `journal-card` handoff matching `entryId` (strict when targeted). */
export function consumeJournalHandoff(entryId?: string | null): JournalHandoff | null {
  return _consumeHandoff(JOURNAL_HANDOFF_STORAGE_KEY, _normalizeJournalHandoff, {
    callerEntryId: entryId,
  });
}

/** Queue a one-shot deep-link handoff into `custom:kraut-control-settings-card`. */
export function requestSettingsHandoff(handoff: SettingsHandoff): void {
  _requestHandoff(SETTINGS_HANDOFF_STORAGE_KEY, handoff, _normalizeSettingsHandoff);
}

/** Consume a pending `settings-card` handoff (valid within the 30 s TTL). */
export function consumeSettingsHandoff(): SettingsHandoff | null {
  return _consumeHandoff(SETTINGS_HANDOFF_STORAGE_KEY, _normalizeSettingsHandoff);
}

/** Persist the active `settings-card` scope, category nav key, and expert toggle in session storage. */
export function saveSettingsViewState(state: SettingsViewState): void {
  if (!_isRecord(state)) return;
  _writeStorageJson(SETTINGS_VIEW_STATE_STORAGE_KEY, {
    scopeId: _nonEmptyStr(state.scopeId) ?? null,
    navKey: _nonEmptyStr(state.navKey) ?? null,
    showExpert: Boolean(state.showExpert),
  });
}

/** Read persisted `settings-card` view state from session storage. */
export function readSettingsViewState(): SettingsViewState | null {
  return _readPersistent(SETTINGS_VIEW_STATE_STORAGE_KEY, _normalizeSettingsViewState);
}

function _dispatchWindowEvent<T>(type: string, detail?: T): void {
  if (
    typeof window === "undefined" ||
    typeof window.dispatchEvent !== "function" ||
    typeof CustomEvent !== "function"
  ) {
    return;
  }
  try {
    window.dispatchEvent(
      detail === undefined ? new CustomEvent(type) : new CustomEvent<T>(type, { detail }),
    );
  } catch {
    // Ignore dispatch failures in restricted or non-standard window environments.
  }
}

/** Dispatch a cross-Shadow-DOM jump event asking the matching `run-card` to scroll into view. */
export function dispatchScrollToRun(entryId?: string | null): void {
  const cleanId = _nonEmptyStr(entryId);
  _dispatchWindowEvent<ScrollToRunDetail>(
    KC_SCROLL_TO_RUN_EVENT,
    cleanId ? { entryId: cleanId } : {},
  );
}

const _fullRunCards = new Map<string, Set<symbol>>();

function _notifyRunCardRegistryChanged(): void {
  _dispatchWindowEvent(RUN_CARD_REGISTRY_EVENT);
}

/**
 * Register a mounted non-compact `kraut-control-run-card` instance for `entryId`.
 * Returns an idempotent unregister callback; reference-counted across multiple instances.
 */
export function registerFullRunCard(entryId: string | null | undefined): () => void {
  const key = _nonEmptyStr(entryId) ?? "";
  const token = Symbol();
  let tokens = _fullRunCards.get(key);
  if (!tokens) {
    tokens = new Set<symbol>();
    _fullRunCards.set(key, tokens);
  }
  const bucket = tokens;
  bucket.add(token);
  _notifyRunCardRegistryChanged();

  return () => {
    if (!bucket.delete(token)) return;
    if (bucket.size === 0) {
      _fullRunCards.delete(key);
    }
    _notifyRunCardRegistryChanged();
  };
}

/**
 * Return `true` when a non-compact `kraut-control-run-card` is currently mounted
 * for `entryId` — or any non-compact `run-card` when `entryId` is omitted.
 */
export function hasFullRunCard(entryId?: string | null): boolean {
  const cleanId = _nonEmptyStr(entryId);
  return cleanId ? _fullRunCards.has(cleanId) : _fullRunCards.size > 0;
}
