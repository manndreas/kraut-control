/**
 * Navigation, scope/category resolution, cross-view handoff hydration,
 * overflow-menu coordination, and row highlight/scroll orchestration for
 * `custom:kraut-control-settings-card`.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { EscapeKeyController } from "../../controllers/escape.ts";
import { cleanString } from "../../shared/guards.ts";
import {
  consumeSettingsHandoff,
  readLastActiveGrowbox,
  readSettingsViewState,
} from "../../shared/nav_handoff.ts";
import type {
  SettingsCatalogPayload,
  SettingsGroupPayload,
  SettingsGrowboxPayload,
  SettingsRowItem,
} from "../../types.ts";
import { escapeAttrValue, focusAfterUpdate, unrefTimer } from "../shared.ts";
import {
  extractSharedLungRooms,
  findSharedLungRoomForGroup,
  isHiddenByExpertMode,
  resolveDefaultGrowboxCategory,
  type SharedLungRoomScope,
} from "./helpers.ts";

export type ResolvedGrowboxNav =
  | { readonly navId: "limits"; readonly kind: "limits" }
  | { readonly navId: "changed"; readonly kind: "changed" }
  | { readonly navId: string; readonly kind: "group"; readonly group: SettingsGroupPayload };

export interface SettingsNavHost extends ReactiveControllerHost {
  readonly isConnected: boolean;
  readonly ownerDocument: Document | null;
  readonly renderRoot: HTMLElement | DocumentFragment;
  readonly shadowRoot: ShadowRoot | null;
}

export interface SettingsRowLocation {
  readonly scopeId: string;
  readonly groupKey: string | null;
  readonly row: SettingsRowItem;
}

export interface SettingsNavHydrationInput {
  readonly hydratedViewState: boolean;
  readonly selectedScope: string | null;
  readonly selectedNav: string | null;
  readonly showExpert: boolean;
  readonly query: string;
  readonly forcedLimitsNav: boolean;
}

export interface SettingsNavHydrationResult {
  readonly hydratedViewState: boolean;
  readonly selectedScope: string | null;
  readonly selectedNav: string | null;
  readonly showExpert: boolean;
  readonly query: string;
  readonly forcedLimitsNav: boolean;
  readonly resetConfirmAndPortability: boolean;
  readonly resetShift: boolean;
  readonly highlightRowKey: string | null;
  readonly shouldPersist: boolean;
}

/** Locate a catalog row by key, preferring `preferredScopeId` before scanning all scopes. */
export function findRowLocation(
  payload: SettingsCatalogPayload,
  sharedLungRooms: readonly SharedLungRoomScope[],
  rowKey: string,
  preferredScopeId: string | null,
): SettingsRowLocation | null {
  const checkGrowbox = (box: SettingsGrowboxPayload): SettingsRowLocation | null => {
    for (const grp of box.groups) {
      if (!grp.configured) continue;
      const hit = grp.rows.find((r) => r.key === rowKey);
      if (hit) {
        const sharedLr = findSharedLungRoomForGroup(grp, sharedLungRooms);
        return sharedLr
          ? { scopeId: sharedLr.scopeId, groupKey: null, row: hit }
          : { scopeId: box.entry_id, groupKey: grp.key, row: hit };
      }
    }
    return null;
  };

  if (preferredScopeId) {
    if (preferredScopeId === "global" && payload.global_group) {
      const hit = payload.global_group.rows.find((r) => r.key === rowKey);
      if (hit) return { scopeId: "global", groupKey: null, row: hit };
    }
    const prefBox = payload.growboxes.find((b) => b.entry_id === preferredScopeId);
    if (prefBox) {
      const hit = checkGrowbox(prefBox);
      if (hit) return hit;
    }
    const prefLr = sharedLungRooms.find((lr) => lr.scopeId === preferredScopeId);
    if (prefLr) {
      const hit = prefLr.group.rows.find((r) => r.key === rowKey);
      if (hit) return { scopeId: prefLr.scopeId, groupKey: null, row: hit };
    }
  }

  for (const box of payload.growboxes) {
    const hit = checkGrowbox(box);
    if (hit) return hit;
  }
  if (payload.global_group) {
    const hit = payload.global_group.rows.find((r) => r.key === rowKey);
    if (hit) return { scopeId: "global", groupKey: null, row: hit };
  }
  return null;
}

