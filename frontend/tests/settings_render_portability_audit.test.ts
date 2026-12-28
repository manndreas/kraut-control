/**
 * Focused accessibility, defensive payload, DOM-ID safety, busy-state, and
 * keyboard-parity tests for `frontend/src/cards/settings/render_portability.ts`.
 */

import { nothing, type ReactiveController, render, type TemplateResult } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type PortabilityHost,
  SettingsPortabilityController,
  type SettingsTranslate,
} from "../src/cards/settings/portability_controller.ts";
import {
  type PortabilityDrawerController,
  portabilityDrawerId,
  renderPortabilityDrawer,
} from "../src/cards/settings/render_portability.ts";
import { tCard } from "../src/cards/shared.ts";
import {
  SETTINGS_CARD_I18N,
  type SettingsCardI18nKey,
} from "../src/generated/i18n/settings_card.ts";
import type {
  HomeAssistant,
  SettingsExportPayload,
  SettingsGrowboxPayload,
  SettingsImportDiffItem,
  SettingsImportResultPayload,
} from "../src/types.ts";
import { makeSettingsGrowbox } from "./fixtures/payloads.ts";

function makeTranslator(lang: "en" | "de" = "en"): SettingsTranslate {
  return (key: SettingsCardI18nKey, params?: Readonly<Record<string, string | number>>): string =>
    tCard(SETTINGS_CARD_I18N, lang, key, params);
}

const tEn = makeTranslator("en");
const tDe = makeTranslator("de");

function makeExportPayload(overrides: Partial<SettingsExportPayload> = {}): SettingsExportPayload {
  return {
    schema_version: 1,
    exported_at_utc: "2026-06-15T12:00:00+00:00",
    growbox: "Kraut Tent A",
    entry_id: "entry_a",
    diff_count: 2,
    diff: { quiet_hours_start: "21:30", fusion_strategy: "worst_case" },
    all_settings: { quiet_hours_start: "21:30", fusion_strategy: "worst_case" },
    ...overrides,
  };
}

function makeDiffItem(overrides: Partial<SettingsImportDiffItem> = {}): SettingsImportDiffItem {
  return {
    key: "quiet_hours_start",
    label: "Quiet-hours start",
    current_display: "22:00",
    next_display: "21:30",
    mid_run_risky: false,
    requires_reload: false,
    ...overrides,
  };
}

function makeImportPreview(
  overrides: Partial<SettingsImportResultPayload> = {},
): SettingsImportResultPayload {
  return {
    ok: true,
    dry_run: true,
    entry_id: "entry_a",
    applied_count: 0,
    skipped_keys: [],
    invalid_keys: {},
    changes: [makeDiffItem()],
    requires_reload: false,
    has_mid_run_risky: false,
    ...overrides,
  };
}

function makeStubController(overrides: Partial<PortabilityDrawerController> = {}) {
  const downloadExportJson = vi.fn<(box: SettingsGrowboxPayload) => void>();
  const copyExportJson = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const setImportText = vi.fn<(text: string) => void>();
  const handleImportFileChange = vi.fn<(ev: Event) => Promise<void>>().mockResolvedValue(undefined);
  const runImport = vi
    .fn<(entryId: string, dryRun: boolean) => Promise<void>>()
    .mockResolvedValue(undefined);
  const requestImportApply =
    vi.fn<(entryId: string, preview: SettingsImportResultPayload) => void>();
  const cancelImportConfirm = vi.fn<(restoreFocus?: boolean) => void>();
  const handleKeydown = vi.fn<(ev: KeyboardEvent) => boolean>().mockReturnValue(false);

  const ctrl: PortabilityDrawerController = {
    openDrawerEntryId: "entry_a",
    exportData: makeExportPayload(),
    exportBusy: false,
    importText: "",
    importParseError: null,
    importPreview: null,
    importBusy: false,
    importConfirmPending: false,
    downloadExportJson,
    copyExportJson,
    setImportText,
    handleImportFileChange,
    runImport,
    requestImportApply,
    cancelImportConfirm,
    handleKeydown,
    ...overrides,
  };
  return {
    ...ctrl,
    downloadExportJson,
    copyExportJson,
    setImportText,
    handleImportFileChange,
    runImport,
    requestImportApply,
    cancelImportConfirm,
    handleKeydown,
  };
}

