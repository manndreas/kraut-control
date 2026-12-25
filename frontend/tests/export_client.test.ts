import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import {
  buildReportFilename,
  downloadGrowReport,
  downloadGrowZip,
  parseContentDispositionFilename,
  serializeExportResponse,
  triggerBrowserDownload,
} from "../src/export_client.ts";
import type { HomeAssistant } from "../src/types.ts";
import { createMockHass, stubObjectUrls } from "./dom_helper.ts";

test("export client builds filenames, serializes formats, and triggers download", async () => {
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

  const clicked: Array<{ href: string; download: string }> = [];
  const origCreateEl = document.createElement.bind(document);
  stubObjectUrls(() => "blob:mock-report");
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
    const { hass: mockHass, wsCalls } = createMockHass({
      payload: { response: { content: "# Interim Report" } },
    });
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
  } finally {
    document.createElement = origCreateEl;
  }
});

test("filename slugify, serializeExportResponse, and parseContentDispositionFilename cover edge inputs", () => {
  // buildReportFilename default args and slugify fallback when symbols/empty
  const defaultName = buildReportFilename("Tent A");
  assert.match(defaultName, /^kraut-control-tent-a-current-\d{4}-\d{2}-\d{2}\.md$/);
  const fixedDate = new Date("2026-12-14T12:00:00Z");
  assert.equal(
    buildReportFilename("!!!", "", "markdown", fixedDate),
    "kraut-control-growbox-growbox-2026-12-14.md",
  );

  // serializeExportResponse: canonical content key only, unwrapped, nullish, default format
  assert.equal(serializeExportResponse({ response: { markdown: "# Legacy MD" } }).content, "");
  assert.equal(
    serializeExportResponse({ response: { content: "# Canonical MD" } }).content,
    "# Canonical MD",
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

describe("triggerBrowserDownload, downloadGrowZip, and downloadGrowReport", () => {
  const stubAnchorClick = (onClick?: (anchor: HTMLAnchorElement) => void) => {
    const origCreateEl = document.createElement.bind(document);
    const clicked: Array<{ href: string; download: string }> = [];
    document.createElement = ((tag: string, opts?: ElementCreationOptions) => {
      const el = origCreateEl(tag, opts);
      if (String(tag).toLowerCase() === "a") {
        const anchor = el as HTMLAnchorElement;
        anchor.click = () => {
          if (onClick) {
            onClick(anchor);
          } else {
            clicked.push({ href: anchor.href, download: anchor.download });
          }
        };
      }
      return el;
    }) as typeof document.createElement;
    return {
      clicked,
      restore: () => {
        document.createElement = origCreateEl;
      },
    };
  };

  test("triggerBrowserDownload schedules URL revocation, handles missing timers/API, and cleans up on click error", () => {
    const { revoked } = stubObjectUrls(() => "blob:test-zip");
    const anchorStub = stubAnchorClick();

    try {
      // triggerBrowserDownload schedules revokeObjectURL via setTimeout
      vi.useFakeTimers();
      try {
        triggerBrowserDownload({
          content: "# Hi",
          mimeType: "text/markdown;charset=utf-8",
          filename: "hi.md",
        });
        assert.equal(anchorStub.clicked.length, 1);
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
    } finally {
      anchorStub.restore();
    }

    // triggerBrowserDownload removes temporary <a> even if link.click() throws
    const beforeAnchors = document.body.querySelectorAll("a").length;
    const throwingStub = stubAnchorClick(() => {
      throw new Error("blocked popup");
    });
    try {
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
      throwingStub.restore();
    }
  });

  test("downloadGrowZip validates inputs, surfaces HTTP errors, preserves ZIP URLs, and appends resolution query", async () => {
    const { revoked } = stubObjectUrls(() => "blob:test-zip");
    const anchorStub = stubAnchorClick();

    try {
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

      // downloadGrowZip appends ?resolution=day or &resolution=day only when opted out of hourly
      const zipUrls: string[] = [];
      const zipHass: HomeAssistant = {
        callWS: async <T = unknown>(): Promise<T> => ({}) as T,
        fetchWithAuth: async (path: string) => {
          zipUrls.push(path);
          return {
            ok: true,
            status: 200,
            headers: { get: () => null },
            blob: async () => new Blob(["PK"]),
          } as unknown as Response;
        },
      };
      await downloadGrowZip(zipHass, {
        url: "/api/kraut_control/export_zip/e1/current",
        statisticsResolution: "hour",
      });
      await downloadGrowZip(zipHass, {
        url: "/api/kraut_control/export_zip/e1/current",
        statisticsResolution: "day",
      });
      await downloadGrowZip(zipHass, {
        url: "/api/kraut_control/export_zip/e1/current?foo=1",
        statisticsResolution: "day",
      });
      assert.deepEqual(zipUrls, [
        "/api/kraut_control/export_zip/e1/current",
        "/api/kraut_control/export_zip/e1/current?resolution=day",
        "/api/kraut_control/export_zip/e1/current?foo=1&resolution=day",
      ]);
    } finally {
      anchorStub.restore();
    }
  });

  test("downloadGrowReport validates WS inputs, sanitizes options, and reports UTF-8 byte length", async () => {
    stubObjectUrls(() => "blob:test-zip");
    const anchorStub = stubAnchorClick();

    try {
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
        statisticsResolution: "hour",
      });
      assert.equal((wsMsgs[4].service_data as Record<string, unknown>).run_selection, "current");
      assert.equal(
        (wsMsgs[4].service_data as Record<string, unknown>).statistics_resolution,
        "hour",
      );

      // downloadGrowReport reports UTF-8 byte length (not UTF-16 code units)
      const utf8Res = await downloadGrowReport(
        {
          callWS: async <T = unknown>(): Promise<T> =>
            ({ response: { content: "# Blüte 🌱" } }) as T,
        },
        { entityId: "sensor.box", format: "markdown" },
      );
      assert.equal(utf8Res.bytes, new Blob(["# Blüte 🌱"]).size);
      assert.ok(utf8Res.bytes > "# Blüte 🌱".length);
    } finally {
      anchorStub.restore();
    }
  });

  test("localizes client-side export error codes in DE/EN and honors errorMessages overrides", async () => {
    const origCreateObjectURL = URL.createObjectURL;
    try {
      // Explicit DE lang + hass.locale / hass.language fallbacks
      await assert.rejects(
        () => downloadGrowZip(null, { url: "/api/zip", lang: "de" }),
        /Authentifizierter HTTP-Abruf nicht verfügbar\./,
      );
      await assert.rejects(
        () =>
          downloadGrowZip(
            {
              locale: { language: "de-DE" },
              callWS: async () => ({}) as never,
            },
            { url: "/api/zip" },
          ),
        /Authentifizierter HTTP-Abruf nicht verfügbar\./,
      );
      await assert.rejects(
        () =>
          downloadGrowZip(
            {
              language: "de",
              callWS: async () => ({}) as never,
              fetchWithAuth: async () => ({ ok: true }) as unknown as Response,
            },
            { url: "" },
          ),
        /ZIP-Export-URL fehlt\./,
      );
      await assert.rejects(
        () => downloadGrowReport(null, { entityId: "sensor.x", lang: "de" }),
        /Home-Assistant-WebSocket-Verbindung nicht verfügbar\./,
      );
      await assert.rejects(
        () =>
          downloadGrowReport(
            {
              locale: { language: "de-AT" },
              callWS: async () => ({}) as never,
            },
            { entityId: "" },
          ),
        /Growbox-Statusentität fehlt\./,
      );

      // Custom errorMessages overrides take precedence over built-in EN/DE defaults
      await assert.rejects(
        () =>
          downloadGrowZip(null, {
            url: "/api/zip",
            lang: "de",
            errorMessages: { export_fetch_unavailable: "Custom fetch error" },
          }),
        /Custom fetch error/,
      );
      await assert.rejects(
        () =>
          downloadGrowReport(null, {
            entityId: "sensor.x",
            lang: "en",
            errorMessages: { export_ws_unavailable: "Custom WS error" },
          }),
        /Custom WS error/,
      );

      URL.createObjectURL = undefined as unknown as typeof URL.createObjectURL;
      assert.throws(
        () =>
          triggerBrowserDownload({
            content: "x",
            mimeType: "text/plain",
            filename: "x.txt",
            lang: "de",
          }),
        /Browser-Download-API nicht verfügbar\./,
      );
      assert.throws(
        () =>
          triggerBrowserDownload({
            content: "x",
            mimeType: "text/plain",
            filename: "x.txt",
            lang: "en",
            errorMessages: { export_browser_unavailable: "Custom browser error" },
          }),
        /Custom browser error/,
      );
      await assert.rejects(
        () =>
          downloadGrowZip(
            {
              locale: { language: "de" },
              callWS: async () => ({}) as never,
              fetchWithAuth: async () => ({ ok: true }) as unknown as Response,
            },
            { url: "/api/zip" },
          ),
        /Browser-Download-API nicht verfügbar\./,
      );
    } finally {
      URL.createObjectURL = origCreateObjectURL;
    }
  });
});
