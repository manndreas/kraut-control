/**
 * Unified Lit-free session handoff bus, active-growbox memory, Settings Hub
 * view persistence, and cross-Shadow-DOM Run jump event helpers.
 *
 * All storage calls are wrapped in defensive try/catch blocks for private
 * browsing and quota-restricted environments, and one-shot handoffs carry a
 * 30 s TTL so stale clicks can never hijack later tab visits.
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

const _VALID_RUN_TABS: readonly RunHandoffTab[] = ["overview", "plan", "energy"];
const _VALID_RUN_SECTIONS: readonly RunHandoffSection[] = [
  "akf",
  "lifecycle",
  "plan",
  "harvest",
  "energy",
];

export interface RunHandoff {
  entryId?: string;
  tab?: RunHandoffTab;
  scrollTo?: RunHandoffSection;
}

export type JournalHandoffTab = "all" | "photos";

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
  return Date.now() - ts > HANDOFF_TTL_MS;
}

function _isRecord(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);
}

/** Remember the most recently visited growbox across operational cards. */
export function rememberActiveGrowbox(
  entryId: string | null | undefined,
  growboxName?: string | null,
): void {
  const cleanId = _nonEmptyStr(entryId);
  if (!cleanId) return;
  try {
    const storage = _sessionStorage();
    if (!storage?.setItem) return;
    const cleanName = _nonEmptyStr(growboxName);
    const payload: ActiveGrowboxMemory = cleanName
      ? { entryId: cleanId, growbox: cleanName }
      : { entryId: cleanId };
    storage.setItem(ACTIVE_GROWBOX_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}

/** Read the last active growbox remembered in this browser session. */
export function readLastActiveGrowbox(): ActiveGrowboxMemory | null {
  try {
    const storage = _sessionStorage();
    const raw = storage?.getItem?.(ACTIVE_GROWBOX_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!_isRecord(parsed)) return null;
    const entryId = _nonEmptyStr(parsed.entryId);
    if (!entryId) return null;
    const growbox = _nonEmptyStr(parsed.growbox);
    return growbox ? { entryId, growbox } : { entryId };
  } catch {
    return null;
  }
}

/** Queue a one-shot deep-link handoff into `custom:kraut-control-run-card`. */
export function requestRunHandoff(handoff: RunHandoff): void {
  try {
    const storage = _sessionStorage();
    if (!storage?.setItem) return;
    const record: Record<string, unknown> = { _ts: Date.now() };
    const entryId = _nonEmptyStr(handoff.entryId);
    if (entryId) record.entryId = entryId;
    if (handoff.tab && _VALID_RUN_TABS.includes(handoff.tab)) {
      record.tab = handoff.tab;
    }
    if (handoff.scrollTo && _VALID_RUN_SECTIONS.includes(handoff.scrollTo)) {
      record.scrollTo = handoff.scrollTo;
    }
    storage.setItem(RUN_HANDOFF_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}

/** Consume a pending `run-card` handoff matching `entryId` (strict when targeted). */
export function consumeRunHandoff(entryId?: string | null): RunHandoff | null {
  try {
    const storage = _sessionStorage();
    const raw = storage?.getItem?.(RUN_HANDOFF_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!_isRecord(parsed) || _isExpired(parsed._ts)) {
      storage?.removeItem?.(RUN_HANDOFF_STORAGE_KEY);
      return null;
    }
    const targetEntryId = _nonEmptyStr(parsed.entryId);
    const callerEntryId = _nonEmptyStr(entryId);
    if (targetEntryId && targetEntryId !== callerEntryId) {
      // Leave intact for the matching growbox card; TTL expires stale entries automatically.
      return null;
    }
    storage?.removeItem?.(RUN_HANDOFF_STORAGE_KEY);

    const result: RunHandoff = {};
    if (targetEntryId) result.entryId = targetEntryId;
    if (typeof parsed.tab === "string" && _VALID_RUN_TABS.includes(parsed.tab as RunHandoffTab)) {
      result.tab = parsed.tab as RunHandoffTab;
    }
    if (
      typeof parsed.scrollTo === "string" &&
      _VALID_RUN_SECTIONS.includes(parsed.scrollTo as RunHandoffSection)
    ) {
      result.scrollTo = parsed.scrollTo as RunHandoffSection;
    }
    return result.tab || result.scrollTo ? result : null;
  } catch {
    try {
      _sessionStorage()?.removeItem?.(RUN_HANDOFF_STORAGE_KEY);
    } catch {
      // Ignore cleanup errors.
    }
    return null;
  }
}

/** Queue a one-shot deep-link handoff into `custom:kraut-control-journal-card`. */
export function requestJournalHandoff(handoff: JournalHandoff): void {
  try {
    const storage = _sessionStorage();
    if (!storage?.setItem) return;
    const record: Record<string, unknown> = { _ts: Date.now() };
    const entryId = _nonEmptyStr(handoff.entryId);
    if (entryId) record.entryId = entryId;
    if (handoff.tab === "all" || handoff.tab === "photos") {
      record.tab = handoff.tab;
    }
    const cameraId = _nonEmptyStr(handoff.cameraId);
    if (cameraId) record.cameraId = cameraId;
    const tag = _nonEmptyStr(handoff.tag);
    if (tag) record.tag = tag;
    const entryKey = _nonEmptyStr(handoff.entryKey);
    if (entryKey) record.entryKey = entryKey;
    storage.setItem(JOURNAL_HANDOFF_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}

/** Consume a pending `journal-card` handoff matching `entryId` (strict when targeted). */
export function consumeJournalHandoff(entryId?: string | null): JournalHandoff | null {
  try {
    const storage = _sessionStorage();
    const raw = storage?.getItem?.(JOURNAL_HANDOFF_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!_isRecord(parsed) || _isExpired(parsed._ts)) {
      storage?.removeItem?.(JOURNAL_HANDOFF_STORAGE_KEY);
      return null;
    }
    const targetEntryId = _nonEmptyStr(parsed.entryId);
    const callerEntryId = _nonEmptyStr(entryId);
    if (targetEntryId && targetEntryId !== callerEntryId) {
      return null;
    }
    storage?.removeItem?.(JOURNAL_HANDOFF_STORAGE_KEY);

    const result: JournalHandoff = {};
    if (targetEntryId) result.entryId = targetEntryId;
    if (parsed.tab === "all" || parsed.tab === "photos") {
      result.tab = parsed.tab;
    }
    const cameraId = _nonEmptyStr(parsed.cameraId);
    if (cameraId) result.cameraId = cameraId;
    const tag = _nonEmptyStr(parsed.tag);
    if (tag) result.tag = tag;
    const entryKey = _nonEmptyStr(parsed.entryKey);
    if (entryKey) result.entryKey = entryKey;
    return result.tab || result.cameraId || result.tag || result.entryKey ? result : null;
  } catch {
    try {
      _sessionStorage()?.removeItem?.(JOURNAL_HANDOFF_STORAGE_KEY);
    } catch {
      // Ignore cleanup errors.
    }
    return null;
  }
}

/** Queue a one-shot deep-link handoff into `custom:kraut-control-settings-card`. */
export function requestSettingsHandoff(handoff: SettingsHandoff): void {
  try {
    const storage = _sessionStorage();
    if (!storage?.setItem) return;
    const record: Record<string, unknown> = { _ts: Date.now() };
    const scopeId = _nonEmptyStr(handoff.scopeId);
    if (scopeId) record.scopeId = scopeId;
    const groupKey = _nonEmptyStr(handoff.groupKey);
    if (groupKey) record.groupKey = groupKey;
    const rowKey = _nonEmptyStr(handoff.rowKey);
    if (rowKey) record.rowKey = rowKey;
    const query = _nonEmptyStr(handoff.query);
    if (query) record.query = query;
    if (handoff.openLimits === true) {
      record.openLimits = true;
    }
    storage.setItem(SETTINGS_HANDOFF_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}

/** Consume a pending `settings-card` handoff (valid within the 30 s TTL). */
export function consumeSettingsHandoff(): SettingsHandoff | null {
  try {
    const storage = _sessionStorage();
    const raw = storage?.getItem?.(SETTINGS_HANDOFF_STORAGE_KEY);
    if (!raw) return null;
    storage?.removeItem?.(SETTINGS_HANDOFF_STORAGE_KEY);
    const parsed: unknown = JSON.parse(raw);
    if (!_isRecord(parsed) || _isExpired(parsed._ts)) {
      return null;
    }
    const result: SettingsHandoff = {};
    const scopeId = _nonEmptyStr(parsed.scopeId);
    if (scopeId) result.scopeId = scopeId;
    const groupKey = _nonEmptyStr(parsed.groupKey);
    if (groupKey) result.groupKey = groupKey;
    const rowKey = _nonEmptyStr(parsed.rowKey);
    if (rowKey) result.rowKey = rowKey;
    const query = _nonEmptyStr(parsed.query);
    if (query) result.query = query;
    if (parsed.openLimits === true) {
      result.openLimits = true;
    }
    return result.scopeId || result.groupKey || result.rowKey || result.query || result.openLimits
      ? result
      : null;
  } catch {
    return null;
  }
}

/** Persist the active `settings-card` scope, category nav key, and expert toggle in session storage. */
export function saveSettingsViewState(state: SettingsViewState): void {
  try {
    const storage = _sessionStorage();
    if (!storage?.setItem) return;
    storage.setItem(
      SETTINGS_VIEW_STATE_STORAGE_KEY,
      JSON.stringify({
        scopeId: state.scopeId ?? null,
        navKey: state.navKey ?? null,
        showExpert: Boolean(state.showExpert),
      }),
    );
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}

/** Read persisted `settings-card` view state from session storage. */
export function readSettingsViewState(): SettingsViewState | null {
  try {
    const storage = _sessionStorage();
    const raw = storage?.getItem?.(SETTINGS_VIEW_STATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!_isRecord(parsed)) return null;
    const scopeId = parsed.scopeId === null ? null : (_nonEmptyStr(parsed.scopeId) ?? undefined);
    const navKey = parsed.navKey === null ? null : (_nonEmptyStr(parsed.navKey) ?? undefined);
    const showExpert = typeof parsed.showExpert === "boolean" ? parsed.showExpert : undefined;
    if (scopeId === undefined && navKey === undefined && showExpert === undefined) {
      return null;
    }
    return {
      ...(scopeId !== undefined ? { scopeId } : {}),
      ...(navKey !== undefined ? { navKey } : {}),
      ...(showExpert !== undefined ? { showExpert } : {}),
    };
  } catch {
    return null;
  }
}

/** Dispatch a cross-Shadow-DOM jump event asking the matching `run-card` to scroll into view. */
export function dispatchScrollToRun(entryId?: string | null): void {
  if (typeof window === "undefined") return;
  const cleanId = _nonEmptyStr(entryId);
  window.dispatchEvent(
    new CustomEvent<ScrollToRunDetail>(KC_SCROLL_TO_RUN_EVENT, {
      detail: cleanId ? { entryId: cleanId } : {},
    }),
  );
}

const _fullRunCardCounts = new Map<string, number>();

function _notifyRunCardRegistryChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(RUN_CARD_REGISTRY_EVENT));
}

/**
 * Register a mounted non-compact `kraut-control-run-card` instance for `entryId`.
 * Returns an idempotent unregister callback; reference-counted across multiple instances.
 */
export function registerFullRunCard(entryId: string | null | undefined): () => void {
  const key = _nonEmptyStr(entryId) ?? "";
  _fullRunCardCounts.set(key, (_fullRunCardCounts.get(key) ?? 0) + 1);
  _notifyRunCardRegistryChanged();

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    const next = (_fullRunCardCounts.get(key) ?? 0) - 1;
    if (next > 0) {
      _fullRunCardCounts.set(key, next);
    } else {
      _fullRunCardCounts.delete(key);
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
  if (cleanId) {
    return (_fullRunCardCounts.get(cleanId) ?? 0) > 0;
  }
  for (const count of _fullRunCardCounts.values()) {
    if (count > 0) return true;
  }
  return false;
}
