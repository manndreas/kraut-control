/**
 * Unit and concurrency tests for `JournalExportController` and `normalizeExportZipUrl`.
 */

import type { ReactiveController } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  type ExportScope,
  JournalExportController,
  type JournalExportFormat,
  type JournalExportHost,
  type JournalExportOptions,
  normalizeExportZipUrl,
} from "../src/cards/journal/export_controller.ts";
import type { ExportScope as FormatterExportScope } from "../src/cards/journal/formatters.ts";
import { JOURNAL_CARD_I18N, type JournalCardLabels } from "../src/generated/i18n/journal_card.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type { HomeAssistant, JournalPayload, JournalRunSummary } from "../src/types.ts";
import { stubObjectUrls } from "./dom_helper.ts";
import { makeJournalPayload, makeJournalRunSummary } from "./fixtures/payloads.ts";

class MockExportHost extends EventTarget implements JournalExportHost {
  public readonly controllers: ReactiveController[] = [];
  public isConnected = true;
  public shadowRoot: ShadowRoot | null = null;
  public updates = 0;
  public onRequestUpdate?: () => void;
  private _deferredMode = false;
  private _pendingUpdates: Array<{
    resolve: (value: boolean) => void;
    reject: (reason?: unknown) => void;
  }> = [];

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    const idx = this.controllers.indexOf(controller);
    if (idx >= 0) {
      this.controllers.splice(idx, 1);
    }
  }

  requestUpdate(): void {
    this.updates += 1;
    this.onRequestUpdate?.();
  }

  setDeferred(enabled: boolean): void {
    this._deferredMode = enabled;
  }

  flushUpdates(value = true): void {
    const batch = this._pendingUpdates.splice(0);
    for (const item of batch) {
      item.resolve(value);
    }
  }

  get updateComplete(): Promise<boolean> {
    if (!this._deferredMode) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve, reject) => {
      this._pendingUpdates.push({ resolve, reject });
    });
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function attachToggleButton(host: MockExportHost): {
  container: HTMLDivElement;
  toggleBtn: HTMLButtonElement;
  focusSpy: ReturnType<typeof vi.fn>;
} {
  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "open" });
  const toggleBtn = document.createElement("button");
  toggleBtn.setAttribute("data-toggle-export", "true");
  const focusSpy = vi.fn();
  toggleBtn.focus = focusSpy;
  shadow.appendChild(toggleBtn);
  document.body.appendChild(container);
  host.shadowRoot = shadow;
  return { container, toggleBtn, focusSpy };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve();
  }
}

function makeZipResponse(opts?: {
  contentDisposition?: string | null;
  status?: number;
  bodyText?: string;
}): Response {
  const status = opts?.status ?? 200;
  if (status >= 400) {
    return {
      ok: false,
      status,
      headers: { get: () => "text/plain" },
      text: async () => opts?.bodyText ?? "ZIP error",
    } as unknown as Response;
  }
  return {
    ok: true,
    status,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "content-disposition" ? (opts?.contentDisposition ?? null) : null,
    },
    blob: async () => new Blob([new Uint8Array([0x50, 0x4b, 0x05, 0x06])]),
  } as unknown as Response;
}

function setupController(overrides?: {
  hass?: HomeAssistant | null;
  payload?: JournalPayload | null;
  fallbackEntity?: string | undefined;
  lang?: string;
  labels?: JournalCardLabels;
  options?: Partial<JournalExportOptions>;
}) {
  const host = new MockExportHost();
  const feedbackCalls: Array<{ text: string; kind: "" | "is-ok" | "is-warn" | "is-error" }> = [];
  let currentHass: HomeAssistant | null =
    overrides && "hass" in overrides
      ? (overrides.hass ?? null)
      : {
          language: "en",
          async callWS<T = unknown>() {
            return { response: { content: "# Report" } } as T;
          },
          fetchWithAuth: async () => makeZipResponse(),
        };
  let currentPayload: JournalPayload | null =
    overrides && "payload" in overrides ? (overrides.payload ?? null) : makeJournalPayload();
  const labels = overrides?.labels ?? JOURNAL_CARD_I18N.en;

  const opts: JournalExportOptions = {
    getHass: () => currentHass,
    getPayload: () => currentPayload,
    getFallbackEntity: () => overrides?.fallbackEntity,
    getLang: overrides?.lang !== undefined ? () => overrides.lang! : undefined,
    getLabels: () => labels,
    setFeedback: (text, kind) => {
      feedbackCalls.push({ text, kind });
    },
    ...overrides?.options,
  };

  const ctrl = new JournalExportController(host, opts);
  return {
    host,
    ctrl,
    feedbackCalls,
    setHass: (next: HomeAssistant | null) => {
      currentHass = next;
    },
    setPayload: (next: JournalPayload | null) => {
      currentPayload = next;
    },
  };
}