/**
 * Consume any pending cross-view settings handoff or hydrate initial scope/nav/expert
 * state from sessionStorage (or last active growbox).
 */
export function resolveHandoffOrRestore(
  payload: SettingsCatalogPayload,
  current: SettingsNavHydrationInput,
): SettingsNavHydrationResult {
  const noOp = (hydrated = current.hydratedViewState): SettingsNavHydrationResult => ({
    hydratedViewState: hydrated,
    selectedScope: current.selectedScope,
    selectedNav: current.selectedNav,
    showExpert: current.showExpert,
    query: current.query,
    forcedLimitsNav: current.forcedLimitsNav,
    resetConfirmAndPortability: false,
    resetShift: false,
    highlightRowKey: null,
    shouldPersist: false,
  });

  if (payload.scope !== "all") {
    return noOp(true);
  }

  const sharedLungRooms = extractSharedLungRooms(payload.growboxes);
  const validScopeIds = new Set<string>();
  for (const b of payload.growboxes) validScopeIds.add(b.entry_id);
  for (const lr of sharedLungRooms) validScopeIds.add(lr.scopeId);
  if (payload.global_group) validScopeIds.add("global");

  const saved = !current.hydratedViewState ? readSettingsViewState() : null;
  const handoff = consumeSettingsHandoff();
  if (handoff) {
    const firstHydration = !current.hydratedViewState;
    const prevScope = current.selectedScope;
    let nextScope = current.selectedScope;
    let nextNav = current.selectedNav;
    let nextShowExpert = current.showExpert;
    let forcedLimitsNav = false;

    if (firstHydration && typeof saved?.showExpert === "boolean") {
      nextShowExpert = saved.showExpert;
    }

    if (handoff.scopeId && validScopeIds.has(handoff.scopeId)) {
      nextScope = handoff.scopeId;
    }

    const handoffGroupKey = handoff.groupKey?.startsWith("group:")
      ? handoff.groupKey.slice(6)
      : handoff.groupKey;

    if (handoffGroupKey === "lung_room") {
      const targetBox =
        payload.growboxes.find((b) => b.entry_id === nextScope) ?? payload.growboxes[0];
      const lrGroup = targetBox?.groups.find((g) => g.key === "lung_room");
      const sharedLr = lrGroup ? findSharedLungRoomForGroup(lrGroup, sharedLungRooms) : null;
      if (sharedLr) {
        nextScope = sharedLr.scopeId;
        nextNav = null;
      } else if (targetBox && lrGroup?.configured) {
        nextScope = targetBox.entry_id;
        nextNav = "group:lung_room";
      } else if (sharedLungRooms.length > 0) {
        nextScope = sharedLungRooms[0].scopeId;
        nextNav = null;
      } else {
        nextNav = "group:lung_room";
      }
    } else if (handoff.openLimits) {
      nextNav = "limits";
      forcedLimitsNav = true;
    } else if (handoffGroupKey) {
      nextNav = `group:${handoffGroupKey}`;
    } else if (nextScope !== prevScope) {
      nextNav = null;
    }

    const nextQuery = handoff.openLimits ? "" : (handoff.query ?? "");
    let highlightRowKey: string | null = null;

    if (handoff.rowKey) {
      const loc = findRowLocation(payload, sharedLungRooms, handoff.rowKey, nextScope);
      if (loc) {
        nextScope = loc.scopeId;
        if (!handoff.openLimits) {
          nextNav = loc.groupKey ? `group:${loc.groupKey}` : null;
        }
        if (isHiddenByExpertMode(loc.row)) {
          nextShowExpert = true;
        }
        highlightRowKey = handoff.rowKey;
      }
    }

    return {
      hydratedViewState: true,
      selectedScope: nextScope,
      selectedNav: nextNav,
      showExpert: nextShowExpert,
      query: nextQuery,
      forcedLimitsNav,
      resetConfirmAndPortability: true,
      resetShift: true,
      highlightRowKey,
      shouldPersist: true,
    };
  }

  if (current.hydratedViewState) {
    return noOp(true);
  }

  if (saved) {
    const nextScope =
      saved.scopeId && validScopeIds.has(saved.scopeId) ? saved.scopeId : current.selectedScope;
    const nextNav = saved.navKey || current.selectedNav;
    const nextShowExpert =
      typeof saved.showExpert === "boolean" ? saved.showExpert : current.showExpert;
    return {
      hydratedViewState: true,
      selectedScope: nextScope,
      selectedNav: nextNav,
      showExpert: nextShowExpert,
      query: current.query,
      forcedLimitsNav: current.forcedLimitsNav,
      resetConfirmAndPortability: false,
      resetShift: nextScope !== current.selectedScope || nextNav !== current.selectedNav,
      highlightRowKey: null,
      shouldPersist: false,
    };
  }

  const lastActive = readLastActiveGrowbox();
  if (lastActive) {
    const byId = payload.growboxes.find((b) => b.entry_id === lastActive.entryId);
    const lastGrowboxName = cleanString(lastActive.growbox).toLowerCase();
    const byName =
      !byId && lastGrowboxName
        ? payload.growboxes.find((b) => b.name.trim().toLowerCase() === lastGrowboxName)
        : undefined;
    const match = byId ?? byName;
    if (match) {
      return {
        hydratedViewState: true,
        selectedScope: match.entry_id,
        selectedNav: current.selectedNav,
        showExpert: current.showExpert,
        query: current.query,
        forcedLimitsNav: current.forcedLimitsNav,
        resetConfirmAndPortability: false,
        resetShift: true,
        highlightRowKey: null,
        shouldPersist: false,
      };
    }
  }

  return noOp(true);
}

