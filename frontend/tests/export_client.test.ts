import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

import {
  buildReportFilename,
  downloadGrowReport,
  downloadGrowZip,
  parseContentDispositionFilename,
  serializeExportResponse,
  slugifyFilename,
  triggerBlobDownload,
  triggerBrowserDownload,
} from "../src/export_client.ts";
import { createMockHass, stubObjectUrls } from "./dom_helper.ts";

interface RecordedAnchorClick {
  href: string;
  download: string;
  rel: string;
  display: string;
  connected: boolean;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

function createDeferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  let reject: (reason?: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function trackObjectUrls(prefix = "blob:test-") {
  const blobs: Blob[] = [];
  const stub = stubObjectUrls((obj, seq) => {
    if (obj instanceof Blob) {
      blobs.push(obj);
    }
    return `${prefix}${seq}`;
  });
  return { ...stub, blobs };
}

function stubAnchorClick(onClick?: (anchor: HTMLAnchorElement) => void) {
  const origCreateEl = document.createElement.bind(document);
  const clicked: RecordedAnchorClick[] = [];
  const createElOverride = (tag: string, opts?: ElementCreationOptions): HTMLElement => {
    const el = origCreateEl(tag, opts);
    if (tag.toLowerCase() === "a" && el instanceof HTMLAnchorElement) {
      el.click = () => {
        if (onClick) {
          onClick(el);
        } else {
          clicked.push({
            href: el.href,
            download: el.download,
            rel: el.rel,
            display: el.style.display,
            connected: el.isConnected,
          });
        }
      };
    }
    return el;
  };
  const origDescriptor = Object.getOwnPropertyDescriptor(document, "createElement");
  Object.defineProperty(document, "createElement", {
    configurable: true,
    writable: true,
    value: createElOverride,
  });
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    if (origDescriptor) {
      Object.defineProperty(document, "createElement", origDescriptor);
    } else {
      Reflect.deleteProperty(document, "createElement");
    }
  };
  cleanups.push(restore);
  return { clicked, restore };
}

function disableCreateObjectUrl(): () => void {
  const origDescriptor = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: undefined,
  });
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    if (origDescriptor) {
      Object.defineProperty(URL, "createObjectURL", origDescriptor);
    } else {
      Reflect.deleteProperty(URL, "createObjectURL");
    }
  };
  cleanups.push(restore);
  return restore;
}

describe("slugifyFilename and buildReportFilename", () => {
  test("slugifies diacritics, punctuation, and whitespace with growbox fallback", () => {
    assert.equal(slugifyFilename("Blütezelt #1"), "blutezelt-1");
    assert.equal(slugifyFilename("  Café_Über / 2026  "), "cafe-uber-2026");
    assert.equal(slugifyFilename("!!!"), "growbox");
    assert.equal(slugifyFilename("   "), "growbox");
    assert.equal(slugifyFilename(""), "growbox");
  });

  test("builds report filenames with format extensions, defaults, and invalid-date fallback", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T08:00:00Z"));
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
    assert.equal(
      buildReportFilename("!!!", "", "markdown", fixedDate),
      "kraut-control-growbox-growbox-2026-12-14.md",
    );

    assert.equal(buildReportFilename("Tent A"), "kraut-control-tent-a-current-2026-12-20.md");
    assert.equal(
      buildReportFilename("Tent A", "latest", "json", new Date("invalid")),
      "kraut-control-tent-a-latest-2026-12-20.json",
    );
  });
});

describe("serializeExportResponse", () => {
  test("extracts canonical markdown content and ignores legacy or non-string fields", () => {
    assert.deepEqual(serializeExportResponse({ response: { content: "# Report" } }, "markdown"), {
      content: "# Report",
      mimeType: "text/markdown;charset=utf-8",
      ext: "md",
    });
    assert.deepEqual(serializeExportResponse({ content: "# Unwrapped" }, "markdown"), {
      content: "# Unwrapped",
      mimeType: "text/markdown;charset=utf-8",
      ext: "md",
    });
    assert.equal(serializeExportResponse({ response: { markdown: "# Legacy MD" } }).content, "");
    assert.equal(serializeExportResponse({ response: { content: 42 } }, "markdown").content, "");
    assert.equal(serializeExportResponse(null, "markdown").content, "");
    assert.equal(serializeExportResponse(undefined).content, "");
  });

  test("serializes JSON responses with 2-space indentation, trailing newline, and nullish fallback", () => {
    const payload = { format: "json", runs: [{ id: "run-1", active: true }] };
    assert.deepEqual(serializeExportResponse({ response: payload }, "json"), {
      content: `${JSON.stringify(payload, null, 2)}\n`,
      mimeType: "application/json;charset=utf-8",
      ext: "json",
    });
    assert.equal(
      serializeExportResponse({ format: "json" }, "json").content,
      '{\n  "format": "json"\n}\n',
    );
    assert.equal(serializeExportResponse(undefined, "json").content, "{}\n");
    assert.equal(serializeExportResponse({ response: null }, "json").content, "{}\n");
  });
});