function mountTemplate(tpl: TemplateResult | typeof nothing): {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  rerender: (next: TemplateResult | typeof nothing) => void;
  cleanup: () => void;
} {
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  document.body.appendChild(host);
  render(tpl, shadow);
  return {
    host,
    shadow,
    rerender: (next) => render(next, shadow),
    cleanup: () => host.remove(),
  };
}

function assertCleanButtonAndIconMarkup(shadow: ShadowRoot): void {
  for (const btn of shadow.querySelectorAll("button")) {
    expect(btn.getAttribute("type")).toBe("button");
  }
  for (const icon of shadow.querySelectorAll("ha-icon")) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }
}

function assertAllAriaIdRefsResolve(shadow: ShadowRoot): void {
  const seenIds = new Set<string>();
  for (const el of shadow.querySelectorAll("[id]")) {
    const id = el.id;
    expect(id.length).toBeGreaterThan(0);
    expect(id).not.toMatch(/\s/);
    expect(seenIds.has(id), `Duplicate DOM id "${id}"`).toBe(false);
    seenIds.add(id);
  }
  for (const label of shadow.querySelectorAll("label[for]")) {
    const targetId = label.getAttribute("for") ?? "";
    expect(targetId).not.toMatch(/\s/);
    expect(shadow.getElementById(targetId), `Dangling label[for="${targetId}"]`).not.toBeNull();
  }
  for (const attr of ["aria-labelledby", "aria-describedby"] as const) {
    for (const el of shadow.querySelectorAll(`[${attr}]`)) {
      const tokens = (el.getAttribute(attr) ?? "").trim().split(/\s+/).filter(Boolean);
      expect(tokens.length, `Empty ${attr} attribute`).toBeGreaterThan(0);
      for (const token of tokens) {
        expect(shadow.getElementById(token), `Dangling ${attr}="${token}"`).not.toBeNull();
      }
    }
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("renderPortabilityDrawer — visibility, DOM IDs, labels & textarea hygiene", () => {
  it("returns nothing when drawer is closed or belongs to another growbox", () => {
    const box = makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent A" });
    expect(renderPortabilityDrawer(box, makeStubController({ openDrawerEntryId: null }), tEn)).toBe(
      nothing,
    );
    expect(
      renderPortabilityDrawer(box, makeStubController({ openDrawerEntryId: "entry_b" }), tEn),
    ).toBe(nothing);
  });

  it("builds collision-free token-safe DOM IDs and binds explicit labels and aria-describedby", () => {
    expect(portabilityDrawerId("entry_alpha")).toBe("sh-drawer-entry_alpha");
    expect(portabilityDrawerId("")).toBe("sh-drawer-default");
    expect(portabilityDrawerId("tent 1%a\nb\x00")).toBe("sh-drawer-tent%201%25a%0ab%00");
    expect(portabilityDrawerId("tent 1")).not.toBe(portabilityDrawerId("tent-1"));
    expect(portabilityDrawerId("tent 1")).not.toBe(portabilityDrawerId("tent%201"));

    const rawEntryId = "tent 1%a\t\x7f";
    const safeSuffix = "tent%201%25a%09%7f";
    const box = makeSettingsGrowbox({ entry_id: rawEntryId, name: "Tent One" });
    const ctrl = makeStubController({
      openDrawerEntryId: rawEntryId,
      exportData: makeExportPayload({ entry_id: rawEntryId }),
      importText: '{"quiet_hours_start":"21:00"}',
      importParseError: "Invalid JSON syntax: unexpected token",
      importPreview: makeImportPreview({
        entry_id: rawEntryId,
        ok: false,
        invalid_keys: { quiet_max_fan_pct: "out_of_range" },
        changes: [makeDiffItem()],
      }),
    });

    const mounted = mountTemplate(renderPortabilityDrawer(box, ctrl, tEn));
    try {
      const { shadow } = mounted;
      const drawer = shadow.querySelector<HTMLElement>(".sh-drawer");
      expect(drawer?.id).toBe(`sh-drawer-${safeSuffix}`);
      expect(drawer?.getAttribute("data-portability-drawer")).toBe(rawEntryId);

      const textarea = shadow.querySelector<HTMLTextAreaElement>("[data-import-textarea]");
      expect(textarea?.id).toBe(`sh-import-json-${safeSuffix}`);
      expect(textarea?.classList.contains("kc-textarea")).toBe(true);
      expect(textarea?.classList.contains("sh-import-textarea")).toBe(true);
      expect(textarea?.classList.contains("kc-input")).toBe(false);
      expect(textarea?.getAttribute("spellcheck")).toBe("false");
      expect(textarea?.getAttribute("autocomplete")).toBe("off");
      expect(textarea?.getAttribute("autocorrect")).toBe("off");
      expect(textarea?.getAttribute("autocapitalize")).toBe("none");
      expect(textarea?.getAttribute("aria-invalid")).toBe("true");
      expect(textarea?.getAttribute("aria-describedby")).toBe(
        `sh-import-hint-${safeSuffix} sh-import-error-${safeSuffix} sh-import-invalid-${safeSuffix}`,
      );

      const fileInput = shadow.querySelector<HTMLInputElement>("[data-import-file]");
      const fileLabel = shadow.querySelector<HTMLLabelElement>("label.sh-file-label");
      expect(fileInput?.id).toBe(`sh-import-file-${safeSuffix}`);
      expect(fileLabel?.getAttribute("for")).toBe(`sh-import-file-${safeSuffix}`);

      assertAllAriaIdRefsResolve(shadow);
      assertCleanButtonAndIconMarkup(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("synchronizes drifted textarea DOM value via live() and reports aria-invalid='false' when valid", () => {
    const box = makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent A" });
    const ctrl = makeStubController({
      importText: '{"a":1}',
      importParseError: "   ",
    });

    const mounted = mountTemplate(renderPortabilityDrawer(box, ctrl, tEn));
    try {
      const { shadow } = mounted;
      const textarea = shadow.querySelector<HTMLTextAreaElement>("[data-import-textarea]");
      expect(textarea?.value).toBe('{"a":1}');
      expect(textarea?.getAttribute("aria-invalid")).toBe("false");
      expect(textarea?.getAttribute("aria-describedby")).toBe("sh-import-hint-entry_a");
      // Whitespace-only parse errors never render an empty error alert box.
      expect(shadow.querySelector("[data-import-error]")).toBeNull();

      // Simulate external DOM drift without firing @input: live() snaps it back on rerender.
      if (textarea) {
        textarea.value = "stale-dom-text";
      }
      mounted.rerender(renderPortabilityDrawer(box, ctrl, tEn));
      expect(textarea?.value).toBe('{"a":1}');

      // Typing fires setImportText with the textarea value.
      if (textarea) {
        textarea.value = '{"b":2}';
        textarea.dispatchEvent(new Event("input"));
      }
      expect(ctrl.setImportText).toHaveBeenCalledWith('{"b":2}');
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderPortabilityDrawer — export block, finite diff_count & busy states", () => {
  it("exposes aria-busy and disabled states on export controls, loading chip, and polite live summary", () => {
    const box = makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent A" });
    const ctrl = makeStubController({ exportData: null, exportBusy: true });

    const mounted = mountTemplate(renderPortabilityDrawer(box, ctrl, tEn));
    try {
      const { shadow } = mounted;
      const dlBtn = shadow.querySelector<HTMLButtonElement>("[data-export-download]");
      const cpBtn = shadow.querySelector<HTMLButtonElement>("[data-export-copy]");
      expect(dlBtn?.disabled).toBe(true);
      expect(dlBtn?.getAttribute("aria-busy")).toBe("true");
      expect(cpBtn?.disabled).toBe(true);
      expect(cpBtn?.getAttribute("aria-busy")).toBe("true");

      const statusRegion = shadow.querySelector<HTMLElement>(
        '.sh-drawer-actions .kc-live-region[role="status"]',
      );
      expect(statusRegion?.getAttribute("aria-live")).toBe("polite");
      expect(statusRegion?.getAttribute("aria-atomic")).toBe("true");
      expect(statusRegion?.classList.contains("is-empty")).toBe(true);
      expect(shadow.querySelector("[data-export-summary]")).toBeNull();

      const loadingChip = shadow.querySelector<HTMLElement>('.kc-chip[aria-hidden="true"]');
      expect(loadingChip?.textContent).toBe("…");

      // Idle with no export data hides loading chip and removes aria-busy.
      mounted.rerender(
        renderPortabilityDrawer(
          box,
          makeStubController({ exportData: null, exportBusy: false }),
          tEn,
        ),
      );
      expect(dlBtn?.disabled).toBe(true);
      expect(dlBtn?.hasAttribute("aria-busy")).toBe(false);
      expect(shadow.querySelector('.kc-chip[aria-hidden="true"]')).toBeNull();

      // Loaded export enables download & copy and announces summary in polite live region.
      const readyCtrl = makeStubController({
        exportData: makeExportPayload({ entry_id: "entry_a", diff_count: 3 }),
        exportBusy: false,
      });
      mounted.rerender(renderPortabilityDrawer(box, readyCtrl, tEn));
      expect(dlBtn?.disabled).toBe(false);
      expect(cpBtn?.disabled).toBe(false);
      expect(statusRegion?.classList.contains("is-empty")).toBe(false);
      expect(shadow.querySelector("[data-export-summary]")?.textContent?.trim()).toBe(
        "3 modified vs. defaults",
      );

      dlBtn?.click();
      cpBtn?.click();
      expect(readyCtrl.downloadExportJson).toHaveBeenCalledWith(box);
      expect(readyCtrl.copyExportJson).toHaveBeenCalledTimes(1);
    } finally {
      mounted.cleanup();
    }
  });

  it("guards non-finite, negative, fractional, malformed, and cross-growbox export payloads", () => {
    const box = makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent A" });
    const cases: Array<{ diffCount: unknown; expectedText: string }> = [
      { diffCount: 0, expectedText: "All scalar settings match defaults" },
      { diffCount: -4, expectedText: "All scalar settings match defaults" },
      { diffCount: Number.NaN, expectedText: "All scalar settings match defaults" },
      { diffCount: Number.POSITIVE_INFINITY, expectedText: "All scalar settings match defaults" },
      { diffCount: Number.NEGATIVE_INFINITY, expectedText: "All scalar settings match defaults" },
      { diffCount: 0.7, expectedText: "All scalar settings match defaults" },
      { diffCount: "5", expectedText: "All scalar settings match defaults" },
      { diffCount: undefined, expectedText: "All scalar settings match defaults" },
      { diffCount: 2.9, expectedText: "2 modified vs. defaults" },
    ];

    const mounted = mountTemplate(nothing);
    try {
      for (const { diffCount, expectedText } of cases) {
        const exp = makeExportPayload({
          entry_id: "entry_a",
          diff_count: diffCount as number,
        });
        mounted.rerender(
          renderPortabilityDrawer(box, makeStubController({ exportData: exp }), tEn),
        );
        expect(mounted.shadow.querySelector("[data-export-summary]")?.textContent?.trim()).toBe(
          expectedText,
        );
      }

      // Legacy export payload omitting entry_id still renders cleanly.
      const legacyExp = { ...makeExportPayload({ diff_count: 1 }), entry_id: "" };
      mounted.rerender(
        renderPortabilityDrawer(box, makeStubController({ exportData: legacyExp }), tEn),
      );
      expect(mounted.shadow.querySelector("[data-export-summary]")?.textContent?.trim()).toBe(
        "1 modified vs. defaults",
      );

      // Export payload belonging to a different growbox is rejected.
      const staleExp = makeExportPayload({ entry_id: "entry_other", diff_count: 9 });
      mounted.rerender(
        renderPortabilityDrawer(box, makeStubController({ exportData: staleExp }), tEn),
      );
      expect(mounted.shadow.querySelector("[data-export-summary]")).toBeNull();
      expect(
        mounted.shadow.querySelector<HTMLButtonElement>("[data-export-download]")?.disabled,
      ).toBe(true);
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderPortabilityDrawer — import controls, busy guards, confirm bar & live alerts", () => {
  it("disables file input and marks import/preview/apply buttons aria-busy while importBusy is true", () => {
    const box = makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent A" });
    const singlePreview = makeImportPreview({ changes: [makeDiffItem()] });
    const busyCtrl = makeStubController({
      importText: '{"quiet_hours_start":"21:30"}',
      importBusy: true,
      importPreview: singlePreview,
    });

    const mounted = mountTemplate(renderPortabilityDrawer(box, busyCtrl, tEn));
    try {
      const { shadow } = mounted;
      const fileInput = shadow.querySelector<HTMLInputElement>("[data-import-file]");
      const previewBtn = shadow.querySelector<HTMLButtonElement>("[data-import-preview-btn]");
      const applyBtn = shadow.querySelector<HTMLButtonElement>("[data-import-apply-btn]");

      expect(fileInput?.disabled).toBe(true);
      expect(fileInput?.getAttribute("aria-busy")).toBe("true");
      expect(previewBtn?.disabled).toBe(true);
      expect(previewBtn?.getAttribute("aria-busy")).toBe("true");
      expect(applyBtn?.disabled).toBe(true);
      expect(applyBtn?.getAttribute("aria-busy")).toBe("true");
      expect(applyBtn?.textContent?.trim()).toBe("Apply 1 change");

      // When idle with 2 changes, buttons re-enable, drop aria-busy, and pluralize label.
      const multiPreview = makeImportPreview({
        changes: [
          makeDiffItem({ key: "quiet_hours_start" }),
          makeDiffItem({ key: "quiet_hours_end", label: "Quiet-hours end" }),
        ],
      });
      const idleCtrl = makeStubController({
        importText: '{"quiet_hours_start":"21:30"}',
        importBusy: false,
        importPreview: multiPreview,
      });
      mounted.rerender(renderPortabilityDrawer(box, idleCtrl, tEn));

      expect(fileInput?.disabled).toBe(false);
      expect(fileInput?.hasAttribute("aria-busy")).toBe(false);
      expect(previewBtn?.disabled).toBe(false);
      expect(previewBtn?.hasAttribute("aria-busy")).toBe(false);
      expect(applyBtn?.disabled).toBe(false);
      expect(applyBtn?.hasAttribute("aria-busy")).toBe(false);
      expect(applyBtn?.textContent?.trim()).toBe("Apply 2 changes");

      fileInput?.dispatchEvent(new Event("change"));
      previewBtn?.click();
      applyBtn?.click();
      expect(idleCtrl.handleImportFileChange).toHaveBeenCalledTimes(1);
      expect(idleCtrl.runImport).toHaveBeenCalledWith("entry_a", true);
      expect(idleCtrl.requestImportApply).toHaveBeenCalledWith("entry_a", multiPreview);
    } finally {
      mounted.cleanup();
    }
  });

  it("renders alertdialog confirm bar with singular/plural copy, aria-describedby notes, busy states, and apply/cancel actions", () => {
    const box = makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent A" });

    // 1) Singular change with neither mid-run nor reload notes -> aria-describedby omitted.
    const plainPreview = makeImportPreview({
      changes: [makeDiffItem()],
      has_mid_run_risky: false,
      requires_reload: false,
    });
    const ctrl = makeStubController({
      importText: '{"a":1}',
      importConfirmPending: true,
      importPreview: plainPreview,
    });

    const mounted = mountTemplate(renderPortabilityDrawer(box, ctrl, tEn));
    try {
      const { shadow } = mounted;
      expect(shadow.querySelector("[data-import-apply-btn]")).toBeNull();
      const bar = shadow.querySelector<HTMLElement>("[data-import-confirm-bar]");
      expect(bar?.getAttribute("role")).toBe("alertdialog");
      expect(bar?.getAttribute("aria-modal")).toBe("false");
      expect(bar?.getAttribute("aria-labelledby")).toBe("sh-import-confirm-title-entry_a");
      expect(bar?.hasAttribute("aria-describedby")).toBe(false);
      expect(shadow.getElementById("sh-import-confirm-title-entry_a")?.textContent?.trim()).toBe(
        "Apply 1 imported change?",
      );

      // Clicking Cancel restores focus via controller(true); clicking Apply triggers non-dry-run import.
      shadow.querySelector<HTMLButtonElement>("[data-import-confirm-cancel]")?.click();
      shadow.querySelector<HTMLButtonElement>("[data-import-confirm-apply]")?.click();
      expect(ctrl.cancelImportConfirm).toHaveBeenCalledWith(true);
      expect(ctrl.runImport).toHaveBeenCalledWith("entry_a", false);

      // 2) Plural changes with both mid-run and reload warnings + busy state.
      const riskyReloadPreview = makeImportPreview({
        changes: [
          makeDiffItem({ key: "fusion_strategy", mid_run_risky: true }),
          makeDiffItem({ key: "manual_hold_minutes", requires_reload: true }),
        ],
        has_mid_run_risky: true,
        requires_reload: true,
      });
      mounted.rerender(
        renderPortabilityDrawer(
          box,
          makeStubController({
            importText: '{"a":1}',
            importConfirmPending: true,
            importBusy: true,
            importPreview: riskyReloadPreview,
          }),
          tDe,
        ),
      );
      const updatedBar = shadow.querySelector<HTMLElement>("[data-import-confirm-bar]");
      expect(updatedBar?.getAttribute("aria-describedby")).toBe(
        "sh-import-confirm-mid-run-entry_a sh-import-confirm-reload-entry_a",
      );
      expect(shadow.getElementById("sh-import-confirm-title-entry_a")?.textContent?.trim()).toBe(
        "2 importierte Änderungen anwenden?",
      );
      const confirmApply = shadow.querySelector<HTMLButtonElement>("[data-import-confirm-apply]");
      const confirmCancel = shadow.querySelector<HTMLButtonElement>("[data-import-confirm-cancel]");
      expect(confirmApply?.disabled).toBe(true);
      expect(confirmApply?.getAttribute("aria-busy")).toBe("true");
      expect(confirmCancel?.disabled).toBe(true);
      assertAllAriaIdRefsResolve(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("keeps persistent alert and status live regions mounted and handles validation, failure, skipped keys, and no-changes states", () => {
    const box = makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent A" });
    const mounted = mountTemplate(renderPortabilityDrawer(box, makeStubController(), tEn));

    try {
      const { shadow } = mounted;
      const alertLive = shadow.querySelector<HTMLElement>('.kc-live-region[role="alert"]');
      const statusLive = shadow.querySelector<HTMLElement>(
        '.sh-drawer-block:last-child .kc-live-region[role="status"]',
      );
      expect(alertLive?.getAttribute("aria-live")).toBe("assertive");
      expect(alertLive?.getAttribute("aria-atomic")).toBe("true");
      expect(alertLive?.classList.contains("is-empty")).toBe(true);
      expect(statusLive?.getAttribute("aria-live")).toBe("polite");
      expect(statusLive?.getAttribute("aria-atomic")).toBe("true");
      expect(statusLive?.classList.contains("is-empty")).toBe(true);

      // 1) Invalid keys (known, unknown, numeric, nullish) block Apply even if ok is erroneously true.
      mounted.rerender(
        renderPortabilityDrawer(
          box,
          makeStubController({
            importPreview: makeImportPreview({
              ok: true,
              invalid_keys: {
                quiet_max_fan_pct: "out_of_range",
                custom_code: "unexpected_reason",
                numeric_code: 42 as unknown as string,
                nullish_code: null as unknown as string,
              },
              changes: [makeDiffItem()],
            }),
          }),
          tEn,
        ),
      );
      expect(alertLive?.classList.contains("is-empty")).toBe(false);
      expect(shadow.querySelector("[data-import-apply-btn]")).toBeNull();
      const invalidText = shadow.querySelector("[data-import-invalid]")?.textContent ?? "";
      expect(invalidText).toContain("Value is outside the allowed range.");
      expect(invalidText).toContain("unexpected_reason");
      expect(invalidText).toContain("42");
      expect(invalidText).toContain("nullish_code:");
      expect(shadow.querySelector("[data-import-textarea]")?.getAttribute("aria-invalid")).toBe(
        "true",
      );

      // 2) Failed import with empty invalid_keys surfaces generic failure alert.
      mounted.rerender(
        renderPortabilityDrawer(
          box,
          makeStubController({
            importPreview: makeImportPreview({
              ok: false,
              invalid_keys: {},
              changes: [],
            }),
          }),
          tEn,
        ),
      );
      expect(alertLive?.classList.contains("is-empty")).toBe(false);
      expect(shadow.querySelector("[data-import-failed]")?.textContent?.trim()).toBe(
        "Import could not be applied.",
      );

      // 3) Skipped keys + no changes populate the persistent polite status live region cleanly.
      mounted.rerender(
        renderPortabilityDrawer(
          box,
          makeStubController({
            importPreview: makeImportPreview({
              ok: true,
              skipped_keys: [" temp_sensors ", "", 123 as unknown as string, "camera_entity"],
              invalid_keys: {},
              changes: [],
            }),
          }),
          tEn,
        ),
      );
      expect(alertLive?.classList.contains("is-empty")).toBe(true);
      expect(statusLive?.classList.contains("is-empty")).toBe(false);
      expect(shadow.querySelector("[data-import-skipped]")?.textContent).toContain(
        "temp_sensors, camera_entity",
      );
      expect(shadow.querySelector("[data-import-no-changes]")?.textContent).toContain(
        "All valid settings already match current values.",
      );
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderPortabilityDrawer — diff table semantics & defensive payload guards", () => {
  it("renders accessible diff table with region, caption, scope=col, badges, and key/display fallbacks", () => {
    const box = makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent A" });
    const preview = makeImportPreview({
      entry_id: "",
      changes: [
        null as unknown as SettingsImportDiffItem,
        "bad" as unknown as SettingsImportDiffItem,
        ["nested"] as unknown as SettingsImportDiffItem,
        { key: "   " } as SettingsImportDiffItem,
        makeDiffItem({
          key: "plain_opt",
          label: "Plain option",
          current_display: "10%",
          next_display: "20%",
          mid_run_risky: false,
          requires_reload: false,
        }),
        makeDiffItem({
          key: "risky_reload_opt",
          label: "",
          current_display: undefined as unknown as string,
          next_display: undefined as unknown as string,
          mid_run_risky: true,
          requires_reload: true,
        }),
        makeDiffItem({
          key: "reload_only_opt",
          label: "Reload only",
          current_display: "Off",
          next_display: "On",
          mid_run_risky: false,
          requires_reload: true,
        }),
      ],
    });

    const mounted = mountTemplate(
      renderPortabilityDrawer(box, makeStubController({ importPreview: preview }), tEn),
    );
    try {
      const { shadow } = mounted;
      const wrap = shadow.querySelector<HTMLElement>("[data-import-diff-table]");
      expect(wrap?.getAttribute("role")).toBe("region");
      expect(wrap?.getAttribute("tabindex")).toBe("0");
      expect(wrap?.getAttribute("aria-labelledby")).toBe("sh-import-diff-caption-entry_a");

      const table = wrap?.querySelector("table");
      expect(table?.classList.contains("sh-diff-table")).toBe(true);
      expect(table?.classList.contains("kc-tabular")).toBe(true);

      const caption = table?.querySelector("caption");
      expect(caption?.id).toBe("sh-import-diff-caption-entry_a");
      expect(caption?.classList.contains("kc-sr-only")).toBe(true);
      expect(caption?.textContent?.trim()).toBe("Preview changes");

      const headers = [...(table?.querySelectorAll("thead th") ?? [])];
      expect(headers).toHaveLength(3);
      for (const th of headers) {
        expect(th.getAttribute("scope")).toBe("col");
      }

      const rows = [...(table?.querySelectorAll("tbody tr") ?? [])];
      expect(rows).toHaveLength(3);

      // Plain row omits empty .sh-diff-badges wrapper.
      const plainRow = shadow.querySelector('[data-diff-key="plain_opt"]');
      expect(plainRow?.querySelector(".sh-diff-badges")).toBeNull();

      // Missing label falls back to key; missing displays render empty strings; both badges render.
      const riskyRow = shadow.querySelector('[data-diff-key="risky_reload_opt"]');
      const riskyCells = riskyRow?.querySelectorAll("td");
      expect(riskyCells?.[0]?.querySelector("span")?.textContent).toBe("risky_reload_opt");
      expect(riskyRow?.querySelector(".sh-badge.is-mid-run")?.textContent?.trim()).toBe("Mid-run");
      expect(riskyRow?.querySelector(".sh-badge.is-reload")?.textContent?.trim()).toBe("Reloads");
      expect(riskyCells?.[1]?.textContent).toBe("");
      expect(riskyCells?.[2]?.textContent).toBe("");

      // Reload-only row renders only the reload badge.
      const reloadRow = shadow.querySelector('[data-diff-key="reload_only_opt"]');
      expect(reloadRow?.querySelector(".sh-badge.is-mid-run")).toBeNull();
      expect(reloadRow?.querySelector(".sh-badge.is-reload")?.textContent?.trim()).toBe("Reloads");

      assertAllAriaIdRefsResolve(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("ignores mismatched preview entry_id and malformed non-object/non-array preview collections", () => {
    const box = makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent A" });

    // 1) Stale preview from another growbox is ignored completely.
    const stalePreview = makeImportPreview({ entry_id: "entry_other" });
    const mounted = mountTemplate(
      renderPortabilityDrawer(box, makeStubController({ importPreview: stalePreview }), tEn),
    );
    try {
      const { shadow } = mounted;
      expect(shadow.querySelector("[data-import-diff-table]")).toBeNull();
      expect(shadow.querySelector("[data-import-apply-btn]")).toBeNull();

      // 2) Malformed preview fields (null invalid_keys, non-array skipped_keys & changes) never throw.
      const malformedPreview = {
        ok: true,
        dry_run: true,
        entry_id: "entry_a",
        applied_count: 0,
        skipped_keys: "not-an-array" as unknown as string[],
        invalid_keys: ["not-a-record"] as unknown as Record<string, string>,
        changes: { bad: true } as unknown as SettingsImportDiffItem[],
        requires_reload: false,
        has_mid_run_risky: false,
      } satisfies SettingsImportResultPayload;

      mounted.rerender(
        renderPortabilityDrawer(box, makeStubController({ importPreview: malformedPreview }), tEn),
      );
      expect(shadow.querySelector("[data-import-diff-table]")).toBeNull();
      expect(shadow.querySelector("[data-import-invalid]")).toBeNull();
      expect(shadow.querySelector("[data-import-skipped]")).toBeNull();
      expect(shadow.querySelector("[data-import-no-changes]")).not.toBeNull();
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderPortabilityDrawer — Escape & keyboard parity with SettingsPortabilityController", () => {
  class LiveDrawerHost implements PortabilityHost {
    public readonly controllers: ReactiveController[] = [];
    public readonly rootEl: HTMLDivElement;
    public readonly shadowRoot: ShadowRoot;
    public isConnected = true;
    private readonly _renderFn: () => TemplateResult | typeof nothing;

    constructor(renderFn: () => TemplateResult | typeof nothing) {
      this._renderFn = renderFn;
      this.rootEl = document.createElement("div");
      this.shadowRoot = this.rootEl.attachShadow({ mode: "open" });
      document.body.appendChild(this.rootEl);
    }

    addController(controller: ReactiveController): void {
      this.controllers.push(controller);
    }

    removeController(controller: ReactiveController): void {
      const idx = this.controllers.indexOf(controller);
      if (idx >= 0) this.controllers.splice(idx, 1);
    }

    requestUpdate(): void {
      render(this._renderFn(), this.shadowRoot);
    }

    get updateComplete(): Promise<boolean> {
      return Promise.resolve(true);
    }

    cleanup(): void {
      this.isConnected = false;
      for (const c of this.controllers) c.hostDisconnected?.();
      this.rootEl.remove();
    }
  }

  it("dismisses risky-import confirmation on Escape inside the drawer, restores focus to Apply, and leaves non-confirm Escape untouched", async () => {
    const box = makeSettingsGrowbox({ entry_id: "entry_live", name: "Live Tent" });
    const riskyPreview = makeImportPreview({
      entry_id: "entry_live",
      has_mid_run_risky: true,
      changes: [makeDiffItem({ key: "fusion_strategy", mid_run_risky: true })],
    });
    const hass: HomeAssistant = {
      language: "en",
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/export_settings") {
          return makeExportPayload({ entry_id: "entry_live" }) as T;
        }
        return riskyPreview as T;
      },
    };

    let controller!: SettingsPortabilityController;
    const host = new LiveDrawerHost(() => renderPortabilityDrawer(box, controller, tEn));
    controller = new SettingsPortabilityController(host, {
      getHass: () => hass,
      getLang: () => "en",
      t: tEn,
      onError: () => {},
      onAfterImportApplied: () => {},
    });

    try {
      await controller.toggleDrawer(box);
      controller.setImportText('{"fusion_strategy":"average"}');
      await controller.runImport(box.entry_id, true);

      // Escape when confirm bar is NOT open must not preventDefault or stop bubbling.
      const drawer = host.shadowRoot.querySelector<HTMLElement>(".sh-drawer");
      expect(drawer).not.toBeNull();
      const idleEsc = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      drawer?.dispatchEvent(idleEsc);
      expect(idleEsc.defaultPrevented).toBe(false);

      // Clicking Apply opens the confirm bar and focuses Cancel.
      host.shadowRoot.querySelector<HTMLButtonElement>("[data-import-apply-btn]")?.click();
      await Promise.resolve();
      const cancelBtn = host.shadowRoot.querySelector<HTMLButtonElement>(
        "[data-import-confirm-cancel]",
      );
      expect(cancelBtn).not.toBeNull();
      expect(host.shadowRoot.activeElement).toBe(cancelBtn);

      // Escape while composing (IME) must NOT dismiss the confirm bar.
      const composingEsc = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      cancelBtn?.dispatchEvent(composingEsc);
      expect(composingEsc.defaultPrevented).toBe(false);
      expect(controller.importConfirmPending).toBe(true);

      // Escape inside the drawer dismisses confirm bar, prevents default, and restores focus to Apply.
      const dismissEsc = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      cancelBtn?.dispatchEvent(dismissEsc);
      await Promise.resolve();
      expect(dismissEsc.defaultPrevented).toBe(true);
      expect(controller.importConfirmPending).toBe(false);
      expect(host.shadowRoot.querySelector("[data-import-confirm-bar]")).toBeNull();
      const restoredApplyBtn =
        host.shadowRoot.querySelector<HTMLButtonElement>("[data-import-apply-btn]");
      expect(host.shadowRoot.activeElement).toBe(restoredApplyBtn);
    } finally {
      host.cleanup();
    }
  });
});