/** Resolve the effective scope ID for the current catalog payload and user selection. */
export function resolveActiveScopeId(
  data: SettingsCatalogPayload,
  sharedLungRooms: readonly SharedLungRoomScope[],
  selectedScope: string | null,
): string {
  if (data.scope === "global") return "global";
  if (data.scope !== "all") {
    return data.growboxes[0]?.entry_id ?? "global";
  }
  const validIds = new Set<string>();
  for (const b of data.growboxes) validIds.add(b.entry_id);
  for (const lr of sharedLungRooms) validIds.add(lr.scopeId);
  if (data.global_group) validIds.add("global");

  if (selectedScope && validIds.has(selectedScope)) {
    return selectedScope;
  }
  return data.growboxes[0]?.entry_id ?? (data.global_group ? "global" : "");
}

/** Resolve the active growbox navigation tab (`limits`, `changed`, or a configured group). */
export function resolveActiveGrowboxNav(
  box: SettingsGrowboxPayload,
  ownGroups: readonly SettingsGroupPayload[],
  sharedLungRooms: readonly SharedLungRoomScope[],
  selectedNav: string | null,
  hasActiveLimits: boolean,
  forcedLimitsNav: boolean,
): ResolvedGrowboxNav {
  if (selectedNav === "limits" && (hasActiveLimits || forcedLimitsNav)) {
    return { navId: "limits", kind: "limits" };
  }
  if (selectedNav === "changed") {
    return { navId: "changed", kind: "changed" };
  }
  if (selectedNav) {
    const selected = ownGroups.find((grp) => `group:${grp.key}` === selectedNav);
    if (selected) {
      return { navId: selectedNav, kind: "group", group: selected };
    }
  }
  const defaultNav = resolveDefaultGrowboxCategory(box, sharedLungRooms);
  const defaultGroup = ownGroups.find((grp) => `group:${grp.key}` === defaultNav);
  return defaultGroup
    ? { navId: defaultNav, kind: "group", group: defaultGroup }
    : { navId: "changed", kind: "changed" };
}

/** Manages transient row highlight state and post-render scroll/focus into view. */
export class SettingsHighlightScrollController implements ReactiveController {
  private readonly _host: SettingsNavHost;
  private _scrollSeq = 0;
  private _highlightTimer: ReturnType<typeof setTimeout> | null = null;

  highlightedRowKey: string | null = null;

  constructor(host: SettingsNavHost) {
    this._host = host;
    host.addController(this);
  }

  hostConnected(): void {
    // No setup required on connect.
  }

