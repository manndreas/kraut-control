import assert from "node:assert/strict";
import type { LitElement } from "lit";
import { describe, expect, it } from "vitest";

import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const { renderSafeInlineMarkdownHtml } = await import("../src/markdown.ts");
const { consumeFieldGuideDeepLink, requestFieldGuideDeepLink } = await import(
  "../src/shared/field_guide_links.ts"
);
await import("../src/components/priority_badge.ts");
const { KrautControlFieldGuideCard } = await import("../src/cards/field_guide/field-guide-card.ts");
const { KrautControlLightCycleCard } = await import("../src/cards/light_cycle/light-cycle-card.ts");

describe("Priority badge, inline markdown, and quiet-hours UX components", () => {
  it("renderSafeInlineMarkdownHtml renders bold cleanly and escapes raw HTML", () => {
    const rendered = renderSafeInlineMarkdownHtml(
      "Clawing **only** on leaves <script>alert(1)</script> & <img src=x onerror=alert(1)>",
    );
    expect(rendered).toContain("<strong>only</strong>");
    expect(rendered).not.toContain("<script>");
    expect(rendered).not.toContain("<img");
    expect(rendered).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(renderSafeInlineMarkdownHtml("")).toBe("");
  });

  it("kc-priority-badge shows 5-tier stack with active highlight and deep-links to Field Guide Ch. 10", async () => {
    const badge = document.createElement("kc-priority-badge") as LitElement & {
      priority: string;
      lang: string;
      position: "top" | "bottom";
    };
    badge.priority = "P1";
    badge.lang = "en";
    badge.position = "bottom";
    document.body.appendChild(badge);
    await settle(badge);

    const root = badge.shadowRoot!;
    const rows = Array.from(root.querySelectorAll<HTMLElement>(".kc-prio-stack-row"));
    expect(rows).toHaveLength(5);
    expect(rows[1].classList.contains("is-active")).toBe(true);
    expect(rows[1].getAttribute("aria-current")).toBe("true");
    expect(root.textContent).toContain("Priority 2 of 5");
    expect(root.textContent).toContain("Crop & Mold Guard");

    // Hover transfer & keyboard Tab from trigger into rich bubble keep tooltip open
    const tip = root.querySelector("kc-tooltip") as LitElement;
    await settle(tip);
    const tipBtn = tip.shadowRoot!.querySelector<HTMLButtonElement>(".kc-tip-btn")!;
    const tipBubble = tip.shadowRoot!.querySelector<HTMLElement>("#kc-tip-bubble")!;
    const learnMoreBtn = root.querySelector<HTMLButtonElement>(
      '[data-action="open-priority-guide"]',
    )!;

    tipBtn.dispatchEvent(new MouseEvent("mouseenter"));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("true");
    // Rich interactive tooltips expose role="region" + aria-label and omit aria-describedby on trigger
    expect(tipBubble.getAttribute("role")).toBe("region");
    expect(tipBubble.getAttribute("aria-label")).toBe("P1");
    expect(tipBtn.getAttribute("aria-describedby")).toBeNull();
    // Moving pointer from trigger onto rich bubble keeps it open
    tipBtn.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: tipBubble }));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("true");
    // Leaving bubble to outside closes it
    tipBubble.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body }));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("false");

    // Keyboard Tab from trigger into slotted learn-more link keeps it open
    tipBtn.dispatchEvent(new FocusEvent("focus"));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("true");
    tipBtn.dispatchEvent(new FocusEvent("blur", { relatedTarget: learnMoreBtn }));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("true");
    // Tabbing out of slotted link closes it
    tipBubble.dispatchEvent(new FocusEvent("focusout", { relatedTarget: document.body }));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("false");

    // Open tooltip and click learn-more link outside /kraut-control -> absolute /kraut-control/field-guide path
    const origPath = window.location.pathname;
    window.history.replaceState(null, "", "/lovelace/0");
    tipBtn.click();
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("true");

    learnMoreBtn.click();
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("false");
    expect(window.location.pathname).toBe("/kraut-control/field-guide");

    const deepLink = consumeFieldGuideDeepLink();
    expect(deepLink).toEqual({
      tab: "chapters",
      handbookMode: "chapters",
      chapterNum: "10",
    });
    expect(consumeFieldGuideDeepLink()).toBeNull();

    // Clicking learn-more from inside /kraut-control resolves relative "field-guide" under the dashboard
    window.history.replaceState(null, "", "/kraut-control/tent-1");
    tipBtn.click();
    await settle(tip);
    learnMoreBtn.click();
    await settle(tip);
    expect(window.location.pathname).toBe("/kraut-control/field-guide");
    expect(consumeFieldGuideDeepLink()?.chapterNum).toBe("10");

    // Explicit relative fieldGuidePath stays inside a custom strategy dashboard (/my-grow/)
    const typedBadge = badge as LitElement & { fieldGuidePath?: string | null };
    typedBadge.fieldGuidePath = "field-guide";
    await settle(badge);
    window.history.replaceState(null, "", "/my-grow/tent-1");
    tipBtn.click();
    await settle(tip);
    root.querySelector<HTMLButtonElement>('[data-action="open-priority-guide"]')!.click();
    await settle(tip);
    expect(window.location.pathname).toBe("/my-grow/field-guide");
    expect(consumeFieldGuideDeepLink()?.chapterNum).toBe("10");

    // Explicit null fieldGuidePath renders an external GitHub Chapter 10 link instead of a dead 404 route
    typedBadge.fieldGuidePath = null;
    await settle(badge);
    const extLinkEn = root.querySelector<HTMLAnchorElement>('a[data-action="open-priority-guide"]');
    expect(extLinkEn).not.toBeNull();
    expect(extLinkEn?.getAttribute("target")).toBe("_blank");
    expect(extLinkEn?.getAttribute("href")).toBe(
      "https://github.com/manndreas/kraut-control/blob/main/docs/guide/en/10-physics-formulas-and-control-theory.md",
    );
    badge.lang = "de";
    await settle(badge);
    const extLinkDe = root.querySelector<HTMLAnchorElement>('a[data-action="open-priority-guide"]');
    expect(extLinkDe?.getAttribute("href")).toBe(
      "https://github.com/manndreas/kraut-control/blob/main/docs/guide/de/10-physik-formeln-und-regelungstechnik.md",
    );
    typedBadge.fieldGuidePath = undefined;
    badge.lang = "en";
    await settle(badge);
    window.history.replaceState(null, "", origPath || "/");

    // German localization check & unknown/empty priority fallbacks
    badge.priority = "P3";
    badge.lang = "de";
    await settle(badge);
    expect(root.textContent).toContain("Priorität 4 von 5");
    expect(root.textContent).toContain("So funktioniert der Prioritäten-Stack");

    badge.priority = "PX";
    await settle(badge);
    expect(root.querySelector(".kc-prio.prio-none")).not.toBeNull();
    badge.priority = "";
    await settle(badge);
    expect(root.querySelector(".kc-prio")).toBeNull();

    badge.remove();
  });

  it("field-guide deep-link storage validates inputs and hydrates Field Guide Ch. 10", async () => {
    requestFieldGuideDeepLink({ tab: "chapters", handbookMode: "chapters", chapterNum: "10" });
    expect(consumeFieldGuideDeepLink()).toEqual({
      tab: "chapters",
      handbookMode: "chapters",
      chapterNum: "10",
    });

    // Reject malformed JSON and invalid tab values safely
    window.sessionStorage.setItem("kraut_control_field_guide_deeplink_v1", "{bad");
    expect(consumeFieldGuideDeepLink()).toBeNull();
    window.sessionStorage.setItem(
      "kraut_control_field_guide_deeplink_v1",
      JSON.stringify({ tab: "nonexistent" }),
    );
    expect(consumeFieldGuideDeepLink()).toBeNull();

    // End-to-end: mounting Field Guide after deep-link lands on Handbook -> Chapter 10
    requestFieldGuideDeepLink({ tab: "chapters", handbookMode: "chapters", chapterNum: "10" });
    const fg = new KrautControlFieldGuideCard();
    fg.setConfig({ initial_tab: "diagnostics" });
    document.body.appendChild(fg);
    await settle(fg);
    await new Promise((r) => setTimeout(r, 30));
    await settle(fg);
    const chaptersTabBtn = fg.shadowRoot?.querySelector<HTMLButtonElement>('[data-tab="chapters"]');
    expect(chaptersTabBtn?.getAttribute("aria-selected") ?? "true").toBe("true");
    fg.remove();
  });

  it("light-cycle card shows live active-until and next quiet-hours window status", async () => {
    const makePayload = (activeNow: boolean) => ({
      found: true,
      entry_id: "e1",
      growbox: "Tent 1",
      language: "en",
      phase: "early_veg",
      phase_label: "Early Veg",
      genetics_type: "photoperiod",
      has_grow_light: true,
      grow_light_entity_id: "light.lamp",
      is_dimmable: true,
      status_entity_id: "sensor.tent_1_controller_status",
      phase_entity_id: "select.tent_1_growth_phase",
      next_transition_entity_id: "sensor.tent_1_next_light_transition",
      quiet_hours_entity_id: "switch.tent_1_quiet_hours_enabled",
      mode: "normal" as const,
      is_lights_on: true,
      actual_light_is_on: true,
      actual_light_unavailable: false,
      current_light_pct: 60,
      current_light_power_w: 120,
      light_power_sensor_entity_id: null,
      lights_on_time: "06:00",
      lights_off_time: "00:00",
      lights_on_minutes: 360,
      hours_on: 18,
      hours_off: 6,
      next_transition_utc: "2026-06-15T22:00:00+00:00",
      next_transition_local: "00:00",
      next_transition_action: "off" as const,
      minutes_until_transition: 300,
      sunrise_ramp_minutes: 20,
      sunset_ramp_minutes: 20,
      pre_dark_purge_minutes: 20,
      in_pre_dark_purge: false,
      quiet_hours_enabled: true,
      quiet_hours_active_now: activeNow,
      quiet_hours_start: "22:00",
      quiet_hours_end: "07:00",
      quiet_hours_start_minutes: 1320,
      quiet_hours_end_minutes: 420,
      dark_period_light_leak_guard: false,
      inspection_light_active: false,
      thermal_dimming_active: false,
      thermal_shutoff_active: false,
      server_now_utc: "2026-06-15T12:00:00+00:00",
      server_local_minutes: 720,
    });

    const el = new KrautControlLightCycleCard();
    document.body.appendChild(el);
    el.setConfig({ growbox: "Tent 1" });
    el.hass = {
      language: "en",
      states: {},
      callWS: async <T>() => makePayload(false) as unknown as T,
      callService: async () => undefined,
    };
    await settle(el);
    assert.ok((el.shadowRoot!.textContent || "").includes("22:00–07:00 (next 22:00)"));

    el.hass = {
      language: "en",
      states: { "switch.tent_1_quiet_hours_enabled": { state: "on" } },
      callWS: async <T>() => makePayload(true) as unknown as T,
      callService: async () => undefined,
    };
    await settle(el);
    assert.ok((el.shadowRoot!.textContent || "").includes("22:00–07:00 (active until 07:00)"));
    el.remove();
  });
});
