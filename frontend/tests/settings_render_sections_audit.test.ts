/**
 * Unit, security, WAI-ARIA, prototype-safety, finite-count, RTL, and DOM-ID
 * tests for `frontend/src/cards/settings/render_sections.ts`.
 */

import { html, nothing, render, type TemplateResult } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SettingsRowRenderContext } from "../src/cards/settings/render_controls.ts";
import {
  type RenderGroupOptions,
  renderSettingsGroup,
  renderUnconfiguredGroups,
} from "../src/cards/settings/render_sections.ts";
import { tCard } from "../src/cards/shared.ts";
import {
  SETTINGS_CARD_I18N,
  type SettingsCardI18nKey,
} from "../src/generated/i18n/settings_card.ts";
import type {
  SettingsControlDomain,
  SettingsGroupPayload,
  SettingsInactiveGroup,
  SettingsRowItem,
} from "../src/types.ts";
import { makeSettingsGroup, makeSettingsRow } from "./fixtures/payloads.ts";

const mountedHosts: HTMLElement[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  while (mountedHosts.length > 0) {
    mountedHosts.pop()?.remove();
  }
});

function makeTranslator(lang: "en" | "de" = "en") {
  return (key: SettingsCardI18nKey, params?: Readonly<Record<string, string | number>>): string =>
    tCard(SETTINGS_CARD_I18N, lang, key, params);
}

function makeRowCtx(overrides: Partial<SettingsRowRenderContext> = {}): SettingsRowRenderContext {
  const lang = (overrides.lang as "en" | "de" | undefined) ?? "en";
  return {
    hass: null,
    lang,
    busyIds: new Set<string>(),
    pendingConfirm: null,
    showExpert: false,
    highlightedRowKey: null,
    lightsOnShift: null,
    getLightsOnShift: undefined,
    t: makeTranslator(lang),
    onOpenMoreInfo: vi.fn(),
    onCallEntityControl: vi.fn(),
    onCommitNumber: vi.fn(),
    onResetEntityRow: vi.fn(),
    onRequestOptionChange: vi.fn(),
    onApplyConfirmed: vi.fn(),
    onCancelConfirm: vi.fn(),
    onDeepLinkClick: vi.fn(),
    ...overrides,
  };
}

function mountInShadow(
  tpl: TemplateResult | typeof nothing,
  opts: { dir?: "ltr" | "rtl" } = {},
): ShadowRoot {
  const host = document.createElement("div");
  if (opts.dir) {
    host.setAttribute("dir", opts.dir);
  }
  const shadow = host.attachShadow({ mode: "open" });
  document.body.appendChild(host);
  mountedHosts.push(host);
  render(tpl, shadow);
  return shadow;
}

function assertCleanDomAndAria(shadow: ShadowRoot): void {
  const seenIds = new Set<string>();
  for (const el of shadow.querySelectorAll("[id]")) {
    const id = el.id;
    expect(id.length).toBeGreaterThan(0);
    expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(seenIds.has(id), `Duplicate DOM id "${id}"`).toBe(false);
    seenIds.add(id);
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
  for (const btn of shadow.querySelectorAll("button")) {
    expect(btn.getAttribute("type")).toBe("button");
  }
  for (const icon of shadow.querySelectorAll("ha-icon")) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }
  for (const heading of shadow.querySelectorAll('[role="heading"]')) {
    expect(heading.textContent?.trim().length).toBeGreaterThan(0);
    expect(heading.getAttribute("aria-level")).toMatch(/^[1-6]$/);
  }
}

function makeEditableNumberRow(overrides: Partial<SettingsRowItem> = {}): SettingsRowItem {
  return makeSettingsRow({
    id: "e1:max_exhaust_speed",
    key: "max_exhaust_speed",
    group: "exhaust",
    label: "Max exhaust speed",
    value_display: "80%",
    entry_id: "e1",
    entity_control: {
      entity_id: "number.e1_max_exhaust",
      domain: "number",
      min: 20,
      max: 100,
      step: 5,
      unit: "%",
      disabled_in_registry: false,
    },
    ...overrides,
  });
}

function makeOptionBoolRow(overrides: Partial<SettingsRowItem> = {}): SettingsRowItem {
  return makeSettingsRow({
    id: "e1:opt_bool",
    key: "opt_bool",
    group: "exhaust",
    label: "Option toggle",
    value_display: "Off",
    entry_id: "e1",
    option_control: {
      value_type: "bool",
      raw_value: false,
      default_value: false,
      mid_run_risky: false,
      scope: "growbox",
    },
    ...overrides,
  });
}