  hostDisconnected(): void {
    this.clear();
  }

  clear(): void {
    this._scrollSeq += 1;
    if (this._highlightTimer !== null) {
      clearTimeout(this._highlightTimer);
      this._highlightTimer = null;
    }
    if (this.highlightedRowKey !== null) {
      this.highlightedRowKey = null;
      this._host.requestUpdate();
    }
  }

  highlightAndScroll(rowKey: string, focusControl = false): void {
    this.clear();
    this.highlightedRowKey = rowKey;
    this._host.requestUpdate();
    const seq = ++this._scrollSeq;
    this._highlightTimer = setTimeout(() => {
      this._highlightTimer = null;
      this.highlightedRowKey = null;
      this._host.requestUpdate();
    }, 2_200);
    unrefTimer(this._highlightTimer);
    void this._host.updateComplete.then(
      () => {
        if (!this._host.isConnected || seq !== this._scrollSeq) return;
        const safeKey = escapeAttrValue(rowKey);
        const rowEl = this._host.renderRoot.querySelector<HTMLElement>(
          `[data-row-key="${safeKey}"]`,
        );
        if (!rowEl) return;
        const parentDetails = rowEl.closest<HTMLDetailsElement>("details");
        if (parentDetails) parentDetails.open = true;
        const reduced = Boolean(
          globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
        );
        rowEl.scrollIntoView?.({ block: "center", behavior: reduced ? "auto" : "smooth" });
        if (focusControl) {
          rowEl
            .querySelector<HTMLElement>(
              "input:not(:disabled), select:not(:disabled), button:not(:disabled), a[href]",
            )
            ?.focus();
        }
      },
      () => {
        // Ignore rejected Lit update cycles so post-render scroll/focus never leaks rejections.
      },
    );
  }
}

/** Manages the Settings Hub header overflow menu, outside-click dismissal, and Escape key. */
export class SettingsOverflowController implements ReactiveController {
  private readonly _host: SettingsNavHost;
  private readonly _escape: EscapeKeyController;
  private _outsideDoc: Document | null = null;

  open = false;

  constructor(host: SettingsNavHost) {
    this._host = host;
    this._escape = new EscapeKeyController(host);
    host.addController(this);
  }

  hostConnected(): void {
    // Listeners attach lazily when the menu opens.
  }

  hostDisconnected(): void {
    this.close(false);
  }

  private readonly _handleOutsideClick = (ev: Event): void => {
    if (!this.open) return;
    const anchor = this._host.renderRoot.querySelector(".sh-overflow-anchor");
    const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
    if (anchor && path.includes(anchor)) {
      return;
    }
    this.close(false);
  };

  private _detachOutsideClick(): void {
    const doc = this._outsideDoc;
    if (!doc) return;
    this._outsideDoc = null;
    doc.removeEventListener("click", this._handleOutsideClick);
  }

  private _syncListeners(open: boolean): void {
    if (!open || !this._host.isConnected) {
      this._detachOutsideClick();
      this._escape.stop();
      return;
    }
    const doc = this._host.ownerDocument ?? (typeof document !== "undefined" ? document : null);
    if (doc && this._outsideDoc !== doc) {
      this._detachOutsideClick();
      doc.addEventListener("click", this._handleOutsideClick);
      this._outsideDoc = doc;
    }
    this._escape.sync(true, (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.close(true);
    });
  }

  getTrigger = (): HTMLElement | null =>
    this._host.renderRoot.querySelector<HTMLElement>("[data-overflow-menu-toggle]");

  close = (restoreFocus = false): void => {
    const wasOpen = this.open;
    this.open = false;
    this._syncListeners(false);
    if (wasOpen) {
      this._host.requestUpdate();
      if (restoreFocus) {
        this.getTrigger()?.focus?.();
      }
    }
  };

  toggle = (focusFirstItem = false): void => {
    const next = !this.open;
    this.open = next;
    this._syncListeners(next);
    this._host.requestUpdate();
    if (next && focusFirstItem) {
      focusAfterUpdate(
        this._host,
        ".sh-overflow-menu .kc-menu-item:not(:disabled)",
        () => this.open,
      );
    }
  };
}
