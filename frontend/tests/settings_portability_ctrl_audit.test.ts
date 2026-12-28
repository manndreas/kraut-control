/**
 * Focused lifecycle, race-condition, file/JSON validation, prototype-safety,
 * and download/clipboard error-handling tests for `SettingsPortabilityController`.
 */

import type { ReactiveController } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  MAX_IMPORT_FILE_BYTES,
  type PortabilityHost,
  SettingsPortabilityController,
} from "../src/cards/settings/portability_controller.ts";
import { tCard } from "../src/cards/shared.ts";
import {
  SETTINGS_CARD_I18N,
  type SettingsCardI18nKey,
} from "../src/generated/i18n/settings_card.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type {
  HomeAssistant,
  SettingsExportPayload,
  SettingsImportResultPayload,
} from "../src/types.ts";
import { stubObjectUrls } from "./dom_helper.ts";
import { makeSettingsGrowbox } from "./fixtures/payloads.ts";

class MockPortabilityHost implements PortabilityHost {
  public readonly controllers: ReactiveController[] = [];
  public isConnected = true;
  public shadowRoot: ShadowRoot | null = null;
  public updates = 0;
  public onRequestUpdate?: () => void;

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    const idx = this.controllers.indexOf(controller);
    if (idx >= 0) this.controllers.splice(idx, 1);
  }

  requestUpdate(): void {
    this.updates += 1;
    this.onRequestUpdate?.();
  }

  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

class EventTargetPortabilityHost extends EventTarget implements PortabilityHost {
  public readonly controllers: ReactiveController[] = [];
  public isConnected = true;
  public shadowRoot: ShadowRoot | null = null;
  public updates = 0;

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    const idx = this.controllers.indexOf(controller);
    if (idx >= 0) this.controllers.splice(idx, 1);
  }

  requestUpdate(): void {
    this.updates += 1;
  }

  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

function makeDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeExportPayload(entryId = "entry_a", growbox = "Kraut Tent A"): SettingsExportPayload {
  return {
    schema_version: 1,
    exported_at_utc: "2026-06-15T12:00:00+00:00",
    growbox,
    entry_id: entryId,
    diff_count: 1,
    diff: { quiet_hours_start: "21:30" },
    all_settings: { quiet_hours_start: "21:30", fusion_strategy: "average" },
  };
}

function makeImportResult(
  overrides: Partial<SettingsImportResultPayload> = {},
): SettingsImportResultPayload {
  return {
    ok: true,
    dry_run: true,
    entry_id: "entry_a",
    applied_count: 0,
    skipped_keys: [],
    invalid_keys: {},
    changes: [
      {
        key: "quiet_hours_start",
        label: "Quiet-hours start",
        current_display: "22:00",
        next_display: "21:30",
        mid_run_risky: false,
        requires_reload: false,
      },
    ],
    requires_reload: false,
    has_mid_run_risky: false,
    ...overrides,
  };
}

function makeHarness(opts?: {
  host?: PortabilityHost;
  lang?: string;
  callWS?: (msg: Record<string, unknown>) => unknown | Promise<unknown>;
  hassNull?: boolean;
}) {
  const host = opts?.host ?? new MockPortabilityHost();
  let lang = opts?.lang ?? "en";
  const wsCalls: Record<string, unknown>[] = [];
  const errors: Array<string | null> = [];
  let afterImportCount = 0;
  let hass: HomeAssistant | null = opts?.hassNull
    ? null
    : {
        language: lang,
        callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
          wsCalls.push(msg);
          if (opts?.callWS) {
            return (await opts.callWS(msg)) as T;
          }
          if (msg.type === "kraut_control/export_settings") {
            return makeExportPayload(String(msg.entry_id || "entry_a")) as T;
          }
          return makeImportResult({ entry_id: String(msg.entry_id || "entry_a") }) as T;
        },
      };

  const ctrl = new SettingsPortabilityController(host, {
    getHass: () => hass,
    getLang: () => lang,
    t: (key: SettingsCardI18nKey, params?: Readonly<Record<string, string | number>>) =>
      tCard(SETTINGS_CARD_I18N, lang, key, params),
    onError: (msg) => {
      errors.push(msg);
    },
    onAfterImportApplied: () => {
      afterImportCount += 1;
    },
  });

  return {
    host,
    ctrl,
    wsCalls,
    errors,
    getAfterImportCount: () => afterImportCount,
    setLang: (next: string) => {
      lang = next;
    },
    setHass: (next: HomeAssistant | null) => {
      hass = next;
    },
  };
}

function makeFileEvent(
  file: Partial<File> | null,
  opts?: { withValueProp?: boolean },
): { event: Event; input: { files: ArrayLike<File> | null; value?: string } } {
  const input: { files: ArrayLike<File> | null; value?: string } = {
    files: file ? ([file as File] as ArrayLike<File>) : [],
  };
  if (opts?.withValueProp !== false) {
    input.value = "C:\\fakepath\\settings.json";
  }
  return {
    event: { target: input } as unknown as Event,
    input,
  };
}

