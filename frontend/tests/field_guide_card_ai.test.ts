/**
 * KrautControl Field Guide AI Grow Check tests: uploads, multi-camera scope, multi-turn conversation, and Save to Journal.
 */

import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import { consumeSettingsHandoff } from "../src/shared/nav_handoff.ts";
import {
  KrautControlFieldGuideCard,
  mustEl,
  waitForTabReady,
} from "./_field_guide_test_helpers.ts";
import { mountCard, settle, waitFor } from "./dom_helper.ts";

async function mountDeAiCheckCard() {
  window.sessionStorage?.clear?.();
  const wsCalls: Array<Record<string, unknown>> = [];
  const card = await mountCard(KrautControlFieldGuideCard, { settle: false });

  const cfg = {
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
  };

  let uploadIdx = 0;
  card.setConfig(cfg);
  card.hass = {
    locale: { language: "de" },
    states: {
      "sensor.flower_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.dry_status": { state: "optimal", attributes: { is_lights_on: false } },
    },
    callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/ai_upload_photo") {
        uploadIdx += 1;
        return {
          media_content_id: `media-source://kraut_control/ai_upload/tok_${uploadIdx}`,
          media_content_type: "image/jpeg",
          bytes: 42,
        } as T;
      }
      return {
        response: {
          camera_attached: true,
          user_photos_attached: uploadIdx,
          analysis:
            "### Klima-Check\n\n- **VPD:** `1.25 kPa` optimal\n- <script>alert(1)</script> sicher",
        },
      } as T;
    },
  };
  await waitForTabReady(card);
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  return { card, root, wsCalls };
}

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
    await waitForTabReady(card);
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").getAttribute(
        "aria-selected",
      ),
      "true",
    );
    const prefilledFocus = mustEl<HTMLInputElement>(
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
    const symChip = root.querySelector('[data-ai-chip^="symptom_"]') as HTMLButtonElement | null;
    assert.ok(symChip);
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
    assert.ok(sourcesBtn.textContent?.includes("6/6"));
    assert.equal(sourcesBtn.getAttribute("aria-expanded"), "false");
    assert.equal(sourcesBtn.getAttribute("aria-controls"), null);
    assert.ok(sourcesBtn.getAttribute("aria-label")?.includes("6/6"));
    assert.equal(root.getElementById("ai-sources-drawer"), null);
    sourcesBtn.click();
    await card.updateComplete;
    assert.equal(sourcesBtn.getAttribute("aria-expanded"), "true");
    assert.equal(sourcesBtn.getAttribute("aria-controls"), "ai-sources-drawer");
    assert.ok(root.getElementById("ai-sources-drawer"));
    const camBox = mustEl<HTMLInputElement>(
      root.querySelector('input[data-ai-section="camera"]'),
      "camera checkbox",
    );
    camBox.click();
    await card.updateComplete;
    assert.ok(sourcesBtn.textContent?.includes("5/6"));
    // Reset-all button restores all sections cleanly
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-sources-reset]"),
      "sources reset button",
    ).click();
    await card.updateComplete;
    assert.ok(sourcesBtn.textContent?.includes("6/6"));

    // Switching to Dry Tent shows 60/60 drying chip and hides leaf_photo/energy chips
    const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
    tentSel.value = "1";
    tentSel.dispatchEvent(new Event("change"));
    await card.updateComplete;
    assert.ok(root.querySelector('[data-ai-chip="drying"]'));
    assert.equal(root.querySelector('[data-ai-chip="phase"]'), null);
    assert.equal(root.querySelector('[data-ai-chip="leaf_photo"]'), null);
    assert.equal(root.querySelector('[data-ai-chip="energy"]'), null);
  });

  test("uploads photos, submits selected sections, renders safe Markdown, and supports copy and clear actions", async () => {
    const { card, root, wsCalls } = await mountDeAiCheckCard();

    mustEl<HTMLButtonElement>(root.getElementById("tab-ai_check"), "#tab-ai_check").click();
    await waitForTabReady(card);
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

    const jpegBlob = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], "leaf1.jpg", {
      type: "image/jpeg",
    });
    const jpegBlob2 = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])],
      "leaf2.jpg",
      { type: "image/jpeg" },
    );
    const fileInput = mustEl<HTMLInputElement>(
      root.getElementById("in-ai-photos"),
      "#in-ai-photos",
    );
    Object.defineProperty(fileInput, "files", { value: [jpegBlob, jpegBlob2], configurable: true });
    fileInput.dispatchEvent(new Event("change"));
    await waitFor(() => root.querySelectorAll(".ai-photo-thumb").length >= 2, card);
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 2);

    const removeBtns = root.querySelectorAll<HTMLButtonElement>(".ai-photo-remove");
    assert.ok(removeBtns[0]?.getAttribute("aria-label")?.includes("leaf1.jpg"));
    assert.ok(removeBtns[1]?.getAttribute("aria-label")?.includes("leaf2.jpg"));
    removeBtns[0].click();
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 1);

    await card._runAiCheck();
    await card.updateComplete;
    assert.equal(wsCalls.length, 2);
    assert.equal(wsCalls[0].type, "kraut_control/ai_upload_photo");
    const svcCall = wsCalls[1] as { service_data: Record<string, unknown> };
    assert.deepEqual(svcCall.service_data.include_sections, [
      "live_climate",
      "statistics",
      "hardware",
      "lung_room",
      "energy",
    ]);
    assert.equal("include_camera" in svcCall.service_data, false);
    assert.equal("include_statistics" in svcCall.service_data, false);
    assert.deepEqual(svcCall.service_data.attachments, [
      {
        media_content_id: "media-source://kraut_control/ai_upload/tok_1",
        media_content_type: "image/jpeg",
      },
    ]);

    const aiMd = mustEl<HTMLElement>(root.querySelector(".ai-md"), ".ai-md");
    assert.ok(aiMd.querySelector("h4")?.textContent?.includes("Klima-Check"));
    assert.ok(aiMd.querySelector("strong")?.textContent?.includes("VPD:"));
    assert.equal(aiMd.querySelector("script"), null);
    assert.ok(root.querySelector(".ai-result-box")?.textContent?.includes("+1 Foto(s)"));
    assert.ok(!root.querySelector(".ai-result-box")?.innerHTML.includes("📷"));
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 0);
    // Running AI check auto-closes the inline sources drawer
    assert.equal(root.getElementById("ai-sources-drawer"), null);

    // Copy & Clear result actions
    let copiedText = "";
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (txt: string) => {
          copiedText = txt;
        },
      },
    });
    try {
      const copyBtn = mustEl<HTMLButtonElement>(
        root.querySelector("[data-ai-copy]"),
        "copy result button",
      );
      copyBtn.click();
      await waitFor(() => copyBtn.classList.contains("is-copied"), card);
      assert.ok(copiedText.includes("Klima-Check"));
      assert.ok(copyBtn.classList.contains("is-copied"));
      mustEl<HTMLButtonElement>(
        root.querySelector("[data-ai-clear]"),
        "clear result button",
      ).click();
      await card.updateComplete;
      assert.equal(root.querySelector(".ai-result-box"), null);
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, "clipboard", origClipboard);
      }
    }
  });
});

