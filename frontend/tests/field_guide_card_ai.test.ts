/**
 * KrautControl Field Guide AI Grow Check tests: uploads, multi-camera scope,
 * multi-turn conversation, cancelable Save to Journal, dark-period camera guard,
 * and EN/DE localization.
 */

import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import { consumeJournalHandoff, consumeSettingsHandoff } from "../src/shared/nav_handoff.ts";
import type { TentContext } from "../src/types.ts";
import {
  KrautControlFieldGuideCard,
  mustEl,
  waitForTabReady,
} from "./_field_guide_test_helpers.ts";
import { createMockHass, mountCard, settle, stubObjectUrls, waitFor } from "./dom_helper.ts";

// ---------------------------------------------------------------------------
// Strict narrowing, media, clipboard, and navigation test helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function mustRecord(value: unknown, desc: string): Record<string, unknown> {
  assert.ok(isRecord(value), `Expected object record: ${desc}`);
  return value;
}

function mustServiceData(
  wsCall: Record<string, unknown> | undefined,
  desc: string,
): Record<string, unknown> {
  assert.ok(wsCall !== undefined, `Expected WS call: ${desc}`);
  return mustRecord(wsCall.service_data, `${desc}.service_data`);
}

function mustAttr(el: Element, attr: string, desc: string): string {
  const value = el.getAttribute(attr);
  assert.ok(typeof value === "string" && value.length > 0, `Expected attribute ${attr} on ${desc}`);
  return value;
}

function makeJpg(name: string): File {
  return new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], name, {
    type: "image/jpeg",
  });
}

function attachFiles(fileInput: HTMLInputElement, files: readonly File[]): void {
  Object.defineProperty(fileInput, "files", { value: [...files], configurable: true });
  fileInput.dispatchEvent(new Event("change"));
}

function stubClipboard(): { writes: string[]; last: () => string; restore: () => void } {
  const writes: string[] = [];
  const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (txt: string): Promise<void> => {
        writes.push(txt);
      },
    },
  });
  let restored = false;
  return {
    writes,
    last: () => writes.at(-1) ?? "",
    restore: () => {
      if (restored) return;
      restored = true;
      if (origClipboard) {
        Object.defineProperty(navigator, "clipboard", origClipboard);
      } else {
        Reflect.deleteProperty(navigator, "clipboard");
      }
    },
  };
}

function stubHistoryPushState(): { paths: string[]; restore: () => void } {
  const paths: string[] = [];
  const spy = vi.spyOn(window.history, "pushState").mockImplementation((_s, _t, url) => {
    paths.push(String(url));
  });
  return {
    paths,
    restore: () => {
      spy.mockRestore();
    },
  };
}

// ---------------------------------------------------------------------------
// Mount fixtures
// ---------------------------------------------------------------------------

async function mountDeAiCheckCard() {
  let uploadIdx = 0;
  const mock = createMockHass({
    language: "de",
    states: {
      "sensor.flower_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.dry_status": { state: "optimal", attributes: { is_lights_on: false } },
    },
    callWS: (msg) => {
      if (msg.type === "kraut_control/ai_upload_photo") {
        uploadIdx += 1;
        return {
          media_content_id: `media-source://kraut_control/ai_upload/tok_${uploadIdx}`,
          media_content_type: "image/jpeg",
          bytes: 42,
        };
      }
      return {
        response: {
          camera_attached: true,
          user_photos_attached: uploadIdx,
          analysis:
            "### Klima-Check\n\n- **VPD:** `1.25 kPa` optimal\n- <script>alert(1)</script> sicher",
        },
      };
    },
  });

  const card = await mountCard(KrautControlFieldGuideCard, {
    settle: false,
    config: {
      language: "de",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
      tent_contexts: [
        {
          entry_id: "ai-t1",
          name: "Flower Tent",
          phase: "late_flower",
          genetics: "photoperiod",
          ai_task_entity: "ai_task.local_ollama",
          ai_sections: ["live_climate", "statistics", "hardware", "lung_room", "energy", "camera"],
          entities: { status: "sensor.flower_status" },
        },
        {
          entry_id: "ai-t2",
          name: "Dry Tent",
          phase: "drying",
          genetics: "photoperiod",
          ai_task_entity: "ai_task.local_ollama",
          ai_sections: ["live_climate", "statistics", "hardware"],
          entities: { status: "sensor.dry_status" },
        },
      ],
    },
    hass: mock.hass,
  });

  await waitForTabReady(card, { tab: "diagnostics" });
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  return { card, root, wsCalls: mock.wsCalls };
}

type CureMockMode =
  "dark" | "disabled" | "unavailable" | "no_camera" | "empty" | "error" | "deferred";

async function mountCureAiCheckCard() {
  let mode: CureMockMode = "dark";
  const deferredResolvers: Array<(val: unknown) => void> = [];
  let uploadSeq = 0;

  const mock = createMockHass({
    language: "en",
    states: { "sensor.cure_status": { state: "optimal", attributes: {} } },
    callWS: async (msg) => {
      if (msg.type === "kraut_control/ai_upload_photo") {
        uploadSeq += 1;
        return {
          media_content_id: `media-source://kraut_control/ai_upload/p_${uploadSeq}`,
          media_content_type: "image/jpeg",
          bytes: 12,
        };
      }
      if (mode === "error") {
        throw { message: "AI backend timeout" };
      }
      if (mode === "deferred") {
        return await new Promise<unknown>((resolve) => {
          deferredResolvers.push(resolve);
        });
      }
      if (mode === "dark") {
        return {
          response: {
            camera_attached: false,
            camera_skipped_reason: "dark_period_guard",
            analysis: "All climate metrics are within corridor.",
          },
        };
      }
      if (mode === "disabled") {
        return {
          response: {
            camera_attached: false,
            camera_skipped_reason: "disabled",
            analysis: "All climate metrics are within corridor.",
          },
        };
      }
      if (mode === "unavailable") {
        return {
          response: {
            camera_attached: false,
            camera_skipped_reason: "camera_unavailable",
            analysis: "All climate metrics are within corridor.",
          },
        };
      }
      if (mode === "no_camera") {
        return {
          response: {
            camera_attached: false,
            camera_skipped_reason: "no_camera",
            analysis: "All climate metrics are within corridor.",
          },
        };
      }
      return { response: { camera_attached: false, analysis: "" } };
    },
  });

  const card = await mountCard(KrautControlFieldGuideCard, {
    settle: false,
    config: {
      language: "en",
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      initial_tab: "ai_check",
      phases: [...FALLBACK_PHASES],
      substrates: [...FALLBACK_SUBSTRATES],
      tent_contexts: [
        {
          entry_id: "ai_1",
          name: "Cure Tent",
          phase: "curing",
          ai_task_entity: "ai_task.local",
          entities: { status: "sensor.cure_status" },
        },
      ],
    },
    hass: mock.hass,
  });

  await waitForTabReady(card, { tab: "ai_check" });
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  return {
    card,
    root,
    wsCalls: mock.wsCalls,
    deferredResolvers,
    setMode: (next: CureMockMode) => {
      mode = next;
    },
  };
}

