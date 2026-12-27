import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import {
  buildReportFilename,
  downloadGrowReport,
  downloadGrowZip,
  parseContentDispositionFilename,
  serializeExportResponse,
  triggerBlobDownload,
  triggerBrowserDownload,
} from "../src/export_client.ts";
import type { HomeAssistant } from "../src/types.ts";
import { stubObjectUrls } from "./dom_helper.ts";

function stubAnchorCreation(
  onAnchor?: (anchor: HTMLAnchorElement) => void,
  options?: { throwOnCreate?: Error },
) {
  const origCreateEl = document.createElement.bind(document);
  const clicked: Array<{ href: string; download: string }> = [];
  document.createElement = ((tag: string, opts?: ElementCreationOptions) => {
    if (options?.throwOnCreate && String(tag).toLowerCase() === "a") {
      throw options.throwOnCreate;
    }
    const el = origCreateEl(tag, opts);
    if (String(tag).toLowerCase() === "a") {
      const anchor = el as HTMLAnchorElement;
      anchor.click = () => {
        clicked.push({ href: anchor.href, download: anchor.download });
      };
      onAnchor?.(anchor);
    }
    return el;
  }) as typeof document.createElement;
  return {
    clicked,
    restore: () => {
      document.createElement = origCreateEl;
    },
  };
}

describe("Content-Disposition parsing and filename sanitization", () => {
  test("handles RFC 5987 language tags, precedence, fallback, quotes, and parameter boundaries", () => {
    assert.equal(
      parseContentDispositionFilename("attachment; filename*=UTF-8'de'Fr%C3%BChjahr%202026.zip"),
      "Frühjahr 2026.zip",
    );
    assert.equal(
      parseContentDispositionFilename(
        "attachment; filename=\"legacy.zip\"; filename*=UTF-8''preferred%20name.zip",
      ),
      "preferred name.zip",
    );
    // Invalid filename* falls back to legacy filename when present
    assert.equal(
      parseContentDispositionFilename(
        "attachment; filename*=UTF-8''..; filename=\"safe-fallback.zip\"",
      ),
      "safe-fallback.zip",
    );
    assert.equal(parseContentDispositionFilename('attachment; filename=""'), null);
    assert.equal(parseContentDispositionFilename('attachment; filename="unclosed.zip'), null);
    assert.equal(
      parseContentDispositionFilename('attachment; filename="a\\"b;c.zip"; size=99'),
      "ab;c.zip",
    );
    assert.equal(
      parseContentDispositionFilename("attachment; filename = spaced-bare.zip ; size=10"),
      "spaced-bare.zip",
    );
    assert.equal(parseContentDispositionFilename('attachment; x-filename="spoof.zip"'), null);
    assert.equal(parseContentDispositionFilename("attachment; myfilename*=UTF-8''spoof.zip"), null);
    assert.equal(
      parseContentDispositionFilename('filename="start-of-header.zip"'),
      "start-of-header.zip",
    );
  });

  test("strips path traversal, control/bidi chars, Windows-illegal chars, reserved names, and overlong names", () => {
    assert.equal(
      parseContentDispositionFilename("attachment; filename*=UTF-8''..%2F..%2Fetc%2Fpasswd"),
      "passwd",
    );
    assert.equal(
      parseContentDispositionFilename("attachment; filename*=UTF-8''dir%2Fsub%2F"),
      null,
    );
    assert.equal(
      parseContentDispositionFilename('attachment; filename="report\u0085\u202epiz.zip"'),
      "reportpiz.zip",
    );
    assert.equal(
      parseContentDispositionFilename('attachment; filename="C:bad<name>|*?.zip..."'),
      "Cbadname.zip",
    );
    assert.equal(parseContentDispositionFilename('attachment; filename="???:::"'), null);
    assert.equal(parseContentDispositionFilename('attachment; filename=". . ."'), null);

    for (const reserved of [
      "CON",
      "con.zip",
      "PRN .zip",
      "AUX.",
      "NUL.tar.gz",
      "COM1",
      "com9.zip",
      "LPT1.txt",
      "lpt9",
    ]) {
      assert.equal(
        parseContentDispositionFilename(`attachment; filename="${reserved}"`),
        null,
        `Expected ${reserved} to be rejected`,
      );
    }
    for (const allowed of ["contest.zip", "console.zip", "com10.zip", "nullify.zip"]) {
      assert.equal(parseContentDispositionFilename(`attachment; filename="${allowed}"`), allowed);
    }

    const maxLen = `${"a".repeat(251)}.zip`;
    assert.equal(maxLen.length, 255);
    assert.equal(parseContentDispositionFilename(`attachment; filename="${maxLen}"`), maxLen);
    assert.equal(
      parseContentDispositionFilename(`attachment; filename="${"a".repeat(252)}.zip"`),
      null,
    );
  });
});