function makeHardwareRow(overrides: Partial<SettingsRowItem> = {}): SettingsRowItem {
  return makeSettingsRow({
    id: "e1:exhaust_fan",
    key: "exhaust_fan",
    group: "exhaust",
    label: "Exhaust fan entity",
    value_display: "fan.tent_exhaust",
    entity_control: null,
    option_control: null,
    ...overrides,
  });
}

const UNSAFE_DEEP_LINKS: readonly unknown[] = [
  "",
  "   ",
  null,
  undefined,
  42,
  "javascript:alert(1)",
  "JAVASCRIPT:void(0)",
  "  javascript:alert(1)  ",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:msgbox(1)",
  "http://evil.example/config",
  "https://evil.example/config",
  "mailto:user@example.com",
  "blob:https://example.com/123",
  "file:///etc/passwd",
  "//evil.example/config",
  "///evil.example/config",
  "/\\evil.example/config",
  "\\evil.example/config",
  "/config/with\\backslash",
  "/config/with space",
  "/config/with\ttab",
  "/config/with\nnewline",
  "/config/with\rreturn",
  "/config/with\u0000nul",
  "/config/with\u001fctrl",
  "/config/with\u007fdel",
  "/config/with\u0080c1",
  "/config/with\u009fc1",
  "/config/with\u00a0nbsp",
];

describe("fail-closed deep-link sanitization across all rendered links", () => {
  it("omits group header, hardware block, and unconfigured links for unsafe hrefs", () => {
    for (const unsafeHref of UNSAFE_DEEP_LINKS) {
      const ctx = makeRowCtx();
      const readOnlyGroup = makeSettingsGroup({
        key: "sensors_placement",
        title: "Sensors",
        deep_link: unsafeHref as string,
      });
      const readOnlyShadow = mountInShadow(
        renderSettingsGroup(readOnlyGroup, [makeHardwareRow({ deep_link: "" })], ctx),
      );
      expect(
        readOnlyShadow.querySelector(".sh-group-head .sh-link-btn"),
        `header link should be omitted for ${String(unsafeHref)}`,
      ).toBeNull();
      expect(readOnlyShadow.querySelector(".sh-group-head-right")).toBeNull();

      const mixedGroup = makeSettingsGroup({
        key: "exhaust",
        title: "Exhaust",
        deep_link: unsafeHref as string,
      });
      const mixedShadow = mountInShadow(
        renderSettingsGroup(
          mixedGroup,
          [makeEditableNumberRow(), makeHardwareRow({ deep_link: "" })],
          ctx,
        ),
      );
      expect(mixedShadow.querySelector("[data-hardware-section]")).not.toBeNull();
      expect(
        mixedShadow.querySelector("[data-hardware-section] .sh-link-btn"),
        `hardware link should be omitted for ${String(unsafeHref)}`,
      ).toBeNull();

      const unconfGroup = makeSettingsGroup({
        key: "curing",
        title: "Curing Containers",
        configured: false,
        deep_link: unsafeHref as string,
      });
      const unconfShadow = mountInShadow(
        renderUnconfiguredGroups([unconfGroup], ctx.t, ctx.onDeepLinkClick),
      );
      expect(unconfShadow.querySelector('[data-unconfigured-group="curing"]')).not.toBeNull();
      expect(
        unconfShadow.querySelector(".sh-unconfigured-item .sh-link-btn"),
        `unconfigured link should be omitted for ${String(unsafeHref)}`,
      ).toBeNull();
    }
  });

  it("trims valid relative paths, sets href, disambiguates aria-label (WCAG 2.5.3), and clicks with trimmed path", () => {
    const validPaths = [
      "  /config/integrations/integration/kraut_control?entry_id=e1#section  ",
      "config/integrations/integration/kraut_control",
    ];
    for (const rawPath of validPaths) {
      const trimmed = rawPath.trim();
      const ctx = makeRowCtx();

      // 1. Pure read-only group header link
      const roGroup = makeSettingsGroup({
        key: "sensors_placement",
        title: "Sensors & Placement",
        deep_link: rawPath,
      });
      const roShadow = mountInShadow(
        renderSettingsGroup(roGroup, [makeHardwareRow()], ctx, { breadcrumb: "Tent Alpha" }),
      );
      const roLink = roShadow.querySelector<HTMLAnchorElement>(".sh-group-head .sh-link-btn")!;
      expect(roLink).not.toBeNull();
      expect(roLink.getAttribute("href")).toBe(trimmed);
      expect(roLink.textContent?.trim()).toBe("Edit in integration");
      expect(roLink.getAttribute("aria-label")).toBe(
        "Edit in integration: Tent Alpha — Sensors & Placement",
      );
      roLink.click();
      expect(ctx.onDeepLinkClick).toHaveBeenLastCalledWith(expect.any(MouseEvent), trimmed);

      // 2. Mixed group hardware block link
      const mixedGroup = makeSettingsGroup({
        key: "exhaust",
        title: "Exhaust",
        deep_link: rawPath,
      });
      const mixedShadow = mountInShadow(
        renderSettingsGroup(mixedGroup, [makeEditableNumberRow(), makeHardwareRow()], ctx),
      );
      const hwLink = mixedShadow.querySelector<HTMLAnchorElement>(
        "[data-hardware-section] .sh-link-btn",
      )!;
      expect(hwLink.getAttribute("href")).toBe(trimmed);
      expect(hwLink.textContent?.trim()).toBe("Edit in integration");
      expect(hwLink.getAttribute("aria-label")).toBe("Edit in integration: Exhaust");
      hwLink.click();
      expect(ctx.onDeepLinkClick).toHaveBeenLastCalledWith(expect.any(MouseEvent), trimmed);

      // 3. Unconfigured module link
      const unconfGroup = makeSettingsGroup({
        key: "curing",
        title: "Curing Containers",
        configured: false,
        deep_link: rawPath,
      });
      const unconfShadow = mountInShadow(
        renderUnconfiguredGroups([unconfGroup], ctx.t, ctx.onDeepLinkClick),
      );
      const addLink = unconfShadow.querySelector<HTMLAnchorElement>(
        ".sh-unconfigured-item .sh-link-btn",
      )!;
      expect(addLink.getAttribute("href")).toBe(trimmed);
      expect(addLink.textContent?.trim()).toBe("Add in integration");
      expect(addLink.getAttribute("aria-label")).toBe("Add in integration: Curing Containers");
      addLink.click();
      expect(ctx.onDeepLinkClick).toHaveBeenLastCalledWith(expect.any(MouseEvent), trimmed);
    }
  });

  it("omits aria-label when link context is blank and falls back to hardware section title in hardware blocks", () => {
    const ctx = makeRowCtx();
    const blankGroup = makeSettingsGroup({
      key: "   ",
      title: "   ",
      deep_link: "/config/integrations/integration/kraut_control",
    });

    const roShadow = mountInShadow(renderSettingsGroup(blankGroup, [makeHardwareRow()], ctx));
    const roLink = roShadow.querySelector<HTMLAnchorElement>(".sh-group-head .sh-link-btn")!;
    expect(roLink.hasAttribute("aria-label")).toBe(false);

    const mixedShadow = mountInShadow(
      renderSettingsGroup(blankGroup, [makeEditableNumberRow(), makeHardwareRow()], ctx),
    );
    const hwLink = mixedShadow.querySelector<HTMLAnchorElement>(
      "[data-hardware-section] .sh-link-btn",
    )!;
    expect(hwLink.getAttribute("aria-label")).toBe("Edit in integration: Hardware & integration");
  });
});