interface MultiTurnMountOptions {
  language?: "en" | "de";
  primaryTentOverrides?: Partial<TentContext>;
  primaryStatusAttrs?: Record<string, unknown>;
  extraTents?: TentContext[];
  extraStates?: Record<string, { state: string; attributes?: Record<string, unknown> }>;
}

async function mountMultiTurnAiCheckCard(opts: MultiTurnMountOptions = {}) {
  const language = opts.language ?? "en";
  let turnCounter = 0;
  let holdNextResolve: ((val: unknown) => void) | null = null;
  let holdNext = false;
  let holdNextSaveResolve: ((val: unknown) => void) | null = null;
  let holdNextSave = false;
  let saveErrorMessage: string | null = null;

  const mock = createMockHass({
    language,
    states: {
      "sensor.chat_status": {
        state: "optimal",
        ...(opts.primaryStatusAttrs ? { attributes: opts.primaryStatusAttrs } : {}),
      },
      ...(opts.extraStates ?? {}),
    },
    callWS: async (msg) => {
      if (msg.type === "kraut_control/save_ai_check_to_journal") {
        if (saveErrorMessage !== null) {
          const errMsg = saveErrorMessage;
          saveErrorMessage = null;
          throw { message: errMsg };
        }
        if (holdNextSave) {
          holdNextSave = false;
          return await new Promise<unknown>((resolve) => {
            holdNextSaveResolve = resolve;
          });
        }
        return {
          entry_id: "saved-ai-99",
          run_id: "run-001",
          timestamp_utc: "2026-06-15T12:10:00+00:00",
          run_day: 26,
          title: typeof msg.title === "string" ? msg.title : null,
          content: String(msg.content || ""),
          snapshot_status: null,
          snapshot_paths: [],
        };
      }
      if (msg.type === "kraut_control/ai_upload_photo") {
        return {
          media_content_id: "media-source://kraut_control/ai_upload/tok1",
          media_content_type: "image/jpeg",
          bytes: 120,
        };
      }
      if (holdNext) {
        holdNext = false;
        return await new Promise<unknown>((resolve) => {
          holdNextResolve = resolve;
        });
      }
      turnCounter += 1;
      const sdata = isRecord(msg.service_data) ? msg.service_data : {};
      return {
        response: {
          growbox: "Chat Tent",
          ai_task_entity: "ai_task.local_llm",
          language,
          focus: typeof sdata.focus === "string" ? sdata.focus : "",
          generated_at: "2026-06-15T12:00:00+00:00",
          turn_number: turnCounter,
          max_turns: 6,
          context_refreshed: turnCounter === 1 || Boolean(sdata.refresh_context),
          context_markdown: "### Frozen Snapshot Turn 1",
          camera_attached: false,
          camera_skipped_reason: "dark_period_guard",
          user_photos_attached: Array.isArray(sdata.attachments) ? sdata.attachments.length : 0,
          included_sections: ["live_climate", "hardware"],
          analysis: `### Answer ${turnCounter}\n- Check **VPD** first.`,
        },
      };
    },
  });

  const primaryTent: TentContext = {
    entry_id: "tent_chat_1",
    name: "Chat Tent",
    phase: "early_flower",
    ai_task_entity: "ai_task.local_llm",
    ai_sections: ["live_climate", "statistics", "hardware", "camera"],
    camera_count: 1,
    can_capture_snapshot_now: false,
    dark_period_light_leak_guard: true,
    journal_view_path: "chat-tent-journal",
    last_ai_check: {
      entry_id: "prev-ai-1",
      timestamp_utc: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      run_day: 24,
      title: "Previous check",
      content: "Previous check details",
    },
    entities: { status: "sensor.chat_status" },
    ...opts.primaryTentOverrides,
  };

  const card = await mountCard(KrautControlFieldGuideCard, {
    settle: false,
    config: {
      language,
      available_locales: ["en", "de"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      initial_tab: "ai_check",
      tent_contexts: [primaryTent, ...(opts.extraTents ?? [])],
    },
    hass: mock.hass,
  });

  await waitForTabReady(card, { tab: "ai_check" });
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  return {
    card,
    root,
    hass: mock.hass,
    wsCalls: mock.wsCalls,
    enableHoldNext: () => {
      holdNext = true;
    },
    getHoldNextResolve: () => holdNextResolve,
    clearHoldNextResolve: () => {
      holdNextResolve = null;
    },
    enableHoldNextSave: () => {
      holdNextSave = true;
    },
    getHoldNextSaveResolve: () => holdNextSaveResolve,
    clearHoldNextSaveResolve: () => {
      holdNextSaveResolve = null;
    },
    failNextSaveWith: (message: string) => {
      saveErrorMessage = message;
    },
  };
}

// ---------------------------------------------------------------------------
// Test suites
// ---------------------------------------------------------------------------

describe("AI Grow Check prompt chips, data sources, uploads, and Markdown", () => {
  test("hands off from Diagnostics, toggles prompt chips and data-source drawer, and switches to drying tent chips", async () => {
    const { card, root, wsCalls } = await mountDeAiCheckCard();

    // AI Check is its own top-level tab, and Diagnosis offers a direct handoff button
    assert.equal(root.querySelector(".ai-panel"), null);
    const askAiBtn = mustEl<HTMLButtonElement>(
      root.querySelector("[data-ask-ai-symptom]"),
      "ask AI about symptom button",
    );
    askAiBtn.click();
    await waitForTabReady(card, { tab: "ai_check" });
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").getAttribute(
        "aria-selected",
      ),
      "true",
    );
    const prefilledFocus = mustEl<HTMLTextAreaElement>(
      root.getElementById("in-ai-focus"),
      "#in-ai-focus",
    );
    assert.ok(prefilledFocus.value.includes("Stickstoff-Mangel"));

    const contextBar = mustEl<HTMLElement>(
      root.querySelector(".ai-context-bar"),
      ".ai-context-bar",
    );
    assert.ok(contextBar.textContent?.includes("Schnell-Prompts"));
    assert.ok(contextBar.textContent?.includes("Nur Lesen"));
    assert.ok(contextBar.querySelector("kc-tooltip"));
    assert.ok(!root.innerHTML.includes("✨"));
    assert.ok(!root.innerHTML.includes("📷"));

    assert.ok(root.querySelector('[data-ai-chip="overall"]'));
    assert.ok(root.querySelector('[data-ai-chip="climate"]'));
    assert.ok(root.querySelector('[data-ai-chip="leaf_photo"]'));
    assert.ok(root.querySelector('[data-ai-chip="phase"]'));
    assert.ok(root.querySelector('[data-ai-chip="energy"]'));
    const symChip = mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-chip^="symptom_"]'),
      "symptom chip",
    );
    assert.ok(symChip.querySelector('ha-icon[icon="mdi:stethoscope"]'));

    // Prompt chips only prefill #in-ai-focus (and toggle off on second click) without backend WS call
    const climateChip = mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-chip="climate"]'),
      "climate chip",
    );
    climateChip.click();
    await card.updateComplete;
    const focusInput = mustEl<HTMLTextAreaElement>(
      root.getElementById("in-ai-focus"),
      "#in-ai-focus",
    );
    assert.ok(focusInput.value.includes("Blatt-VPD"));
    assert.equal(climateChip.getAttribute("aria-pressed"), "true");
    assert.equal(wsCalls.length, 0);

    // Clicking the active chip toggles it off and clears focus; clicking again restores it
    climateChip.click();
    await card.updateComplete;
    assert.equal(focusInput.value, "");
    assert.equal(climateChip.getAttribute("aria-pressed"), "false");
    climateChip.click();
    await card.updateComplete;
    assert.ok(focusInput.value.includes("Blatt-VPD"));
    // Clear-focus icon button clears textarea
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-clear-focus]"),
      "clear focus button",
    ).click();
    await card.updateComplete;
    assert.equal(focusInput.value, "");
    climateChip.click();
    await card.updateComplete;

    const sourcesBtn = mustEl<HTMLButtonElement>(
      root.getElementById("btn-ai-sources"),
      "#btn-ai-sources",
    );
    assert.ok(sourcesBtn.textContent?.includes("Daten: Alle (6/6)"));
    assert.equal(sourcesBtn.getAttribute("aria-expanded"), "false");
    assert.equal(sourcesBtn.getAttribute("aria-controls"), null);
    assert.ok(sourcesBtn.getAttribute("aria-label")?.includes("6/6"));
    assert.equal(root.getElementById("ai-sources-drawer"), null);
    sourcesBtn.click();
    await card.updateComplete;
    assert.equal(sourcesBtn.getAttribute("aria-expanded"), "true");
    assert.equal(sourcesBtn.getAttribute("aria-controls"), "ai-sources-drawer");
    const sourcesDrawer = mustEl<HTMLElement>(
      root.getElementById("ai-sources-drawer"),
      "#ai-sources-drawer",
    );
    const camBox = mustEl<HTMLInputElement>(
      root.querySelector('input[data-ai-section="camera"]'),
      "camera checkbox",
    );
    camBox.click();
    await card.updateComplete;
    assert.ok(sourcesBtn.textContent?.includes("Daten: 5/6"));
    // Reset-all button restores all sections cleanly
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-sources-reset]"),
      "sources reset button",
    ).click();
    await card.updateComplete;
    assert.ok(sourcesBtn.textContent?.includes("Daten: Alle (6/6)"));
    // Escape closes the inline sources drawer cleanly
    sourcesDrawer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await card.updateComplete;
    assert.equal(root.getElementById("ai-sources-drawer"), null);

    // Switching to Dry Tent shows German 60/60 drying chip and hides leaf_photo/energy chips
    const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    tentSel.value = "1";
    tentSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    const dryingChip = mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-chip="drying"]'),
      "drying chip",
    );
    assert.ok(dryingChip.textContent?.includes("60/60"));
    assert.equal(root.querySelector('[data-ai-chip="phase"]'), null);
    assert.equal(root.querySelector('[data-ai-chip="leaf_photo"]'), null);
    assert.equal(root.querySelector('[data-ai-chip="energy"]'), null);
  });

  test("uploads photos, submits selected sections, renders safe Markdown, and supports copy and clear actions", async () => {
    const objectUrls = stubObjectUrls();
    const { card, root, wsCalls } = await mountDeAiCheckCard();

    mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").click();
    await waitForTabReady(card, { tab: "ai_check" });
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-chip="climate"]'),
      "climate chip",
    ).click();
    await card.updateComplete;

    // Open sources drawer and disable camera section before submitting
    const sourcesBtn = mustEl<HTMLButtonElement>(
      root.getElementById("btn-ai-sources"),
      "#btn-ai-sources",
    );
    sourcesBtn.click();
    await card.updateComplete;
    mustEl<HTMLInputElement>(
      root.querySelector('input[data-ai-section="camera"]'),
      "camera checkbox",
    ).click();
    await card.updateComplete;
    assert.ok(sourcesBtn.textContent?.includes("5/6"));

    const fileInput = mustEl<HTMLInputElement>(
      root.getElementById("in-ai-photos"),
      "#in-ai-photos",
    );
    attachFiles(fileInput, [makeJpg("leaf1.jpg"), makeJpg("leaf2.jpg")]);
    await waitFor(() => root.querySelectorAll(".ai-photo-thumb").length >= 2, card);
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 2);

    const removeBtns = root.querySelectorAll<HTMLButtonElement>(".ai-photo-remove");
    const firstRemoveBtn = mustEl<HTMLButtonElement>(removeBtns[0], "first remove photo btn");
    const secondRemoveBtn = mustEl<HTMLButtonElement>(removeBtns[1], "second remove photo btn");
    assert.ok(firstRemoveBtn.getAttribute("aria-label")?.includes("leaf1.jpg"));
    assert.ok(secondRemoveBtn.getAttribute("aria-label")?.includes("leaf2.jpg"));
    firstRemoveBtn.click();
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 1);

    await card._runAiCheck();
    await card.updateComplete;
    assert.equal(wsCalls.length, 2);
    assert.equal(wsCalls[0]?.type, "kraut_control/ai_upload_photo");
    const svcData = mustServiceData(wsCalls[1], "analyze_growbox");
    assert.deepEqual(svcData.include_sections, [
      "live_climate",
      "statistics",
      "hardware",
      "lung_room",
      "energy",
    ]);
    assert.equal("include_camera" in svcData, false);
    assert.equal("include_statistics" in svcData, false);
    assert.deepEqual(svcData.attachments, [
      {
        media_content_id: "media-source://kraut_control/ai_upload/tok_1",
        media_content_type: "image/jpeg",
      },
    ]);

    const aiMd = mustEl<HTMLElement>(root.querySelector(".ai-md"), ".ai-md");
    assert.ok(aiMd.querySelector("h4")?.textContent?.includes("Klima-Check"));
    assert.ok(aiMd.querySelector("strong")?.textContent?.includes("VPD:"));
    assert.equal(aiMd.querySelector("script"), null);
    assert.ok(root.querySelector(".ai-result-meta")?.textContent?.includes("+1 Foto(s)"));
    assert.ok(!root.querySelector(".ai-result-box")?.innerHTML.includes("📷"));
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 0);
    // Running AI check auto-closes the inline sources drawer and leaks no object URLs
    assert.equal(root.getElementById("ai-sources-drawer"), null);
    assert.deepEqual(objectUrls.revoked, objectUrls.created);

    // Copy & Clear result actions with clean clipboard stub restoration
    const clipboard = stubClipboard();
    try {
      const copyBtn = mustEl<HTMLButtonElement>(
        root.querySelector("[data-ai-copy]"),
        "copy result button",
      );
      copyBtn.click();
      await waitFor(() => copyBtn.classList.contains("is-copied"), card);
      assert.ok(clipboard.last().includes("Klima-Check"));
      assert.ok(copyBtn.getAttribute("aria-label")?.includes("Kopiert"));
      mustEl<HTMLButtonElement>(
        root.querySelector("[data-ai-clear]"),
        "clear result button",
      ).click();
      await card.updateComplete;
      assert.equal(root.querySelector(".ai-result-box"), null);
    } finally {
      clipboard.restore();
    }
  });
});