type CureMockMode = "dark" | "disabled" | "empty" | "error" | "deferred";

async function mountCureAiCheckCard() {
  window.sessionStorage?.clear?.();
  const card = await mountCard(KrautControlFieldGuideCard, { settle: false });

  let mode: CureMockMode = "dark";
  const deferredResolvers: Array<(val: unknown) => void> = [];
  let wsCallCount = 0;

  card.setConfig({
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
  });
  card.hass = {
    locale: { language: "en" },
    states: { "sensor.cure_status": { state: "optimal", attributes: {} } },
    callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
      wsCallCount += 1;
      if (msg.type === "kraut_control/ai_upload_photo") {
        return {
          media_content_id: `media-source://kraut_control/ai_upload/p_${wsCallCount}`,
          media_content_type: "image/jpeg",
          bytes: 12,
        } as T;
      }
      if (mode === "error") {
        throw { message: "AI backend timeout" };
      }
      if (mode === "deferred") {
        return (await new Promise<unknown>((resolve) => {
          deferredResolvers.push(resolve);
        })) as T;
      }
      if (mode === "dark") {
        return {
          response: {
            camera_attached: false,
            camera_skipped_reason: "dark_period_guard",
            analysis: "Dark period active.",
          },
        } as T;
      }
      if (mode === "disabled") {
        return {
          response: {
            camera_attached: false,
            camera_skipped_reason: "disabled",
            analysis: "Camera disabled.",
          },
        } as T;
      }
      return { response: { camera_attached: false, analysis: "" } } as T;
    },
  };
  await settle(card);

  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  const makeJpg = (name: string) =>
    new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], name, { type: "image/jpeg" });

  return {
    card,
    root,
    makeJpg,
    deferredResolvers,
    getWsCallCount: () => wsCallCount,
    setMode: (next: CureMockMode) => {
      mode = next;
    },
  };
}