describe("ExportScope re-export and normalizeExportZipUrl", () => {
  it("re-exports ExportScope compatible with formatters.ts", () => {
    const scopeFromCtrl: ExportScope = "all";
    const scopeFromFmt: FormatterExportScope = scopeFromCtrl;
    expect(scopeFromFmt).toBe("all");
  });

  it("accepts valid canonical same-origin export_zip URLs and trims outer spaces", () => {
    expect(normalizeExportZipUrl("/api/kraut_control/export_zip/entry-1/current")).toBe(
      "/api/kraut_control/export_zip/entry-1/current",
    );
    expect(normalizeExportZipUrl("  /api/kraut_control/export_zip/entry-1/run-002  ")).toBe(
      "/api/kraut_control/export_zip/entry-1/run-002",
    );
    expect(normalizeExportZipUrl("/api/kraut_control/export_zip/entry-1/all?resolution=day")).toBe(
      "/api/kraut_control/export_zip/entry-1/all?resolution=day",
    );
    expect(normalizeExportZipUrl("/api/kraut_control/export_zip/entry%201/run-001")).toBe(
      "/api/kraut_control/export_zip/entry%201/run-001",
    );
  });

  it("rejects non-strings, cross-origin, wrong-route, traversal, fragment, and control-char URLs", () => {
    const invalidInputs: unknown[] = [
      null,
      undefined,
      123,
      {},
      "",
      "   ",
      "https://evil.example/api/kraut_control/export_zip/e/all",
      "//evil.example/api/kraut_control/export_zip/e/all",
      "/\\evil.example/api/kraut_control/export_zip/e/all",
      "javascript:alert(1)",
      "data:application/zip,abc",
      "/api/config",
      "/api/kraut_control/snapshots/entry-1/day001.jpg",
      "/api/kraut_control/export_zip/",
      "/api/kraut_control/export_zip/entry-1",
      "/api/kraut_control/export_zip/entry-1/",
      "/api/kraut_control/export_zip//all",
      "/api/kraut_control/export_zip/entry-1/all/extra",
      "/api/kraut_control/export_zip/entry-1/.",
      "/api/kraut_control/export_zip/entry-1/..",
      "/api/kraut_control/export_zip/entry-1/run..1",
      "/api/kraut_control/export_zip/entry-1/%2e",
      "/api/kraut_control/export_zip/entry-1/%2e%2e",
      "/api/kraut_control/export_zip/entry-1/a%2fb",
      "/api/kraut_control/export_zip/entry-1/a%5cb",
      "/api/kraut_control/export_zip/%20/all",
      "/api/kraut_control/export_zip/entry-1/%GG",
      "/api/kraut_control/export_zip/entry-1/all#frag",
      "/api/kraut_control/export_zip/entry-1/a b",
      '/api/kraut_control/export_zip/entry-1/a"b',
      "/api/kraut_control/export_zip/entry-1/all\\x",
      "\n/api/kraut_control/export_zip/entry-1/all",
      "/api/kraut_control/export_zip/entry-1/all\r\nX-Test: 1",
      "/api/kraut_control/export_zip/entry-1/all%00",
      "/api/kraut_control/export_zip/entry-1/all%0a",
      "/api/kraut_control/export_zip/entry-1/all%c2%85",
    ];

    for (const candidate of invalidInputs) {
      expect(normalizeExportZipUrl(candidate), `expected reject for ${String(candidate)}`).toBe(
        null,
      );
    }
  });
});

