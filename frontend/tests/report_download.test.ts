import assert from "node:assert/strict";
import { test, vi } from "vitest";

import type { HomeAssistant } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlReportDownloadCard,
  buildReportFilename,
  downloadGrowReport,
  downloadGrowZip,
  parseContentDispositionFilename,
  reportI18n,
  serializeExportResponse,
  triggerBrowserDownload,
} = await import("../src/report_download.ts");
const { dismissFallbackToast } = await import("../src/toast.ts");

test("report download helpers and Lit card build filenames, serialize formats, and trigger download", async () => {
  assert.ok(customElements.get("kraut-control-report-download-card"));
  assert.ok(window.customCards?.some((c) => c.type === "kraut-control-report-download-card"));
  assert.equal(
    KrautControlReportDownloadCard.getStubConfig().type,
    "custom:kraut-control-report-download-card",
  );

  const fixedDate = new Date("2026-12-14T12:00:00Z");
  assert.equal(
    buildReportFilename("Blütezelt #1", "current", "markdown", fixedDate),
    "kraut-control-blutezelt-1-current-2026-12-14.md",
  );
  assert.equal(
    buildReportFilename("Veg Tent", "all", "json", fixedDate),
    "kraut-control-veg-tent-all-2026-12-14.json",
  );
  assert.equal(
    buildReportFilename("Veg Tent", "latest", "unknown", fixedDate),
    "kraut-control-veg-tent-latest-2026-12-14.md",
  );

  const mdSer = serializeExportResponse({ response: { content: "# Report" } }, "markdown");
  assert.equal(mdSer.content, "# Report");
  assert.equal(mdSer.ext, "md");
  const jsonSer = serializeExportResponse({ response: { format: "json", runs: [] } }, "json");
  assert.ok(jsonSer.content.includes('"format": "json"'));

  const wsCalls: Array<Record<string, unknown>> = [];
  const clicked: Array<{ href: string; download: string }> = [];
  const origCreateObj = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const origCreateEl = document.createElement.bind(document);
  URL.createObjectURL = () => "blob:mock-report";
  URL.revokeObjectURL = () => {};
  document.createElement = ((tag: string, opts?: ElementCreationOptions) => {
    const el = origCreateEl(tag, opts);
    if (String(tag).toLowerCase() === "a") {
      const anchor = el as HTMLAnchorElement;
      anchor.click = () => {
        clicked.push({ href: anchor.href, download: anchor.download });
      };
    }
    return el;
  }) as typeof document.createElement;

  try {
    const mockHass: HomeAssistant = {
      callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
        wsCalls.push(msg);
        return { response: { content: "# Interim Report" } } as T;
      },
    };
    const res = await downloadGrowReport(mockHass, {
      entityId: "sensor.flower_controller_status",
      growboxName: "Flower Tent",
      runSelection: "current",
      format: "markdown",
    });
    assert.equal(wsCalls.length, 1);
    assert.equal(wsCalls[0].service, "export_run_data");
    assert.deepEqual(wsCalls[0].target, {
      entity_id: "sensor.flower_controller_status",
    });
    const svcData = wsCalls[0].service_data as Record<string, unknown>;
    assert.equal(svcData.run_selection, "current");
    assert.equal(svcData.save_to_file, false);
    assert.equal(wsCalls[0].return_response, true);
    assert.equal(clicked.length, 1);
    assert.equal(clicked[0].href, "blob:mock-report");
    assert.ok(res.filename.endsWith(".md"));
    assert.equal(res.bytes, "# Interim Report".length);

    // Lit <kraut-control-report-download-card> renders and auto-hydrates entity when omitted
    const dlCard = origCreateEl("kraut-control-report-download-card") as InstanceType<
      typeof KrautControlReportDownloadCard
    >;
    document.body.appendChild(dlCard);
    dlCard.setConfig({ growbox: "Flower Tent" });
    dlCard.hass = {
      locale: { language: "de" },
      callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/phase_tip") {
          return {
            found: true,
            growbox: "Flower Tent",
            status_entity_id: "sensor.flower_controller_status",
          } as T;
        }
        return { response: { content: "# DE Report" } } as T;
      },
    };
    await settle(dlCard);
    assert.ok(dlCard.shadowRoot?.textContent?.includes("Grow-Bericht herunterladen"));
    const scopeSel = dlCard.shadowRoot?.querySelector("#sel-report-scope");
    assert.ok(scopeSel?.classList.contains("kc-select"));

    const toasts: string[] = [];
    const onToast = (ev: Event): void => {
      toasts.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    window.addEventListener("hass-notification", onToast);
    try {
      const mdBtn = dlCard.shadowRoot?.querySelector(
        '[data-report-format="markdown"]',
      ) as HTMLButtonElement | null;
      assert.ok(mdBtn);
      mdBtn.click();
      await settle(dlCard);
      // Download success is shown as snackbar toast rather than stuck inline
      assert.ok(toasts.some((m) => m.includes("Heruntergeladen:")));
      assert.ok(!dlCard.shadowRoot?.textContent?.includes("Heruntergeladen:"));
    } finally {
      window.removeEventListener("hass-notification", onToast);
      dismissFallbackToast();
    }
    dlCard.remove();

    // Verify config.language overrides hass.locale.language & found:false does not WS-storm
    let phaseTipCalls = 0;
    const dlEn = origCreateEl("kraut-control-report-download-card") as InstanceType<
      typeof KrautControlReportDownloadCard
    >;
    document.body.appendChild(dlEn);
    dlEn.setConfig({ growbox: "Missing Tent", language: "en" });
    const missingHass = {
      locale: { language: "de" },
      callWS: async <T = unknown>(): Promise<T> => {
        phaseTipCalls += 1;
        return { found: false } as T;
      },
    };
    dlEn.hass = missingHass;
    await settle(dlEn);
    dlEn.hass = { ...missingHass };
    dlEn.hass = { ...missingHass };
    await settle(dlEn);
    assert.equal(phaseTipCalls, 1);
    assert.ok(dlEn.shadowRoot?.textContent?.includes("Download Grow Report"));
    dlEn.remove();
  } finally {
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevoke;
    document.createElement = origCreateEl;
  }
});