describe("parseContentDispositionFilename", () => {
  test("extracts RFC 5987 filename*, quoted, and bare filenames with proper precedence", () => {
    assert.equal(parseContentDispositionFilename(null), null);
    assert.equal(parseContentDispositionFilename(undefined), null);
    assert.equal(parseContentDispositionFilename(""), null);
    assert.equal(parseContentDispositionFilename("inline"), null);

    assert.equal(
      parseContentDispositionFilename("attachment; filename*=UTF-8''bl%C3%BCte%20report.zip"),
      "blüte report.zip",
    );
    assert.equal(
      parseContentDispositionFilename("attachment; filename*=UTF-8'de'Fr%C3%BChjahr.zip"),
      "Frühjahr.zip",
    );
    assert.equal(
      parseContentDispositionFilename(
        "attachment; filename=\"fallback.zip\"; filename*=UTF-8''preferred.zip",
      ),
      "preferred.zip",
    );
    // Malformed percent encoding falls back to the raw trimmed value.
    assert.equal(
      parseContentDispositionFilename("attachment; filename*=UTF-8''bad%E0%A4%A.zip"),
      "bad%E0%A4%A.zip",
    );
    assert.equal(
      parseContentDispositionFilename('attachment; filename="quoted-report.zip"'),
      "quoted-report.zip",
    );
    assert.equal(parseContentDispositionFilename('attachment; filename="a\\"b.zip"'), "ab.zip");
    assert.equal(
      parseContentDispositionFilename("attachment; filename=bare-report.zip; size=42"),
      "bare-report.zip",
    );
  });

  test("sanitizes path traversal, control/bidi chars, reserved names, and blank values", () => {
    assert.equal(
      parseContentDispositionFilename('attachment; filename="../../etc/evil.zip"'),
      "evil.zip",
    );
    assert.equal(
      parseContentDispositionFilename('attachment; filename="C:\\temp\\grow\x00.zip"'),
      "grow.zip",
    );
    assert.equal(
      parseContentDispositionFilename('attachment; filename="report\u202ezip.txt"'),
      "reportzip.txt",
    );
    assert.equal(
      parseContentDispositionFilename('attachment; filename="...hidden.zip"'),
      "hidden.zip",
    );
    assert.equal(
      parseContentDispositionFilename('attachment; filename="bad<name>|*?.zip"'),
      "badname.zip",
    );
    assert.equal(parseContentDispositionFilename('attachment; filename="CON.zip"'), null);
    assert.equal(parseContentDispositionFilename('attachment; filename="nul"'), null);
    assert.equal(parseContentDispositionFilename('attachment; filename="   "'), null);
    assert.equal(parseContentDispositionFilename('attachment; filename=".."'), null);
  });
});