describe("AI Check input validation, camera skip badges, errors, and busy guards", () => {
  test("handles data-source drawer toggles, multiline focus input, photo validation, and max-photo cap", async () => {
    const { card, root, makeJpg, getWsCallCount } = await mountCureAiCheckCard();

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
    const wsBeforeShiftEnter = getWsCallCount();
    focusInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, cancelable: true }),
    );
    await card.updateComplete;
    assert.equal(getWsCallCount(), wsBeforeShiftEnter);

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
    Object.defineProperty(fileInput, "files", { value: [badFile], configurable: true });
    fileInput.dispatchEvent(new Event("change"));
    await waitFor(() => Boolean(root.querySelector('[role="alert"]')), card);
    assert.ok(
      root
        .querySelector('[data-ai-photo-error="true"]')
        ?.textContent?.includes("Unsupported image type"),
    );
    assert.equal(root.querySelector('[data-ai-retry="true"]'), null);

    // Attach 4 photos at once -> capped at AI_MAX_PHOTOS (3), photo button becomes disabled
    Object.defineProperty(fileInput, "files", {
      value: [makeJpg("a.jpg"), makeJpg("b.jpg"), makeJpg("c.jpg"), makeJpg("d.jpg")],
      configurable: true,
    });
    fileInput.dispatchEvent(new Event("change"));
    await waitFor(() => root.querySelectorAll(".ai-photo-thumb").length >= 3, card);
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 3);
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("btn-ai-photo"), "#btn-ai-photo").disabled,
      true,
    );
    // Adding another photo when already at limit is a no-op
    Object.defineProperty(fileInput, "files", { value: [makeJpg("e.jpg")], configurable: true });
    fileInput.dispatchEvent(new Event("change"));
    await settle();
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 3);
  });

  test("renders camera skip badges, handles Enter submit errors and retry, guards busy state, and ignores missing status entity", async () => {
    const { card, root, makeJpg, deferredResolvers, getWsCallCount, setMode } =
      await mountCureAiCheckCard();

    const fileInput = mustEl<HTMLInputElement>(
      root.getElementById("in-ai-photos"),
      "#in-ai-photos",
    );
    Object.defineProperty(fileInput, "files", { value: [makeJpg("a.jpg")], configurable: true });
    fileInput.dispatchEvent(new Event("change"));
    await waitFor(() => root.querySelectorAll(".ai-photo-thumb").length >= 1, card);

    setMode("dark");
    const form = mustEl<HTMLFormElement>(root.getElementById("form-ai-check"), "#form-ai-check");
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await waitFor(() => Boolean(root.querySelector(".ai-result-box")), card);
    assert.ok(root.querySelector(".ai-result-box")?.textContent?.includes("Dark period"));
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 0);

    // Reset via New chat to verify next turn-1 camera-skip badges cleanly
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-clear]"), "new chat btn").click();
    await card.updateComplete;
    setMode("disabled");
    mustEl<HTMLFormElement>(root.getElementById("form-ai-check"), "#form-ai-check").dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    await settle(card);
    assert.ok(root.querySelector(".ai-result-box")?.textContent?.includes("Camera disabled"));

    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-clear]"), "new chat btn").click();
    await card.updateComplete;
    setMode("empty");
    mustEl<HTMLFormElement>(root.getElementById("form-ai-check"), "#form-ai-check").dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    await settle(card);
    assert.ok(root.querySelector(".ai-result-box"));

    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-clear]"), "new chat btn").click();
    await card.updateComplete;
    setMode("error");
    mustEl<HTMLTextAreaElement>(root.getElementById("in-ai-focus"), "#in-ai-focus").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", cancelable: true }),
    );
    await settle(card);
    assert.ok(
      root
        .querySelector('.kc-error-box[role="alert"]')
        ?.textContent?.includes("AI backend timeout"),
    );
    // Retry button re-runs the AI check cleanly
    setMode("empty");
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-retry]"), "ai retry btn").click();
    await settle(card);
    assert.ok(root.querySelector(".ai-result-box"));
    assert.equal(
      mustEl<HTMLButtonElement>(root.querySelector("[data-ai-copy]"), "empty copy btn").disabled,
      true,
    );

    // Busy guard: reset to new chat so turn-1 composer & photo input are mounted
    mustEl<HTMLButtonElement>(
      root.querySelector("[data-ai-clear]"),
      "new chat before busy",
    ).click();
    await card.updateComplete;
    const busyFileInput = mustEl<HTMLInputElement>(
      root.getElementById("in-ai-photos"),
      "#in-ai-photos",
    );
    Object.defineProperty(busyFileInput, "files", {
      value: [makeJpg("busy.jpg")],
      configurable: true,
    });
    busyFileInput.dispatchEvent(new Event("change"));
    await waitFor(() => root.querySelectorAll(".ai-photo-thumb").length >= 1, card);
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 1);

    setMode("deferred");
    const beforeCalls = getWsCallCount();
    const runPromise = card._runAiCheck();
    await card.updateComplete;
    assert.ok(root.querySelector('.ai-loading-box[aria-busy="true"]'));
    assert.equal(
      mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").disabled,
      true,
    );
    assert.equal(
      mustEl<HTMLTextAreaElement>(root.getElementById("in-ai-focus"), "#in-ai-focus").disabled,
      true,
    );
    await card._runAiCheck();
    const removeBtn = mustEl<HTMLButtonElement>(
      root.querySelector(".ai-photo-remove"),
      "remove photo btn",
    );
    assert.equal(removeBtn.disabled, true);
    // Directly invoke click even after clearing disabled to exercise _removeAiPhoto busy guard
    removeBtn.disabled = false;
    removeBtn.click();
    await card.updateComplete;
    assert.equal(root.querySelectorAll(".ai-photo-thumb").length, 1);

    // Resolve deferred WS call (note: 1 upload call already ran before deferred analyze call)
    await settle();
    assert.ok(getWsCallCount() >= beforeCalls + 2);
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
  window.sessionStorage?.clear?.();
  const wsCalls: Array<Record<string, unknown>> = [];
  const card = new KrautControlFieldGuideCard();
  card.setConfig({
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
  });
  card.hass = {
    language: "en",
    states: {
      "sensor.single_status": { state: "optimal" },
      "sensor.multi_status": { state: "optimal" },
    },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      wsCalls.push(msg);
      return {
        response: {
          camera_attached: true,
          camera_count_attached: 2,
          camera_scope: "all",
          analysis: "### Multi-view summary\n- Both canopy angles look healthy.",
        },
      } as T;
    },
  };
  await mountCard(card);
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");

  // 1) Single-camera tent hides camera scope selector completely
  assert.equal(root.querySelector('[data-ai-camera-scope="true"]'), null);

  // 2) Switch to 2-camera tent -> selector appears defaulting to "primary"
  const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
  tentSel.value = "1";
  tentSel.dispatchEvent(new Event("change"));
  await settle(card);

  assert.ok(root.querySelector('[data-ai-camera-scope="true"]'));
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

  // 3) Select "All cameras (2)" and run AI check -> passes camera_scope="all" and renders multi badge
  allBtn.click();
  await settle(card);
  assert.equal(allBtn.getAttribute("aria-pressed"), "true");
  mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
  await waitFor(() => wsCalls.some((m) => m.service === "analyze_growbox"), card);
  await settle(card);

  const svcCall = wsCalls.find((m) => m.service === "analyze_growbox");
  assert.ok(svcCall);
  assert.equal((svcCall!.service_data as Record<string, unknown>).camera_scope, "all");
  assert.ok(
    (root.querySelector(".ai-result-meta")?.textContent || "").includes(
      "2 lights-on photos attached",
    ),
  );
});