test("reportI18n, filename slugify, serializeExportResponse, and parseContentDispositionFilename cover edge inputs", () => {
  assert.equal(reportI18n("de").title, "Grow-Bericht herunterladen");
  assert.equal(reportI18n("de-DE").title, "Grow-Bericht herunterladen");
  assert.equal(reportI18n("de_AT").title, "Grow-Bericht herunterladen");
  assert.equal(reportI18n("en-US").title, "Download Grow Report");
  assert.equal(reportI18n("fr").title, "Download Grow Report");
  assert.equal(reportI18n("").title, "Download Grow Report");
  assert.equal(reportI18n(null).title, "Download Grow Report");
  assert.equal(reportI18n(undefined).title, "Download Grow Report");

  // buildReportFilename default args and slugify fallback when symbols/empty
  const defaultName = buildReportFilename("Tent A");
  assert.match(defaultName, /^kraut-control-tent-a-current-\d{4}-\d{2}-\d{2}\.md$/);
  const fixedDate = new Date("2026-12-14T12:00:00Z");
  assert.equal(
    buildReportFilename("!!!", "", "markdown", fixedDate),
    "kraut-control-growbox-growbox-2026-12-14.md",
  );

  // serializeExportResponse: legacy markdown key, unwrapped, nullish, default format
  assert.equal(
    serializeExportResponse({ response: { markdown: "# Legacy MD" } }).content,
    "# Legacy MD",
  );
  assert.equal(
    serializeExportResponse({ content: "# Unwrapped" }, "markdown").content,
    "# Unwrapped",
  );
  assert.equal(serializeExportResponse(null, "markdown").content, "");
  assert.equal(serializeExportResponse(undefined, "json").content, "{}\n");

  assert.equal(parseContentDispositionFilename(null), null);
  assert.equal(parseContentDispositionFilename(undefined), null);
  assert.equal(parseContentDispositionFilename(""), null);
  assert.equal(parseContentDispositionFilename("inline"), null);
  assert.equal(
    parseContentDispositionFilename("attachment; filename*=UTF-8''bl%C3%BCte%20report.zip"),
    "blüte report.zip",
  );
  // Malformed percent encoding falls back to raw trimmed value
  assert.equal(
    parseContentDispositionFilename("attachment; filename*=UTF-8''bad%E0%A4%A.zip"),
    "bad%E0%A4%A.zip",
  );
  assert.equal(
    parseContentDispositionFilename('attachment; filename="quoted-report.zip"'),
    "quoted-report.zip",
  );
  assert.equal(
    parseContentDispositionFilename("attachment; filename=bare-report.zip; size=42"),
    "bare-report.zip",
  );
  // Path traversal, control chars, leading dots, and blank values are sanitized
  assert.equal(
    parseContentDispositionFilename('attachment; filename="../../etc/evil.zip"'),
    "evil.zip",
  );
  assert.equal(
    parseContentDispositionFilename('attachment; filename="C:\\temp\\grow\x00.zip"'),
    "grow.zip",
  );
  assert.equal(
    parseContentDispositionFilename('attachment; filename="...hidden.zip"'),
    "hidden.zip",
  );
  assert.equal(parseContentDispositionFilename('attachment; filename="   "'), null);
  assert.equal(parseContentDispositionFilename('attachment; filename=".."'), null);
});