describe("JournalExportController UI state, focus, and lifecycle", () => {
  it("registers with host, manages toggle/close/onOpen errors, and cancels stale focus restoration", async () => {
    const onOpen = vi.fn();
    const { host, ctrl } = setupController({ options: { onOpen } });
    const { focusSpy } = attachToggleButton(host);

    expect(host.controllers).toContain(ctrl);
    expect(ctrl.open).toBe(false);
    expect(ctrl.scope).toBe("run");
    expect(ctrl.includeHourly).toBe(true);
    expect(ctrl.downloading).toBe(false);
    expect(ctrl.downloadingFormat).toBe(null);

    // Closing while already closed is a no-op.
    ctrl.close(true);
    expect(host.updates).toBe(0);
    expect(focusSpy).not.toHaveBeenCalled();

    // Opening invokes onOpen and requests update; toggling closed skips onOpen.
    ctrl.toggle();
    expect(ctrl.open).toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(host.updates).toBe(1);

    ctrl.toggle();
    expect(ctrl.open).toBe(false);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(host.updates).toBe(2);

    // close(false) closes without scheduling focus.
    ctrl.toggle();
    ctrl.close(false);
    await flushMicrotasks();
    expect(ctrl.open).toBe(false);
    expect(focusSpy).not.toHaveBeenCalled();

    // close(true) restores focus once updateComplete resolves.
    host.setDeferred(true);
    ctrl.toggle();
    ctrl.close(true);
    expect(focusSpy).not.toHaveBeenCalled();
    host.flushUpdates();
    await flushMicrotasks();
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // Re-opening before updateComplete cancels the stale focus callback.
    ctrl.toggle();
    ctrl.close(true);
    ctrl.toggle();
    host.flushUpdates();
    await flushMicrotasks();
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // reset() before updateComplete cancels the stale focus callback.
    ctrl.close(true);
    ctrl.reset();
    host.flushUpdates();
    await flushMicrotasks();
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // hostDisconnected() before updateComplete cancels stale focus even after reconnect.
    ctrl.toggle();
    ctrl.close(true);
    ctrl.hostDisconnected();
    ctrl.hostConnected();
    host.flushUpdates();
    await flushMicrotasks();
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // If onOpen throws synchronously, requestUpdate still runs in finally.
    const updatesBefore = host.updates;
    onOpen.mockImplementationOnce(() => {
      throw new Error("panel sync failed");
    });
    expect(() => ctrl.toggle()).toThrow("panel sync failed");
    expect(ctrl.open).toBe(true);
    expect(host.updates).toBe(updatesBefore + 1);
  });

  it("validates scope/hourly mutations, skips no-ops, and ignores changes while downloading", async () => {
    stubObjectUrls("blob:scope-");
    const pending = createDeferred<{ response: { content: string } }>();
    const { host, ctrl } = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => (await pending.promise) as T,
      },
    });

    // No-op updates do not requestUpdate.
    ctrl.setScope("run");
    ctrl.setIncludeHourly(true);
    expect(host.updates).toBe(0);

    // Invalid runtime scope values are ignored.
    ctrl.setScope("invalid" as unknown as ExportScope);
    expect(ctrl.scope).toBe("run");
    expect(host.updates).toBe(0);

    // Valid toggles update state once.
    ctrl.setScope("all");
    expect(ctrl.scope).toBe("all");
    expect(host.updates).toBe(1);

    ctrl.setIncludeHourly(false);
    expect(ctrl.includeHourly).toBe(false);
    expect(host.updates).toBe(2);

    // Start download -> scope and includeHourly become locked while busy.
    const dlPromise = ctrl.download("markdown");
    expect(ctrl.downloading).toBe(true);
    const updatesDuring = host.updates;
    ctrl.setScope("run");
    ctrl.setIncludeHourly(true);
    expect(ctrl.scope).toBe("all");
    expect(ctrl.includeHourly).toBe(false);
    expect(host.updates).toBe(updatesDuring);

    pending.resolve({ response: { content: "# Done" } });
    await dlPromise;
    expect(ctrl.downloading).toBe(false);

    // Unlocked again after completion.
    ctrl.setScope("run");
    expect(ctrl.scope).toBe("run");
  });

  it("triggers reconnect update on hostConnected only when disconnected mid-download", async () => {
    stubObjectUrls("blob:life-");
    const pending = createDeferred<{ response: { content: string } }>();
    const { host, ctrl } = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => (await pending.promise) as T,
      },
    });

    // Disconnect/reconnect while idle triggers no spurious update.
    ctrl.hostDisconnected();
    ctrl.hostConnected();
    expect(host.updates).toBe(0);

    // Disconnect while downloading clears busy flags and marks reconnect update.
    const dlPromise = ctrl.download("json");
    expect(ctrl.downloading).toBe(true);
    expect(ctrl.downloadingFormat).toBe("json");
    const updatesBeforeDisconnect = host.updates;

    host.isConnected = false;
    ctrl.hostDisconnected();
    expect(ctrl.downloading).toBe(false);
    expect(ctrl.downloadingFormat).toBe(null);
    expect(host.updates).toBe(updatesBeforeDisconnect);

    // Reconnecting refreshes the host so buttons re-enable visually.
    host.isConnected = true;
    ctrl.hostConnected();
    expect(host.updates).toBe(updatesBeforeDisconnect + 1);

    // Second hostConnected does not re-trigger update.
    ctrl.hostConnected();
    expect(host.updates).toBe(updatesBeforeDisconnect + 1);

    // Settling the detached download does not toast or mutate state.
    const toasts: string[] = [];
    host.addEventListener("hass-notification", (ev) => {
      toasts.push(String((ev as CustomEvent<{ message?: string }>).detail?.message ?? ""));
    });
    pending.resolve({ response: { content: "{}" } });
    await dlPromise;
    expect(toasts).toEqual([]);
  });
});