describe("inactive buckets — known groups, prototype safety, and unknown runtime IDs", () => {
  it("renders all three known inactive bucket types in EN and DE with open state and more-info alignment", () => {
    const ctxDe = makeRowCtx({ lang: "de" });
    const group = makeSettingsGroup({ key: "climate_vpd", title: "Klima & VPD" });
    const rows: SettingsRowItem[] = [
      makeEditableNumberRow({
        id: "e1:man_temp",
        key: "manual_target_temp",
        inactive_group: "manual_targets",
        effective_hint: "Passive info hint",
        effective_tone: "info",
      }),
      makeOptionBoolRow({
        id: "e1:man_opt",
        key: "manual_opt",
        inactive_group: "manual_targets",
      }),
      makeOptionBoolRow({
        id: "e1:phase_off",
        key: "day_temp_offset",
        inactive_group: "phase_offsets",
      }),
      makeOptionBoolRow({
        id: "e1:leaf_off",
        key: "day_leaf_temp_offset",
        inactive_group: "leaf_temp_offsets",
      }),
    ];

    const closedShadow = mountInShadow(
      renderSettingsGroup(group, rows, ctxDe, { forceOpenInactive: false }),
    );
    const manualDetails = closedShadow.querySelector<HTMLDetailsElement>(
      '[data-inactive-group="manual_targets"]',
    )!;
    const phaseDetails = closedShadow.querySelector<HTMLDetailsElement>(
      '[data-inactive-group="phase_offsets"]',
    )!;
    const leafDetails = closedShadow.querySelector<HTMLDetailsElement>(
      '[data-inactive-group="leaf_temp_offsets"]',
    )!;

    expect(manualDetails.open).toBe(false);
    expect(phaseDetails.open).toBe(false);
    expect(leafDetails.open).toBe(false);
    expect(manualDetails.querySelector(".sh-inactive-title")?.textContent).toBe(
      "Manuelle Zielwerte (2)",
    );
    expect(manualDetails.querySelector(".sh-inactive-reason")?.textContent).toContain("Manuell");
    expect(phaseDetails.querySelector(".sh-inactive-title")?.textContent).toBe(
      "Phasen-Offsets (1)",
    );
    expect(leafDetails.querySelector(".sh-inactive-title")?.textContent).toBe(
      "Blatttemperatur-Offsets (1)",
    );
    // Passive info hint is suppressed inside collapsed inactive bucket.
    expect(manualDetails.querySelector("[data-effective-hint]")).toBeNull();
    // Sibling option row inside manual_targets reserves desktop spacer next to active entity row.
    expect(manualDetails.querySelector('[data-row-key="manual_opt"] .sh-ctrl-spacer')).not.toBe(
      null,
    );
    // Phase offsets bucket has no active entity row, so no spacer is added.
    expect(phaseDetails.querySelector('[data-row-key="day_temp_offset"] .sh-ctrl-spacer')).toBe(
      null,
    );
    assertCleanDomAndAria(closedShadow);

    const openShadow = mountInShadow(
      renderSettingsGroup(group, rows, makeRowCtx({ lang: "en" }), { forceOpenInactive: true }),
    );
    expect(
      openShadow.querySelector<HTMLDetailsElement>('[data-inactive-group="manual_targets"]')?.open,
    ).toBe(true);
    expect(
      openShadow.querySelector<HTMLDetailsElement>('[data-inactive-group="phase_offsets"]')?.open,
    ).toBe(true);
    expect(
      openShadow.querySelector<HTMLDetailsElement>('[data-inactive-group="leaf_temp_offsets"]')
        ?.open,
    ).toBe(true);
  });

  it("guards Object.prototype keys and unknown or malformed inactive bucket IDs without false leaf-offset copy", () => {
    const ctx = makeRowCtx();
    const group = makeSettingsGroup({ key: "climate_vpd", title: "Climate" });
    const weirdIds: unknown[] = [
      "__proto__",
      "constructor",
      "toString",
      "hasOwnProperty",
      "future_custom-bucket",
      "   ",
      123,
    ];
    const rows = weirdIds.map((id, idx) =>
      makeOptionBoolRow({
        id: `e1:weird_${idx}`,
        key: `weird_${idx}`,
        inactive_group: id as SettingsInactiveGroup,
      }),
    );

    const shadow = mountInShadow(renderSettingsGroup(group, rows, ctx));
    const blocks = [...shadow.querySelectorAll<HTMLDetailsElement>(".sh-inactive-block")];
    expect(blocks).toHaveLength(weirdIds.length);

    for (const block of blocks) {
      // Never falls through to leaf-temp offset reason or crashes on prototype properties.
      expect(block.querySelector(".sh-inactive-reason")).toBeNull();
      expect(block.textContent).not.toContain("IR leaf sensor");
    }

    expect(blocks[0]?.querySelector(".sh-inactive-title")?.textContent).toBe("proto (1)");
    expect(blocks[1]?.querySelector(".sh-inactive-title")?.textContent).toBe("constructor (1)");
    expect(blocks[4]?.querySelector(".sh-inactive-title")?.textContent).toBe(
      "future custom bucket (1)",
    );
    expect(blocks[5]?.querySelector(".sh-inactive-title")?.textContent).toBe("(1)");
    expect(blocks[6]?.querySelector(".sh-inactive-title")?.textContent).toBe("(1)");
    assertCleanDomAndAria(shadow);
  });
});