test("triggerBrowserDownload, downloadGrowZip, and downloadGrowReport validate errors, cleanup timers, and headers", async () => {
  const origCreateObj = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const origCreateEl = document.createElement.bind(document);
  const clicked: Array<{ href: string; download: string }> = [];
  const revoked: string[] = [];

  URL.createObjectURL = () => "blob:test-zip";
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };
  document.createElement = ((tag: string, opts?: ElementCreationOptions) => {
    const el = origCreateEl(tag, opts);
    if (String(tag).toLowerCase() === "a") {
      const anchor = el as HTMLAnchorElement;
      anchor.click = () => {
        clicked.push({ href: anchor.href, download: anchor.download });
      };
    }
    return el;
  }) as typeof document.createElement;

  try {
    // triggerBrowserDownload schedules revokeObjectURL via setTimeout
    vi.useFakeTimers();
    try {
      triggerBrowserDownload({
        content: "# Hi",
        mimeType: "text/markdown;charset=utf-8",
        filename: "hi.md",
      });
      assert.equal(clicked.length, 1);
      assert.equal(revoked.length, 0);
      vi.advanceTimersByTime(1000);
      assert.deepEqual(revoked, ["blob:test-zip"]);
    } finally {
      vi.useRealTimers();
    }

    // triggerBrowserDownload synchronous revoke fallback when setTimeout is unavailable
    revoked.length = 0;
    vi.stubGlobal("setTimeout", undefined);
    try {
      triggerBrowserDownload({
        content: "{}",
        mimeType: "application/json",
        filename: "sync.json",
      });
      assert.deepEqual(revoked, ["blob:test-zip"]);
    } finally {
      vi.unstubAllGlobals();
    }

    URL.createObjectURL = undefined as unknown as typeof URL.createObjectURL;
    assert.throws(
      () =>
        triggerBrowserDownload({
          content: "x",
          mimeType: "text/plain",
          filename: "x.txt",
        }),
      /Browser download API unavailable/,
    );
    URL.createObjectURL = () => "blob:test-zip";

    await assert.rejects(
      () => downloadGrowZip(null, { url: "/api/zip" }),
      /Authenticated HTTP fetch unavailable/,
    );
    await assert.rejects(
      () => downloadGrowZip({ callWS: async () => ({}) as never }, { url: "/api/zip" }),
      /Authenticated HTTP fetch unavailable/,
    );
    await assert.rejects(
      () =>
        downloadGrowZip(
          {
            callWS: async () => ({}) as never,
            fetchWithAuth: async () => ({ ok: true }) as unknown as Response,
          },
          { url: "" },
        ),
      /Missing ZIP export URL/,
    );

    URL.createObjectURL = undefined as unknown as typeof URL.createObjectURL;
    await assert.rejects(
      () =>
        downloadGrowZip(
          {
            callWS: async () => ({}) as never,
            fetchWithAuth: async () => ({ ok: true }) as unknown as Response,
          },
          { url: "/api/zip" },
        ),
      /Browser download API unavailable/,
    );
    URL.createObjectURL = () => "blob:test-zip";

    // Non-OK HTTP: short body surfaces verbatim; oversized/unreadable falls back to status
    await assert.rejects(
      () =>
        downloadGrowZip(
          {
            callWS: async () => ({}) as never,
            fetchWithAuth: async () =>
              ({
                ok: false,
                status: 403,
                text: async () => "  Access denied  ",
              }) as unknown as Response,
          },
          { url: "/api/zip" },
        ),
      /Access denied/,
    );
    await assert.rejects(
      () =>
        downloadGrowZip(
          {
            callWS: async () => ({}) as never,
            fetchWithAuth: async () =>
              ({
                ok: false,
                status: 500,
                text: async () => "x".repeat(300),
              }) as unknown as Response,
          },
          { url: "/api/zip" },
        ),
      /HTTP 500/,
    );
    await assert.rejects(
      () =>
        downloadGrowZip(
          {
            callWS: async () => ({}) as never,
            fetchWithAuth: async () =>
              ({
                ok: false,
                status: 502,
                text: async () => {
                  throw new Error("stream read error");
                },
              }) as unknown as Response,
          },
          { url: "/api/zip" },
        ),
      /HTTP 502/,
    );

    vi.useFakeTimers();
    revoked.length = 0;
    try {
      const zipRes = await downloadGrowZip(
        {
          callWS: async () => ({}) as never,
          fetchWithAuth: async () =>
            ({
              ok: true,
              status: 200,
              headers: {
                get: (name: string) =>
                  name.toLowerCase() === "content-disposition"
                    ? 'attachment; filename="tent-archive.zip"'
                    : null,
              },
              blob: async () => new Blob(["ZIPDATA"], { type: "application/zip" }),
            }) as unknown as Response,
        },
        { url: "/api/zip" },
      );
      assert.equal(zipRes.filename, "tent-archive.zip");
      assert.equal(zipRes.bytes, 7);
      // ZIP downloads keep ObjectURL alive beyond 1s for Safari/iOS WebView handoff
      vi.advanceTimersByTime(1000);
      assert.deepEqual(revoked, []);
      vi.advanceTimersByTime(29_000);
      assert.deepEqual(revoked, ["blob:test-zip"]);
    } finally {
      vi.useRealTimers();
    }

    // downloadGrowZip success without Content-Disposition header and without setTimeout
    revoked.length = 0;
    vi.stubGlobal("setTimeout", undefined);
    try {
      const zipFallback = await downloadGrowZip(
        {
          callWS: async () => ({}) as never,
          fetchWithAuth: async () =>
            ({
              ok: true,
              status: 200,
              blob: async () => new Blob(["1234"], { type: "application/zip" }),
            }) as unknown as Response,
        },
        {
          url: "/api/zip",
          growboxName: "Flower Tent",
          runSelection: "latest",
          now: new Date("2026-12-14T00:00:00Z"),
        },
      );
      assert.equal(zipFallback.filename, "kraut-control-flower-tent-latest-2026-12-14.zip");
      assert.equal(zipFallback.bytes, 4);
      assert.deepEqual(revoked, ["blob:test-zip"]);
    } finally {
      vi.unstubAllGlobals();
    }

    // downloadGrowReport error & runSelection/format sanitization paths
    await assert.rejects(
      () => downloadGrowReport(null, { entityId: "sensor.x" }),
      /Home Assistant WebSocket connection unavailable/,
    );
    await assert.rejects(
      () => downloadGrowReport({ callWS: async () => ({}) as never }, { entityId: "" }),
      /Missing growbox status entity/,
    );

    const wsMsgs: Array<Record<string, unknown>> = [];
    const reportHass: HomeAssistant = {
      callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
        wsMsgs.push(msg);
        return { response: { format: "json", ok: true } } as T;
      },
    };
    await downloadGrowReport(reportHass, {
      entityId: "sensor.box",
      runSelection: "run-12",
      format: "json",
    });
    assert.equal((wsMsgs[0].service_data as Record<string, unknown>).run_selection, "run-12");
    assert.equal((wsMsgs[0].service_data as Record<string, unknown>).format, "json");

    await downloadGrowReport(reportHass, {
      entityId: "sensor.box",
      runSelection: "bogus-value",
    });
    assert.equal((wsMsgs[1].service_data as Record<string, unknown>).run_selection, "current");

    await downloadGrowReport(reportHass, {
      entityId: "sensor.box",
      runSelection: "all",
    });
    assert.equal((wsMsgs[2].service_data as Record<string, unknown>).run_selection, "all");

    await downloadGrowReport(reportHass, {
      entityId: "sensor.box",
      runSelection: "latest",
    });
    assert.equal((wsMsgs[3].service_data as Record<string, unknown>).run_selection, "latest");

    await downloadGrowReport(reportHass, {
      entityId: "sensor.box",
      runSelection: "",
    });
    assert.equal((wsMsgs[4].service_data as Record<string, unknown>).run_selection, "current");

    // downloadGrowReport reports UTF-8 byte length (not UTF-16 code units)
    const utf8Res = await downloadGrowReport(
      {
        callWS: async <T = unknown>(): Promise<T> => ({ response: { content: "# Blüte 🌱" } }) as T,
      },
      { entityId: "sensor.box", format: "markdown" },
    );
    assert.equal(utf8Res.bytes, new Blob(["# Blüte 🌱"]).size);
    assert.ok(utf8Res.bytes > "# Blüte 🌱".length);

    // triggerBrowserDownload removes temporary <a> even if link.click() throws
    const beforeAnchors = document.body.querySelectorAll("a").length;
    document.createElement = ((tag: string, opts?: ElementCreationOptions) => {
      const el = origCreateEl(tag, opts);
      if (String(tag).toLowerCase() === "a") {
        (el as HTMLAnchorElement).click = () => {
          throw new Error("blocked popup");
        };
      }
      return el;
    }) as typeof document.createElement;
    assert.throws(
      () =>
        triggerBrowserDownload({
          content: "x",
          mimeType: "text/plain",
          filename: "x.txt",
        }),
      /blocked popup/,
    );
    assert.equal(document.body.querySelectorAll("a").length, beforeAnchors);
  } finally {
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevoke;
    document.createElement = origCreateEl;
  }
});

