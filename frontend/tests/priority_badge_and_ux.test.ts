import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KrautControlFieldGuideCard } from "../src/cards/field_guide/field-guide-card.ts";
import { KrautControlLightCycleCard } from "../src/cards/light_cycle/light-cycle-card.ts";
import { KrautControlPriorityBadge } from "../src/components/priority_badge.ts";
import type { KrautControlTooltip } from "../src/components/tooltip.ts";
import { LIGHT_CYCLE_I18N } from "../src/generated/i18n/light_cycle.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import { renderSafeInlineMarkdownHtml } from "../src/markdown.ts";
import {
  consumeFieldGuideDeepLink,
  FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
  requestFieldGuideDeepLink,
} from "../src/shared/field_guide_links.ts";
import { createMockHass, mountCard, settle, waitFor } from "./dom_helper.ts";
import { makeLightCyclePayload } from "./fixtures/payloads.ts";

const PRIORITY_TIERS = [
  { code: "P0", rank: 1, cls: "prio-p0", shortKey: "prio_p0_short", detailKey: "prio_p0" },
  { code: "P1", rank: 2, cls: "prio-p1", shortKey: "prio_p1_short", detailKey: "prio_p1" },
  { code: "P2", rank: 3, cls: "prio-p2", shortKey: "prio_p2_short", detailKey: "prio_p2" },
  { code: "P3", rank: 4, cls: "prio-p3", shortKey: "prio_p3_short", detailKey: "prio_p3" },
  { code: "P4", rank: 5, cls: "prio-p4", shortKey: "prio_p4_short", detailKey: "prio_p4" },
] as const;

const EXTERNAL_CH15_URLS = {
  en: "https://github.com/manndreas/kraut-control/blob/main/docs/guide/en/15-physics-formulas-and-control-theory.md",
  de: "https://github.com/manndreas/kraut-control/blob/main/docs/guide/de/15-physik-formeln-und-regelungstechnik.md",
} as const;

function requireShadowRoot(el: Element): ShadowRoot {
  const root = el.shadowRoot;
  if (!root) {
    throw new Error(`Expected shadowRoot on <${el.tagName.toLowerCase()}>`);
  }
  return root;
}

function requireEl<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) {
    throw new Error(`Expected element matching "${selector}"`);
  }
  return el;
}

async function mountPriorityBadge(
  props: Partial<
    Pick<
      KrautControlPriorityBadge,
      "priority" | "lang" | "position" | "detail" | "fieldGuidePath" | "entryId"
    >
  > = {},
): Promise<KrautControlPriorityBadge> {
  const badge = new KrautControlPriorityBadge();
  Object.assign(badge, props);
  await mountCard(badge);
  return badge;
}

describe("renderSafeInlineMarkdownHtml", () => {
  it("renders inline emphasis, code spans, escaped punctuation, and line breaks while escaping raw HTML", () => {
    const rendered = renderSafeInlineMarkdownHtml(
      "Clawing **only** on *upper* `leaf` \\*tips\\* <script>alert(1)</script> & <img src=x onerror=alert(1)>\nCheck VPD",
    );
    expect(rendered).toBe(
      "Clawing <strong>only</strong> on <em>upper</em> <code>leaf</code> *tips* &lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;img src=x onerror=alert(1)&gt;<br>Check VPD",
    );
  });

  it("renders safe https links, neutralizes unsafe link schemes, and returns empty string for blank input", () => {
    const rendered = renderSafeInlineMarkdownHtml(
      "See [Guide](https://example.com/vpd) and [bad](javascript:alert(1)) and [img](data:text/html,hi)",
    );
    expect(rendered).toBe(
      'See <a href="https://example.com/vpd" target="_blank" rel="noopener noreferrer">Guide</a> and bad and img',
    );
    expect(renderSafeInlineMarkdownHtml("")).toBe("");
    expect(renderSafeInlineMarkdownHtml("   \n\t  ")).toBe("");
  });
});

