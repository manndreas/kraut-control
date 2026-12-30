import { describe, expect, it } from "vitest";

import { KrautControlPriorityBadge } from "../src/components/priority_badge.ts";
import type { KrautControlTooltip } from "../src/components/tooltip.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import { consumeFieldGuideDeepLink } from "../src/shared/field_guide_links.ts";
import { mountCard, settle } from "./dom_helper.ts";

const TIER_SPECS = [
  { code: "P0", rank: 1, cls: "prio-p0", shortKey: "prio_p0_short", detailKey: "prio_p0" },
  { code: "P1", rank: 2, cls: "prio-p1", shortKey: "prio_p1_short", detailKey: "prio_p1" },
  { code: "P2", rank: 3, cls: "prio-p2", shortKey: "prio_p2_short", detailKey: "prio_p2" },
  { code: "P3", rank: 4, cls: "prio-p3", shortKey: "prio_p3_short", detailKey: "prio_p3" },
  { code: "P4", rank: 5, cls: "prio-p4", shortKey: "prio_p4_short", detailKey: "prio_p4" },
] as const;

async function mountBadge(
  props: Partial<
    Pick<
      KrautControlPriorityBadge,
      "priority" | "lang" | "position" | "detail" | "fieldGuidePath" | "entryId"
    >
  > = {},
): Promise<KrautControlPriorityBadge> {
  const badge = document.createElement("kc-priority-badge") as KrautControlPriorityBadge;
  Object.assign(badge, props);
  await mountCard(badge);
  return badge;
}