describe("Blob download lifecycle and DOM guards", () => {
  test("revokes ObjectURL immediately without pending timer when createElement or click throws", () => {
    const { revoked } = stubObjectUrls("blob:fail-");
    vi.useFakeTimers();
    try {
      const throwClickStub = stubAnchorCreation((anchor) => {
        anchor.click = () => {
          throw new Error("popup blocked");
        };
      });
      try {
        assert.throws(
          () => triggerBlobDownload(new Blob(["abc"]), "report.md", 30_000),
          /popup blocked/,
        );
        assert.deepEqual(revoked, ["blob:fail-1"]);
        assert.equal(vi.getTimerCount(), 0);
      } finally {
        throwClickStub.restore();
      }

      const throwCreateStub = stubAnchorCreation(undefined, {
        throwOnCreate: new Error("dom unavailable"),
      });
      try {
        assert.throws(
          () => triggerBlobDownload(new Blob(["abc"]), "report.md", 30_000),
          /dom unavailable/,
        );
        assert.deepEqual(revoked, ["blob:fail-1", "blob:fail-2"]);
        assert.equal(vi.getTimerCount(), 0);
      } finally {
        throwCreateStub.restore();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  test("revokes ObjectURL even when anchor.remove throws and handles missing document.body", () => {
    const { revoked } = stubObjectUrls("blob:dom-");
    const origBody = Object.getOwnPropertyDescriptor(Document.prototype, "body");
    const origDocEl = Object.getOwnPropertyDescriptor(Document.prototype, "documentElement");

    // 1) anchor.remove() throws -> ObjectURL is still revoked
    vi.useFakeTimers();
    const removeThrowStub = stubAnchorCreation((anchor) => {
      anchor.remove = () => {
        throw new Error("remove failed");
      };
    });
    try {
      assert.throws(() => triggerBlobDownload(new Blob(["x"]), "a.txt", 500), /remove failed/);
      vi.advanceTimersByTime(500);
      assert.deepEqual(revoked, ["blob:dom-1"]);
    } finally {
      removeThrowStub.restore();
      vi.useRealTimers();
    }

    // 2) document.body === null falls back to document.documentElement; both null still clicks
    const anchorStub = stubAnchorCreation();
    try {
      Object.defineProperty(document, "body", { configurable: true, get: () => null });
      triggerBlobDownload(new Blob(["y"]), "../CON.zip", -10);
      assert.equal(anchorStub.clicked.at(-1)?.download, "download");

      Object.defineProperty(document, "documentElement", { configurable: true, get: () => null });
      triggerBlobDownload(new Blob(["z"]), "ok.txt", Number.NaN);
      assert.equal(anchorStub.clicked.at(-1)?.download, "ok.txt");
    } finally {
      if (origBody) {
        Object.defineProperty(document, "body", origBody);
      } else {
        delete (document as unknown as Record<string, unknown>).body;
      }
      if (origDocEl) {
        Object.defineProperty(document, "documentElement", origDocEl);
      } else {
        delete (document as unknown as Record<string, unknown>).documentElement;
      }
      anchorStub.restore();
    }
    // 3) Scheduled revocation timer is unref'd so Node test runners never hang
    let unrefCalled = false;
    let scheduledFn: (() => void) | null = null;
    const prevRevokedLen = revoked.length;
    const unrefAnchorStub = stubAnchorCreation();
    vi.stubGlobal("setTimeout", (fn: () => void) => {
      scheduledFn = fn;
      return {
        unref() {
          unrefCalled = true;
        },
      };
    });
    try {
      triggerBlobDownload(new Blob(["t"]), "timer.txt", 250);
      assert.equal(unrefCalled, true);
      assert.ok(scheduledFn);
      (scheduledFn as () => void)();
      assert.equal(revoked.length, prevRevokedLen + 1);
    } finally {
      vi.unstubAllGlobals();
      unrefAnchorStub.restore();
    }
  });

  test("guards missing Blob and URL APIs in triggerBlobDownload and triggerBrowserDownload", () => {
    const origCreate = URL.createObjectURL;
    try {
      URL.createObjectURL = undefined as unknown as typeof URL.createObjectURL;
      assert.throws(
        () => triggerBlobDownload(new Blob(["x"]), "a.txt"),
        /Browser download API unavailable/,
      );
    } finally {
      URL.createObjectURL = origCreate;
    }

    vi.stubGlobal("Blob", undefined);
    try {
      assert.throws(
        () =>
          triggerBrowserDownload({
            content: "hello",
            mimeType: "text/plain",
            filename: "a.txt",
          }),
        /Browser download API unavailable/,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("downloadGrowZip auth fallback, URL safety, error parsing, and empty/network handling", () => {
  test("falls back to auth/sign_path + fetch when fetchWithAuth is unavailable", async () => {
    stubObjectUrls("blob:signed-");
    const anchorStub = stubAnchorCreation();
    const wsCalls: Array<Record<string, unknown>> = [];
    const fetchCalls: Array<{ input: string; init?: RequestInit }> = [];

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      fetchCalls.push({ input: String(input), init });
      return {
        ok: true,
        status: 200,
        headers: {
          get: (name: string) =>
            name.toLowerCase() === "content-disposition"
              ? "attachment; filename*=UTF-8'de'Bl%C3%BCte.zip"
              : null,
        },
        blob: async () => new Blob(["PKZIP"], { type: "application/zip" }),
      } as unknown as Response;
    }) as typeof fetch;

    try {
      const hass: HomeAssistant = {
        callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
          wsCalls.push(msg);
          return { path: `${String(msg.path)}&authSig=signed-tok` } as T;
        },
      };
      const res = await downloadGrowZip(hass, {
        url: "/api/kraut_control/export_zip/e1/current?resolution=hour#ignored",
        statisticsResolution: "day",
      });
      assert.equal(wsCalls.length, 1);
      assert.deepEqual(wsCalls[0], {
        type: "auth/sign_path",
        path: "/api/kraut_control/export_zip/e1/current?resolution=day",
        expires: 120,
      });
      assert.equal(fetchCalls.length, 1);
      assert.equal(
        fetchCalls[0].input,
        "/api/kraut_control/export_zip/e1/current?resolution=day&authSig=signed-tok",
      );
      assert.equal(fetchCalls[0].init?.credentials, "same-origin");
      assert.equal(res.filename, "Blüte.zip");
      assert.equal(res.bytes, 5);

      // External or protocol-relative signed paths are rejected
      const badSignedHass: HomeAssistant = {
        callWS: async <T = unknown>(): Promise<T> =>
          ({ path: "https://evil.example/export.zip?authSig=x" }) as T,
      };
      await assert.rejects(
        () => downloadGrowZip(badSignedHass, { url: "/api/zip" }),
        /Authenticated HTTP fetch unavailable/,
      );

      // Missing fetch without fetchWithAuth rejects cleanly
      vi.stubGlobal("fetch", undefined);
      try {
        await assert.rejects(
          () => downloadGrowZip(hass, { url: "/api/zip" }),
          /Authenticated HTTP fetch unavailable/,
        );
      } finally {
        vi.unstubAllGlobals();
      }
    } finally {
      globalThis.fetch = origFetch;
      anchorStub.restore();
    }
  });

  test("rejects unsafe/non-local URLs and strips stale resolution=day when hour is selected", async () => {
    stubObjectUrls("blob:url-");
    const anchorStub = stubAnchorCreation();
    const seenUrls: string[] = [];
    const hass: HomeAssistant = {
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
      fetchWithAuth: async (path: string) => {
        seenUrls.push(path);
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          blob: async () => new Blob(["PK"]),
        } as unknown as Response;
      },
    };
    try {
      for (const badUrl of [
        "   ",
        "https://evil.example/zip",
        "//evil.example/zip",
        "/\\evil.example/zip",
        "//[bad",
        "relative/path.zip",
      ]) {
        await assert.rejects(
          () => downloadGrowZip(hass, { url: badUrl }),
          /Missing ZIP export URL/,
          `Expected ${badUrl} to be rejected`,
        );
      }

      const res = await downloadGrowZip(hass, {
        url: "/api/kraut_control/export_zip/e1/current?resolution=day&foo=1",
        statisticsResolution: "hour",
        growboxName: "Tent",
        runSelection: "run-003",
        filenameLabel: "   ",
        now: new Date("invalid"),
      });
      assert.deepEqual(seenUrls, ["/api/kraut_control/export_zip/e1/current?foo=1"]);
      assert.match(res.filename, /^kraut-control-tent-run-003-\d{4}-\d{2}-\d{2}\.zip$/);
    } finally {
      anchorStub.restore();
    }
  });

  test("extracts JSON error messages, suppresses HTML pages, rejects empty blobs, and propagates network errors", async () => {
    const { created } = stubObjectUrls("blob:err-");
    const anchorStub = stubAnchorCreation();
    const makeZipHass = (resp: Response | (() => Promise<Response>)): HomeAssistant => ({
      callWS: async <T = unknown>(): Promise<T> => ({}) as T,
      fetchWithAuth: typeof resp === "function" ? resp : async () => resp,
    });
    const fakeErrResp = (status: number, body: string, contentType?: string | null): Response =>
      ({
        ok: false,
        status,
        headers:
          contentType === undefined
            ? undefined
            : { get: (k: string) => (k.toLowerCase() === "content-type" ? contentType : null) },
        text: async () => body,
      }) as unknown as Response;

    try {
      await assert.rejects(
        () =>
          downloadGrowZip(
            makeZipHass(fakeErrResp(401, '{"message":"Session expired"}', "application/json")),
            { url: "/api/zip" },
          ),
        { message: "Session expired" },
      );
      await assert.rejects(
        () =>
          downloadGrowZip(makeZipHass(fakeErrResp(400, '{"message":"  ","error":"Bad run"}')), {
            url: "/api/zip",
          }),
        { message: "Bad run" },
      );
      await assert.rejects(
        () =>
          downloadGrowZip(makeZipHass(fakeErrResp(404, '{"detail":"Run not found"}')), {
            url: "/api/zip",
          }),
        { message: "Run not found" },
      );
      await assert.rejects(
        () =>
          downloadGrowZip(makeZipHass(fakeErrResp(422, '{"error":{"message":"Nested failure"}}')), {
            url: "/api/zip",
          }),
        { message: "Nested failure" },
      );
      await assert.rejects(
        () =>
          downloadGrowZip(
            makeZipHass(fakeErrResp(400, '"Quoted JSON message"', "application/json")),
            { url: "/api/zip" },
          ),
        { message: "Quoted JSON message" },
      );
      // Unusable or oversized JSON payloads and empty bodies fall back to HTTP status
      for (const [status, body, ct] of [
        [400, '""', "application/json"],
        [500, '{"status":500,"error":{"code":500}}', "application/json"],
        [500, '["err"]', "application/json"],
        [500, `{"message":"${"a".repeat(250)}"}`, "application/json"],
        [404, "   ", "text/plain"],
        [502, "<html><body>Bad Gateway</body></html>", "text/html; charset=utf-8"],
        [503, "<!DOCTYPE html><html>Maintenance</html>", null],
      ] as const) {
        await assert.rejects(
          () => downloadGrowZip(makeZipHass(fakeErrResp(status, body, ct)), { url: "/api/zip" }),
          { message: `HTTP ${status}` },
        );
      }
      // Malformed JSON starting with `{` falls through to plaintext handling
      await assert.rejects(
        () =>
          downloadGrowZip(makeZipHass(fakeErrResp(400, "{raw plain error", "text/plain")), {
            url: "/api/zip",
          }),
        { message: "{raw plain error" },
      );

      // Empty ZIP response (0 bytes) rejects in EN/DE and honors custom errorMessages without triggering download
      const emptyResp = {
        ok: true,
        status: 200,
        headers: { get: () => null },
        blob: async () => new Blob([], { type: "application/zip" }),
      } as unknown as Response;
      await assert.rejects(
        () => downloadGrowZip(makeZipHass(emptyResp), { url: "/api/zip" }),
        /Empty ZIP export response\./,
      );
      await assert.rejects(
        () => downloadGrowZip(makeZipHass(emptyResp), { url: "/api/zip", lang: "de" }),
        /Leere ZIP-Export-Antwort\./,
      );
      await assert.rejects(
        () =>
          downloadGrowZip(makeZipHass(emptyResp), {
            url: "/api/zip",
            errorMessages: { export_empty_response: "Custom empty ZIP" },
          }),
        /Custom empty ZIP/,
      );
      assert.equal(anchorStub.clicked.length, 0);

      // Network and mid-stream blob errors propagate cleanly without creating ObjectURLs
      const createdBefore = created.length;
      await assert.rejects(
        () =>
          downloadGrowZip(
            makeZipHass(async () => {
              throw new TypeError("Failed to fetch");
            }),
            { url: "/api/zip" },
          ),
        /Failed to fetch/,
      );
      await assert.rejects(
        () =>
          downloadGrowZip(
            makeZipHass({
              ok: true,
              status: 200,
              headers: { get: () => null },
              blob: async () => {
                throw new Error("Stream aborted");
              },
            } as unknown as Response),
            { url: "/api/zip" },
          ),
        /Stream aborted/,
      );
      assert.equal(created.length, createdBefore);
    } finally {
      anchorStub.restore();
    }
  });
});

describe("downloadGrowReport and serializeExportResponse edge cases", () => {
  test("sanitizes non-object/nullish responses, trims entityId, normalizes runSelection, and guards browser API", async () => {
    assert.equal(serializeExportResponse({ response: null }, "json").content, "{}\n");
    assert.equal(
      serializeExportResponse({ response: { content: { bad: 1 } } }, "markdown").content,
      "",
    );
    assert.equal(serializeExportResponse("primitive", "json").content, "{}\n");
    assert.match(
      buildReportFilename("Tent", "current", "markdown", new Date("invalid")),
      /^kraut-control-tent-current-\d{4}-\d{2}-\d{2}\.md$/,
    );

    stubObjectUrls("blob:rep-");
    const anchorStub = stubAnchorCreation();
    const wsCalls: Array<Record<string, unknown>> = [];
    const hass: HomeAssistant = {
      callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
        wsCalls.push(msg);
        return { response: { content: "# OK" } } as T;
      },
    };
    try {
      await assert.rejects(
        () => downloadGrowReport(hass, { entityId: "   " }),
        /Missing growbox status entity/,
      );

      const res = await downloadGrowReport(hass, {
        entityId: " sensor.tent_status ",
        growboxName: "Tent",
        runSelection: "RUN-007",
        filenameLabel: "   ",
        statisticsResolution: "day",
        now: new Date("2026-12-20T00:00:00Z"),
      });
      assert.deepEqual(wsCalls[0].target, { entity_id: "sensor.tent_status" });
      assert.equal((wsCalls[0].service_data as Record<string, unknown>).run_selection, "run-007");
      assert.equal(
        (wsCalls[0].service_data as Record<string, unknown>).statistics_resolution,
        "day",
      );
      assert.equal(res.filename, "kraut-control-tent-run-007-2026-12-20.md");

      // Browser availability is checked BEFORE issuing a WS service call
      const origCreate = URL.createObjectURL;
      URL.createObjectURL = undefined as unknown as typeof URL.createObjectURL;
      try {
        await assert.rejects(
          () => downloadGrowReport(hass, { entityId: "sensor.tent_status" }),
          /Browser download API unavailable/,
        );
        assert.equal(wsCalls.length, 1);
      } finally {
        URL.createObjectURL = origCreate;
      }
    } finally {
      anchorStub.restore();
    }
  });
});