describe("group headers, ARIA landmarks, heading hierarchy, shared tents, and safe DOM IDs", () => {
  it("labels sections via heading & breadcrumb IDs, avoids collisions across duplicate group keys, and respects heading levels", () => {
    const ctx = makeRowCtx();
    const groupA = makeSettingsGroup({
      key: "exhaust",
      title: "Exhaust & Filter",
      icon: "mdi:fan",
    });
    const groupB = makeSettingsGroup({
      key: "exhaust",
      title: "Exhaust & Filter",
      icon: "mdi:fan",
    });

    const shadow = mountInShadow(
      html`
        ${renderSettingsGroup(
          groupA,
          [
            makeHardwareRow({ id: "a:hw", entry_id: null }),
            makeEditableNumberRow({ id: "a:max", entry_id: "entry_a" }),
          ],
          ctx,
          { breadcrumb: "Tent Alpha" },
        )}
        ${renderSettingsGroup(
          groupB,
          [
            makeEditableNumberRow({ id: "b:max", entry_id: "entry_b" }),
            makeHardwareRow({ id: "b:hw", entry_id: "entry_b" }),
          ],
          ctx,
          { breadcrumb: "Tent Beta" },
        )}
      `,
    );

    const sections = shadow.querySelectorAll<HTMLElement>("section.sh-group");
    expect(sections).toHaveLength(2);
    for (const sec of sections) {
      const labelledBy = sec.getAttribute("aria-labelledby") ?? "";
      expect(labelledBy.split(" ")).toHaveLength(2);
      expect(sec.hasAttribute("aria-label")).toBe(false);
      const heading = sec.querySelector(".sh-group-title")!;
      expect(heading.getAttribute("role")).toBe("heading");
      expect(heading.getAttribute("aria-level")).toBe("3");
      const hwHeading = sec.querySelector(".sh-hardware-title")!;
      expect(hwHeading.getAttribute("role")).toBe("heading");
      expect(hwHeading.getAttribute("aria-level")).toBe("4");
    }
    expect(sections[0]?.getAttribute("aria-labelledby")).not.toBe(
      sections[1]?.getAttribute("aria-labelledby"),
    );
    assertCleanDomAndAria(shadow);
  });

  it("handles showGroupHeader=false with aria-label and promotes sub-headings to level 3", () => {
    const ctx = makeRowCtx();
    const group = makeSettingsGroup({ key: "exhaust", title: "Exhaust" });

    const withCrumb = mountInShadow(
      renderSettingsGroup(group, [makeEditableNumberRow(), makeHardwareRow()], ctx, {
        showGroupHeader: false,
        breadcrumb: "  Tent 1  ",
      }),
    );
    const secWithCrumb = withCrumb.querySelector("section.sh-group")!;
    expect(withCrumb.querySelector(".sh-group-head")).toBeNull();
    expect(secWithCrumb.hasAttribute("aria-labelledby")).toBe(false);
    expect(secWithCrumb.getAttribute("aria-label")).toBe("Tent 1: Exhaust");
    expect(withCrumb.querySelector(".sh-hardware-title")?.getAttribute("aria-level")).toBe("3");
    assertCleanDomAndAria(withCrumb);

    const noCrumb = mountInShadow(
      renderSettingsGroup(group, [makeEditableNumberRow()], ctx, {
        showGroupHeader: false,
      }),
    );
    expect(noCrumb.querySelector("section.sh-group")?.getAttribute("aria-label")).toBe("Exhaust");

    const blankHeaderless = mountInShadow(
      renderSettingsGroup(makeSettingsGroup({ key: "", title: "" }), [], ctx, {
        showGroupHeader: false,
      }),
    );
    const blankSec = blankHeaderless.querySelector("section.sh-group")!;
    expect(blankSec.hasAttribute("aria-label")).toBe(false);
    expect(blankSec.hasAttribute("aria-labelledby")).toBe(false);
    assertCleanDomAndAria(blankHeaderless);
  });

  it("sanitizes unsafe DOM ID tokens without collisions and falls back cleanly on blank metadata", () => {
    const ctx = makeRowCtx();
    const shadow = mountInShadow(
      html`
        ${renderSettingsGroup(
          makeSettingsGroup({ key: "exhaust", title: "Clean Key", icon: "  " }),
          [],
          ctx,
        )}
        ${renderSettingsGroup(
          makeSettingsGroup({ key: "room 1/a", title: "Space Slash" }),
          [],
          ctx,
        )}
        ${renderSettingsGroup(makeSettingsGroup({ key: "room-1/a", title: "Dash Slash" }), [], ctx)}
        ${renderSettingsGroup(
          makeSettingsGroup({ key: "!!!", title: "Punctuation Only" }),
          [],
          ctx,
        )}
        ${renderSettingsGroup(
          makeSettingsGroup({
            key: null as unknown as string,
            title: "   ",
            icon: null as unknown as string,
          }),
          [],
          ctx,
          { breadcrumb: "   " },
        )}
      `,
    );

    const sections = [...shadow.querySelectorAll<HTMLElement>("section.sh-group")];
    expect(sections).toHaveLength(5);

    // Clean key produces readable token without hash noise.
    expect(sections[0]?.querySelector(".sh-group-title")?.id).toBe("sh-group-title-exhaust");
    expect(sections[0]?.querySelector(".sh-group-title-wrap ha-icon")?.getAttribute("icon")).toBe(
      "mdi:cog-outline",
    );

    // Punctuation-only key gets safe "id-<hash>" token.
    expect(sections[3]?.querySelector(".sh-group-title")?.id).toMatch(
      /^sh-group-title-id-[a-z0-9]+$/,
    );

    // Blank key & title omits heading role, id, and aria-labelledby (no empty heading violation).
    const blankSec = sections[4]!;
    expect(blankSec.hasAttribute("aria-labelledby")).toBe(false);
    expect(blankSec.querySelector(".sh-group-breadcrumb")).toBeNull();
    expect(blankSec.querySelector(".sh-group-title")?.hasAttribute("role")).toBe(false);
    expect(blankSec.querySelector(".sh-group-title")?.hasAttribute("id")).toBe(false);

    // Title falls back to trimmed key when title is blank.
    const keyFallbackShadow = mountInShadow(
      renderSettingsGroup(makeSettingsGroup({ key: "  custom_key  ", title: "  " }), [], ctx),
    );
    expect(keyFallbackShadow.querySelector(".sh-group-title")?.textContent?.trim()).toBe(
      "custom_key",
    );
    expect(keyFallbackShadow.querySelector(".sh-group-title")?.getAttribute("role")).toBe(
      "heading",
    );

    assertCleanDomAndAria(shadow);
    assertCleanDomAndAria(keyFallbackShadow);
  });

  it("normalizes, deduplicates, and filters sharedTents before showing the shared-lung-room badge", () => {
    const ctx = makeRowCtx();
    const group = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      shared_tents: [
        "  Tent 1 ",
        "",
        "   ",
        "Tent 1",
        null as unknown as string,
        "Tent 2",
        "Tent 2  ",
      ],
    });

    const shadow = mountInShadow(renderSettingsGroup(group, [], ctx));
    expect(shadow.querySelector("[data-shared-tents-badge]")?.textContent?.trim()).toBe(
      "Shared across Tent 1, Tent 2",
    );

    // Single unique tent after deduplication omits badge.
    const singleTentShadow = mountInShadow(
      renderSettingsGroup(group, [], ctx, { sharedTents: ["Tent 1", " Tent 1 ", ""] }),
    );
    expect(singleTentShadow.querySelector("[data-shared-tents-badge]")).toBeNull();
    expect(singleTentShadow.querySelector(".sh-group-head-right")).toBeNull();

    // Non-array runtime shared_tents is tolerated safely.
    const badTentsGroup = makeSettingsGroup({
      key: "lung_room",
      title: "Lung Room",
      shared_tents: "Tent 1" as unknown as string[],
    });
    const badTentsShadow = mountInShadow(renderSettingsGroup(badTentsGroup, [], ctx));
    expect(badTentsShadow.querySelector("[data-shared-tents-badge]")).toBeNull();
  });
});