describe("AI Check input validation, camera skip badges, errors, and busy guards", () => {
  test("handles data-source drawer toggles, multiline focus input, photo validation, and max-photo cap", async () => {
    const objectUrls = stubObjectUrls();
    const { card, root, wsCalls } = await mountCureAiCheckCard();

    // Curing phase renders drying chip and default 3 sections inside inline drawer
    assert.ok(root.querySelector('[data-ai-chip="drying"]'));
    const sourcesBtn = mustEl<HTMLButtonElement>(
      root.getElementById("btn-ai-sources"),
      "#btn-ai-sources",
    );
    assert.ok(sourcesBtn.textContent?.includes("3/3"));
    sourcesBtn.click();
    await card.updateComplete;

    const hwBox = mustEl<HTMLInputElement>(
      root.querySelector('input[data-ai-section="hardware"]'),
      "hardware checkbox",
    );
    hwBox.click();
    await card.updateComplete;
    assert.ok(sourcesBtn.textContent?.includes("2/3"));
    hwBox.click();
    await card.updateComplete;
    assert.ok(sourcesBtn.textContent?.includes("3/3"));
    mustEl<HTMLButtonElement>(root.querySelector(".ai-sources-close"), "sources close btn").click();
    await card.updateComplete;
    assert.equal(root.getElementById("ai-sources-drawer"), null);

    const focusInput = mustEl<HTMLTextAreaElement>(
      root.getElementById("in-ai-focus"),
      "#in-ai-focus",
    );
    focusInput.value = "Check cure humidity";
    focusInput.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.equal(focusInput.value, "Check cure humidity");
    // Shift+Enter keeps multiline editing without triggering submit
    const wsBeforeShiftEnter = wsCalls.length;
    focusInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, cancelable: true }),
    );
    await card.updateComplete;
    assert.equal(wsCalls.length, wsBeforeShiftEnter);

    const fileInput = mustEl<HTMLInputElement>(
      root.getElementById("in-ai-photos"),
      "#in-ai-photos",
    );
    let fileInputClicked = false;
    fileInput.click = () => {
      fileInputClicked = true;
    };
    mustEl<HTMLButtonElement>(root.getElementById("btn-ai-photo"), "#btn-ai-photo").click();
    assert.equal(fileInputClicked, true);

    const badFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    attachFiles(fileInput, [badFile]);
    await waitFor(() => Boolean(root.querySelector('[data-ai-photo-error="true"]')), card);
    assert.ok(
      root
        .querySelector('[data-ai-photo-error="true"]')
        ?.textContent?.includes("Unsupported image type"),
    );
    assert.equal(root.querySelector('[data-ai-retry="true"]'), null);
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-dismiss-photo-error]"),
      "dismiss photo error btn",
    ).click();
    await card.updateComplete;
    assert.equal(root.querySelector('[data-ai-photo-error="true"]'), null);

    // Attach 4 photos at once -> capped at AI_MAX_PHOTOS (3), photo button becomes disabled
    attachFiles(fileInput, [
      makeJpg("a.jpg"),
      makeJpg("b.jpg"),
      makeJpg("c.jpg"),
      makeJpg("d.jpg"),
    ]);
    await waitFor(() => root.querySelectorAll(".ai-photo-thumb").length >= 3, card);
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 3);
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("btn-ai-photo"), "#btn-ai-photo").disabled,
      true,
    );
    // Adding another photo when already at limit is a no-op
    attachFiles(fileInput, [makeJpg("e.jpg")]);
    await settle(card);
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 3);
    assert.deepEqual(objectUrls.revoked, objectUrls.created);
  });

  test("renders camera skip badges, handles Enter submit errors and retry, guards busy state, and ignores missing status entity", async () => {
    const { card, root, wsCalls, deferredResolvers, setMode } = await mountCureAiCheckCard();

    const submitAndWaitForResult = async () => {
      mustEl<HTMLFormElement>(root.getElementById("form-ai-check"), "#form-ai-check").dispatchEvent(
        new Event("submit", { cancelable: true }),
      );
      await waitFor(() => Boolean(root.querySelector(".ai-result-box")), card);
    };
    const startNewChat = async () => {
      mustEl<HTMLButtonElement>(root.querySelector("[data-ai-clear]"), "new chat btn").click();
      await waitFor(() => Boolean(root.getElementById("form-ai-check")), card);
    };

    const fileInput = mustEl<HTMLInputElement>(
      root.getElementById("in-ai-photos"),
      "#in-ai-photos",
    );
    attachFiles(fileInput, [makeJpg("a.jpg")]);
    await waitFor(() => root.querySelectorAll(".ai-photo-thumb").length >= 1, card);

    // Assert badge copy inside .ai-result-meta (distinct from analysis body text)
    setMode("dark");
    await submitAndWaitForResult();
    assert.ok(
      root.querySelector(".ai-result-meta")?.textContent?.includes("Dark period — photo skipped"),
    );
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 0);

    await startNewChat();
    setMode("disabled");
    await submitAndWaitForResult();
    assert.ok(root.querySelector(".ai-result-meta")?.textContent?.includes("Tent camera excluded"));

    await startNewChat();
    setMode("unavailable");
    await submitAndWaitForResult();
    assert.ok(
      root
        .querySelector(".ai-result-meta")
        ?.textContent?.includes("Tent camera unavailable — skipped"),
    );

    await startNewChat();
    setMode("no_camera");
    await submitAndWaitForResult();
    assert.ok(
      root.querySelector(".ai-result-meta")?.textContent?.includes("Telemetry only (no camera)"),
    );

    await startNewChat();
    setMode("error");
    mustEl<HTMLTextAreaElement>(root.getElementById("in-ai-focus"), "#in-ai-focus").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", cancelable: true }),
    );
    await waitFor(() => Boolean(root.querySelector('.kc-error-box[role="alert"]')), card);
    assert.ok(
      root
        .querySelector('.kc-error-box[role="alert"]')
        ?.textContent?.includes("AI backend timeout"),
    );
    // Retry button re-runs the AI check cleanly; empty analysis keeps Copy disabled
    setMode("empty");
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-retry]"), "ai retry btn").click();
    await waitFor(() => Boolean(root.querySelector(".ai-result-box")), card);
    assert.equal(
      mustEl<HTMLButtonElement>(root.querySelector("[data-ai-copy]"), "empty copy btn").disabled,
      true,
    );

    // Busy guard: reset to new chat so turn-1 composer & photo input are mounted
    await startNewChat();
    const busyFileInput = mustEl<HTMLInputElement>(
      root.getElementById("in-ai-photos"),
      "#in-ai-photos",
    );
    attachFiles(busyFileInput, [makeJpg("busy.jpg")]);
    await waitFor(() => root.querySelectorAll(".ai-photo-thumb").length >= 1, card);
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 1);

    setMode("deferred");
    const beforeCalls = wsCalls.length;
    const runPromise = card._runAiCheck();
    await waitFor(() => Boolean(root.querySelector('.ai-loading-box[aria-busy="true"]')), card);
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").disabled,
      true,
    );
    assert.equal(
      mustEl<HTMLTextAreaElement>(root.getElementById("in-ai-focus"), "#in-ai-focus").disabled,
      true,
    );
    // Concurrent invocation is ignored while busy
    await card._runAiCheck();
    const removeBtn = mustEl<HTMLButtonElement>(
      root.querySelector(".ai-photo-remove"),
      "remove photo btn",
    );
    assert.equal(removeBtn.disabled, true);
    // Directly invoke click even after clearing disabled to exercise controller busy guard
    removeBtn.disabled = false;
    removeBtn.click();
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 1);

    // Wait deterministically for photo upload + deferred analyze WS call to land
    await waitFor(() => deferredResolvers.length > 0, card);
    assert.ok(wsCalls.length >= beforeCalls + 2);
    deferredResolvers.shift()?.({ response: { camera_attached: false, analysis: "Done" } });
    await runPromise;
    await card.updateComplete;
    assert.ok(root.querySelector(".ai-md")?.textContent?.includes("Done"));

    // Calling _runAiCheck with no status entity returns cleanly without throwing
    card.setConfig({
      language: "en",
      locale_base_url: "/kraut_control_static/field_guide_locale",
      phases: [...FALLBACK_PHASES],
      tent_contexts: [],
    });
    await card._runAiCheck();
  });
});