test("KrautControlReportDownloadCard covers sizing, hass getter, scope selector, JSON download, busy/error states, hydration retries and stale seq", async () => {
  const origCreateObj = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const origCreateEl = document.createElement.bind(document);
  URL.createObjectURL = () => "blob:card-test";
  URL.revokeObjectURL = () => {};
  document.createElement = ((tag: string, opts?: ElementCreationOptions) => {
    const el = origCreateEl(tag, opts);
    if (String(tag).toLowerCase() === "a") {
      (el as HTMLAnchorElement).click = () => {};
    }
    return el;
  }) as typeof document.createElement;

  try {
    const card = origCreateEl("kraut-control-report-download-card") as InstanceType<
      typeof KrautControlReportDownloadCard
    >;
    assert.equal(card.getCardSize(), 2);
    assert.deepEqual(card.getGridOptions(), { columns: "full", rows: "auto" });

    document.body.appendChild(card);

    // Setting hass without callWS safely skips hydration and shows waiting empty state
    const bareHass = { language: "de" } as unknown as HomeAssistant;
    card.hass = bareHass;
    assert.equal(card.hass, bareHass);
    await settle(card);
    assert.ok(card.shadowRoot?.querySelector(".kc-empty-state"));
    assert.ok(card.shadowRoot?.textContent?.includes("Warte auf KrautControl"));

    // Stale hydration sequence guard across overlapping hass/setConfig calls
    let hydrateCalls = 0;
    let resolveHydrate!: (val: unknown) => void;
    const slowHydrateHass: HomeAssistant = {
      language: "en",
      callWS: () => {
        hydrateCalls += 1;
        return new Promise((resolve) => {
          resolveHydrate = resolve as (val: unknown) => void;
        });
      },
    };
    card.hass = slowHydrateHass;
    assert.equal(hydrateCalls, 1);
    await settle(card);
    // Proportional loading skeleton renders while auto-discovery is in flight
    assert.ok(card.shadowRoot?.querySelector('.kc-skeleton[aria-busy="true"]'));

    // Calling setConfig mid-flight increments _hydrateSeq so the stale response is ignored
    card.setConfig(null as unknown as Record<string, never>);
    assert.equal(hydrateCalls, 2);
    const secondResolve = resolveHydrate;
    // Supersede a rejecting hydration with explicit entity config
    let rejectStale!: (err: Error) => void;
    card.hass = {
      callWS: () =>
        new Promise((_resolve, reject) => {
          rejectStale = reject;
        }),
    };
    card.setConfig({});
    card.setConfig({ entity: "sensor.explicit_status" });
    secondResolve({ found: true, status_entity_id: "sensor.stale", growbox: "Stale" });
    rejectStale(new Error("stale hydrate fail"));
    await settle(card);

    // Scope selector change ("latest", "all", invalid value ignored) and JSON download
    const downloadedServiceCalls: Array<Record<string, unknown>> = [];
    let releaseDownload!: (val: unknown) => void;
    let failNext = false;
    card.hass = {
      language: "en",
      callWS: <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
        downloadedServiceCalls.push(msg);
        if (failNext) {
          return Promise.reject({ code: "export_failed", message: "Disk full" });
        }
        return new Promise((resolve) => {
          releaseDownload = resolve as (val: unknown) => void;
        });
      },
    };
    await settle(card);

    const sel = card.shadowRoot?.querySelector("#sel-report-scope") as HTMLSelectElement;
    assert.ok(sel);
    sel.value = "latest";
    sel.dispatchEvent(new Event("change"));
    await settle(card);

    // Dispatch invalid scope value -> ignored
    const fakeChangeEv = new Event("change");
    Object.defineProperty(fakeChangeEv, "target", { value: { value: "invalid" } });
    sel.dispatchEvent(fakeChangeEv);

    const jsonBtn = card.shadowRoot?.querySelector(
      '[data-report-format="json"]',
    ) as HTMLButtonElement;
    assert.ok(jsonBtn);
    jsonBtn.click();
    await settle(card);

    assert.ok(card.shadowRoot?.querySelector('.dl-status[role="status"]'));
    assert.equal(jsonBtn.getAttribute("aria-busy"), "true");
    assert.equal(jsonBtn.querySelector("ha-icon")?.getAttribute("icon"), "mdi:loading");

    releaseDownload({ response: { runs: [] } });
    await settle(card);
    assert.equal(downloadedServiceCalls.length, 1);
    assert.equal(
      (downloadedServiceCalls[0].service_data as Record<string, unknown>).run_selection,
      "latest",
    );
    assert.equal(
      (downloadedServiceCalls[0].service_data as Record<string, unknown>).format,
      "json",
    );
    dismissFallbackToast();

    failNext = true;
    sel.value = "all";
    sel.dispatchEvent(new Event("change"));
    await settle(card);
    jsonBtn.click();
    await settle(card);

    const alertEl = card.shadowRoot?.querySelector('.kc-alert.is-error[role="alert"]');
    assert.ok(alertEl);
    assert.ok(alertEl.textContent?.includes("Disk full"));
    assert.equal(
      alertEl.querySelector(".dl-alert-body ha-icon")?.getAttribute("icon"),
      "mdi:alert-circle-outline",
    );
    const dismissBtn = card.shadowRoot?.querySelector(".kc-alert-dismiss") as HTMLButtonElement;
    assert.ok(dismissBtn);
    assert.equal(dismissBtn.querySelector("ha-icon")?.getAttribute("icon"), "mdi:close");
    dismissBtn.click();
    await settle(card);
    assert.equal(card.shadowRoot?.querySelector(".kc-alert"), null);

    // Hydration error shows error box with Retry button, sets 15s backoff, and recovers on Retry or expiry
    let retryCalls = 0;
    let fakeNow = 1_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
    try {
      card.hass = null;
      card.setConfig({});
      const flakyHass: HomeAssistant = {
        callWS: async <T = unknown>(): Promise<T> => {
          retryCalls += 1;
          if (retryCalls <= 2) {
            throw new Error("integration booting");
          }
          return {
            found: true,
            entry_id: "entry_retry",
            growbox: "Retry Tent",
            status_entity_id: "sensor.retry_tent_status",
          } as T;
        },
      };
      card.hass = flakyHass;
      await settle(card);
      assert.equal(retryCalls, 1);
      assert.ok(card.shadowRoot?.querySelector('.kc-error-box[role="alert"]'));
      assert.ok(card.shadowRoot?.textContent?.includes("integration booting"));

      // Within 15s backoff window -> passive hass tick does NOT retry
      card.hass = { ...flakyHass };
      await settle(card);
      assert.equal(retryCalls, 1);

      // Clicking Retry bypasses backoff immediately
      const retryBtn = card.shadowRoot?.querySelector(".kc-retry-btn") as HTMLButtonElement;
      assert.ok(retryBtn);
      retryBtn.click();
      await settle(card);
      assert.equal(retryCalls, 2);

      // After 15s backoff expires -> passive hass tick retries and resolves entity, entry_id, and growbox badge
      fakeNow += 16_000;
      card.hass = { ...flakyHass };
      await settle(card);
      assert.equal(retryCalls, 3);
      const mdBtnAfterRetry = card.shadowRoot?.querySelector(
        '[data-report-format="markdown"]',
      ) as HTMLButtonElement;
      assert.ok(mdBtnAfterRetry);
      assert.equal(mdBtnAfterRetry.disabled, false);
      assert.equal(card.shadowRoot?.querySelector(".kc-badge")?.textContent?.trim(), "Retry Tent");
      // Without fetchWithAuth, ZIP button stays hidden
      assert.equal(card.shadowRoot?.querySelector('[data-report-format="zip"]'), null);
    } finally {
      nowSpy.mockRestore();
    }

    // ZIP button appears when entry_id + fetchWithAuth are available, downloads ZIP, and respects show_header: false
    const zipUrls: string[] = [];
    card.hass = null;
    card.setConfig({ growbox: "Flower Tent", show_header: false, language: "en" });
    card.hass = {
      locale: { language: "en" },
      fetchWithAuth: async (url: string) => {
        zipUrls.push(url);
        return {
          ok: true,
          status: 200,
          headers: {
            get: (name: string) =>
              name.toLowerCase() === "content-disposition"
                ? 'attachment; filename="flower-tent-all.zip"'
                : null,
          },
          blob: async () => new Blob(["ZIPBYTES"], { type: "application/zip" }),
        } as unknown as Response;
      },
      callWS: async <T = unknown>(): Promise<T> =>
        ({
          found: true,
          entry_id: "entry_zip_1",
          growbox: "Flower Tent",
          status_entity_id: "sensor.flower_tent_status",
        }) as T,
    };
    await settle(card);
    assert.equal(card.shadowRoot?.querySelector(".kc-card-header"), null);
    const zipBtn = card.shadowRoot?.querySelector(
      '[data-report-format="zip"]',
    ) as HTMLButtonElement | null;
    assert.ok(zipBtn);
    assert.ok(zipBtn.getAttribute("title")?.includes("ZIP"));
    zipBtn.click();
    await settle(card);
    assert.deepEqual(zipUrls, ["/api/kraut_control/export_zip/entry_zip_1/all"]);
    dismissFallbackToast();

    // Not-found hydration displays server empty_message (or fallback) in calm empty state
    card.hass = null;
    card.setConfig({ growbox: "Ghost Tent", language: "de" });
    card.hass = {
      locale: { language: "de" },
      callWS: async <T = unknown>(): Promise<T> =>
        ({ found: false, empty_message: "Growbox 'Ghost Tent' nicht gefunden." }) as T,
    };
    await settle(card);
    assert.ok(
      card.shadowRoot
        ?.querySelector(".kc-empty-state")
        ?.textContent?.includes("Growbox 'Ghost Tent' nicht gefunden."),
    );

    card.setConfig({ entity: "sensor.de_box", language: "de" });
    card.hass = {
      language: "de",
      callWS: async () => {
        throw new Error("Exportfehler");
      },
    };
    await settle(card);
    const deMdBtn = card.shadowRoot?.querySelector(
      '[data-report-format="markdown"]',
    ) as HTMLButtonElement | null;
    assert.ok(deMdBtn);
    deMdBtn.click();
    await settle(card);
    assert.equal(
      card.shadowRoot?.querySelector(".kc-alert-dismiss")?.getAttribute("aria-label"),
      "Schließen",
    );

    // Disconnecting mid-hydration invalidates pending response
    let resolveDisc!: (v: unknown) => void;
    const discCard = origCreateEl("kraut-control-report-download-card") as InstanceType<
      typeof KrautControlReportDownloadCard
    >;
    document.body.appendChild(discCard);
    discCard.setConfig({ growbox: "Disc Tent" });
    discCard.hass = {
      callWS: <T = unknown>(): Promise<T> =>
        new Promise<T>((resolve) => {
          resolveDisc = (v) => resolve(v as T);
        }),
    };
    discCard.remove();
    resolveDisc({ found: true, status_entity_id: "sensor.disc_box", growbox: "Disc Tent" });
    await settle(discCard);
    assert.equal(discCard.shadowRoot?.querySelector('[data-report-format="markdown"]'), null);
    assert.ok(discCard.shadowRoot?.querySelector(".kc-empty-state"));

    card.remove();
  } finally {
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevoke;
    document.createElement = origCreateEl;
    dismissFallbackToast();
  }
});