afterEach(() => {
  dismissFallbackToast();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("SettingsPortabilityController — lifecycle, busy guards & catalog reconciliation", () => {
  it("clears busy flags on hostDisconnected and ignores late export/import settlements after reconnect", async () => {
    const expDeferred = makeDeferred<SettingsExportPayload>();
    const impDeferred = makeDeferred<SettingsImportResultPayload>();
    const h = makeHarness({
      callWS: (msg) => {
        if (msg.type === "kraut_control/export_settings") return expDeferred.promise;
        return impDeferred.promise;
      },
    });
    const host = h.host as MockPortabilityHost;
    const boxA = makeSettingsGrowbox({ entry_id: "entry_a", name: "Kraut Tent A" });

    // hostConnected and idle hostDisconnected do not trigger redundant updates
    h.ctrl.hostConnected();
    const updatesBeforeIdleDisconnect = host.updates;
    h.ctrl.hostDisconnected();
    expect(host.updates).toBe(updatesBeforeIdleDisconnect);

    // Start in-flight export and import requests
    const exportPromise = h.ctrl.toggleDrawer(boxA);
    expect(h.ctrl.exportBusy).toBe(true);
    h.ctrl.setImportText('{"quiet_hours_start":"21:00"}');
    const importPromise = h.ctrl.runImport("entry_a", true);
    expect(h.ctrl.importBusy).toBe(true);

    // Disconnect clears both busy flags eagerly and notifies host
    const updatesBeforeBusyDisconnect = host.updates;
    host.isConnected = false;
    h.ctrl.hostDisconnected();
    expect(h.ctrl.exportBusy).toBe(false);
    expect(h.ctrl.importBusy).toBe(false);
    expect(host.updates).toBe(updatesBeforeBusyDisconnect + 1);

    // Reconnect before stale promises settle: late resolutions/rejections must not mutate state
    host.isConnected = true;
    h.ctrl.hostConnected();
    expDeferred.resolve(makeExportPayload("entry_a"));
    impDeferred.reject(new Error("late failure"));
    await Promise.all([exportPromise, importPromise]);

    expect(h.ctrl.exportData).toBeNull();
    expect(h.ctrl.importPreview).toBeNull();
    expect(h.ctrl.exportBusy).toBe(false);
    expect(h.ctrl.importBusy).toBe(false);
    expect(h.errors).toEqual([null, null]);
  });

  it("clears importText on toggle-close, cancels stale switches, and only clears controller-owned host errors", async () => {
    const expA = makeDeferred<SettingsExportPayload>();
    const h = makeHarness({
      callWS: (msg) => {
        if (msg.type === "kraut_control/export_settings" && msg.entry_id === "entry_a") {
          return expA.promise;
        }
        if (msg.type === "kraut_control/export_settings" && msg.entry_id === "entry_b") {
          return Promise.reject({ code: "boom", message: "export failed" });
        }
        return makeImportResult();
      },
    });
    const boxA = makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent A" });
    const boxB = makeSettingsGrowbox({ entry_id: "entry_b", name: "Tent B" });

    // Open A (pending), populate import text, then switch to B (which fails and owns host error)
    const openA = h.ctrl.toggleDrawer(boxA);
    h.ctrl.setImportText('{"fusion_strategy":"average"}');
    await h.ctrl.toggleDrawer(boxB);
    expect(h.ctrl.openDrawerEntryId).toBe("entry_b");
    expect(h.ctrl.importText).toBe("");
    expect(h.errors.at(-1)).toContain("export failed");

    // Late rejection from A must be completely ignored
    expA.reject(new Error("stale A error"));
    await openA;
    expect(h.errors.at(-1)).toContain("export failed");

    // Closing B clears owned host error and clears importText
    h.ctrl.setImportText('{"a":1}');
    await h.ctrl.toggleDrawer(boxB);
    expect(h.ctrl.openDrawerEntryId).toBeNull();
    expect(h.ctrl.importText).toBe("");
    expect(h.errors.at(-1)).toBeNull();

    // Closing or resetting when controller does NOT own the host error never wipes unrelated card errors
    const errorCountBefore = h.errors.length;
    h.ctrl.reset();
    expect(h.errors).toHaveLength(errorCountBefore);
  });

  it("reconciles open drawers with catalog pushes and skips redundant/unloaded refreshes", async () => {
    const h = makeHarness();
    const boxA = makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent A" });
    const boxB = makeSettingsGrowbox({ entry_id: "entry_b", name: "Tent B" });

    // Closed drawer -> no-op
    h.ctrl.reconcileWithCatalog([boxA]);
    expect(h.wsCalls).toHaveLength(0);

    // Open drawer with null exportData -> does not spin-refresh
    h.ctrl.openDrawerEntryId = "entry_a";
    h.ctrl.reconcileWithCatalog([boxA]);
    expect(h.wsCalls).toHaveLength(0);

    // Busy export -> skips concurrent refresh
    h.ctrl.exportData = makeExportPayload("entry_a");
    h.ctrl.exportBusy = true;
    h.ctrl.reconcileWithCatalog([boxA]);
    expect(h.wsCalls).toHaveLength(0);

    // Idle with cached exportData -> triggers silent refresh with language
    h.ctrl.exportBusy = false;
    h.setLang("de");
    h.ctrl.reconcileWithCatalog([boxA]);
    await Promise.resolve();
    expect(h.wsCalls).toEqual([
      {
        type: "kraut_control/export_settings",
        entry_id: "entry_a",
        language: "de",
      },
    ]);

    // Orphaned drawer (boxA removed from catalog) -> resets drawer cleanly
    h.ctrl.reconcileWithCatalog([boxB]);
    expect(h.ctrl.openDrawerEntryId).toBeNull();
    expect(h.ctrl.exportData).toBeNull();
  });

  it("guards loadExportData against missing hass, disconnected host, wrong drawer, malformed payloads, and sync throws", async () => {
    let mode: "null_payload" | "array_payload" | "reject" | "valid" = "null_payload";
    const h = makeHarness({
      callWS: () => {
        if (mode === "null_payload") return null;
        if (mode === "array_payload") return ["not", "an", "object"];
        if (mode === "reject") return Promise.reject(new Error("ws down"));
        return makeExportPayload("entry_a");
      },
    });
    const host = h.host as MockPortabilityHost;

    // Guarded early returns: wrong drawer, disconnected host, missing hass
    await h.ctrl.loadExportData("entry_a");
    expect(h.wsCalls).toHaveLength(0);

    h.ctrl.openDrawerEntryId = "entry_a";
    host.isConnected = false;
    await h.ctrl.loadExportData("entry_a");
    expect(h.wsCalls).toHaveLength(0);

    host.isConnected = true;
    h.setHass(null);
    await h.ctrl.loadExportData("entry_a");
    expect(h.wsCalls).toHaveLength(0);

    // Restore hass and test malformed responses (non-silent surfaces error, silent suppresses)
    const h2 = makeHarness({
      callWS: () => {
        if (mode === "null_payload") return null;
        if (mode === "array_payload") return ["bad"];
        if (mode === "reject") return Promise.reject(new Error("ws down"));
        return makeExportPayload("entry_a");
      },
    });
    h2.ctrl.openDrawerEntryId = "entry_a";

    await h2.ctrl.loadExportData("entry_a");
    expect(h2.ctrl.exportData).toBeNull();
    expect(h2.ctrl.exportBusy).toBe(false);
    expect(h2.errors.at(-1)).toContain("Could not export settings:");

    mode = "array_payload";
    const errsBeforeSilent = h2.errors.length;
    await h2.ctrl.loadExportData("entry_a", { silent: true });
    expect(h2.errors).toHaveLength(errsBeforeSilent);
    expect(h2.ctrl.exportBusy).toBe(false);

    mode = "reject";
    await h2.ctrl.loadExportData("entry_a", { silent: true });
    expect(h2.errors).toHaveLength(errsBeforeSilent);
    expect(h2.ctrl.exportBusy).toBe(false);

    // Silent disconnect while in flight clears exportBusy without requesting host update
    const slowExp = makeDeferred<SettingsExportPayload>();
    const h3 = makeHarness({ callWS: () => slowExp.promise });
    const host3 = h3.host as MockPortabilityHost;
    h3.ctrl.openDrawerEntryId = "entry_a";
    const pending = h3.ctrl.loadExportData("entry_a");
    const updatesBeforeDisconnect = host3.updates;
    host3.isConnected = false;
    slowExp.resolve(makeExportPayload("entry_a"));
    await pending;
    expect(h3.ctrl.exportBusy).toBe(false);
    expect(h3.ctrl.exportData).toBeNull();
    expect(host3.updates).toBe(updatesBeforeDisconnect);

    // Synchronous throw during requestUpdate() inside try never leaks exportBusy
    host3.isConnected = true;
    let shouldThrow = true;
    host3.onRequestUpdate = () => {
      if (shouldThrow) {
        shouldThrow = false;
        throw new Error("sync render failure");
      }
    };
    await h3.ctrl.loadExportData("entry_a");
    expect(h3.ctrl.exportBusy).toBe(false);
    expect(h3.errors.at(-1)).toContain("sync render failure");
    host3.onRequestUpdate = undefined;
  });
});

describe("SettingsPortabilityController — export download & clipboard safety", () => {
  it("downloads UTF-8 JSON, dispatches toast on EventTarget host, and revokes ObjectURL immediately on click failure", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { created, revoked } = stubObjectUrls(() => "blob:portability-audit");
    const host = new EventTargetPortabilityHost();
    const toasts: string[] = [];
    host.addEventListener("hass-notification", (ev) => {
      toasts.push((ev as CustomEvent<{ message: string }>).detail.message);
    });
    const h = makeHarness({ host });
    const box = makeSettingsGrowbox({ entry_id: "entry_a", name: "Blüte Zelt" });

    // Early guards: missing exportData, exportBusy, disconnected host
    h.ctrl.downloadExportJson(box);
    expect(created).toHaveLength(0);

    h.ctrl.exportData = makeExportPayload("entry_a", "Blüte Zelt");
    h.ctrl.exportBusy = true;
    h.ctrl.downloadExportJson(box);
    expect(created).toHaveLength(0);

    h.ctrl.exportBusy = false;
    host.isConnected = false;
    h.ctrl.downloadExportJson(box);
    expect(created).toHaveLength(0);

    // Click failure revokes ObjectURL immediately (zero leak) and sets owned error
    host.isConnected = true;
    const origCreateEl = document.createElement.bind(document);
    let failClick = true;
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      const el = origCreateEl(tag);
      if (tag === "a" && failClick) {
        el.click = () => {
          throw new Error("download blocked");
        };
      }
      return el;
    }) as typeof document.createElement);

    h.ctrl.downloadExportJson(box);
    expect(created).toHaveLength(1);
    expect(revoked).toEqual(["blob:portability-audit"]);
    expect(h.errors.at(-1)).toContain("download blocked");
    expect(toasts).toEqual([]);

    // Successful retry clears owned error banner and emits toast on host
    failClick = false;
    h.ctrl.downloadExportJson(box);
    expect(h.errors.at(-1)).toBeNull();
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toContain("Blüte Zelt");
    vi.advanceTimersByTime(1000);
    expect(revoked).toHaveLength(2);

    // Circular exportData caught cleanly without throwing; detached click skips error/toast
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    h.ctrl.exportData = circular as unknown as SettingsExportPayload;
    h.ctrl.downloadExportJson(box);
    expect(h.errors.at(-1)).toContain("Could not export settings:");

    // Host detached mid-click suppresses post-click toast and error
    h.ctrl.exportData = makeExportPayload("entry_a", "Blüte Zelt");
    const errCountBefore = h.errors.length;
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      const el = origCreateEl(tag);
      if (tag === "a") {
        el.click = () => {
          host.isConnected = false;
        };
      }
      return el;
    }) as typeof document.createElement);
    h.ctrl.downloadExportJson(box);
    expect(toasts).toHaveLength(1);
    expect(h.errors).toHaveLength(errCountBefore);

    // Host detached mid-click when click throws suppresses error reporting
    host.isConnected = true;
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      const el = origCreateEl(tag);
      if (tag === "a") {
        el.click = () => {
          host.isConnected = false;
          throw new Error("detached click boom");
        };
      }
      return el;
    }) as typeof document.createElement);
    h.ctrl.downloadExportJson(box);
    expect(h.errors).toHaveLength(errCountBefore);
  });

  it("guards copyExportJson against stringify throws, stale races, disconnect, and clears owned error on retry", async () => {
    const clipDeferred1 = makeDeferred<void>();
    const clipDeferred2 = makeDeferred<void>();
    let clipCall = 0;

    const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const origExec = (document as unknown as Record<string, unknown>).execCommand;
    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: () => {
            clipCall += 1;
            if (clipCall === 1) return clipDeferred1.promise;
            if (clipCall === 2) return clipDeferred2.promise;
            return Promise.resolve();
          },
        },
      });
      (document as unknown as Record<string, unknown>).execCommand = () => false;

      const h = makeHarness();
      const host = h.host as MockPortabilityHost;

      // Early guards: null exportData, exportBusy, disconnected
      await h.ctrl.copyExportJson();
      expect(clipCall).toBe(0);

      h.ctrl.exportData = makeExportPayload("entry_a");
      h.ctrl.exportBusy = true;
      await h.ctrl.copyExportJson();
      expect(clipCall).toBe(0);

      h.ctrl.exportBusy = false;
      host.isConnected = false;
      await h.ctrl.copyExportJson();
      expect(clipCall).toBe(0);

      // Concurrent copy race: superseded first call's failure must be ignored when second succeeds
      host.isConnected = true;
      h.ctrl.openDrawerEntryId = "entry_a";
      const copy1 = h.ctrl.copyExportJson();
      const copy2 = h.ctrl.copyExportJson();
      clipDeferred2.resolve();
      await copy2;
      clipDeferred1.reject(new Error("late copy failure"));
      await copy1;
      expect(h.errors).toEqual([]);

      // Circular JSON.stringify failure reports copy_error cleanly, then retry clears owned error
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      h.ctrl.exportData = circular as unknown as SettingsExportPayload;
      await h.ctrl.copyExportJson();
      expect(h.errors).toEqual(["Could not copy settings JSON to clipboard."]);

      h.ctrl.exportData = makeExportPayload("entry_a");
      await h.ctrl.copyExportJson();
      expect(h.errors).toEqual(["Could not copy settings JSON to clipboard.", null]);

      // Drawer change before clipboard settles cancels late feedback
      const clip3 = makeDeferred<void>();
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: () => clip3.promise },
      });
      const pending3 = h.ctrl.copyExportJson();
      h.ctrl.openDrawerEntryId = "entry_b";
      clip3.reject(new Error("late copy after drawer switch"));
      await pending3;
      expect(h.errors).toHaveLength(2);
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, "clipboard", origClipboard);
      } else {
        delete (navigator as unknown as Record<string, unknown>).clipboard;
      }
      if (origExec !== undefined) {
        (document as unknown as Record<string, unknown>).execCommand = origExec;
      } else {
        delete (document as unknown as Record<string, unknown>).execCommand;
      }
    }
  });
});