describe("JournalExportController downloads, payload guards, and toast hygiene", () => {
  it("resolves fallback entity, archived run selector fallback, single-run coercion, and literal $ filenames", async () => {
    stubObjectUrls("blob:dl-");
    const wsCalls: Record<string, unknown>[] = [];
    const fetchedUrls: string[] = [];
    const archivedRun = makeJournalRunSummary({
      run_id: "  ",
      selector: "run-001",
      status: "completed",
      run_name: null,
      display_name: "Winter Run",
      export_zip_url: " /api/kraut_control/export_zip/entry-1/run-001 ",
    });
    const payload = makeJournalPayload({
      growbox: "   ",
      status_entity_id: "   ",
      // Non-array runs must not trigger "all" scope even though string length > 1.
      runs: "malformed" as unknown as JournalRunSummary[],
      selected_run: archivedRun,
    });

    const { host, ctrl, feedbackCalls } = setupController({
      fallbackEntity: "  sensor.fallback_tent_status  ",
      lang: "   ",
      payload,
      hass: {
        locale: { language: "de" },
        callWS: async <T = unknown>(msg: Record<string, unknown>) => {
          wsCalls.push(msg);
          return { response: { content: "# Report" } } as T;
        },
        fetchWithAuth: async (path: string) => {
          fetchedUrls.push(path);
          return makeZipResponse({
            contentDisposition: 'attachment; filename="box-$&-$$1-2026.zip"',
          });
        },
      },
    });

    const toasts: Array<{ message: string; downloadingAtEvent: boolean }> = [];
    host.addEventListener("hass-notification", (ev) => {
      toasts.push({
        message: String((ev as CustomEvent<{ message?: string }>).detail?.message ?? ""),
        downloadingAtEvent: ctrl.downloading,
      });
    });

    ctrl.setScope("all");
    await ctrl.download("markdown");

    expect(wsCalls).toHaveLength(1);
    expect(wsCalls[0].target).toEqual({ entity_id: "sensor.fallback_tent_status" });
    expect((wsCalls[0].service_data as Record<string, unknown>).run_selection).toBe("run-001");
    expect(feedbackCalls).toEqual([{ text: "", kind: "" }]);
    expect(toasts[0]?.downloadingAtEvent).toBe(false);

    // ZIP with literal `$&` / `$$` in Content-Disposition filename preserves exact text in toast.
    await ctrl.download("zip");
    expect(fetchedUrls).toEqual(["/api/kraut_control/export_zip/entry-1/run-001"]);
    expect(toasts[1]?.message).toBe("Downloaded box-$&-$$1-2026.zip");
    expect(toasts[1]?.downloadingAtEvent).toBe(false);
    dismissFallbackToast();
  });

  it("handles ZIP with archived run lacking run_id/selector and rejects missing or unsafe ZIP URLs", async () => {
    stubObjectUrls("blob:zip-guard-");
    const fetchSpy = vi.fn(async () => makeZipResponse());
    const wsSpy = vi.fn(async (_msg: Record<string, unknown>) => ({ response: { content: "" } }));
    const runWithoutIds = makeJournalRunSummary({
      run_id: "",
      selector: "",
      status: "completed",
      export_zip_url: "/api/kraut_control/export_zip/entry-1/run-009",
    });

    const { ctrl, feedbackCalls, setPayload } = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>(msg: Record<string, unknown>) => (await wsSpy(msg)) as T,
        fetchWithAuth: fetchSpy,
      },
      payload: makeJournalPayload({
        runs: [runWithoutIds],
        selected_run: runWithoutIds,
      }),
    });

    // Valid ZIP URL succeeds even when archived run_id/selector are blank (falls back to "run").
    await ctrl.download("zip");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(feedbackCalls).toEqual([{ text: "", kind: "" }]);

    // Markdown/JSON refuses archived run with blank run_id/selector instead of exporting "current".
    await ctrl.download("markdown");
    expect(wsSpy).not.toHaveBeenCalled();

    // Unsafe cross-origin / traversal / wrong-endpoint ZIP URLs fail closed without network call.
    for (const badUrl of [
      null,
      "https://evil.example/api/kraut_control/export_zip/e/all",
      "/api/config",
      "/api/kraut_control/export_zip/entry-1/../../config",
    ]) {
      setPayload(
        makeJournalPayload({
          selected_run: makeJournalRunSummary({ export_zip_url: badUrl }),
        }),
      );
      await ctrl.download("zip");
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(wsSpy).not.toHaveBeenCalled();
    expect(ctrl.downloading).toBe(false);
    expect(feedbackCalls.slice(1)).toEqual([
      { text: "Download failed: Missing ZIP export URL.", kind: "is-error" },
      { text: "Download failed: Missing ZIP export URL.", kind: "is-error" },
      { text: "Download failed: Missing ZIP export URL.", kind: "is-error" },
      { text: "Download failed: Missing ZIP export URL.", kind: "is-error" },
    ]);

    // Sparse label map missing export_missing_url falls back cleanly to default error message.
    const sparseLabels = {
      ...JOURNAL_CARD_I18N.de,
      export_missing_url: "",
    } as JournalCardLabels;
    const sparse = setupController({
      lang: "de",
      labels: sparseLabels,
      payload: makeJournalPayload({
        export_zip_all_url: null,
      }),
    });
    sparse.ctrl.setScope("all");
    await sparse.ctrl.download("zip");
    expect(sparse.feedbackCalls).toEqual([
      { text: "Download fehlgeschlagen: Unbekannter Fehler", kind: "is-error" },
    ]);
  });

  it("guards invalid formats, disconnected hosts, malformed payloads, missing entity, and inactive targets", async () => {
    const wsSpy = vi.fn(async (_msg: Record<string, unknown>) => ({ response: { content: "" } }));
    const callWS = async <T = unknown>(msg: Record<string, unknown>): Promise<T> =>
      (await wsSpy(msg)) as T;
    const isActiveSpy = vi.fn(() => true);
    const { host, ctrl, feedbackCalls, setHass, setPayload } = setupController({
      hass: { language: "en", callWS },
      options: { isActiveMutationTarget: isActiveSpy },
    });

    // Invalid format
    await ctrl.download("csv" as unknown as JournalExportFormat);
    // Disconnected host
    host.isConnected = false;
    await ctrl.download("markdown");
    host.isConnected = true;
    // Missing hass
    setHass(null);
    await ctrl.download("markdown");
    setHass({ language: "en", callWS });
    // Null payload & malformed non-object payload
    setPayload(null);
    await ctrl.download("markdown");
    setPayload("bad" as unknown as JournalPayload);
    await ctrl.download("markdown");
    // Missing / malformed selected_run
    setPayload(makeJournalPayload({ selected_run: undefined }));
    await ctrl.download("markdown");
    setPayload(makeJournalPayload({ selected_run: "bad" as unknown as JournalRunSummary }));
    await ctrl.download("markdown");
    // Missing entityId (both status_entity_id and fallbackEntity empty)
    setPayload(makeJournalPayload({ status_entity_id: "   " }));
    await ctrl.download("json");
    // Inactive mutation target at entry
    setPayload(makeJournalPayload());
    isActiveSpy.mockReturnValueOnce(false);
    await ctrl.download("markdown");

    expect(wsSpy).not.toHaveBeenCalled();
    expect(feedbackCalls).toEqual([]);
    expect(host.updates).toBe(0);
    expect(ctrl.downloading).toBe(false);
  });

  it("aborts before network call if setFeedback synchronously resets or disconnects the host", async () => {
    const wsSpy = vi.fn(async (_msg: Record<string, unknown>) => ({ response: { content: "" } }));
    let ctrlRef!: JournalExportController;
    const { ctrl } = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>(msg: Record<string, unknown>) => (await wsSpy(msg)) as T,
      },
      options: {
        setFeedback: () => {
          ctrlRef.reset();
        },
      },
    });
    ctrlRef = ctrl;

    await ctrl.download("markdown");
    expect(wsSpy).not.toHaveBeenCalled();
    expect(ctrl.downloading).toBe(false);
  });
});