describe("finite numeric counts and expert-only empty state", () => {
  it("renders expert-only notice linked via aria-describedby and fires onEnableExpert on click", () => {
    const ctx = makeRowCtx();
    const onEnableExpert = vi.fn();
    const group = makeSettingsGroup({ key: "auxiliary_safety", title: "Safety" });

    // Non-integer count floors cleanly to 3.
    const shadow = mountInShadow(
      renderSettingsGroup(group, [], ctx, { hiddenExpertCount: 3.9, onEnableExpert }),
    );
    const notice = shadow.querySelector("[data-expert-only-notice]")!;
    const btn = shadow.querySelector<HTMLButtonElement>("[data-enable-expert-inline]")!;
    expect(notice).not.toBeNull();
    expect(btn.textContent?.trim()).toBe("Expert (3)");
    const descId = btn.getAttribute("aria-describedby");
    expect(descId).toBeTruthy();
    expect(shadow.getElementById(descId!)?.textContent?.trim()).toBe(
      "Show expert and HA-disabled settings (3)",
    );
    btn.click();
    expect(onEnableExpert).toHaveBeenCalledTimes(1);
    assertCleanDomAndAria(shadow);
  });

  it("renders notice text without button when onEnableExpert is omitted and rejects non-finite or non-positive counts", () => {
    const ctx = makeRowCtx();
    const group = makeSettingsGroup({ key: "auxiliary_safety", title: "Safety" });

    const noHandlerShadow = mountInShadow(
      renderSettingsGroup(group, [], ctx, { hiddenExpertCount: 2 }),
    );
    expect(noHandlerShadow.querySelector("[data-expert-only-notice]")).not.toBeNull();
    expect(noHandlerShadow.querySelector("[data-enable-expert-inline]")).toBeNull();

    const invalidCounts: unknown[] = [0, -1, -5, Number.NaN, Number.POSITIVE_INFINITY, "4", null];
    for (const badCount of invalidCounts) {
      const opts: RenderGroupOptions = {
        hiddenExpertCount: badCount as number,
        onEnableExpert: vi.fn(),
      };
      const shadow = mountInShadow(renderSettingsGroup(group, [], ctx, opts));
      expect(
        shadow.querySelector("[data-expert-only-notice]"),
        `notice must not render for count=${String(badCount)}`,
      ).toBeNull();
    }

    // Non-array runtime rows fall back cleanly to empty array.
    const nonArrayShadow = mountInShadow(
      renderSettingsGroup(group, null as unknown as SettingsRowItem[], ctx),
    );
    expect(nonArrayShadow.querySelector("section.sh-group")).not.toBeNull();
    expect(nonArrayShadow.querySelector(".sh-row")).toBeNull();
  });
});