describe("kc-priority-badge", () => {
  let savedPathname = "/";

  beforeEach(() => {
    savedPathname = window.location.pathname || "/";
  });

  afterEach(() => {
    window.history.replaceState(null, "", savedPathname);
  });

  it("renders the 5-tier safety stack with exact active highlight, ARIA, detail copy, and EN/DE parity", async () => {
    const badge = await mountPriorityBadge({
      priority: "p1_crop_mold_guard",
      lang: "en",
      position: "bottom",
    });
    const root = requireShadowRoot(badge);

    for (const { lang, priority, activeIdx, dash } of [
      { lang: "en" as const, priority: "p1_crop_mold_guard", activeIdx: 1, dash: " — " },
      { lang: "de" as const, priority: "P3", activeIdx: 3, dash: " – " },
    ]) {
      badge.lang = lang;
      badge.priority = priority;
      await settle(badge);

      const catalog = STATUS_CARD_I18N[lang];
      const activeSpec = PRIORITY_TIERS[activeIdx];
      const pill = requireEl<HTMLElement>(root, ".kc-prio");
      expect(pill.classList.contains(activeSpec.cls)).toBe(true);
      expect(requireEl(root, ".kc-prio-label").textContent).toBe(activeSpec.code);

      const tip = requireEl<KrautControlTooltip>(root, "kc-tooltip");
      await settle(tip);
      expect(tip.getAttribute("position")).toBe("bottom");
      expect(tip.getAttribute("label")).toBe(
        `${activeSpec.code}${dash}${catalog[activeSpec.shortKey]}`,
      );

      expect(requireEl(root, ".kc-prio-tip-head").textContent?.trim()).toBe(
        catalog.prio_stack_header.replace("{rank}", String(activeSpec.rank)),
      );
      expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
        catalog[activeSpec.detailKey],
      );
      expect(requireEl(root, '[data-action="open-priority-guide"]').textContent?.trim()).toBe(
        catalog.prio_learn_more,
      );

      const rows = Array.from(root.querySelectorAll<HTMLElement>(".kc-prio-stack-row"));
      expect(rows).toHaveLength(5);
      for (const [idx, row] of rows.entries()) {
        const tier = PRIORITY_TIERS[idx];
        const isActive = idx === activeIdx;
        expect(row.classList.contains(tier.cls)).toBe(true);
        expect(row.classList.contains("is-active")).toBe(isActive);
        expect(row.getAttribute("aria-current")).toBe(isActive ? "true" : null);
        expect(requireEl(row, ".kc-prio-stack-code").textContent).toBe(tier.code);
        expect(row.textContent).toContain(catalog[tier.shortKey]);
      }
    }

    // Custom detail overrides tier default copy, and whitespace reverts to the tier default.
    badge.detail = "  Leaf VPD optimization active  ";
    await settle(badge);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      "Leaf VPD optimization active",
    );
    badge.detail = "   ";
    await settle(badge);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      STATUS_CARD_I18N.de.prio_p3,
    );
  });

  it("maintains rich tooltip ARIA and keeps the popover open across pointer hover and keyboard focus transfers", async () => {
    const badge = await mountPriorityBadge({
      priority: "P1",
      lang: "en",
      position: "bottom",
    });
    const root = requireShadowRoot(badge);
    const tip = requireEl<KrautControlTooltip>(root, "kc-tooltip");
    await settle(tip);
    const tipRoot = requireShadowRoot(tip);
    const tipBtn = requireEl<HTMLButtonElement>(tipRoot, ".kc-tip-btn");
    const tipBubble = requireEl<HTMLElement>(tipRoot, "#kc-tip-bubble");
    const learnMoreBtn = requireEl<HTMLButtonElement>(root, '[data-action="open-priority-guide"]');

    expect(tipBtn.getAttribute("aria-expanded")).toBe("false");
    expect(tipBtn.getAttribute("aria-controls")).toBe("kc-tip-bubble");
    expect(tipBtn.getAttribute("aria-describedby")).toBeNull();
    expect(tipBubble.getAttribute("popover")).toBe("manual");
    expect(tipBubble.getAttribute("aria-hidden")).toBeNull();
    expect(tip.hasAttribute("data-open")).toBe(false);

    // Hover open -> rich ARIA attributes are exposed, aria-describedby remains absent
    tipBtn.dispatchEvent(new MouseEvent("mouseenter"));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("true");
    expect(tipBtn.getAttribute("aria-controls")).toBe("kc-tip-bubble");
    expect(tipBtn.getAttribute("aria-describedby")).toBeNull();
    expect(tipBubble.getAttribute("role")).toBe("region");
    expect(tipBubble.getAttribute("aria-label")).toBe("P1 — Crop & Mold Guard");
    expect(tip.hasAttribute("data-open")).toBe(true);

    // Moving pointer from trigger onto rich bubble keeps it open; leaving to outside closes it
    tipBtn.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: tipBubble }));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("true");

    tipBubble.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body }));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("false");
    expect(tipBtn.getAttribute("aria-controls")).toBe("kc-tip-bubble");

    // Keyboard focus transfer from trigger into slotted learn-more button keeps tooltip open
    tipBtn.dispatchEvent(new FocusEvent("focus"));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("true");

    tipBtn.dispatchEvent(new FocusEvent("blur", { relatedTarget: learnMoreBtn }));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("true");

    // Focus leaving the slotted content to an external node closes it
    const tipWrap = requireEl<HTMLElement>(root, ".kc-prio-tip-wrap");
    tipWrap.dispatchEvent(new FocusEvent("focusout", { relatedTarget: document.body }));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("false");

    // Escape closes a click-pinned tooltip
    tipBtn.click();
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("true");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("false");
  });

  it("deep-links to Field Guide Ch. 15 across external, default KrautControl, and custom dashboard paths", async () => {
    const badge = await mountPriorityBadge({
      priority: "P1",
      lang: "en",
      entryId: "entry-tent-1",
    });
    const root = requireShadowRoot(badge);
    const tip = requireEl<KrautControlTooltip>(root, "kc-tooltip");
    await settle(tip);
    const tipBtn = requireEl<HTMLButtonElement>(requireShadowRoot(tip), ".kc-tip-btn");

    const locationEvents: Event[] = [];
    const onLocationChanged = (ev: Event): void => {
      locationEvents.push(ev);
    };
    window.addEventListener("location-changed", onLocationChanged);

    try {
      // Outside /kraut-control -> absolute /kraut-control/field-guide path
      window.history.replaceState(null, "", "/lovelace/0");
      tipBtn.click();
      await settle(tip);
      expect(tipBtn.getAttribute("aria-expanded")).toBe("true");

      requireEl<HTMLButtonElement>(root, '[data-action="open-priority-guide"]').click();
      await settle(tip);
      expect(tipBtn.getAttribute("aria-expanded")).toBe("false");
      expect(window.location.pathname).toBe("/kraut-control/field-guide");
      expect(locationEvents).toHaveLength(1);
      expect(consumeFieldGuideDeepLink()).toEqual({
        tab: "chapters",
        handbookMode: "chapters",
        chapterNum: "15",
        sectionAnchor: "deterministic-p0p4-priority-stack--lung-room-arbitration",
        entryId: "entry-tent-1",
      });
      expect(consumeFieldGuideDeepLink()).toBeNull();

      // Inside /kraut-control -> resolves under /kraut-control/field-guide
      window.history.replaceState(null, "", "/kraut-control/tent-1");
      tipBtn.click();
      await settle(tip);
      requireEl<HTMLButtonElement>(root, '[data-action="open-priority-guide"]').click();
      await settle(tip);
      expect(window.location.pathname).toBe("/kraut-control/field-guide");
      expect(consumeFieldGuideDeepLink()?.chapterNum).toBe("15");

      // Explicit relative fieldGuidePath stays inside a custom strategy dashboard (/my-grow/)
      badge.fieldGuidePath = "field-guide";
      await settle(badge);
      window.history.replaceState(null, "", "/my-grow/tent-1");
      tipBtn.click();
      await settle(tip);
      requireEl<HTMLButtonElement>(root, '[data-action="open-priority-guide"]').click();
      await settle(tip);
      expect(window.location.pathname).toBe("/my-grow/field-guide");
      expect(locationEvents).toHaveLength(3);
      expect(consumeFieldGuideDeepLink()?.chapterNum).toBe("15");
    } finally {
      window.removeEventListener("location-changed", onLocationChanged);
    }
  });

  it("renders external GitHub Ch. 15 links in EN and DE when fieldGuidePath is null", async () => {
    const badge = await mountPriorityBadge({
      priority: "P2",
      lang: "en",
      fieldGuidePath: null,
    });
    const root = requireShadowRoot(badge);
    const tip = requireEl<KrautControlTooltip>(root, "kc-tooltip");
    await settle(tip);
    const tipBtn = requireEl<HTMLButtonElement>(requireShadowRoot(tip), ".kc-tip-btn");

    for (const lang of ["en", "de"] as const) {
      badge.lang = lang;
      await settle(badge);
      const link = requireEl<HTMLAnchorElement>(root, 'a[data-action="open-priority-guide"]');
      const expectedAnchor =
        lang === "de"
          ? "#deterministische-p0p4-hierarchie--lung-room-arbitrierung"
          : "#deterministic-p0p4-priority-stack--lung-room-arbitration";
      expect(link.getAttribute("href")).toBe(`${EXTERNAL_CH15_URLS[lang]}${expectedAnchor}`);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(link.textContent?.trim()).toBe(STATUS_CARD_I18N[lang].prio_learn_more);
    }

    // Clicking the external link closes the tooltip without queueing a SPA deep-link
    tipBtn.click();
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("true");
    const extLink = requireEl<HTMLAnchorElement>(root, 'a[data-action="open-priority-guide"]');
    extLink.addEventListener("click", (ev) => ev.preventDefault(), { once: true });
    extLink.click();
    await settle(tip);
    expect(tipBtn.getAttribute("aria-expanded")).toBe("false");
    expect(consumeFieldGuideDeepLink()).toBeNull();
  });

  it("renders a tooltip-less prio-none pill for unknown priorities and nothing when priority is blank", async () => {
    const badge = await mountPriorityBadge({ priority: "PX", lang: "en" });
    const root = requireShadowRoot(badge);

    expect(root.querySelector(".kc-prio.prio-none")).not.toBeNull();
    expect(requireEl(root, ".kc-prio-label").textContent).toBe("PX");
    expect(root.querySelector("kc-tooltip")).toBeNull();

    badge.priority = "";
    await settle(badge);
    expect(root.querySelector(".kc-prio")).toBeNull();
    expect(root.querySelector("kc-tooltip")).toBeNull();

    badge.priority = "   ";
    await settle(badge);
    expect(root.querySelector(".kc-prio")).toBeNull();
  });

  it("supports interactive P0-P4 tier preview via hover, focus, click, and vertical keyboard navigation", async () => {
    const badge = await mountPriorityBadge({
      priority: "P3",
      lang: "en",
      detail: "Custom P3 runtime note",
    });
    const root = requireShadowRoot(badge);
    const tip = requireEl<KrautControlTooltip>(root, "kc-tooltip");
    await settle(tip);

    const rows = Array.from(root.querySelectorAll<HTMLButtonElement>("button.kc-prio-stack-row"));
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.dataset.tier)).toEqual(["P0", "P1", "P2", "P3", "P4"]);
    expect(rows[3].classList.contains("is-active")).toBe(true);
    expect(rows[3].getAttribute("aria-pressed")).toBe("true");
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      "Custom P3 runtime note",
    );

    // Hovering P0 previews P0 copy in the aria-live detail panel without changing active tier
    rows[0].dispatchEvent(new MouseEvent("mouseenter"));
    await settle(badge);
    expect(rows[0].classList.contains("is-preview")).toBe(true);
    expect(rows[0].getAttribute("aria-pressed")).toBe("true");
    expect(rows[3].classList.contains("is-active")).toBe(true);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      STATUS_CARD_I18N.en.prio_p0,
    );

    // Leaving stack resets preview back to active tier when no stack row holds focus
    const stack = requireEl<HTMLElement>(root, ".kc-prio-stack");
    stack.dispatchEvent(new MouseEvent("mouseleave"));
    await settle(badge);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      "Custom P3 runtime note",
    );

    // Click and keyboard navigation (ArrowDown, ArrowUp, Home, End, Enter, Space) preview tiers
    rows[1].click();
    await settle(badge);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      STATUS_CARD_I18N.en.prio_p1,
    );

    rows[1].focus();
    // Leaving with pointer while a stack row has focus keeps keyboard preview active
    stack.dispatchEvent(new MouseEvent("mouseleave"));
    await settle(badge);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      STATUS_CARD_I18N.en.prio_p1,
    );

    rows[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await settle(badge);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      STATUS_CARD_I18N.en.prio_p2,
    );

    rows[2].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await settle(badge);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      STATUS_CARD_I18N.en.prio_p4,
    );

    rows[4].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    await settle(badge);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      STATUS_CARD_I18N.en.prio_p0,
    );

    // Modified keys or unrelated keys are ignored; Enter/Space selects current tier
    rows[0].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", ctrlKey: true, bubbles: true }),
    );
    rows[0].dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
    rows[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle(badge);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      STATUS_CARD_I18N.en.prio_p0,
    );

    // Focus moving from a stack row to the internal guide link resets preview while keeping tooltip open
    rows[0].focus();
    const tipWrap = requireEl<HTMLElement>(root, ".kc-prio-tip-wrap");
    const guideBtn = requireEl<HTMLButtonElement>(root, '[data-action="open-priority-guide"]');
    tipWrap.dispatchEvent(new FocusEvent("focusout", { relatedTarget: guideBtn }));
    await settle(badge);
    expect(rows[0].classList.contains("is-preview")).toBe(false);

    // German internal deep-link records the German Chapter 15 section anchor
    badge.lang = "de";
    await settle(badge);
    guideBtn.click();
    await settle(badge);
    expect(consumeFieldGuideDeepLink()?.sectionAnchor).toBe(
      "deterministische-p0p4-hierarchie--lung-room-arbitrierung",
    );

    // Changing host priority resets preview tier cleanly back to active tier
    badge.lang = "en";
    rows[0].dispatchEvent(new MouseEvent("mouseenter"));
    await settle(badge);
    badge.priority = "P2";
    await settle(badge);
    expect(rows[0].classList.contains("is-preview")).toBe(false);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      "Custom P3 runtime note",
    );
    badge.detail = "";
    await settle(badge);
    expect(requireEl(root, ".kc-prio-tip-detail").textContent?.trim()).toBe(
      STATUS_CARD_I18N.en.prio_p2,
    );
  });
});

