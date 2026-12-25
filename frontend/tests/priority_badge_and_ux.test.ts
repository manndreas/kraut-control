import type { LitElement } from "lit";
import { describe, expect, it } from "vitest";

import { KrautControlFieldGuideCard } from "../src/cards/field_guide/field-guide-card.ts";
import { KrautControlLightCycleCard } from "../src/cards/light_cycle/light-cycle-card.ts";
import "../src/components/priority_badge.ts";
import { renderSafeInlineMarkdownHtml } from "../src/markdown.ts";
import {
  consumeFieldGuideDeepLink,
  requestFieldGuideDeepLink,
} from "../src/shared/field_guide_links.ts";
import { createMockHass, mountCard, settle, waitFor } from "./dom_helper.ts";
import { makeLightCyclePayload } from "./fixtures/payloads.ts";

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
    await mountCard(badge);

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
    expect(tipBubble.getAttribute("aria-label")).toBe("P1 — Crop & Mold Guard");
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
    const fg = await mountCard(KrautControlFieldGuideCard, {
      config: { initial_tab: "diagnostics" },
    });
    await waitFor(
      () => fg.shadowRoot?.querySelector<HTMLButtonElement>('[data-tab="chapters"]') != null,
      fg,
    );
    const chaptersTabBtn = fg.shadowRoot?.querySelector<HTMLButtonElement>('[data-tab="chapters"]');
    expect(chaptersTabBtn).not.toBeNull();
    expect(chaptersTabBtn?.getAttribute("aria-selected")).toBe("true");
  });

  it("light-cycle card shows live active-until and next quiet-hours window status", async () => {
    const el = await mountCard(KrautControlLightCycleCard, {
      config: { growbox: "Tent 1" },
      hass: createMockHass({
        payload: makeLightCyclePayload({
          quiet_hours_enabled: true,
          quiet_hours_active_now: false,
        }),
      }).hass,
    });
    expect(el.shadowRoot!.textContent).toContain("22:00–07:00 (next 22:00)");

    el.hass = createMockHass({
      states: { "switch.tent_1_quiet_hours_enabled": { state: "on" } },
      payload: makeLightCyclePayload({ quiet_hours_enabled: true, quiet_hours_active_now: true }),
    }).hass;
    await settle(el);
    expect(el.shadowRoot!.textContent).toContain("22:00–07:00 (active until 07:00)");
  });
});