describe("row partitioning, paired rows, more-info spacer parity, sub-blocks, and hardware blocks", () => {
  it("renders paired controls, reserves spacer only for active switch/select/number controls, and omits empty hardware block", () => {
    const ctx = makeRowCtx();
    const group = makeSettingsGroup({ key: "exhaust", title: "Exhaust" });

    const domainCases: Array<{
      domain: SettingsControlDomain | "unknown";
      disabled: boolean;
      expectSpacer: boolean;
    }> = [
      { domain: "switch", disabled: false, expectSpacer: true },
      { domain: "select", disabled: false, expectSpacer: true },
      { domain: "number", disabled: false, expectSpacer: true },
      { domain: "number", disabled: true, expectSpacer: false },
      { domain: "unknown", disabled: false, expectSpacer: false },
    ];

    for (const tc of domainCases) {
      const entityRow = makeSettingsRow({
        id: `e1:ent_${tc.domain}`,
        key: `ent_${tc.domain}`,
        group: "exhaust",
        label: "Entity Row",
        entity_control: {
          entity_id: `${tc.domain}.e1_test`,
          domain: tc.domain as SettingsControlDomain,
          disabled_in_registry: tc.disabled,
          options: tc.domain === "select" ? [{ value: "a", label: "A" }] : undefined,
        },
      });
      const optRow = makeOptionBoolRow({ id: "e1:opt_sibling", key: "opt_sibling" });
      const shadow = mountInShadow(renderSettingsGroup(group, [entityRow, optRow], ctx));
      const spacer = shadow.querySelector('[data-row-key="opt_sibling"] .sh-ctrl-spacer');
      expect(Boolean(spacer), `domain=${tc.domain} disabled=${String(tc.disabled)}`).toBe(
        tc.expectSpacer,
      );
      expect(shadow.querySelector("[data-hardware-section]")).toBeNull();
    }

    // Paired Min/Max rows render via renderPairedSettingsRow alongside singleton rows.
    const pairedRows = [
      makeEditableNumberRow({
        id: "e1:min_exhaust_speed",
        key: "min_exhaust_speed",
        label: "Min exhaust",
        value_display: "20%",
      }),
      makeEditableNumberRow({
        id: "e1:max_exhaust_speed",
        key: "max_exhaust_speed",
        label: "Max exhaust",
        value_display: "80%",
      }),
      makeOptionBoolRow({ id: "e1:solo_opt", key: "solo_opt" }),
    ];
    const pairedShadow = mountInShadow(renderSettingsGroup(group, pairedRows, ctx));
    expect(pairedShadow.querySelector('[data-pair-id="exhaust_speed"]')).not.toBeNull();
    // Pair entries do not trigger singleton reserveMoreInfoSlot spacer on solo option rows.
    expect(pairedShadow.querySelector('[data-row-key="solo_opt"] .sh-ctrl-spacer')).toBeNull();
    assertCleanDomAndAria(pairedShadow);
  });

  it("renders labeled, null-id labeled, and unlabeled sub-blocks with heading levels and mixed alignment", () => {
    const ctx = makeRowCtx();
    const irrigationGroup = makeSettingsGroup({
      key: "irrigation",
      title: "Irrigation Zones",
      icon: "mdi:watering-can-outline",
    });
    const rows: SettingsRowItem[] = [
      makeHardwareRow({
        id: "e1:z1_mode",
        key: "irrigation_zone_mode",
        group: "irrigation",
        sub_block_id: "z1",
        sub_block_label: "Coco Zone 1",
      }),
      makeHardwareRow({
        id: "e1:unlabeled",
        key: "irrigation_zone_vwc",
        group: "irrigation",
        sub_block_id: "z2",
        sub_block_label: null,
      }),
      makeEditableNumberRow({
        id: "e1:gen_ent",
        key: "gen_ent",
        group: "irrigation",
        sub_block_id: null,
        sub_block_label: "Shared Pump",
      }),
      makeOptionBoolRow({
        id: "e1:gen_opt",
        key: "gen_opt",
        group: "irrigation",
        sub_block_id: null,
        sub_block_label: "Shared Pump",
      }),
    ];

    const shadow = mountInShadow(renderSettingsGroup(irrigationGroup, rows, ctx));
    const heads = [...shadow.querySelectorAll<HTMLElement>(".sh-subblock-head")];
    expect(heads).toHaveLength(2);
    expect(heads[0]?.getAttribute("data-subblock")).toBe("z1");
    expect(heads[0]?.textContent?.trim()).toBe("Coco Zone 1");
    expect(heads[0]?.getAttribute("role")).toBe("heading");
    expect(heads[0]?.getAttribute("aria-level")).toBe("4");
    expect(heads[1]?.getAttribute("data-subblock")).toBe("");
    expect(heads[1]?.textContent?.trim()).toBe("Shared Pump");
    // Mixed entity + option rows inside the Shared Pump sub-block align via spacer.
    expect(shadow.querySelector('[data-row-key="gen_opt"] .sh-ctrl-spacer')).not.toBeNull();
    assertCleanDomAndAria(shadow);
  });
});