describe("JournalExportController async races, NaN generations, and throw resilience", () => {
  it("ignores concurrent download calls and suppresses stale success/error after reset()", async () => {
    stubObjectUrls("blob:race-");
    const first = createDeferred<{ response: { content: string } }>();
    const second = createDeferred<{ response: { content: string } }>();
    const queue = [first, second];
    const { host, ctrl, feedbackCalls } = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => (await queue.shift()!.promise) as T,
      },
    });

    const toasts: string[] = [];
    host.addEventListener("hass-notification", (ev) => {
      toasts.push(String((ev as CustomEvent<{ message?: string }>).detail?.message ?? ""));
    });

    const p1 = ctrl.download("markdown");
    // Second overlapping call while downloading is ignored.
    await ctrl.download("json");
    expect(ctrl.downloadingFormat).toBe("markdown");

    // Reset invalidates p1 without bumping any external actionGen or mutation-target predicate.
    ctrl.reset();
    expect(ctrl.downloading).toBe(false);
    expect(ctrl.downloadingFormat).toBe(null);

    // Start p2 while p1 is still in flight.
    const p2 = ctrl.download("json");
    expect(ctrl.downloading).toBe(true);
    expect(ctrl.downloadingFormat).toBe("json");

    // Stale p1 rejects: must not set error feedback or clear p2's downloading state.
    first.reject({ code: "home_assistant_error", message: "Stale failure" });
    await p1;
    expect(ctrl.downloading).toBe(true);
    expect(ctrl.downloadingFormat).toBe("json");
    expect(feedbackCalls.filter((f) => f.kind === "is-error")).toEqual([]);

    // Active p2 resolves: shows toast and clears busy state.
    second.resolve({ response: { content: "{}" } });
    await p2;
    expect(ctrl.downloading).toBe(false);
    expect(ctrl.downloadingFormat).toBe(null);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toContain(".json");
  });

  it("releases busy flag without leaking when external actionGen changes or returns NaN/Infinity", async () => {
    stubObjectUrls("blob:gen-");
    let actionGen = Number.NaN;
    const pendingList: Array<Deferred<{ response: { content: string } }>> = [];
    const { host, ctrl, feedbackCalls } = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => {
          const d = createDeferred<{ response: { content: string } }>();
          pendingList.push(d);
          return (await d.promise) as T;
        },
      },
      options: {
        getActionGen: () => actionGen,
      },
    });

    const toasts: string[] = [];
    host.addEventListener("hass-notification", (ev) => {
      toasts.push(String((ev as CustomEvent<{ message?: string }>).detail?.message ?? ""));
    });

    // Unchanged NaN actionGen matches via Object.is: toast fires and busy clears cleanly.
    const pNan = ctrl.download("markdown");
    pendingList.shift()!.resolve({ response: { content: "# OK" } });
    await pNan;
    expect(ctrl.downloading).toBe(false);
    expect(toasts).toHaveLength(1);

    // External actionGen bump (Infinity -> -Infinity) WITHOUT calling reset():
    // stale toast is suppressed AND finally still releases downloading = false.
    actionGen = Number.POSITIVE_INFINITY;
    const pStaleOk = ctrl.download("markdown");
    actionGen = Number.NEGATIVE_INFINITY;
    pendingList.shift()!.resolve({ response: { content: "# Stale" } });
    await pStaleOk;
    expect(ctrl.downloading).toBe(false);
    expect(ctrl.downloadingFormat).toBe(null);
    expect(toasts).toHaveLength(1);

    // Same for stale rejection when actionGen bumps without reset(): no error feedback, no leak.
    const pStaleErr = ctrl.download("json");
    actionGen = 42;
    pendingList.shift()!.reject(new Error("stale err"));
    await pStaleErr;
    expect(ctrl.downloading).toBe(false);
    expect(feedbackCalls.filter((f) => f.kind === "is-error")).toEqual([]);
  });

  it("suppresses stale toast and error feedback when isActiveMutationTarget flips false mid-flight", async () => {
    stubObjectUrls("blob:target-");
    let activeTarget = true;
    const pendingList: Array<Deferred<{ response: { content: string } }>> = [];
    const { host, ctrl, feedbackCalls } = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => {
          const d = createDeferred<{ response: { content: string } }>();
          pendingList.push(d);
          return (await d.promise) as T;
        },
      },
      options: {
        isActiveMutationTarget: () => activeTarget,
      },
    });

    const toasts: string[] = [];
    host.addEventListener("hass-notification", (ev) => {
      toasts.push(String((ev as CustomEvent<{ message?: string }>).detail?.message ?? ""));
    });

    const p1 = ctrl.download("markdown");
    activeTarget = false;
    pendingList.shift()!.resolve({ response: { content: "# Old run" } });
    await p1;
    expect(toasts).toEqual([]);
    expect(ctrl.downloading).toBe(false);

    activeTarget = true;
    const p2 = ctrl.download("json");
    activeTarget = false;
    pendingList.shift()!.reject(new Error("Old run failure"));
    await p2;
    expect(feedbackCalls.filter((f) => f.kind === "is-error")).toEqual([]);
    expect(ctrl.downloading).toBe(false);
  });

  it("surfaces HA error objects cleanly, handles disconnected finally, and never leaks busy flag on sync throws", async () => {
    stubObjectUrls("blob:err-");
    // 1) Plain HA WS error object renders readable error in German without "[object Object]".
    const deErr = setupController({
      lang: "de",
      labels: JOURNAL_CARD_I18N.de,
      hass: {
        language: "de",
        callWS: async () => {
          throw { code: "home_assistant_error", message: "Export fehlgeschlagen" };
        },
      },
    });
    await deErr.ctrl.download("markdown");
    expect(deErr.ctrl.downloading).toBe(false);
    expect(deErr.feedbackCalls.at(-1)).toEqual({
      text: "Download fehlgeschlagen: Export fehlgeschlagen",
      kind: "is-error",
    });

    // 2) Host becomes disconnected before promise settles without calling hostDisconnected():
    // finally clears busy state and skips requestUpdate() while disconnected.
    const pending = createDeferred<{ response: { content: string } }>();
    const detached = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => (await pending.promise) as T,
      },
    });
    const pDetached = detached.ctrl.download("markdown");
    const updatesBefore = detached.host.updates;
    detached.host.isConnected = false;
    pending.reject(new Error("network drop"));
    await pDetached;
    expect(detached.ctrl.downloading).toBe(false);
    expect(detached.host.updates).toBe(updatesBefore);

    // 3) Sync throw in requestUpdate() clears busy state cleanly and reports error.
    let failFirstUpdate = true;
    const syncThrowUpdate = setupController({
      hass: {
        language: "en",
        callWS: async <T = unknown>() => ({ response: { content: "# OK" } }) as T,
      },
    });
    syncThrowUpdate.host.onRequestUpdate = () => {
      if (failFirstUpdate) {
        failFirstUpdate = false;
        throw new Error("render explosion");
      }
    };
    await syncThrowUpdate.ctrl.download("markdown");
    expect(syncThrowUpdate.ctrl.downloading).toBe(false);
    expect(syncThrowUpdate.ctrl.downloadingFormat).toBe(null);
    expect(syncThrowUpdate.feedbackCalls.at(-1)).toEqual({
      text: "Download failed: render explosion",
      kind: "is-error",
    });

    // 4) Sync throw in setFeedback() on both clear and error paths still clears busy flags.
    const alwaysThrowFeedback = setupController({
      options: {
        setFeedback: () => {
          throw new Error("feedback sink broken");
        },
      },
    });
    await expect(alwaysThrowFeedback.ctrl.download("markdown")).rejects.toThrow(
      "feedback sink broken",
    );
    expect(alwaysThrowFeedback.ctrl.downloading).toBe(false);
    expect(alwaysThrowFeedback.ctrl.downloadingFormat).toBe(null);

    // 5) Throwing hass-notification listener after download does NOT set false "Download failed".
    const toastThrow = setupController();
    toastThrow.host.addEventListener("hass-notification", () => {
      throw new Error("listener crash");
    });
    await expect(toastThrow.ctrl.download("markdown")).rejects.toThrow("listener crash");
    expect(toastThrow.ctrl.downloading).toBe(false);
    expect(toastThrow.feedbackCalls).toEqual([{ text: "", kind: "" }]);
  });
});