describe("Field Guide deep-link handoff", () => {
  it("validates payloads, enforces the 30 s TTL, and clears malformed storage entries", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_750_000_000_000);

    requestFieldGuideDeepLink({
      tab: "chapters",
      handbookMode: "chapters",
      chapterNum: "15",
    });
    expect(consumeFieldGuideDeepLink()).toEqual({
      tab: "chapters",
      handbookMode: "chapters",
      chapterNum: "15",
    });
    expect(consumeFieldGuideDeepLink()).toBeNull();

    // Non-two-digit chapter numbers are stripped instead of interpolated into DOM selectors
    requestFieldGuideDeepLink({ tab: "chapters", chapterNum: '15"][data-x="1' });
    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "chapters" });

    // Valid at exact 30 s boundary, expired 1 ms past 30 s
    requestFieldGuideDeepLink({ tab: "chapters", chapterNum: "15" });
    vi.advanceTimersByTime(30_000);
    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "chapters", chapterNum: "15" });

    requestFieldGuideDeepLink({ tab: "chapters", chapterNum: "15" });
    vi.advanceTimersByTime(30_001);
    expect(consumeFieldGuideDeepLink()).toBeNull();
    expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();

    // Malformed JSON and invalid tabs are rejected and removed from sessionStorage
    window.sessionStorage.setItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY, "{bad");
    expect(consumeFieldGuideDeepLink()).toBeNull();
    expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();

    window.sessionStorage.setItem(
      FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
      JSON.stringify({ tab: "nonexistent", _ts: Date.now() }),
    );
    expect(consumeFieldGuideDeepLink()).toBeNull();
    expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();
  });

  it("overrides initial_tab and hydrates Field Guide Handbook on Chapter 15", async () => {
    requestFieldGuideDeepLink({
      tab: "chapters",
      handbookMode: "chapters",
      chapterNum: "15",
    });

    const fg = await mountCard(KrautControlFieldGuideCard, {
      config: { initial_tab: "diagnostics" },
    });
    const root = requireShadowRoot(fg);

    await waitFor(() => root.querySelector<HTMLElement>('[data-chapter-num="15"]') !== null, fg);

    const chaptersTabBtn = requireEl<HTMLButtonElement>(root, '[data-tab="chapters"]');
    expect(chaptersTabBtn.getAttribute("aria-selected")).toBe("true");
    expect(
      requireEl<HTMLButtonElement>(root, '[data-tab="diagnostics"]').getAttribute("aria-selected"),
    ).toBe("false");

    const ch15 = requireEl<HTMLElement>(root, '[data-chapter-num="15"]');
    expect(ch15.textContent).toContain("15");
    expect(consumeFieldGuideDeepLink()).toBeNull();
  });
});