async function mountMultiTurnAiCheckCard() {
  window.sessionStorage?.clear?.();
  const card = new KrautControlFieldGuideCard();
  const wsCalls: Array<Record<string, unknown>> = [];
  let turnCounter = 0;
  let holdNextResolve: ((val: unknown) => void) | null = null;
  let holdNext = false;

  card.setConfig({
    language: "en",
    initial_tab: "ai_check",
    tent_contexts: [
      {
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
          text: "Previous check",
        },
        entities: { status: "sensor.chat_status" },
      },
    ],
  });

  card.hass = {
    language: "en",
    states: { "sensor.chat_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/save_ai_check_to_journal") {
        return {
          entry_id: "saved-ai-99",
          run_id: "run-001",
          timestamp_utc: "2026-06-15T12:10:00+00:00",
          run_day: 26,
          text: String(msg.text || ""),
          snapshot_status: null,
          snapshot_paths: [],
        } as T;
      }
      if (msg.type === "kraut_control/ai_upload_photo") {
        return {
          media_content_id: "media-source://kraut_control/ai_upload/tok1",
          media_content_type: "image/jpeg",
          bytes: 120,
        } as T;
      }
      if (holdNext) {
        holdNext = false;
        return (await new Promise<T>((resolve) => {
          holdNextResolve = (val: unknown) => resolve(val as T);
        })) as T;
      }
      turnCounter += 1;
      const sdata = (msg.service_data || {}) as Record<string, unknown>;
      return {
        response: {
          growbox: "Chat Tent",
          ai_task_entity: "ai_task.local_llm",
          language: "en",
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
      } as T;
    },
  };

  await mountCard(card);
  const root = mustEl<ShadowRoot>(card.shadowRoot, "shadowRoot");
  return {
    card,
    root,
    wsCalls,
    enableHoldNext: () => {
      holdNext = true;
    },
    getHoldNextResolve: () => holdNextResolve,
    clearHoldNextResolve: () => {
      holdNextResolve = null;
    },
  };
}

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
    await settle(card);

    assert.equal(root.querySelectorAll('[data-ai-msg-role="user"]').length, 1);
    assert.equal(root.querySelectorAll('[data-ai-msg-role="assistant"]').length, 1);
    assert.ok(root.querySelector(".ai-general-pill")?.textContent?.includes("General check"));
    assert.ok(root.querySelector(".ai-context-label")?.textContent?.includes("1 of 6"));

    // Turn 2 via quick follow-up chip -> passes history + frozen_context (refresh_context off)
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-followup-chip="first_check"]'),
      "followup chip",
    ).click();
    await settle(card);

    const turn2Call = wsCalls.filter((c) => c.service === "analyze_growbox")[1];
    assert.ok(turn2Call);
    const turn2Data = turn2Call.service_data as Record<string, unknown>;
    assert.equal(turn2Data.frozen_context, "### Frozen Snapshot Turn 1");
    assert.equal("include_camera" in turn2Data, false);
    assert.ok(
      !Array.isArray(turn2Data.include_sections) ||
        !(turn2Data.include_sections as string[]).includes("camera"),
    );
    assert.ok(Array.isArray(turn2Data.history) && turn2Data.history.length === 2);
    assert.equal(root.querySelectorAll('[data-ai-msg-role="assistant"]').length, 2);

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
    await settle(card);

    const turn3Call = wsCalls.filter((c) => c.service === "analyze_growbox")[2];
    const turn3Data = turn3Call.service_data as Record<string, unknown>;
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
    for (let i = 0; i < 20 && !getHoldNextResolve(); i += 1) {
      await settle(card);
    }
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
    for (let i = 0; i < 3; i += 1) {
      mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-followup-chip="prioritize"]'),
        "followup chip",
      ).click();
      await settle(card);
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
    const { card, root, wsCalls } = await mountMultiTurnAiCheckCard();

    // Run 3 turns so thread save payload includes Answer 3 and turn_count 3
    mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
    await settle(card);
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-followup-chip="first_check"]'),
      "followup chip 1",
    ).click();
    await settle(card);
    mustEl<HTMLButtonElement>(
      root.querySelector('[data-ai-followup-chip="prioritize"]'),
      "followup chip 2",
    ).click();
    await settle(card);
    assert.equal(root.querySelectorAll('[data-ai-msg-role="assistant"]').length, 3);

    // Open Save-to-Journal panel -> camera checkbox disabled by dark-period guard, test mode toggle & cancel
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-open]"), "save open").click();
    await card.updateComplete;
    assert.ok(root.querySelector('[data-ai-save-panel="true"]'));
    const camCb = mustEl<HTMLInputElement>(root.querySelector("[data-ai-save-cam]"), "save cam cb");
    assert.equal(camCb.disabled, true);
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
    const firstAiMsgId = mustEl<HTMLElement>(
      root.querySelector('[data-ai-msg-role="assistant"]'),
      "first ai msg",
    ).getAttribute("data-ai-msg-id")!;
    const firstCopyBtn = mustEl<HTMLButtonElement>(
      root.querySelector(`[data-ai-copy="${firstAiMsgId}"]`),
      "bubble copy",
    );
    assert.ok(firstCopyBtn.getAttribute("aria-label")?.includes("#1"));
    firstCopyBtn.click();
    await card.updateComplete;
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
    await settle(card);
    assert.equal(root.activeElement?.id, "in-ai-save-title");
    let restoredToTrigger = false;
    firstSaveBtn.focus = () => {
      restoredToTrigger = true;
    };
    mustEl<HTMLElement>(
      root.querySelector('[data-ai-save-panel="true"]'),
      "save panel for escape",
    ).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    assert.equal(restoredToTrigger, true);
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
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-confirm]"), "save confirm").click();
    await settle(card);

    const saveCall = wsCalls.find((c) => c.type === "kraut_control/save_ai_check_to_journal");
    assert.ok(saveCall);
    assert.equal(saveCall.text, "Saved 3-turn VPD thread");
    assert.equal(saveCall.attach_camera_snapshot, false);
    assert.ok(String(saveCall.body || "").includes("Answer 3"));
    assert.equal((saveCall.ai_metadata as Record<string, unknown>).turn_count, 3);
    assert.ok(root.querySelector('[data-ai-last-saved="true"]')?.textContent?.includes("Saved"));
    // Click Open journal link
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-open-journal]"), "open journal").click();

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
    await settle(card);
    const fileInput = mustEl<HTMLInputElement>(
      root.getElementById("in-ai-photos"),
      "#in-ai-photos",
    );
    const jpgFile = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], "leaf.jpg", {
      type: "image/jpeg",
    });
    Object.defineProperty(fileInput, "files", { value: [jpgFile], configurable: true });
    fileInput.dispatchEvent(new Event("change"));
    await waitFor(() => root.querySelectorAll(".ai-photo-thumb").length >= 1, card);
    mustEl<HTMLButtonElement>(root.getElementById("btn-run-ai"), "#btn-run-ai").click();
    await waitFor(() => Boolean(root.querySelector("[data-ai-save-open]")), card);
    mustEl<HTMLButtonElement>(root.querySelector("[data-ai-save-open]"), "save open 2").click();
    await card.updateComplete;
    const camCb2 = mustEl<HTMLInputElement>(root.querySelector("[data-ai-save-cam]"), "save cam 2");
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
    await settle(card);
    const saveCall2 = wsCalls
      .filter((c) => c.type === "kraut_control/save_ai_check_to_journal")
      .at(-1);
    assert.ok(saveCall2);
    assert.equal(saveCall2.attach_camera_snapshot, true);
    assert.ok(Array.isArray(saveCall2.uploaded_photos) && saveCall2.uploaded_photos.length === 1);
  });

  test("AI Check empty state shows admin-only Settings/Integration CTA and hides it for non-admins", async () => {
    window.sessionStorage.clear();
    const navPaths: string[] = [];
    const pushSpy = vi.spyOn(window.history, "pushState").mockImplementation((_s, _t, url) => {
      navPaths.push(String(url));
    });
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

      // 1) Admin with settings_view_path -> Open Settings queues auxiliary_safety handoff
      const card = await mountCard(KrautControlFieldGuideCard, {
        config: baseCfg,
        hass: {
          language: "en",
          locale: { language: "en" },
          user: { is_admin: true },
          states: {},
          callWS: async <T>() => ({}) as T,
        },
      });
      await waitForTabReady(card);
      const root = card.shadowRoot!;
      const tentSel = mustEl<HTMLSelectElement>(root.getElementById("sel-tent"), "#sel-tent");
      tentSel.value = "1";
      tentSel.dispatchEvent(new Event("change"));
      await settle(card);

      const settingsBtn = mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-open-settings="true"]'),
        "ai open settings btn",
      );
      assert.equal(settingsBtn.getAttribute("data-ai-setup-target"), "settings");
      settingsBtn.click();
      assert.equal(navPaths.at(-1), "/kraut-control/settings");
      assert.deepEqual(consumeSettingsHandoff(), {
        scopeId: "ai-missing-tent",
        groupKey: "auxiliary_safety",
      });

      // 2) Admin without settings_view_path -> falls back to HA Integration page with consistent icons
      card.setConfig({ ...baseCfg, settings_view_path: null });
      await settle(card);
      const integBtn = mustEl<HTMLButtonElement>(
        root.querySelector('[data-ai-open-settings="true"]'),
        "ai open integration btn",
      );
      assert.equal(integBtn.getAttribute("data-ai-setup-target"), "integration");
      assert.equal(
        integBtn.querySelector("ha-icon:first-child")?.getAttribute("icon"),
        "mdi:cog-outline",
      );
      assert.equal(
        integBtn.querySelector("ha-icon.kc-drill-icon")?.getAttribute("icon"),
        "mdi:open-in-new",
      );
      integBtn.click();
      assert.equal(navPaths.at(-1), "/config/integrations/integration/kraut_control");

      // 3) Non-admin sees no settings/integration CTA
      card.hass = {
        language: "en",
        locale: { language: "en" },
        user: { is_admin: false },
        states: {},
        callWS: async <T>() => ({}) as T,
      };
      await settle(card);
      assert.equal(root.querySelector('[data-ai-open-settings="true"]'), null);
    } finally {
      pushSpy.mockRestore();
      window.sessionStorage.clear();
    }
  });
});