describe("triggerBlobDownload and triggerBrowserDownload", () => {
  test("creates a hidden connected anchor, verifies blob payload, and defers ObjectURL revocation", async () => {
    vi.useFakeTimers();
    const { created, revoked, blobs } = trackObjectUrls("blob:dl-");
    const anchorStub = stubAnchorClick();

    const bytes = triggerBrowserDownload({
      content: "# Blüte 🌱",
      mimeType: "text/markdown;charset=utf-8",
      filename: "hi.md",
    });

    assert.equal(bytes, new Blob(["# Blüte 🌱"]).size);
    assert.deepEqual(created, ["blob:dl-1"]);
    assert.equal(blobs.length, 1);
    assert.equal(blobs[0].type, "text/markdown;charset=utf-8");
    assert.equal(await blobs[0].text(), "# Blüte 🌱");
    assert.deepEqual(anchorStub.clicked, [
      {
        href: "blob:dl-1",
        download: "hi.md",
        rel: "noopener",
        display: "none",
        connected: true,
      },
    ]);
    assert.equal(document.body.querySelectorAll("a").length, 0);

    vi.advanceTimersByTime(999);
    assert.deepEqual(revoked, []);
    vi.advanceTimersByTime(1);
    assert.deepEqual(revoked, ["blob:dl-1"]);
  });

  test("triggerBlobDownload sanitizes unsafe filenames and honors custom or invalid revoke delays", () => {
    vi.useFakeTimers();
    const { revoked } = trackObjectUrls("blob:raw-");
    const anchorStub = stubAnchorClick();

    triggerBlobDownload(new Blob(["abc"]), "../CON.zip", 5_000);
    triggerBlobDownload(new Blob(["def"]), "valid.bin", -50);

    assert.equal(anchorStub.clicked[0].download, "download");
    assert.equal(anchorStub.clicked[1].download, "valid.bin");

    // Negative delay falls back to the 1000ms default; custom 5000ms delay stays alive longer.
    vi.advanceTimersByTime(1_000);
    assert.deepEqual(revoked, ["blob:raw-2"]);
    vi.advanceTimersByTime(4_000);
    assert.deepEqual(revoked, ["blob:raw-2", "blob:raw-1"]);
  });

  test("revokes ObjectURL synchronously when setTimeout is unavailable", () => {
    const { revoked } = trackObjectUrls("blob:sync-");
    stubAnchorClick();
    vi.stubGlobal("setTimeout", undefined);

    triggerBrowserDownload({
      content: "{}",
      mimeType: "application/json",
      filename: "sync.json",
    });

    assert.deepEqual(revoked, ["blob:sync-1"]);
  });

  test("removes temporary anchor and revokes ObjectURL immediately without pending timer on click error", () => {
    vi.useFakeTimers();
    const { revoked } = trackObjectUrls("blob:err-");
    const beforeAnchors = document.body.querySelectorAll("a").length;
    stubAnchorClick(() => {
      throw new Error("blocked popup");
    });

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
    assert.deepEqual(revoked, ["blob:err-1"]);
    assert.equal(vi.getTimerCount(), 0);
  });

  test("throws when browser download APIs are unavailable", () => {
    const restoreUrl = disableCreateObjectUrl();
    assert.throws(
      () =>
        triggerBrowserDownload({
          content: "x",
          mimeType: "text/plain",
          filename: "x.txt",
        }),
      /Browser download API unavailable\./,
    );
    assert.throws(
      () => triggerBlobDownload(new Blob(["x"]), "x.txt"),
      /Browser download API unavailable\./,
    );
    restoreUrl();

    vi.stubGlobal("Blob", undefined);
    assert.throws(
      () =>
        triggerBrowserDownload({
          content: "x",
          mimeType: "text/plain",
          filename: "x.txt",
        }),
      /Browser download API unavailable\./,
    );
  });
});