describe("SettingsPortabilityController — import file & UTF-8 byte-limit validation", () => {
  it("handles invalid event targets, clears input.value eagerly, and validates size, MIME, and extension in EN & DE", async () => {
    const h = makeHarness();
    const host = h.host as MockPortabilityHost;

    // Non-input targets and empty file lists are clean no-ops
    await h.ctrl.handleImportFileChange({ target: null } as unknown as Event);
    await h.ctrl.handleImportFileChange({ target: {} } as unknown as Event);
    await h.ctrl.handleImportFileChange(makeFileEvent(null).event);

    // Input without `value` property works without throwing, and disconnected host returns after clearing value
    const disconnectedEv = makeFileEvent(
      { size: 10, name: "ok.json", type: "application/json", text: async () => "{}" },
      { withValueProp: true },
    );
    host.isConnected = false;
    await h.ctrl.handleImportFileChange(disconnectedEv.event);
    expect(disconnectedEv.input.value).toBe("");
    expect(h.ctrl.importText).toBe("");
    host.isConnected = true;

    const noValuePropEv = makeFileEvent(
      { size: 10, name: "settings", type: "", text: async () => '{"a":1}' },
      { withValueProp: false },
    );
    await h.ctrl.handleImportFileChange(noValuePropEv.event);
    expect(h.ctrl.importText).toBe('{"a":1}');

    // Reject non-finite size (NaN, Infinity) and size > MAX_IMPORT_FILE_BYTES
    for (const badSize of [Number.NaN, Number.POSITIVE_INFINITY, MAX_IMPORT_FILE_BYTES + 1]) {
      const ev = makeFileEvent({ size: badSize, name: "x.json", text: async () => "{}" });
      await h.ctrl.handleImportFileChange(ev.event);
      expect(ev.input.value).toBe("");
      expect(h.ctrl.importParseError).toContain("256 KB");
    }

    // Reject disallowed MIME types even with .json filename (EN & DE)
    const badMimeEv = makeFileEvent({
      size: 64,
      name: "evil.json",
      type: "image/png",
      text: async () => "{}",
    });
    await h.ctrl.handleImportFileChange(badMimeEv.event);
    expect(h.ctrl.importParseError).toContain("Unsupported file type");

    h.setLang("de");
    const badExtEv = makeFileEvent({
      size: 64,
      name: "C:\\fakepath\\backup.zip",
      type: "",
      text: async () => "{}",
    });
    await h.ctrl.handleImportFileChange(badExtEv.event);
    expect(h.ctrl.importParseError).toContain("Nicht unterstützter Dateityp");

    // Reject .json.bak even with text/plain MIME
    const badDoubleExtEv = makeFileEvent({
      size: 64,
      name: "settings.json.bak",
      type: "text/plain",
      text: async () => "{}",
    });
    await h.ctrl.handleImportFileChange(badDoubleExtEv.event);
    expect(h.ctrl.importParseError).toContain("Nicht unterstützter Dateityp");

    // Allow parameterized JSON MIME, text/json, dotfile .json, and dots in parent directory name
    h.setLang("en");
    for (const allowed of [
      { name: "dir.v1/settings", type: "application/json; charset=utf-8" },
      { name: ".json", type: "text/json" },
      { name: "SETTINGS.JSON", type: "text/plain" },
      { name: "   ", type: "" },
    ]) {
      const ev = makeFileEvent({
        size: 16,
        name: allowed.name,
        type: allowed.type,
        text: async () => '{"k":1}',
      });
      await h.ctrl.handleImportFileChange(ev.event);
      expect(h.ctrl.importParseError).toBeNull();
      expect(h.ctrl.importText).toBe('{"k":1}');
    }
  });

  it("enforces exact UTF-8 byte limits on decoded file text and handles file read failures and races", async () => {
    const h = makeHarness();
    const host = h.host as MockPortabilityHost;
    h.ctrl.openDrawerEntryId = "entry_a";

    // Spoofed small file.size whose decoded UTF-8 bytes exceed MAX_IMPORT_FILE_BYTES (middle-band multi-byte check):
    // 1-byte ASCII + 2-byte umlaut (ä) + 3-byte BMP (€) + 4-byte surrogate pair (😀)
    const multiByteOver = `${"a".repeat(100_000)}${"ä".repeat(50_000)}${"€".repeat(20_000)}${"😀".repeat(1_000)}`;
    expect(multiByteOver.length).toBeLessThan(MAX_IMPORT_FILE_BYTES);
    expect(multiByteOver.length * 3).toBeGreaterThan(MAX_IMPORT_FILE_BYTES);
    const spoofedOverEv = makeFileEvent({
      size: 10,
      name: "spoofed.json",
      type: "application/json",
      text: async () => multiByteOver,
    });
    await h.ctrl.handleImportFileChange(spoofedOverEv.event);
    expect(h.ctrl.importParseError).toContain("256 KB");
    expect(h.ctrl.importBusy).toBe(false);

    // Middle-band string whose exact UTF-8 byte length fits under MAX_IMPORT_FILE_BYTES passes
    const multiByteOk = `{"note":"${"a".repeat(90_000)}${"ä".repeat(10)}${"€".repeat(10)}${"😀".repeat(5)}"}`;
    expect(multiByteOk.length * 3).toBeGreaterThan(MAX_IMPORT_FILE_BYTES);
    const spoofedOkEv = makeFileEvent({
      size: 10,
      name: "ok.json",
      type: "application/json",
      text: async () => multiByteOk,
    });
    await h.ctrl.handleImportFileChange(spoofedOkEv.event);
    expect(h.ctrl.importParseError).toBeNull();
    expect(h.ctrl.importText).toBe(multiByteOk);
    expect(h.ctrl.importBusy).toBe(false);

    // Rejected file.text() sets localized error and clears importBusy
    const readFailEv = makeFileEvent({
      size: 32,
      name: "broken.json",
      text: async () => {
        throw new Error("disk read failed");
      },
    });
    await h.ctrl.handleImportFileChange(readFailEv.event);
    expect(h.ctrl.importParseError).toContain("disk read failed");
    expect(h.ctrl.importBusy).toBe(false);

    // Drawer switch mid-read cancels late resolve/reject without mutating new drawer
    const slowRead1 = makeDeferred<string>();
    const p1 = h.ctrl.handleImportFileChange(
      makeFileEvent({ size: 20, name: "a.json", text: () => slowRead1.promise }).event,
    );
    expect(h.ctrl.importBusy).toBe(true);
    h.ctrl.openDrawerEntryId = "entry_b";
    slowRead1.resolve('{"stale":true}');
    await p1;
    expect(h.ctrl.importBusy).toBe(false);
    expect(h.ctrl.importText).not.toBe('{"stale":true}');

    const slowRead2 = makeDeferred<string>();
    const p2 = h.ctrl.handleImportFileChange(
      makeFileEvent({ size: 20, name: "b.json", text: () => slowRead2.promise }).event,
    );
    host.isConnected = false;
    slowRead2.reject(new Error("silent disconnect read failure"));
    await p2;
    expect(h.ctrl.importBusy).toBe(false);
  });
});