test("AI Grow Check multi-camera scope selector renders only for >=2 cameras and passes camera_scope", async () => {
  const mock = createMockHass({
    language: "en",
    states: {
      "sensor.single_status": { state: "optimal" },
      "sensor.multi_status": { state: "optimal" },
    },
    callWS: () => ({
      response: {
        camera_attached: true,
        camera_count_attached: 2,
        camera_scope: "all",
        analysis: "### Multi-view summary\n- Both canopy angles look healthy.",
      },
    }),
  });

  const card = await mountCard(KrautControlFieldGuideCard, {
    settle: false,
    config: {
      language: "en",
      available_locales: ["en"],
      locale_base_url: "/kraut_control_static/field_guide_locale",
      initial_tab: "ai_check",
      tent_contexts: [
        {
          entry_id: "single-cam-tent",
          name: "Single Cam Tent",
          phase: "early_flower",
          ai_task_entity: "ai_task.local",
          ai_sections: ["live_climate", "camera"],
          camera_count: 1,
          entities: { status: "sensor.single_status" },
        },
        {
          entry_id: "multi-cam-tent",
          name: "Multi Cam Tent",
          phase: "early_flower",
          ai_task_entity: "ai_task.local",
          ai_sections: ["live_climate", "camera"],
          camera_count: 2,
          entities: { status: "sensor.multi_status" },
        },
      ],
    },
    hass: mock.hass,
  });

  await waitForTabReady(card, { tab: "ai_check" });
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // Single-camera tent hides camera scope selector completely
  assert.equal(root.querySelector('[data-ai-camera-scope="true"]'), null);

  // Switch to 2-camera tent -> selector appears defaulting to "primary"
  const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel.value = "1";
  tentSel.dispatchEvent(new Event("change"));
  await waitFor(() => Boolean(root.querySelector('[data-ai-camera-scope="true"]')), card);

  const primaryBtn = mustEl<HTMLButtonElement>(
    root.querySelector('[data-ai-cam-scope="primary"]'),
    "primary scope btn",
  );
  const allBtn = mustEl<HTMLButtonElement>(
    root.querySelector('[data-ai-cam-scope="all"]'),
    "all scope btn",
  );
  assert.equal(primaryBtn.getAttribute("aria-pressed"), "true");
  assert.equal(allBtn.getAttribute("aria-pressed"), "false");

  // Select "All cameras (2)" and run AI check -> passes camera_scope="all" and renders multi badge
  allBtn.click();
  await card.updateComplete;
  assert.equal(allBtn.getAttribute("aria-pressed"), "true");
  mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
  await waitFor(() => Boolean(root.querySelector(".ai-result-meta")), card);

  const svcCall = mock.wsCalls.find((m) => m.service === "analyze_growbox");
  const svcData = mustServiceData(svcCall, "analyze_growbox");
  assert.equal(svcData.camera_scope, "all");
  assert.ok(
    root.querySelector(".ai-result-meta")?.textContent?.includes("2 lights-on photos attached"),
  );
});