describe("downloadGrowZip", () => {
  test("downloads via fetchWithAuth, uses Content-Disposition filename, and keeps ObjectURL alive for 30s", async () => {
    vi.useFakeTimers();
    const { revoked, blobs } = trackObjectUrls("blob:zip-");
    const anchorStub = stubAnchorClick();
    const fetchedPaths: string[] = [];

    const { hass, wsCalls } = createMockHass({
      fetchWithAuth: async (path: string) => {
        fetchedPaths.push(path);
        return new Response("ZIPDATA", {
          status: 200,
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": 'attachment; filename="tent-archive.zip"',
          },
        });
      },
    });

    const res = await downloadGrowZip(hass, { url: "/api/kraut_control/export_zip/e1/current" });

    assert.deepEqual(fetchedPaths, ["/api/kraut_control/export_zip/e1/current"]);
    assert.equal(wsCalls.length, 0);
    assert.deepEqual(res, { filename: "tent-archive.zip", bytes: 7 });
    assert.equal(blobs.length, 1);
    assert.equal(await blobs[0].text(), "ZIPDATA");
    assert.deepEqual(anchorStub.clicked, [
      {
        href: "blob:zip-1",
        download: "tent-archive.zip",
        rel: "noopener",
        display: "none",
        connected: true,
      },
    ]);

    // ZIP downloads keep ObjectURL alive beyond 1s for Safari/iOS WebView handoff.
    vi.advanceTimersByTime(29_999);
    assert.deepEqual(revoked, []);
    vi.advanceTimersByTime(1);
    assert.deepEqual(revoked, ["blob:zip-1"]);
  });

  test("falls back to auth/sign_path + same-origin fetch when fetchWithAuth is unavailable", async () => {
    vi.useFakeTimers();
    const { revoked } = trackObjectUrls("blob:signed-");
    const anchorStub = stubAnchorClick();
    const fetchCalls: Array<{ input: string; credentials?: RequestCredentials }> = [];

    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      fetchCalls.push({ input: String(input), credentials: init?.credentials });
      return new Response("PKZIP", {
        status: 200,
        headers: {
          "Content-Disposition": "attachment; filename*=UTF-8'de'Bl%C3%BCte.zip",
        },
      });
    });

    const { hass, wsCalls } = createMockHass({
      payload: (msg) => ({ path: `${String(msg.path)}&authSig=tok123` }),
    });

    const res = await downloadGrowZip(hass, {
      url: "/api/kraut_control/export_zip/e1/current?resolution=hour#frag",
      statisticsResolution: "day",
    });

    assert.deepEqual(wsCalls, [
      {
        type: "auth/sign_path",
        path: "/api/kraut_control/export_zip/e1/current?resolution=day",
        expires: 120,
      },
    ]);
    assert.deepEqual(fetchCalls, [
      {
        input: "/api/kraut_control/export_zip/e1/current?resolution=day&authSig=tok123",
        credentials: "same-origin",
      },
    ]);
    assert.deepEqual(res, { filename: "Blüte.zip", bytes: 5 });
    assert.equal(anchorStub.clicked[0].download, "Blüte.zip");
    vi.advanceTimersByTime(30_000);
    assert.deepEqual(revoked, ["blob:signed-1"]);

    // Rejects non-local or missing signed path without issuing fetch.
    const { hass: badSignedHass } = createMockHass({
      payload: { path: "https://evil.example/export.zip?authSig=x" },
    });
    await assert.rejects(
      () => downloadGrowZip(badSignedHass, { url: "/api/zip" }),
      /Authenticated HTTP fetch unavailable\./,
    );
    assert.equal(fetchCalls.length, 1);
  });

  test("builds fallback filename from filenameLabel or runSelection and revokes synchronously without setTimeout", async () => {
    const { revoked } = trackObjectUrls("blob:fallback-");
    const anchorStub = stubAnchorClick();
    vi.stubGlobal("setTimeout", undefined);

    const { hass } = createMockHass({
      fetchWithAuth: async () => new Response("1234", { status: 200 }),
    });

    const fromSelection = await downloadGrowZip(hass, {
      url: "/api/zip",
      growboxName: "Flower Tent",
      runSelection: "latest",
      now: new Date("2026-12-14T00:00:00Z"),
    });
    const fromLabel = await downloadGrowZip(hass, {
      url: "/api/zip",
      growboxName: "Flower Tent",
      runSelection: "run-004",
      filenameLabel: "Summer Haze #2",
      now: new Date("2026-12-14T00:00:00Z"),
    });

    assert.deepEqual(fromSelection, {
      filename: "kraut-control-flower-tent-latest-2026-12-14.zip",
      bytes: 4,
    });
    assert.deepEqual(fromLabel, {
      filename: "kraut-control-flower-tent-summer-haze-2-2026-12-14.zip",
      bytes: 4,
    });
    assert.equal(anchorStub.clicked[0].download, fromSelection.filename);
    assert.equal(anchorStub.clicked[1].download, fromLabel.filename);
    assert.deepEqual(revoked, ["blob:fallback-1", "blob:fallback-2"]);
  });

  test("normalizes resolution query params and rejects empty or cross-origin URLs", async () => {
    vi.useFakeTimers();
    trackObjectUrls("blob:url-");
    stubAnchorClick();
    const seenUrls: string[] = [];

    const { hass } = createMockHass({
      fetchWithAuth: async (path: string) => {
        seenUrls.push(path);
        return new Response("PK", { status: 200 });
      },
    });

    for (const badUrl of [
      "",
      "   ",
      "https://evil.example/zip",
      "//evil.example/zip",
      "/\\evil.example/zip",
      "relative/path.zip",
    ]) {
      await assert.rejects(
        () => downloadGrowZip(hass, { url: badUrl }),
        /Missing ZIP export URL\./,
      );
    }
    assert.equal(seenUrls.length, 0);

    await downloadGrowZip(hass, {
      url: "/api/kraut_control/export_zip/e1/current",
    });
    await downloadGrowZip(hass, {
      url: "/api/kraut_control/export_zip/e1/current?resolution=day&foo=1",
      statisticsResolution: "hour",
    });
    await downloadGrowZip(hass, {
      url: "/api/kraut_control/export_zip/e1/current",
      statisticsResolution: "day",
    });
    await downloadGrowZip(hass, {
      url: "/api/kraut_control/export_zip/e1/current?foo=1#ignored",
      statisticsResolution: "day",
    });

    assert.deepEqual(seenUrls, [
      "/api/kraut_control/export_zip/e1/current",
      "/api/kraut_control/export_zip/e1/current?foo=1",
      "/api/kraut_control/export_zip/e1/current?resolution=day",
      "/api/kraut_control/export_zip/e1/current?foo=1&resolution=day",
    ]);
  });

  test("validates auth and browser download availability before issuing requests", async () => {
    await assert.rejects(
      () => downloadGrowZip(null, { url: "/api/zip" }),
      /Authenticated HTTP fetch unavailable\./,
    );
    await assert.rejects(
      () => downloadGrowZip(undefined, { url: "/api/zip" }),
      /Authenticated HTTP fetch unavailable\./,
    );

    vi.stubGlobal("fetch", undefined);
    const { hass: wsOnlyHass, wsCalls } = createMockHass();
    await assert.rejects(
      () => downloadGrowZip(wsOnlyHass, { url: "/api/zip" }),
      /Authenticated HTTP fetch unavailable\./,
    );
    assert.equal(wsCalls.length, 0);
    vi.unstubAllGlobals();

    let fetchCalled = false;
    disableCreateObjectUrl();
    const { hass } = createMockHass({
      fetchWithAuth: async () => {
        fetchCalled = true;
        return new Response("PK", { status: 200 });
      },
    });
    await assert.rejects(
      () => downloadGrowZip(hass, { url: "/api/zip" }),
      /Browser download API unavailable\./,
    );
    assert.equal(fetchCalled, false);
  });

  test("surfaces HTTP/JSON errors, suppresses HTML or oversized bodies, and rejects empty or aborted responses", async () => {
    const { created } = trackObjectUrls("blob:httperr-");
    const anchorStub = stubAnchorClick();
    const withFetch = (handler: () => Promise<Response>) =>
      createMockHass({ fetchWithAuth: handler }).hass;

    const httpErrorCases: Array<{
      body: string;
      status: number;
      contentType?: string;
      expected: string;
    }> = [
      { body: "  Access denied  ", status: 403, expected: "Access denied" },
      {
        body: JSON.stringify({ message: "Session expired" }),
        status: 401,
        contentType: "application/json",
        expected: "Session expired",
      },
      {
        body: JSON.stringify({ error: { message: "Run locked" } }),
        status: 422,
        contentType: "application/json",
        expected: "Run locked",
      },
      { body: "x".repeat(241), status: 500, expected: "HTTP 500" },
      {
        body: "<html><body>Bad Gateway</body></html>",
        status: 502,
        contentType: "text/html; charset=utf-8",
        expected: "HTTP 502",
      },
    ];

    for (const tc of httpErrorCases) {
      await assert.rejects(
        () =>
          downloadGrowZip(
            withFetch(
              async () =>
                new Response(tc.body, {
                  status: tc.status,
                  headers: tc.contentType ? { "Content-Type": tc.contentType } : undefined,
                }),
            ),
            { url: "/api/zip" },
          ),
        { message: tc.expected },
      );
    }

    await assert.rejects(
      () =>
        downloadGrowZip(
          withFetch(async () => {
            const resp = new Response("", { status: 502 });
            resp.text = async () => {
              throw new Error("stream read error");
            };
            return resp;
          }),
          { url: "/api/zip" },
        ),
      { message: "HTTP 502" },
    );

    await assert.rejects(
      () =>
        downloadGrowZip(
          withFetch(async () => new Response(new Uint8Array(0), { status: 200 })),
          { url: "/api/zip" },
        ),
      /Empty ZIP export response\./,
    );

    await assert.rejects(
      () =>
        downloadGrowZip(
          withFetch(async () => {
            throw new DOMException("The operation was aborted.", "AbortError");
          }),
          { url: "/api/zip" },
        ),
      { name: "AbortError" },
    );

    await assert.rejects(
      () =>
        downloadGrowZip(
          withFetch(async () => {
            const resp = new Response("PK", { status: 200 });
            resp.blob = async () => {
              throw new Error("stream aborted");
            };
            return resp;
          }),
          { url: "/api/zip" },
        ),
      { message: "stream aborted" },
    );

    assert.deepEqual(created, []);
    assert.deepEqual(anchorStub.clicked, []);
  });

  test("handles concurrent ZIP downloads independently without URL or filename cross-talk", async () => {
    vi.useFakeTimers();
    const { created, revoked } = trackObjectUrls("blob:conc-zip-");
    const anchorStub = stubAnchorClick();
    const first = createDeferred<Response>();
    const second = createDeferred<Response>();

    const { hass } = createMockHass({
      fetchWithAuth: (path: string) => (path.includes("box-a") ? first.promise : second.promise),
    });

    const p1 = downloadGrowZip(hass, { url: "/api/kraut_control/export_zip/box-a/current" });
    const p2 = downloadGrowZip(hass, { url: "/api/kraut_control/export_zip/box-b/latest" });

    // Resolve out of order: second finishes first, then 10s later first finishes.
    second.resolve(
      new Response("SECOND_ZIP", {
        status: 200,
        headers: { "Content-Disposition": 'attachment; filename="box-b.zip"' },
      }),
    );
    const res2 = await p2;
    vi.advanceTimersByTime(10_000);

    first.resolve(
      new Response("FIRST", {
        status: 200,
        headers: { "Content-Disposition": 'attachment; filename="box-a.zip"' },
      }),
    );
    const res1 = await p1;

    assert.deepEqual(res2, { filename: "box-b.zip", bytes: 10 });
    assert.deepEqual(res1, { filename: "box-a.zip", bytes: 5 });
    assert.deepEqual(created, ["blob:conc-zip-1", "blob:conc-zip-2"]);
    assert.deepEqual(
      anchorStub.clicked.map(({ href, download }) => ({ href, download })),
      [
        { href: "blob:conc-zip-1", download: "box-b.zip" },
        { href: "blob:conc-zip-2", download: "box-a.zip" },
      ],
    );

    // First-completed URL revokes at t=30s; second-completed revokes at t=40s.
    vi.advanceTimersByTime(20_000);
    assert.deepEqual(revoked, ["blob:conc-zip-1"]);
    vi.advanceTimersByTime(10_000);
    assert.deepEqual(revoked, ["blob:conc-zip-1", "blob:conc-zip-2"]);
  });
});

