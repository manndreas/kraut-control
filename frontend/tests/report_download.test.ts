import assert from "node:assert/strict";
import test from "node:test";

import type { HomeAssistant } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlReportDownloadCard,
  buildReportFilename,
  downloadGrowReport,
  serializeExportResponse,
} = await import("../src/report_download.ts");
const { dismissFallbackToast } = await import("../src/toast.ts");

test("report download helpers and Lit card build filenames, serialize formats, and trigger download", async () => {
  assert.ok(customElements.get("kraut-control-report-download-card"));
  assert.ok(
    window.customCards?.some((c) => c.type === "kraut-control-report-download-card"),
  );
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
    buildReportFilename("Veg Tent", "latest", "csv", fixedDate),
    "kraut-control-veg-tent-latest-2026-12-14.csv",
  );

  const mdSer = serializeExportResponse(
    { response: { content: "# Report" } },
    "markdown",
  );
  assert.equal(mdSer.content, "# Report");
  assert.equal(mdSer.ext, "md");
  const csvSer = serializeExportResponse(
    { response: { csv: "a,b\n1,2" } },
    "csv",
  );
  assert.equal(csvSer.content, "a,b\n1,2");
  const jsonSer = serializeExportResponse(
    { response: { format: "json", runs: [] } },
    "json",
  );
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
    const dlCard = origCreateEl(
      "kraut-control-report-download-card",
    ) as InstanceType<typeof KrautControlReportDownloadCard>;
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
      // W-50: Download success is shown as snackbar toast rather than stuck inline
      assert.ok(toasts.some((m) => m.includes("Heruntergeladen:")));
      assert.ok(!dlCard.shadowRoot?.textContent?.includes("Heruntergeladen:"));
    } finally {
      window.removeEventListener("hass-notification", onToast);
      dismissFallbackToast();
    }
    dlCard.remove();

    // Verify config.language overrides hass.locale.language & found:false does not WS-storm
    let phaseTipCalls = 0;
    const dlEn = origCreateEl(
      "kraut-control-report-download-card",
    ) as InstanceType<typeof KrautControlReportDownloadCard>;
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