describe("kc-priority-badge safety stack, normalization, a11y, and lifecycle", () => {
  it("renders all five P0-P4 tiers in exact safety-stack order for EN and DE", async () => {
    for (const lang of ["en", "de"] as const) {
      const catalog = STATUS_CARD_I18N[lang];
      const dash = lang === "de" ? " – " : " — ";

      for (const spec of TIER_SPECS) {
        const badge = await mountBadge({ priority: spec.code, lang });
        const root = badge.shadowRoot!;
        const pill = root.querySelector<HTMLElement>(".kc-prio")!;
        expect(pill.classList.contains(spec.cls)).toBe(true);
        expect(root.querySelector(".kc-prio-label")?.textContent).toBe(spec.code);

        const tip = root.querySelector<KrautControlTooltip>("kc-tooltip")!;
        await settle(tip);
        expect(tip.getAttribute("label")).toBe(`${spec.code}${dash}${catalog[spec.shortKey]}`);
        expect(tip.getAttribute("position")).toBe("top");

        const header = root.querySelector(".kc-prio-tip-head")?.textContent?.trim();
        expect(header).toBe(catalog.prio_stack_header.replace("{rank}", String(spec.rank)));

        const rows = Array.from(root.querySelectorAll<HTMLElement>(".kc-prio-stack-row"));
        expect(rows).toHaveLength(5);
        rows.forEach((row, idx) => {
          const expected = TIER_SPECS[idx];
          expect(row.classList.contains(expected.cls)).toBe(true);
          expect(row.querySelector(".kc-prio-stack-code")?.textContent).toBe(expected.code);
          expect(row.textContent).toContain(catalog[expected.shortKey]);
          const isActive = expected.code === spec.code;
          expect(row.classList.contains("is-active")).toBe(isActive);
          expect(row.getAttribute("aria-current")).toBe(isActive ? "true" : null);
        });

        const detail = root.querySelector(".kc-prio-tip-detail")?.textContent?.trim();
        expect(detail).toBe(catalog[spec.detailKey]);
        badge.remove();
      }
    }
  });

  it("normalizes enum suffixes, rejects non-strings, blocks Object.prototype keys, and sanitizes detail/lang/position", async () => {
    const badge = await mountBadge({ priority: "  p2_equipment_and_filter_guard  ", lang: "en" });
    const root = badge.shadowRoot!;
    expect(root.querySelector(".kc-prio.prio-p2")).not.toBeNull();
    expect(root.querySelector(".kc-prio-label")?.textContent).toBe("P2");
    expect(root.querySelector("kc-tooltip")).not.toBeNull();

    // Custom detail overrides tier copy; whitespace or non-string detail falls back cleanly
    badge.detail = "  Compressor cycle guard holding dehumidifier  ";
    await settle(badge);
    expect(root.querySelector(".kc-prio-tip-detail")?.textContent?.trim()).toBe(
      "Compressor cycle guard holding dehumidifier",
    );

    badge.detail = "   ";
    await settle(badge);
    expect(root.querySelector(".kc-prio-tip-detail")?.textContent?.trim()).toBe(
      STATUS_CARD_I18N.en.prio_p2,
    );

    (badge as unknown as { detail: unknown }).detail = null;
    await settle(badge);
    expect(root.querySelector(".kc-prio-tip-detail")?.textContent?.trim()).toBe(
      STATUS_CARD_I18N.en.prio_p2,
    );

    // Empty, blank, and non-string lang fall back to English (including external link URL)
    badge.fieldGuidePath = null;
    badge.lang = "";
    await settle(badge);
    expect(root.querySelector(".kc-prio-tip-head")?.textContent).toContain("Priority 3 of 5");
    expect(
      root.querySelector<HTMLAnchorElement>('a[data-action="open-priority-guide"]')?.href,
    ).toBe(
      "https://github.com/manndreas/kraut-control/blob/main/docs/guide/en/15-physics-formulas-and-control-theory.md#deterministic-p0p4-priority-stack--lung-room-arbitration",
    );

    (badge as unknown as { lang: unknown }).lang = 42;
    await settle(badge);
    expect(root.querySelector(".kc-prio-tip-head")?.textContent).toContain("Priority 3 of 5");

    badge.lang = "de-AT";
    await settle(badge);
    expect(root.querySelector(".kc-prio-tip-head")?.textContent).toContain("Priorität 3 von 5");
    expect(
      root.querySelector<HTMLAnchorElement>('a[data-action="open-priority-guide"]')?.href,
    ).toBe(
      "https://github.com/manndreas/kraut-control/blob/main/docs/guide/de/15-physik-formeln-und-regelungstechnik.md#deterministische-p0p4-hierarchie--lung-room-arbitrierung",
    );

    // Invalid position values fall back to "top"
    (badge as unknown as { position: string }).position = "sideways";
    await settle(badge);
    expect(root.querySelector("kc-tooltip")?.getAttribute("position")).toBe("top");
    badge.position = "bottom";
    await settle(badge);
    expect(root.querySelector("kc-tooltip")?.getAttribute("position")).toBe("bottom");

    // Prototype keys and out-of-range priority tokens fall back safely to .prio-none without tooltip
    for (const raw of ["__proto__", "constructor", "toString", "valueOf", "P5", "P20", "P-1"]) {
      badge.priority = raw;
      await settle(badge);
      expect(root.querySelector(".kc-prio.prio-none")).not.toBeNull();
      expect(root.querySelector(".kc-prio-label")?.textContent).toBe(raw.toUpperCase());
      expect(root.querySelector("kc-tooltip")).toBeNull();
    }

    // Blank and non-string priority values render nothing without throwing
    for (const raw of ["", "   ", null, undefined, 123, {}]) {
      (badge as unknown as { priority: unknown }).priority = raw;
      await settle(badge);
      expect(root.querySelector(".kc-prio")).toBeNull();
    }

    badge.remove();
  });

  it("deep-links with entryId, resolves 3-segment dashboard paths safely, and handles external link clicks", async () => {
    const origPath = window.location.pathname;
    const host = document.createElement("div");
    let hostClicks = 0;
    host.addEventListener("click", () => {
      hostClicks += 1;
    });

    const badge = document.createElement("kc-priority-badge") as KrautControlPriorityBadge;
    badge.priority = "P0_LIFE_AND_FLOOD_SAFETY";
    badge.lang = "en";
    badge.entryId = "  entry_tent_alpha  ";
    host.appendChild(badge);
    document.body.appendChild(host);
    await settle(badge);

    try {
      const root = badge.shadowRoot!;
      const tip = root.querySelector<KrautControlTooltip>("kc-tooltip")!;
      await settle(tip);
      const tipBtn = tip.shadowRoot!.querySelector<HTMLButtonElement>(".kc-tip-btn")!;

      // Even on a 3-segment /kraut-control/tent-1/subview path, default route resolves to /kraut-control/field-guide
      window.history.replaceState(null, "", "/kraut-control/tent-1/subview");
      tipBtn.click();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);

      const internalBtn = root.querySelector<HTMLButtonElement>(
        'button[data-action="open-priority-guide"]',
      )!;
      internalBtn.click();
      await settle(tip);
      expect(hostClicks).toBe(0);
      expect(tip.hasAttribute("data-open")).toBe(false);
      expect(window.location.pathname).toBe("/kraut-control/field-guide");
      expect(consumeFieldGuideDeepLink()).toEqual({
        tab: "chapters",
        handbookMode: "chapters",
        chapterNum: "15",
        sectionAnchor: "deterministic-p0p4-priority-stack--lung-room-arbitration",
        entryId: "entry_tent_alpha",
      });

      // Blank entryId and whitespace fieldGuidePath omit entryId and use default route
      badge.entryId = "   ";
      badge.fieldGuidePath = "   ";
      await settle(badge);
      window.history.replaceState(null, "", "/lovelace/0");
      tipBtn.click();
      await settle(tip);
      internalBtn.click();
      await settle(tip);
      expect(window.location.pathname).toBe("/kraut-control/field-guide");
      expect(consumeFieldGuideDeepLink()).toEqual({
        tab: "chapters",
        handbookMode: "chapters",
        chapterNum: "15",
        sectionAnchor: "deterministic-p0p4-priority-stack--lung-room-arbitration",
      });

      // Explicit null fieldGuidePath renders external anchor; clicking stops propagation and closes tooltip
      badge.fieldGuidePath = null;
      await settle(badge);
      const extLink = root.querySelector<HTMLAnchorElement>(
        'a[data-action="open-priority-guide"]',
      )!;
      expect(extLink.getAttribute("rel")).toBe("noopener noreferrer");
      expect(extLink.getAttribute("target")).toBe("_blank");

      tipBtn.click();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);

      // Prevent jsdom/happy-dom navigation warning while still exercising the click listener
      extLink.addEventListener("click", (ev) => ev.preventDefault());
      extLink.click();
      await settle(tip);
      expect(hostClicks).toBe(0);
      expect(tip.hasAttribute("data-open")).toBe(false);
      expect(consumeFieldGuideDeepLink()).toBeNull();
    } finally {
      window.history.replaceState(null, "", origPath || "/");
      host.remove();
    }
  });

  it("handles pinned focusout, keyboard Enter/Space vs IME/modifiers, outside-click, Escape, and disconnect cleanup", async () => {
    const host = document.createElement("div");
    let hostKeydowns = 0;
    host.addEventListener("keydown", () => {
      hostKeydowns += 1;
    });
    const externalBtn = document.createElement("button");
    externalBtn.textContent = "Outside";
    const badge = document.createElement("kc-priority-badge") as KrautControlPriorityBadge;
    badge.priority = "P1";
    badge.lang = "en";
    host.appendChild(badge);
    document.body.append(host, externalBtn);
    await settle(badge);

    try {
      const root = badge.shadowRoot!;
      const tip = root.querySelector<KrautControlTooltip>("kc-tooltip")!;
      await settle(tip);
      const tipBtn = tip.shadowRoot!.querySelector<HTMLButtonElement>(".kc-tip-btn")!;
      const tipWrap = root.querySelector<HTMLElement>(".kc-prio-tip-wrap")!;
      const linkBtn = root.querySelector<HTMLButtonElement>('[data-action="open-priority-guide"]')!;

      // Pin open via click: null relatedTarget (clicking text inside popover) keeps it open
      tipBtn.click();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);
      tipWrap.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);

      // Focus moving within slotted content or back to kc-tooltip / its trigger keeps it open
      tipWrap.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: linkBtn }));
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);

      tipWrap.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: tipBtn }));
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);

      // Focus moving out of a pinned popover to an external control closes it cleanly
      tipWrap.dispatchEvent(
        new FocusEvent("focusout", { bubbles: true, relatedTarget: externalBtn }),
      );
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(false);

      // Shadow-DOM composedPath outside pointerdown dismisses while inside slotted pointerdown preserves open state
      tipBtn.click();
      await settle(tip);
      tipWrap.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);

      externalBtn.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(false);

      // Escape dismisses open tooltip cleanly
      tipBtn.click();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(false);

      // Plain Enter/Space on guide link stop propagation; IME, modifiers, and other keys bubble normally
      tipBtn.click();
      await settle(tip);
      hostKeydowns = 0;
      linkBtn.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }),
      );
      linkBtn.dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: true, composed: true }),
      );
      expect(hostKeydowns).toBe(0);

      for (const init of [
        { key: "Enter", isComposing: true },
        { key: "Enter", altKey: true },
        { key: "Enter", ctrlKey: true },
        { key: "Enter", metaKey: true },
        { key: "Tab" },
      ]) {
        linkBtn.dispatchEvent(
          new KeyboardEvent("keydown", { ...init, bubbles: true, composed: true }),
        );
      }
      expect(hostKeydowns).toBe(5);

      // Disconnecting while open closes tooltip, clears data-open, and removes global listeners
      let removedDocListeners = 0;
      const origRemove = document.removeEventListener.bind(document);
      document.removeEventListener = ((
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | EventListenerOptions,
      ) => {
        if (type === "pointerdown" || type === "keydown") {
          removedDocListeners += 1;
        }
        return origRemove(type, listener, options);
      }) as typeof document.removeEventListener;
      try {
        host.remove();
        expect(tip.hasAttribute("data-open")).toBe(false);
        expect(removedDocListeners).toBe(2);
      } finally {
        document.removeEventListener = origRemove;
      }

      // Re-attaching stays closed
      document.body.appendChild(host);
      await settle(badge);
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(false);

      // Clearing priority while open also tears down tooltip listeners cleanly
      tipBtn.click();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);
      badge.priority = "";
      await settle(badge);
      expect(root.querySelector("kc-tooltip")).toBeNull();
    } finally {
      host.remove();
      externalBtn.remove();
    }
  });

  it("enforces AA contrast tokens, focus-ring token, logical alignment, and narrow-width overflow safety in styles", () => {
    const styles = KrautControlPriorityBadge.styles;
    expect(Array.isArray(styles) && styles.length === 2).toBe(true);
    const cssText = styles.map((s) => s.cssText).join("\n");

    expect(cssText).toContain("outline: var(--kc-focus-ring)");
    expect(cssText).not.toContain("outline: 2px solid var(--primary-color");
    expect(cssText).toContain("color: var(--kc-primary-ink)");
    expect(cssText).toContain("min-width: min(210px, 100%)");
    expect(cssText).toContain("max-width: 100%");
    expect(cssText).toContain("text-align: start");
    expect(cssText).toContain("--kc-prio-p4: color-mix(");
  });
});