describe("downloadGrowReport", () => {
  test("sends exact export_run_data WS payload and triggers markdown download", async () => {
    vi.useFakeTimers();
    const { created, revoked, blobs } = trackObjectUrls("blob:report-");
    const anchorStub = stubAnchorClick();
    const { hass, wsCalls } = createMockHass({
      payload: { response: { content: "# Interim Report" } },
    });

    const res = await downloadGrowReport(hass, {
      entityId: "sensor.flower_controller_status",
      growboxName: "Flower Tent",
      runSelection: "current",
      format: "markdown",
      now: new Date("2026-12-14T12:00:00Z"),
    });

    assert.deepEqual(wsCalls, [
      {
        type: "call_service",
        domain: "kraut_control",
        service: "export_run_data",
        target: { entity_id: "sensor.flower_controller_status" },
        service_data: {
          run_selection: "current",
          format: "markdown",
          include_statistics: true,
          include_timelapse: false,
          save_to_file: false,
        },
        return_response: true,
      },
    ]);
    assert.deepEqual(res, {
      filename: "kraut-control-flower-tent-current-2026-12-14.md",
      bytes: "# Interim Report".length,
    });
    assert.deepEqual(created, ["blob:report-1"]);
    assert.equal(blobs.length, 1);
    assert.equal(blobs[0].type, "text/markdown;charset=utf-8");
    assert.equal(await blobs[0].text(), "# Interim Report");
    assert.deepEqual(anchorStub.clicked, [
      {
        href: "blob:report-1",
        download: "kraut-control-flower-tent-current-2026-12-14.md",
        rel: "noopener",
        display: "none",
        connected: true,
      },
    ]);
    assert.equal(document.body.querySelectorAll("a").length, 0);

    vi.advanceTimersByTime(1_000);
    assert.deepEqual(revoked, ["blob:report-1"]);
  });

  test("normalizes entityId, runSelection, format, filenameLabel, and statisticsResolution", async () => {
    vi.useFakeTimers();
    const { blobs } = trackObjectUrls("blob:norm-");
    stubAnchorClick();
    const { hass, wsCalls } = createMockHass({
      payload: { response: { format: "json", ok: true } },
    });
    const fixedDate = new Date("2026-12-14T12:00:00Z");

    const jsonRes = await downloadGrowReport(hass, {
      entityId: "  sensor.box  ",
      growboxName: "Tent",
      runSelection: "RUN-12",
      filenameLabel: "Batch Alpha",
      format: "json",
      statisticsResolution: "day",
      now: fixedDate,
    });
    await downloadGrowReport(hass, {
      entityId: "sensor.box",
      runSelection: "bogus-value",
      now: fixedDate,
    });
    await downloadGrowReport(hass, {
      entityId: "sensor.box",
      runSelection: "all",
      now: fixedDate,
    });
    await downloadGrowReport(hass, {
      entityId: "sensor.box",
      runSelection: "latest",
      now: fixedDate,
    });
    await downloadGrowReport(hass, {
      entityId: "sensor.box",
      runSelection: "",
      statisticsResolution: "hour",
      now: fixedDate,
    });

    assert.equal(jsonRes.filename, "kraut-control-tent-batch-alpha-2026-12-14.json");
    assert.equal(blobs[0].type, "application/json;charset=utf-8");
    assert.deepEqual(JSON.parse(await blobs[0].text()), { format: "json", ok: true });

    assert.deepEqual(wsCalls[0], {
      type: "call_service",
      domain: "kraut_control",
      service: "export_run_data",
      target: { entity_id: "sensor.box" },
      service_data: {
        run_selection: "run-12",
        format: "json",
        include_statistics: true,
        include_timelapse: false,
        save_to_file: false,
        statistics_resolution: "day",
      },
      return_response: true,
    });
    const baseMarkdownServiceData = {
      format: "markdown",
      include_statistics: true,
      include_timelapse: false,
      save_to_file: false,
    };
    assert.deepEqual(wsCalls[1].service_data, {
      ...baseMarkdownServiceData,
      run_selection: "current",
    });
    assert.deepEqual(wsCalls[2].service_data, {
      ...baseMarkdownServiceData,
      run_selection: "all",
    });
    assert.deepEqual(wsCalls[3].service_data, {
      ...baseMarkdownServiceData,
      run_selection: "latest",
    });
    assert.deepEqual(wsCalls[4].service_data, {
      ...baseMarkdownServiceData,
      run_selection: "current",
      statistics_resolution: "hour",
    });
  });

  test("reports UTF-8 byte length rather than UTF-16 code units", async () => {
    vi.useFakeTimers();
    const { blobs } = trackObjectUrls("blob:utf8-");
    stubAnchorClick();
    const markdown = "# Blüte 🌱";
    const { hass } = createMockHass({
      payload: { response: { content: markdown } },
    });

    const utf8Res = await downloadGrowReport(hass, {
      entityId: "sensor.box",
      format: "markdown",
    });

    assert.equal(utf8Res.bytes, new Blob([markdown]).size);
    assert.ok(utf8Res.bytes > markdown.length);
    assert.equal(await blobs[0].text(), markdown);
  });

  test("validates inputs and browser APIs before calling WS and propagates WS failures", async () => {
    await assert.rejects(
      () => downloadGrowReport(null, { entityId: "sensor.x" }),
      /Home Assistant WebSocket connection unavailable\./,
    );
    await assert.rejects(
      () => downloadGrowReport(undefined, { entityId: "sensor.x" }),
      /Home Assistant WebSocket connection unavailable\./,
    );

    const { hass, wsCalls } = createMockHass({
      payload: { response: { content: "# OK" } },
    });
    await assert.rejects(
      () => downloadGrowReport(hass, { entityId: "" }),
      /Missing growbox status entity\./,
    );
    await assert.rejects(
      () => downloadGrowReport(hass, { entityId: "   " }),
      /Missing growbox status entity\./,
    );
    assert.equal(wsCalls.length, 0);

    const restoreUrl = disableCreateObjectUrl();
    await assert.rejects(
      () => downloadGrowReport(hass, { entityId: "sensor.x" }),
      /Browser download API unavailable\./,
    );
    assert.equal(wsCalls.length, 0);
    restoreUrl();

    const { created } = trackObjectUrls("blob:wsfail-");
    const anchorStub = stubAnchorClick();
    const { hass: failingHass } = createMockHass({
      callWS: async () => {
        throw new Error("WS disconnected");
      },
    });
    await assert.rejects(() => downloadGrowReport(failingHass, { entityId: "sensor.x" }), {
      message: "WS disconnected",
    });
    assert.deepEqual(created, []);
    assert.deepEqual(anchorStub.clicked, []);
  });

  test("handles concurrent report downloads independently", async () => {
    vi.useFakeTimers();
    const { created, revoked, blobs } = trackObjectUrls("blob:conc-rep-");
    const anchorStub = stubAnchorClick();
    const mdDeferred = createDeferred<unknown>();
    const jsonDeferred = createDeferred<unknown>();

    const { hass } = createMockHass({
      callWS: (msg) => {
        const svcData = msg.service_data;
        const isJson =
          svcData !== null &&
          typeof svcData === "object" &&
          "format" in svcData &&
          svcData.format === "json";
        return isJson ? jsonDeferred.promise : mdDeferred.promise;
      },
    });
    const fixedDate = new Date("2026-12-14T12:00:00Z");

    const pMd = downloadGrowReport(hass, {
      entityId: "sensor.box",
      growboxName: "Tent A",
      format: "markdown",
      now: fixedDate,
    });
    const pJson = downloadGrowReport(hass, {
      entityId: "sensor.box",
      growboxName: "Tent B",
      format: "json",
      now: fixedDate,
    });

    jsonDeferred.resolve({ response: { run: 2 } });
    const jsonRes = await pJson;
    mdDeferred.resolve({ response: { content: "# Tent A" } });
    const mdRes = await pMd;

    assert.equal(jsonRes.filename, "kraut-control-tent-b-current-2026-12-14.json");
    assert.equal(mdRes.filename, "kraut-control-tent-a-current-2026-12-14.md");
    assert.deepEqual(created, ["blob:conc-rep-1", "blob:conc-rep-2"]);
    assert.equal(blobs[0].type, "application/json;charset=utf-8");
    assert.equal(blobs[1].type, "text/markdown;charset=utf-8");
    assert.deepEqual(
      anchorStub.clicked.map(({ href, download }) => ({ href, download })),
      [
        { href: "blob:conc-rep-1", download: jsonRes.filename },
        { href: "blob:conc-rep-2", download: mdRes.filename },
      ],
    );

    vi.advanceTimersByTime(1_000);
    assert.deepEqual(revoked, ["blob:conc-rep-1", "blob:conc-rep-2"]);
  });
});