describe("AI Grow Check multi-turn conversation and Save to Journal", () => {
  test("runs stateless multi-turn conversation with frozen context, refresh toggle, cancel, and turn budget limit", async () => {
    const { card, root, wsCalls, enableHoldNext, getHoldNextResolve, clearHoldNextResolve } =
      await mountMultiTurnAiCheckCard();

    // "Last saved analysis: 2d ago" banner + journal link rendered immediately
    const lastSaved = root.querySelector('[data-ai-last-saved="true"]');
    assert.ok(lastSaved?.textContent?.includes("2d ago"));
    assert.ok(root.querySelector("[data-ai-open-journal]"));

    // Turn 1 (general check with empty focus)
    mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
    await waitFor(() => root.querySelectorAll('[data-ai-msg-role="assistant"]').length === 1, card);

    assert.equal(root.querySelectorAll('[data-ai-msg-role="user"]').length, 1);
    assert.equal(root.querySelectorAll('[data-ai-msg-role="assistant"]').length, 1);
    assert.ok(root.querySelector(".ai-general-pill")?.textContent?.includes("General check"));
    assert.ok(root.querySelector(".ai-context-label")?.textContent?.includes("1 of 6"));

    // Turn 2 via quick follow-up chip -> passes history + frozen_context (refresh_context off)
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-followup-chip="first_check"]'),
      "followup chip",
    ).click();
    await waitFor(() => root.querySelectorAll('[data-ai-msg-role="assistant"]').length === 2, card);

    const analyzeCalls = () => wsCalls.filter((c) => c.service === "analyze_growbox");
    const turn2Data = mustServiceData(analyzeCalls()[1], "turn 2 analyze_growbox");
    assert.equal(turn2Data.frozen_context, "### Frozen Snapshot Turn 1");
    assert.equal("include_camera" in turn2Data, false);
    assert.ok(
      !Array.isArray(turn2Data.include_sections) || !turn2Data.include_sections.includes("camera"),
    );
    assert.ok(Array.isArray(turn2Data.history) && turn2Data.history.length === 2);

    // Turn 3 with "Refresh live data" toggled ON via follow-up textarea + Enter
    const refreshCb = mustEl<HTMLInputElement>(
      root.querySelector("[data-ai-refresh-context]"),
      "refresh checkbox",
    );
    refreshCb.checked = true;
    refreshCb.dispatchEvent(new Event("change"));
    await card.updateComplete;

    const followupInput = mustEl<HTMLTextAreaElement>(
      root.getElementById("in-ai-followup"),
      "#in-ai-followup",
    );
    followupInput.value = "How about night RH?";
    followupInput.dispatchEvent(new Event("input"));
    followupInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    await waitFor(() => root.querySelectorAll('[data-ai-msg-role="assistant"]').length === 3, card);

    const turn3Data = mustServiceData(analyzeCalls()[2], "turn 3 analyze_growbox");
    assert.equal(turn3Data.refresh_context, true);
    assert.equal(turn3Data.frozen_context, undefined);

    // Cancel while in-flight drops late response cleanly
    enableHoldNext();
    const cancelInput = mustEl<HTMLTextAreaElement>(
      root.getElementById("in-ai-followup"),
      "#in-ai-followup",
    );
    cancelInput.value = "Will be cancelled";
    cancelInput.dispatchEvent(new Event("input"));
    await card.updateComplete;
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-followup-send]"),
      "send followup",
    ).click();
    await waitFor(() => getHoldNextResolve() !== null, card);
    const resolveHeld = getHoldNextResolve();
    assert.ok(resolveHeld, "Expected in-flight WS call before cancel");
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-cancel]"), "cancel btn").click();
    await card.updateComplete;
    assert.equal(root.querySelector("[data-ai-cancel]"), null);
    resolveHeld({ response: { analysis: "Late ignored" } });
    clearHoldNextResolve();
    await settle(card);
    assert.equal(root.querySelectorAll('[data-ai-msg-role="assistant"]').length, 3);

    // Reach Turn 6 of 6 -> limit reached banner replaces follow-up composer
    for (let turn = 4; turn <= 6; turn += 1) {
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-followup-chip="prioritize"]'),
        `followup chip turn ${turn}`,
      ).click();
      await waitFor(
        () => root.querySelectorAll('[data-ai-msg-role="assistant"]').length === turn,
        card,
      );
    }
    assert.ok(root.querySelector('[data-ai-limit-reached="true"]'));
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-new-chat-limit]"),
      "new chat from limit",
    ).click();
    await card.updateComplete;
    assert.equal(root.querySelector('[data-ai-thread="true"]'), null);
    assert.ok(root.getElementById("form-ai-check"));
  });

  test("supports Save to Journal panel, per-bubble save/copy A11y, Escape focus return, dark guard, and lights-on photo opt-ins", async () => {
    const objectUrls = stubObjectUrls();
    const historyStub = stubHistoryPushState();
    const clipboard = stubClipboard();
    try {
      const { card, root, wsCalls } = await mountMultiTurnAiCheckCard();

      // Run 3 turns so thread save payload includes Answer 3 and turn_count 3
      mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
      await waitFor(
        () => root.querySelectorAll('[data-ai-msg-role="assistant"]').length === 1,
        card,
      );
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-followup-chip="first_check"]'),
        "followup chip 1",
      ).click();
      await waitFor(
        () => root.querySelectorAll('[data-ai-msg-role="assistant"]').length === 2,
        card,
      );
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-followup-chip="prioritize"]'),
        "followup chip 2",
      ).click();
      await waitFor(
        () => root.querySelectorAll('[data-ai-msg-role="assistant"]').length === 3,
        card,
      );

      // Open Save-to-Journal panel -> camera checkbox disabled by dark-period guard, test mode toggle & cancel
      mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-open]"), "save open").click();
      await card.updateComplete;
      assert.ok(root.querySelector('[data-ai-save-panel="true"]'));
      const camCb = mustEl<HTMLInputElement>(
        root.querySelector("[data-ai-save-cam]"),
        "save cam cb",
      );
      assert.equal(camCb.disabled, true);
      assert.equal(camCb.getAttribute("aria-describedby"), "ai-save-cam-hint");
      assert.ok(
        root
          .getElementById("ai-save-cam-hint")
          ?.textContent?.includes("Blocked during dark period"),
      );
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-save-mode="latest"]'),
        "save mode latest",
      ).click();
      await card.updateComplete;
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-save-mode="thread"]'),
        "save mode thread",
      ).click();
      await card.updateComplete;
      mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-cancel]"), "save cancel").click();
      await card.updateComplete;
      assert.equal(root.querySelector('[data-ai-save-panel="true"]'), null);

      // Per-bubble save button & per-bubble copy button carry turn-scoped aria-labels
      const firstAiMsg = mustEl<HTMLElement>(
        root.querySelector('[data-ai-msg-role="assistant"]'),
        "first ai msg",
      );
      const firstAiMsgId = mustAttr(firstAiMsg, "data-ai-msg-id", "first ai msg");
      const firstCopyBtn = mustEl<HTMLButtonElement>(
        root.querySelector(`[data-ai-copy="${firstAiMsgId}"]`),
        "bubble copy",
      );
      assert.ok(firstCopyBtn.getAttribute("aria-label")?.includes("#1"));
      firstCopyBtn.click();
      await waitFor(() => firstCopyBtn.classList.contains("is-copied"), card);
      assert.ok(clipboard.last().includes("Answer 1"));

      const firstSaveBtn = mustEl<HTMLButtonElement>(
        root.querySelector(`[data-ai-save-msg="${firstAiMsgId}"]`),
        "bubble save",
      );
      assert.ok(firstSaveBtn.getAttribute("aria-label")?.includes("#1"));
      firstSaveBtn.click();
      await card.updateComplete;
      const saveScopeGroup = root.querySelector('[data-ai-save-panel="true"] [role="group"]');
      assert.ok(saveScopeGroup?.getAttribute("aria-label"));
      // Focus moves to save title input on open and returns to trigger button on Escape
      await waitFor(() => root.activeElement?.id === "in-ai-save-title", card);
      let restoredToTrigger = false;
      firstSaveBtn.focus = () => {
        restoredToTrigger = true;
      };
      mustEl<HTMLElement>(
        root.querySelector('[data-ai-save-panel="true"]'),
        "save panel for escape",
      ).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await waitFor(() => restoredToTrigger, card);
      assert.equal(root.querySelector('[data-ai-save-panel="true"]'), null);

      // Re-open save panel to complete save flow
      firstSaveBtn.click();
      await card.updateComplete;
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-save-mode="thread"]'),
        "save mode thread 2",
      ).click();
      await card.updateComplete;
      const titleInput = mustEl<HTMLInputElement>(
        root.querySelector("[data-ai-save-title]"),
        "save title",
      );
      titleInput.value = "Saved 3-turn VPD thread";
      titleInput.dispatchEvent(new Event("input"));
      mustEl<HTMLButtonElement>(
        root.querySelector("[data-ai-save-confirm]"),
        "save confirm",
      ).click();
      await waitFor(
        () =>
          Boolean(
            root.querySelector('[data-ai-last-saved="true"]')?.textContent?.includes("Saved"),
          ),
        card,
      );

      const saveCall = wsCalls.find((c) => c.type === "kraut_control/save_ai_check_to_journal");
      assert.ok(saveCall);
      assert.equal(saveCall.title, "Saved 3-turn VPD thread");
      assert.equal(saveCall.attach_camera_snapshot, false);
      assert.ok(String(saveCall.content || "").includes("Answer 3"));
      const aiMetadata = mustRecord(saveCall.ai_metadata, "saveCall.ai_metadata");
      assert.equal(aiMetadata.turn_count, 3);

      // Open journal button navigates and hands off saved entry key cleanly
      mustEl<HTMLButtonElement>(
        root.querySelector("[data-ai-open-journal]"),
        "open journal",
      ).click();
      assert.equal(historyStub.paths.at(-1), "/chat-tent-journal");
      assert.deepEqual(consumeJournalHandoff("tent_chat_1"), {
        entryId: "tent_chat_1",
        tab: "all",
        entryKey: "saved-ai-99",
      });

      // Lights-on tent with uploaded photo -> verify camera & upload opt-in checkboxes work end-to-end
      card.setConfig({
        language: "en",
        initial_tab: "ai_check",
        tent_contexts: [
          {
            entry_id: "tent_chat_2",
            name: "Lights On Tent",
            phase: "early_veg",
            ai_task_entity: "ai_task.local_llm",
            ai_sections: ["live_climate", "camera"],
            camera_count: 1,
            can_capture_snapshot_now: true,
            dark_period_light_leak_guard: false,
            entities: { status: "sensor.chat_status" },
          },
        ],
      });
      await waitFor(() => Boolean(root.getElementById("in-ai-photos")), card);
      const fileInput = mustEl<HTMLInputElement>(
        root.getElementById("in-ai-photos"),
        "#in-ai-photos",
      );
      attachFiles(fileInput, [makeJpg("leaf.jpg")]);
      await waitFor(() => root.querySelectorAll(".ai-photo-thumb").length >= 1, card);
      mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
      await waitFor(() => Boolean(root.querySelector("[data-ai-save-open]")), card);
      mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-open]"), "save open 2").click();
      await card.updateComplete;
      const camCb2 = mustEl<HTMLInputElement>(
        root.querySelector("[data-ai-save-cam]"),
        "save cam 2",
      );
      assert.equal(camCb2.disabled, false);
      camCb2.checked = true;
      camCb2.dispatchEvent(new Event("change"));
      const upCb = mustEl<HTMLInputElement>(
        root.querySelector("[data-ai-save-uploads]"),
        "save uploads",
      );
      assert.equal(upCb.checked, false);
      upCb.checked = true;
      upCb.dispatchEvent(new Event("change"));
      await card.updateComplete;
      mustEl<HTMLButtonElement>(
        root.querySelector("[data-ai-save-confirm]"),
        "save confirm 2",
      ).click();
      await waitFor(
        () =>
          wsCalls.filter((c) => c.type === "kraut_control/save_ai_check_to_journal").length === 2,
        card,
      );
      await settle(card);
      const saveCall2 = wsCalls
        .filter((c) => c.type === "kraut_control/save_ai_check_to_journal")
        .at(-1);
      assert.ok(saveCall2);
      assert.equal(saveCall2.attach_camera_snapshot, true);
      assert.ok(Array.isArray(saveCall2.uploaded_photos) && saveCall2.uploaded_photos.length === 1);
      assert.deepEqual(objectUrls.revoked, objectUrls.created);
    } finally {
      clipboard.restore();
      historyStub.restore();
    }
  });

  test("cancels in-flight Save to Journal on Escape and tent switch, and surfaces save errors for retry", async () => {
    const {
      card,
      root,
      wsCalls,
      enableHoldNextSave,
      getHoldNextSaveResolve,
      clearHoldNextSaveResolve,
      failNextSaveWith,
    } = await mountMultiTurnAiCheckCard({
      primaryTentOverrides: { last_ai_check: null },
      extraTents: [
        {
          entry_id: "tent_chat_other",
          name: "Veg Tent",
          phase: "early_veg",
          ai_task_entity: "ai_task.local_llm",
          ai_sections: ["live_climate"],
          entities: { status: "sensor.veg_status" },
        },
      ],
      extraStates: {
        "sensor.veg_status": { state: "optimal", attributes: { is_lights_on: true } },
      },
    });

    // Run turn 1 and open Save to Journal panel
    mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
    await waitFor(() => Boolean(root.querySelector("[data-ai-save-open]")), card);
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-open]"), "save open").click();
    await card.updateComplete;

    // 1) In-flight save cancelled via Escape drops late WS response and keeps panel open
    enableHoldNextSave();
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-confirm]"), "save confirm").click();
    await waitFor(() => getHoldNextSaveResolve() !== null, card);
    const savePanel = mustEl<HTMLElement>(
      root.querySelector('[data-ai-save-panel="true"]'),
      "busy save panel",
    );
    assert.equal(savePanel.getAttribute("aria-busy"), "true");
    assert.ok(
      mustEl<HTMLButtonElement>(
        root.querySelector("[data-ai-save-confirm]"),
        "busy save confirm",
      ).textContent?.includes("Saving…"),
    );

    const resolveEscapedSave = getHoldNextSaveResolve();
    assert.ok(resolveEscapedSave);
    savePanel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await card.updateComplete;
    assert.equal(savePanel.getAttribute("aria-busy"), null);
    assert.equal(
      mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-confirm]"), "save confirm ready")
        .disabled,
      false,
    );

    resolveEscapedSave({
      entry_id: "stale-escaped-1",
      run_id: "run-001",
      timestamp_utc: "2026-06-15T12:15:00+00:00",
      run_day: 26,
      content: "Stale escaped save",
    });
    clearHoldNextSaveResolve();
    await settle(card);
    assert.equal(root.querySelector('[data-ai-last-saved="true"]'), null);
    assert.ok(root.querySelector('[data-ai-save-panel="true"]'));

    // 2) In-flight save cancelled when switching tents closes panel and ignores late response
    enableHoldNextSave();
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-save-confirm]"),
      "save confirm before tent switch",
    ).click();
    await waitFor(() => getHoldNextSaveResolve() !== null, card);
    const resolveSwitchedSave = getHoldNextSaveResolve();
    assert.ok(resolveSwitchedSave);

    const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    tentSel.value = "1";
    tentSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.equal(root.querySelector('[data-ai-save-panel="true"]'), null);

    resolveSwitchedSave({
      entry_id: "stale-switched-2",
      run_id: "run-001",
      timestamp_utc: "2026-06-15T12:16:00+00:00",
      run_day: 26,
      content: "Stale switched save",
    });
    clearHoldNextSaveResolve();
    await settle(card);

    // Switch back to tent 0 -> save panel stayed closed and stale save was dropped
    tentSel.value = "0";
    tentSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.equal(root.querySelector('[data-ai-save-panel="true"]'), null);
    assert.equal(root.querySelector('[data-ai-last-saved="true"]'), null);

    // 3) Save failure renders alert inside panel and allows clean retry
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-open]"), "save open retry").click();
    await card.updateComplete;
    failNextSaveWith("Disk full");
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-save-confirm]"),
      "save confirm error",
    ).click();
    await waitFor(
      () => Boolean(root.querySelector('[data-ai-save-panel="true"] .kc-error-box[role="alert"]')),
      card,
    );
    assert.ok(
      root
        .querySelector('[data-ai-save-panel="true"] .kc-error-box[role="alert"]')
        ?.textContent?.includes("Disk full"),
    );

    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-save-confirm]"),
      "save confirm recover",
    ).click();
    await waitFor(
      () =>
        Boolean(
          root
            .querySelector('[data-ai-last-saved="true"]')
            ?.textContent?.includes("Saved to Grow journal."),
        ),
      card,
    );
    assert.equal(root.querySelector('[data-ai-save-panel="true"]'), null);
    assert.equal(
      wsCalls.filter((c) => c.type === "kraut_control/save_ai_check_to_journal").length,
      4,
    );
  });

  test("enforces live dark-period camera guard in DE Save to Journal when lights turn off after opt-in", async () => {
    const { card, root, hass, wsCalls } = await mountMultiTurnAiCheckCard({
      language: "de",
      primaryTentOverrides: {
        can_capture_snapshot_now: true,
        dark_period_light_leak_guard: true,
        is_lights_on: true,
        last_ai_check: null,
      },
      primaryStatusAttrs: { is_lights_on: true },
    });

    mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
    await waitFor(() => Boolean(root.querySelector("[data-ai-save-open]")), card);
    assert.ok(root.querySelector(".ai-context-label")?.textContent?.includes("Runde"));
    assert.ok(
      mustEl<HTMLButtonElement>(
        root.querySelector("[data-ai-save-open]"),
        "DE save open btn",
      ).textContent?.includes("Im Tagebuch speichern"),
    );

    // Lights are ON: user opens Save panel and checks the camera snapshot opt-in
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-open]"), "DE save open").click();
    await card.updateComplete;
    assert.ok(
      root
        .getElementById("ai-save-panel-title")
        ?.textContent?.includes("KI-Check im Tagebuch speichern"),
    );
    const camCb = mustEl<HTMLInputElement>(root.querySelector("[data-ai-save-cam]"), "DE save cam");
    assert.equal(camCb.disabled, false);
    camCb.checked = true;
    camCb.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.equal(camCb.checked, true);

    // Dark period starts before user submits Save -> guard immediately disables & unchecks camera
    card.hass = {
      ...hass,
      states: {
        ...hass.states,
        "sensor.chat_status": { state: "optimal", attributes: { is_lights_on: false } },
      },
    };
    await waitFor(() => camCb.disabled && !camCb.checked, card);
    assert.equal(camCb.getAttribute("aria-describedby"), "ai-save-cam-hint");
    assert.ok(
      root
        .getElementById("ai-save-cam-hint")
        ?.textContent?.includes("In der Dunkelphase blockiert"),
    );

    // Submitting Save must enforce attach_camera_snapshot=false despite earlier lights-on opt-in
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-save-confirm]"),
      "DE save confirm",
    ).click();
    await waitFor(
      () =>
        Boolean(
          root
            .querySelector('[data-ai-last-saved="true"]')
            ?.textContent?.includes("Im Grow-Tagebuch gespeichert."),
        ),
      card,
    );
    const saveCall = wsCalls.find((c) => c.type === "kraut_control/save_ai_check_to_journal");
    assert.ok(saveCall);
    assert.equal(saveCall.attach_camera_snapshot, false);
  });

  test("AI Check empty state shows admin-only Settings/Integration CTA and hides it for non-admins", async () => {
    const historyStub = stubHistoryPushState();
    try {
      const baseCfg = {
        language: "en",
        available_locales: ["en", "de"],
        locale_base_url: "/kraut_control_static/field_guide_locale",
        settings_view_path: "/kraut-control/settings",
        initial_tab: "ai_check" as const,
        phases: [...FALLBACK_PHASES],
        substrates: [...FALLBACK_SUBSTRATES],
        tent_contexts: [
          {
            entry_id: "ai-enabled-tent",
            name: "AI Tent",
            phase: "early_flower",
            ai_task_entity: "ai_task.local_llm",
            entities: { status: "sensor.ai_tent_status" },
          },
          {
            entry_id: "ai-missing-tent",
            name: "No-AI Tent",
            phase: "early_veg",
            ai_task_entity: null,
            entities: { status: "sensor.no_ai_status" },
          },
        ],
      };

      // Admin with settings_view_path -> Open Settings queues auxiliary_safety handoff
      const adminHass = createMockHass({
        language: "en",
        user: { is_admin: true },
        payload: {},
      }).hass;
      const card = await mountCard(KrautControlFieldGuideCard, {
        settle: false,
        config: baseCfg,
        hass: adminHass,
      });
      await waitForTabReady(card, { tab: "ai_check" });
      const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
      const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
      tentSel.value = "1";
      tentSel.dispatchEvent(new Event("change"));
      await waitFor(() => Boolean(root.querySelector('[data-ai-open-settings="true"]')), card);

      const settingsBtn = mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-open-settings="true"]'),
        "ai open settings btn",
      );
      assert.equal(settingsBtn.getAttribute("data-ai-setup-target"), "settings");
      settingsBtn.click();
      assert.equal(historyStub.paths.at(-1), "/kraut-control/settings");
      assert.deepEqual(consumeSettingsHandoff(), {
        scopeId: "ai-missing-tent",
        groupKey: "auxiliary_safety",
      });

      // Admin without settings_view_path -> falls back to HA Integration page with consistent icons
      card.setConfig({ ...baseCfg, settings_view_path: null });
      await waitFor(
        () =>
          root
            .querySelector('[data-ai-open-settings="true"]')
            ?.getAttribute("data-ai-setup-target") === "integration",
        card,
      );
      const integBtn = mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-open-settings="true"]'),
        "ai open integration btn",
      );
      assert.equal(
        integBtn.querySelector("ha-icon:first-child")?.getAttribute("icon"),
        "mdi:cog-outline",
      );
      assert.equal(
        integBtn.querySelector("ha-icon.kc-drill-icon")?.getAttribute("icon"),
        "mdi:open-in-new",
      );
      integBtn.click();
      assert.equal(historyStub.paths.at(-1), "/config/integrations/integration/kraut_control");

      // Non-admin sees no settings/integration CTA
      card.hass = createMockHass({
        language: "en",
        user: { is_admin: false },
        payload: {},
      }).hass;
      await waitFor(() => root.querySelector('[data-ai-open-settings="true"]') === null, card);
      assert.equal(root.querySelector('[data-ai-open-settings="true"]'), null);
    } finally {
      historyStub.restore();
    }
  });
});