describe("renderUnconfiguredGroups and RTL / markup hygiene", () => {
  it("returns nothing for empty or non-array inputs", () => {
    const t = makeTranslator("en");
    const onClick = vi.fn();
    expect(renderUnconfiguredGroups([], t, onClick)).toBe(nothing);
    expect(renderUnconfiguredGroups(null as unknown as SettingsGroupPayload[], t, onClick)).toBe(
      nothing,
    );
  });

  it("renders list with role='list', fallbacks, trimmed add_hint, and zero DOM IDs when mounted twice", () => {
    const t = makeTranslator("de");
    const onClick = vi.fn();
    const groups: SettingsGroupPayload[] = [
      makeSettingsGroup({
        key: "curing",
        title: "Curing-Behälter",
        icon: "mdi:jar-outline",
        configured: false,
        add_hint: "  Noch keine Behälter eingerichtet.  ",
        deep_link: "/config/integrations/integration/kraut_control",
      }),
      makeSettingsGroup({
        key: "appliances",
        title: "   ",
        icon: "   ",
        configured: false,
        add_hint: "   ",
        deep_link: "/config/integrations/integration/kraut_control",
      }),
      makeSettingsGroup({
        key: null as unknown as string,
        title: "   ",
        icon: null as unknown as string,
        configured: false,
        add_hint: null,
        deep_link: "/config/integrations/integration/kraut_control",
      }),
    ];

    // Mount twice in the same ShadowRoot (mirrors desktop rail + mobile unconfigured slot).
    const shadow = mountInShadow(
      html`
        <div class="desktop">${renderUnconfiguredGroups(groups, t, onClick)}</div>
        <div class="mobile">${renderUnconfiguredGroups(groups, t, onClick)}</div>
      `,
      { dir: "rtl" },
    );

    const lists = shadow.querySelectorAll("ul.sh-unconfigured-list");
    expect(lists).toHaveLength(2);
    for (const ul of lists) {
      expect(ul.getAttribute("role")).toBe("list");
    }

    const desktop = shadow.querySelector(".desktop")!;
    expect(desktop.querySelector(".sh-unconfigured-summary")?.textContent).toContain("(3)");
    const items = [...desktop.querySelectorAll("li.sh-unconfigured-item")];
    expect(items).toHaveLength(3);

    expect(items[0]?.querySelector(".sh-unconfigured-hint")?.textContent).toBe(
      "Noch keine Behälter eingerichtet.",
    );
    expect(items[0]?.querySelector("a")?.getAttribute("aria-label")).toBe(
      "In Integration hinzufügen: Curing-Behälter",
    );

    // Fallback icon and title=key when title/icon are blank; whitespace add_hint omitted.
    expect(items[1]?.querySelector(".sh-unconfigured-title")?.textContent?.trim()).toBe(
      "appliances",
    );
    expect(items[1]?.querySelector(".sh-unconfigured-title ha-icon")?.getAttribute("icon")).toBe(
      "mdi:puzzle-outline",
    );
    expect(items[1]?.querySelector(".sh-unconfigured-hint")).toBeNull();
    expect(items[1]?.querySelector("a")?.getAttribute("aria-label")).toBe(
      "In Integration hinzufügen: appliances",
    );

    // Non-string key & blank title omits aria-label instead of emitting a dangling colon.
    expect(items[2]?.getAttribute("data-unconfigured-group")).toBe("");
    expect(items[2]?.querySelector("a")?.hasAttribute("aria-label")).toBe(false);

    // Zero inline style attributes (RTL safety) and zero DOM IDs across duplicated renders.
    expect(shadow.querySelectorAll("[style]")).toHaveLength(0);
    expect(shadow.querySelectorAll("[id]")).toHaveLength(0);
    assertCleanDomAndAria(shadow);
  });
});