describe("error localization and custom errorMessages", () => {
  test("resolves DE and EN error codes from lang, hass.locale, and hass.language with precedence", async () => {
    await assert.rejects(
      () => downloadGrowZip(null, { url: "/api/zip", lang: "de" }),
      /Authentifizierter HTTP-Abruf nicht verfügbar\./,
    );
    await assert.rejects(
      () => downloadGrowZip(null, { url: "/api/zip", lang: "fr" }),
      /Authenticated HTTP fetch unavailable\./,
    );

    // Explicit lang takes precedence over hass.locale.language.
    vi.stubGlobal("fetch", undefined);
    const { hass: deLocaleHass } = createMockHass({ locale: { language: "de-DE" } });
    await assert.rejects(
      () => downloadGrowZip(deLocaleHass, { url: "/api/zip" }),
      /Authentifizierter HTTP-Abruf nicht verfügbar\./,
    );
    await assert.rejects(
      () => downloadGrowZip(deLocaleHass, { url: "/api/zip", lang: "en" }),
      /Authenticated HTTP fetch unavailable\./,
    );
    vi.unstubAllGlobals();

    const { hass: deLangHass } = createMockHass({
      language: "de",
      locale: undefined,
      fetchWithAuth: async () => new Response(new Uint8Array(0), { status: 200 }),
    });
    await assert.rejects(() => downloadGrowZip(deLangHass, { url: "" }), /ZIP-Export-URL fehlt\./);
    await assert.rejects(
      () => downloadGrowZip(deLangHass, { url: "/api/zip" }),
      /Leere ZIP-Export-Antwort\./,
    );

    await assert.rejects(
      () => downloadGrowReport(null, { entityId: "sensor.x", lang: "de" }),
      /Home-Assistant-WebSocket-Verbindung nicht verfügbar\./,
    );
    const { hass: deAtHass } = createMockHass({ locale: { language: "de-AT" } });
    await assert.rejects(
      () => downloadGrowReport(deAtHass, { entityId: "" }),
      /Growbox-Statusentität fehlt\./,
    );

    disableCreateObjectUrl();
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
    await assert.rejects(
      () => downloadGrowZip(deLangHass, { url: "/api/zip" }),
      /Browser-Download-API nicht verfügbar\./,
    );
  });

  test("honors custom errorMessages overrides over built-in DE/EN defaults", async () => {
    await assert.rejects(
      () =>
        downloadGrowZip(null, {
          url: "/api/zip",
          lang: "de",
          errorMessages: { export_fetch_unavailable: "Custom fetch error" },
        }),
      { message: "Custom fetch error" },
    );

    const { hass } = createMockHass({
      fetchWithAuth: async () => new Response(new Uint8Array(0), { status: 200 }),
    });
    await assert.rejects(
      () =>
        downloadGrowZip(hass, {
          url: "",
          lang: "de",
          errorMessages: { export_missing_url: "Custom URL error" },
        }),
      { message: "Custom URL error" },
    );
    await assert.rejects(
      () =>
        downloadGrowZip(hass, {
          url: "/api/zip",
          lang: "de",
          errorMessages: { export_empty_response: "Custom empty ZIP error" },
        }),
      { message: "Custom empty ZIP error" },
    );

    await assert.rejects(
      () =>
        downloadGrowReport(null, {
          entityId: "sensor.x",
          lang: "en",
          errorMessages: { export_ws_unavailable: "Custom WS error" },
        }),
      { message: "Custom WS error" },
    );
    await assert.rejects(
      () =>
        downloadGrowReport(hass, {
          entityId: "",
          lang: "de",
          errorMessages: { export_missing_entity: "Custom entity error" },
        }),
      { message: "Custom entity error" },
    );

    disableCreateObjectUrl();
    assert.throws(
      () =>
        triggerBrowserDownload({
          content: "x",
          mimeType: "text/plain",
          filename: "x.txt",
          lang: "en",
          errorMessages: { export_browser_unavailable: "Custom browser error" },
        }),
      { message: "Custom browser error" },
    );
  });
});