describe("Light Cycle card quiet-hours UX", () => {
  it("renders exact next and active-until quiet-hours windows in EN and DE with tooltip copy, and hides when disabled", async () => {
    for (const lang of ["en", "de"] as const) {
      const labels = LIGHT_CYCLE_I18N[lang];
      const expectedNext = `${labels.quiet_hours_label}: 22:00–07:00 (${labels.quiet_hours_next_at.replace("{time}", "22:00")})`;
      const expectedActive = `${labels.quiet_hours_label}: 22:00–07:00 (${labels.quiet_hours_active_until.replace("{time}", "07:00")})`;

      const el = await mountCard(KrautControlLightCycleCard, {
        config: { growbox: "Tent 1" },
        hass: createMockHass({
          language: lang,
          payload: makeLightCyclePayload({
            language: lang,
            quiet_hours_enabled: true,
            quiet_hours_active_now: false,
          }),
        }).hass,
      });
      const root = requireShadowRoot(el);

      const quietBtn = requireEl<HTMLButtonElement>(root, ".lc-legend-btn");
      expect(quietBtn.textContent?.replace(/\s+/g, " ").trim()).toBe(expectedNext);
      const quietTip = requireEl<KrautControlTooltip>(
        requireEl(root, ".lc-legend-item:has(.lc-dot.is-quiet)"),
        "kc-tooltip",
      );
      expect(quietTip.getAttribute("label")).toBe(labels.quiet_hours_label);
      expect(quietTip.getAttribute("text")).toBe(labels.quiet_hours_tooltip);

      el.hass = createMockHass({
        language: lang,
        states: { "switch.tent_1_quiet_hours_enabled": { state: "on" } },
        payload: makeLightCyclePayload({
          language: lang,
          quiet_hours_enabled: true,
          quiet_hours_active_now: true,
        }),
      }).hass;
      await settle(el);
      expect(
        requireEl<HTMLButtonElement>(root, ".lc-legend-btn")
          .textContent?.replace(/\s+/g, " ")
          .trim(),
      ).toBe(expectedActive);

      // Disabling quiet hours removes the quiet-hours legend indicator entirely
      el.hass = createMockHass({
        language: lang,
        states: { "switch.tent_1_quiet_hours_enabled": { state: "off" } },
        payload: makeLightCyclePayload({
          language: lang,
          quiet_hours_enabled: false,
          quiet_hours_active_now: false,
        }),
      }).hass;
      await settle(el);
      expect(root.querySelector(".lc-dot.is-quiet")).toBeNull();
      el.remove();
    }
  });

  it("dispatches hass-more-info for quiet_hours_entity_id and falls back to static text when omitted", async () => {
    const mock = createMockHass({
      subscribe: true,
      payload: makeLightCyclePayload({
        quiet_hours_enabled: true,
        quiet_hours_active_now: false,
        quiet_hours_entity_id: "switch.tent_1_quiet_hours_enabled",
      }),
    });
    const el = await mountCard(KrautControlLightCycleCard, {
      config: { growbox: "Tent 1" },
      hass: mock.hass,
    });
    const root = requireShadowRoot(el);

    const moreInfoDetails: unknown[] = [];
    el.addEventListener("hass-more-info", (ev) => {
      moreInfoDetails.push((ev as CustomEvent).detail);
    });

    const btn = requireEl<HTMLButtonElement>(root, ".lc-legend-btn");
    expect(btn.getAttribute("title")).toBe(LIGHT_CYCLE_I18N.en.open_details);
    btn.click();
    expect(moreInfoDetails).toEqual([{ entityId: "switch.tent_1_quiet_hours_enabled" }]);

    // Without quiet_hours_entity_id, the quiet-hours item renders as non-interactive text
    mock.pushEvent(
      makeLightCyclePayload({
        quiet_hours_enabled: true,
        quiet_hours_active_now: true,
        quiet_hours_entity_id: null,
      }),
    );
    await settle(el);

    expect(root.querySelector(".lc-legend-btn")).toBeNull();
    const quietItem = requireEl<HTMLElement>(root, ".lc-legend-item:has(.lc-dot.is-quiet)");
    expect(requireEl(quietItem, ".lc-dot.is-quiet + span").textContent?.trim()).toBe(
      "Quiet hours: 22:00–07:00 (active until 07:00)",
    );
  });
});