describe("SettingsPortabilityController — prototype-pollution safety, depth caps, import execution & confirm bar", () => {
  it("strips __proto__, constructor, and prototype recursively and rejects excessive nesting depth & oversized pastes", async () => {
    const h = makeHarness();
    h.ctrl.openDrawerEntryId = "entry_a";

    // Oversized pasted text is rejected before JSON.parse or callWS
    h.ctrl.setImportText(`{"x":"${"a".repeat(MAX_IMPORT_FILE_BYTES)}"}`);
    await h.ctrl.runImport("entry_a", true);
    expect(h.ctrl.importParseError).toContain("256 KB");
    expect(h.wsCalls).toHaveLength(0);

    // Prototype pollution payload across top-level, nested all_settings/diff, and arrays
    const maliciousJson =
      '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"prototype":1,"all_settings":{"__proto__":{"admin":true},"constructor":"bad","quiet_hours_start":"21:30","nested_arr":[{"__proto__":{"x":1},"ok":true},42,null]}}';
    h.ctrl.setImportText(maliciousJson);
    await h.ctrl.runImport("entry_a", true);

    expect(h.ctrl.importParseError).toBeNull();
    expect(h.wsCalls).toHaveLength(1);
    const sentSettings = h.wsCalls[0].settings as Record<string, unknown>;
    expect(Object.hasOwn(sentSettings, "__proto__")).toBe(false);
    expect(Object.hasOwn(sentSettings, "constructor")).toBe(false);
    expect(Object.hasOwn(sentSettings, "prototype")).toBe(false);
    const allSettings = sentSettings.all_settings as Record<string, unknown>;
    expect(Object.hasOwn(allSettings, "__proto__")).toBe(false);
    expect(Object.hasOwn(allSettings, "constructor")).toBe(false);
    expect(allSettings.quiet_hours_start).toBe("21:30");
    const arr = allSettings.nested_arr as unknown[];
    expect(Object.hasOwn(arr[0] as object, "__proto__")).toBe(false);
    expect(arr).toEqual([{ ok: true }, 42, null]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // Deeply nested objects and arrays are rejected in EN & DE without hitting WS
    const deepObj = `${'{"a":'.repeat(17)}1${"}".repeat(17)}`;
    h.ctrl.setImportText(deepObj);
    await h.ctrl.runImport("entry_a", true);
    expect(h.ctrl.importParseError).toContain("JSON nesting depth exceeded.");
    expect(h.wsCalls).toHaveLength(1);

    h.setLang("de");
    const deepArr = `{"a":${"[".repeat(17)}1${"]".repeat(17)}}`;
    h.ctrl.setImportText(deepArr);
    await h.ctrl.runImport("entry_a", true);
    expect(h.ctrl.importParseError).toContain("JSON-Verschachtelungstiefe überschritten.");
    expect(h.wsCalls).toHaveLength(1);
  });

  it("prevents duplicate concurrent runImport calls, avoids textarea-edit busy deadlock, and handles reload/no-op/malformed/error responses", async () => {
    const impDeferred = makeDeferred<SettingsImportResultPayload>();
    let wsMode: "deferred" | "reload_ok" | "noop_ok" | "malformed" | "reject" = "deferred";
    const h = makeHarness({
      callWS: (msg) => {
        if (msg.type === "kraut_control/export_settings") {
          return makeExportPayload("entry_a");
        }
        if (wsMode === "deferred") return impDeferred.promise;
        if (wsMode === "reload_ok") {
          return makeImportResult({
            ok: true,
            dry_run: false,
            applied_count: 2,
            requires_reload: true,
          });
        }
        if (wsMode === "noop_ok") {
          return makeImportResult({
            ok: true,
            dry_run: false,
            applied_count: 0,
            changes: [],
          });
        }
        if (wsMode === "malformed") return null;
        return Promise.reject(new Error("import ws rejected"));
      },
    });
    const host = h.host as MockPortabilityHost;

    // Early guards: wrong drawer, disconnected, missing hass
    await h.ctrl.runImport("entry_a", true);
    expect(h.wsCalls).toHaveLength(0);

    h.ctrl.openDrawerEntryId = "entry_a";
    h.ctrl.setImportText('{"quiet_hours_start":"21:00"}');
    host.isConnected = false;
    await h.ctrl.runImport("entry_a", true);
    expect(h.wsCalls).toHaveLength(0);

    host.isConnected = true;
    // Start in-flight preview; second concurrent runImport is blocked while importBusy
    const p1 = h.ctrl.runImport("entry_a", true);
    expect(h.ctrl.importBusy).toBe(true);
    await h.ctrl.runImport("entry_a", false);
    expect(h.wsCalls).toHaveLength(1);

    // User edits textarea mid-flight: clears importBusy immediately (no deadlock!) and cancels stale p1
    h.ctrl.setImportText('{"quiet_hours_start":"21:15"}');
    expect(h.ctrl.importBusy).toBe(false);
    impDeferred.resolve(makeImportResult());
    await p1;
    expect(h.ctrl.importPreview).toBeNull();
    expect(h.ctrl.importBusy).toBe(false);

    // Concurrent no-op apply (ok: true, applied_count: 0) keeps preview and does not wipe textarea or trigger onAfterImportApplied
    wsMode = "noop_ok";
    await h.ctrl.runImport("entry_a", false);
    expect(h.ctrl.importPreview?.applied_count).toBe(0);
    expect(h.ctrl.importText).toBe('{"quiet_hours_start":"21:15"}');
    expect(h.getAfterImportCount()).toBe(0);

    // Reload-requiring successful apply (applied_count > 0) clears state, triggers silent export refresh & onAfterImportApplied
    wsMode = "reload_ok";
    const toasts: string[] = [];
    const onToast = (ev: Event) => {
      toasts.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    window.addEventListener("hass-notification", onToast);
    try {
      await h.ctrl.runImport("entry_a", false);
    } finally {
      window.removeEventListener("hass-notification", onToast);
    }
    expect(toasts.at(-1)).toContain("reloading");
    expect(h.ctrl.importText).toBe("");
    expect(h.ctrl.importPreview).toBeNull();
    expect(h.ctrl.importBusy).toBe(false);
    expect(h.getAfterImportCount()).toBe(1);
    expect(h.wsCalls.some((c) => c.type === "kraut_control/export_settings")).toBe(true);

    // Malformed non-object WS response surfaces import_error
    wsMode = "malformed";
    h.ctrl.setImportText('{"quiet_hours_start":"21:00"}');
    await h.ctrl.runImport("entry_a", true);
    expect(h.errors.at(-1)).toContain("Could not import settings:");
    expect(h.ctrl.importBusy).toBe(false);

    // WS rejection surfaces import_error
    wsMode = "reject";
    await h.ctrl.runImport("entry_a", true);
    expect(h.errors.at(-1)).toContain("import ws rejected");
    expect(h.ctrl.importBusy).toBe(false);

    // Stale silent-disconnect during import clears importBusy without requesting host update
    const slowImp = makeDeferred<SettingsImportResultPayload>();
    const h2 = makeHarness({ callWS: () => slowImp.promise });
    const host2 = h2.host as MockPortabilityHost;
    h2.ctrl.openDrawerEntryId = "entry_a";
    h2.ctrl.setImportText('{"quiet_hours_start":"21:00"}');
    const pendingImp = h2.ctrl.runImport("entry_a", true);
    const updatesBeforeDisconnect = host2.updates;
    host2.isConnected = false;
    slowImp.resolve(makeImportResult());
    await pendingImp;
    expect(h2.ctrl.importBusy).toBe(false);
    expect(h2.ctrl.importPreview).toBeNull();
    expect(host2.updates).toBe(updatesBeforeDisconnect);

    // Synchronous throw during requestUpdate() never leaks importBusy
    host2.isConnected = true;
    let shouldThrow = true;
    host2.onRequestUpdate = () => {
      if (shouldThrow) {
        shouldThrow = false;
        throw new Error("sync import render failure");
      }
    };
    await h2.ctrl.runImport("entry_a", true);
    expect(h2.ctrl.importBusy).toBe(false);
    expect(h2.errors.at(-1)).toContain("sync import render failure");
    host2.onRequestUpdate = undefined;
  });

  it("guards requestImportApply, cancelImportConfirm, and handleKeydown against invalid previews, busy state, and modifier Escape chords", () => {
    const h = makeHarness();
    const host = h.host as MockPortabilityHost;
    const riskyPreview = makeImportResult({ has_mid_run_risky: true });
    const reloadPreview = makeImportResult({ requires_reload: true });
    const safePreview = makeImportResult();

    // Guarded early returns on requestImportApply
    h.ctrl.requestImportApply("entry_a", riskyPreview);
    expect(h.ctrl.importConfirmPending).toBe(false);

    h.ctrl.openDrawerEntryId = "entry_a";
    host.isConnected = false;
    h.ctrl.requestImportApply("entry_a", riskyPreview);
    expect(h.ctrl.importConfirmPending).toBe(false);
    host.isConnected = true;

    h.ctrl.requestImportApply(
      "entry_a",
      makeImportResult({ entry_id: "entry_b", has_mid_run_risky: true }),
    );
    expect(h.ctrl.importConfirmPending).toBe(false);

    h.ctrl.requestImportApply("entry_a", makeImportResult({ ok: false, has_mid_run_risky: true }));
    expect(h.ctrl.importConfirmPending).toBe(false);

    h.ctrl.requestImportApply(
      "entry_a",
      makeImportResult({ changes: [], has_mid_run_risky: true }),
    );
    expect(h.ctrl.importConfirmPending).toBe(false);

    h.ctrl.importBusy = true;
    h.ctrl.requestImportApply("entry_a", riskyPreview);
    expect(h.ctrl.importConfirmPending).toBe(false);
    h.ctrl.importBusy = false;

    // Opening risky confirm is idempotent (repeated call does NOT toggle it closed)
    h.ctrl.requestImportApply("entry_a", riskyPreview);
    expect(h.ctrl.importConfirmPending).toBe(true);
    h.ctrl.requestImportApply("entry_a", reloadPreview);
    expect(h.ctrl.importConfirmPending).toBe(true);

    // While importBusy, cancelImportConfirm and handleKeydown refuse dismissal
    h.ctrl.importBusy = true;
    h.ctrl.cancelImportConfirm(false);
    expect(h.ctrl.importConfirmPending).toBe(true);
    expect(
      h.ctrl.handleKeydown(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })),
    ).toBe(false);
    expect(h.ctrl.importConfirmPending).toBe(true);
    h.ctrl.importBusy = false;

    // Modifier chords, IME composing, non-Escape, and pre-prevented Escape return false and keep bar open
    for (const init of [
      { key: "Enter" },
      { key: "Escape", ctrlKey: true },
      { key: "Escape", altKey: true },
      { key: "Escape", metaKey: true },
      { key: "Escape", isComposing: true },
    ]) {
      const ev = new KeyboardEvent("keydown", { ...init, cancelable: true });
      expect(h.ctrl.handleKeydown(ev)).toBe(false);
      expect(ev.defaultPrevented).toBe(false);
      expect(h.ctrl.importConfirmPending).toBe(true);
    }

    const prevented = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    prevented.preventDefault();
    expect(h.ctrl.handleKeydown(prevented)).toBe(false);
    expect(h.ctrl.importConfirmPending).toBe(true);

    // Unmodified Escape dismisses confirmation and returns true
    const esc = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    expect(h.ctrl.handleKeydown(esc)).toBe(true);
    expect(esc.defaultPrevented).toBe(true);
    expect(h.ctrl.importConfirmPending).toBe(false);

    // Closed handleKeydown returns false; cancelImportConfirm closes when open & idle
    expect(
      h.ctrl.handleKeydown(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })),
    ).toBe(false);

    h.ctrl.requestImportApply("entry_a", reloadPreview);
    expect(h.ctrl.importConfirmPending).toBe(true);
    h.ctrl.cancelImportConfirm();
    expect(h.ctrl.importConfirmPending).toBe(false);

    // Safe preview applies directly without opening confirmation
    h.ctrl.setImportText('{"quiet_hours_start":"21:30"}');
    h.ctrl.requestImportApply("entry_a", safePreview);
    expect(h.ctrl.importConfirmPending).toBe(false);
    expect(h.wsCalls).toHaveLength(1);
    expect(h.wsCalls[0]).toMatchObject({
      type: "kraut_control/import_settings",
      entry_id: "entry_a",
      dry_run: false,
    });
  });
});
