/**
 * Unit, security, WAI-ARIA, WCAG 2.5.3, roving-tabindex (LTR/RTL), finite-count,
 * prototype-safety, and DOM-ID tests for `frontend/src/cards/settings/render_navigation.ts`.
 */

import { html, nothing, render, type TemplateResult } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  ActiveLimitJumpItem,
  SettingsScopeOption,
  SharedLungRoomScope,
} from "../src/cards/settings/helpers.ts";
import type { SettingsTranslate } from "../src/cards/settings/portability_controller.ts";
import {
  type CategoryRailContext,
  collectRailData,
  navTabDomId,
  type RailData,
  renderActiveLimitsBanner,
  renderCategoryRail,
  renderMobileCategoryBar,
  renderSearchAndExpertBar,
  renderTopChrome,
  type SearchToolbarContext,
  type TopChromeContext,
} from "../src/cards/settings/render_navigation.ts";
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
import type { SettingsGroupPayload } from "../src/types.ts";
import { makeSettingsGroup, makeSettingsGrowbox, makeSettingsRow } from "./fixtures/payloads.ts";

const mountedHosts: HTMLElement[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.dir = "";
  document.documentElement.style.direction = "";
  while (mountedHosts.length > 0) {
    mountedHosts.pop()?.remove();
  }
});

function makeTranslator(lang: "en" | "de" = "en"): SettingsTranslate {
  return (key: SettingsCardI18nKey, params?: Readonly<Record<string, string | number>>): string =>
    tCard(SETTINGS_CARD_I18N, lang, key, params);
}

const tEn = makeTranslator("en");
const tDe = makeTranslator("de");

function mountInShadow(
  tpl: TemplateResult | typeof nothing,
  opts: { dir?: "ltr" | "rtl" } = {},
): {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  rerender: (next: TemplateResult | typeof nothing) => void;
} {
  const host = document.createElement("div");
  if (opts.dir) {
    host.setAttribute("dir", opts.dir);
    host.style.direction = opts.dir;
  }
  const shadow = host.attachShadow({ mode: "open" });
  document.body.appendChild(host);
  mountedHosts.push(host);
  render(tpl, shadow);
  return {
    host,
    shadow,
    rerender: (next) => render(next, shadow),
  };
}

function assertCleanNavigationAria(shadow: ShadowRoot): void {
  const seenIds = new Set<string>();
  for (const el of shadow.querySelectorAll("[id]")) {
    const id = el.id;
    expect(id.length).toBeGreaterThan(0);
    expect(id).not.toMatch(/\s/);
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
  // WCAG 2.5.3 Label in Name: any explicit aria-label on a control with visible text must include that text.
  for (const el of shadow.querySelectorAll<HTMLElement>("button[aria-label], a[aria-label]")) {
    const visibleText = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (visibleText.length > 0) {
      const ariaLabel = (el.getAttribute("aria-label") ?? "").replace(/\s+/g, " ").trim();
      expect(
        ariaLabel.toLowerCase().includes(visibleText.toLowerCase()),
        `WCAG 2.5.3 violation: aria-label "${ariaLabel}" does not contain visible label "${visibleText}"`,
      ).toBe(true);
    }
  }
}

function makeTopChromeCtx(overrides: Partial<TopChromeContext> = {}): TopChromeContext {
  return {
    showHeader: true,
    integrationUrl: "/config/integrations/integration/kraut_control",
    scopeOptions: [
      {
        id: "entry_a",
        kind: "growbox",
        label: "Tent Alpha",
        modifiedCount: 2,
        activeLimitCount: 1,
      },
      { id: "global", kind: "global", label: "Global", modifiedCount: 0, activeLimitCount: 0 },
    ],
    activeScopeId: "entry_a",
    activeGrowbox: makeSettingsGrowbox({ entry_id: "entry_a", name: "Tent Alpha" }),
    drawerOpen: false,
    t: tEn,
    onSelectScope: vi.fn(),
    onTogglePortability: vi.fn(),
    onDeepLinkClick: vi.fn(),
    ...overrides,
  };
}

function makeSearchCtx(overrides: Partial<SearchToolbarContext> = {}): SearchToolbarContext {
  return {
    query: "",
    showExpert: false,
    hiddenExpertCount: 3,
    shownCount: 5,
    totalCount: 12,
    t: tEn,
    onQueryChange: vi.fn(),
    onClearSearch: vi.fn(),
    onToggleExpert: vi.fn(),
    ...overrides,
  };
}

function makeSharedLungRoom(overrides: Partial<SharedLungRoomScope> = {}): SharedLungRoomScope {
  const lrGroup = makeSettingsGroup({
    key: "lung_room",
    title: "Lung Room",
    icon: "mdi:home-thermometer-outline",
    configured: true,
    room_key: "grow_room",
    shared_tents: ["Tent Alpha", "Tent Beta"],
    rows: [],
  });
  return {
    scopeId: "lung_room:grow_room",
    roomKey: "grow_room",
    name: "Grow Room",
    sharedTents: ["Tent Alpha", "Tent Beta"],
    primaryEntryId: "entry_a",
    group: lrGroup,
    ...overrides,
  };
}

function makePortabilityStub(openDrawerEntryId: string | null): PortabilityDrawerController {
  return {
    openDrawerEntryId,
    exportData: null,
    exportBusy: false,
    importText: "",
    importParseError: null,
    importPreview: null,
    importBusy: false,
    importConfirmPending: false,
    downloadExportJson: vi.fn(),
    copyExportJson: vi.fn().mockResolvedValue(undefined),
    setImportText: vi.fn(),
    handleImportFileChange: vi.fn().mockResolvedValue(undefined),
    runImport: vi.fn().mockResolvedValue(undefined),
    requestImportApply: vi.fn(),
    cancelImportConfirm: vi.fn(),
    handleKeydown: vi.fn().mockReturnValue(false),
  };
}

const UNSAFE_INTEGRATION_URLS: readonly unknown[] = [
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
  "config/integrations/integration/kraut_control",
  "relative/path",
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

describe("navTabDomId — backward compatibility, sanitization, collision safety, and prototype safety", () => {
  it("preserves exact legacy IDs for overview tabs and safe ASCII group keys", () => {
    expect(navTabDomId("limits")).toBe("sh-nav-tab-limits");
    expect(navTabDomId("changed")).toBe("sh-nav-tab-changed");
    expect(navTabDomId("group:light_photoperiod")).toBe("sh-nav-tab-light_photoperiod");
    expect(navTabDomId("group:exhaust")).toBe("sh-nav-tab-exhaust");
    expect(navTabDomId("group:custom-group_2")).toBe("sh-nav-tab-custom-group_2");
    expect(navTabDomId("exhaust")).toBe("sh-nav-tab-exhaust");
  });

  it("handles prototype-chain group keys safely without collisions", () => {
    for (const protoKey of ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty"]) {
      const id = navTabDomId(`group:${protoKey}`);
      expect(id).toBe(`sh-nav-tab-${protoKey}`);
      expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
    }
  });

  it("prevents collisions with reserved overview IDs and sanitizes unsafe/empty/non-string keys deterministically", () => {
    const reservedLimits = navTabDomId("group:limits");
    const reservedChanged = navTabDomId("group:changed");
    expect(reservedLimits).not.toBe("sh-nav-tab-limits");
    expect(reservedChanged).not.toBe("sh-nav-tab-changed");
    expect(reservedLimits).toBe(navTabDomId("group:limits"));
    expect(reservedChanged).toBe(navTabDomId("group:changed"));

    const samples = [
      "limits",
      "changed",
      "group:limits",
      "group:changed",
      "group:a-b",
      "group:a b",
      "group:a/b",
      "group:a%20b",
      "group:foo",
      "group:foo ",
      "group:",
      "group:   ",
      "group:!!!",
      "group:klima & lüftung\n\u0000",
    ];
    const generated = samples.map((s) => navTabDomId(s));
    for (const id of generated) {
      expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
    }
    expect(new Set(generated).size).toBe(samples.length);

    // Non-string runtime input falls back safely without throwing.
    const nonStringId = navTabDomId(null as unknown as string);
    expect(nonStringId).toMatch(/^sh-nav-tab-grp-group-[a-z0-9]+$/);
    expect(nonStringId).toBe(navTabDomId("group:"));
  });
});

describe("renderTopChrome — header visibility, URL sanitization, portability aria-controls, and scope counts", () => {
  it("omits compact chrome when showHeader is false and neither scope select nor active growbox is present", () => {
    expect(
      renderTopChrome(
        makeTopChromeCtx({
          showHeader: false,
          scopeOptions: [
            {
              id: "only",
              kind: "growbox",
              label: "Only Tent",
              modifiedCount: 0,
              activeLimitCount: 0,
            },
          ],
          activeGrowbox: null,
          integrationUrl: "/config/integrations/integration/kraut_control",
        }),
      ),
    ).toBe(nothing);

    expect(
      renderTopChrome(
        makeTopChromeCtx({
          showHeader: false,
          scopeOptions: null as unknown as readonly SettingsScopeOption[],
          activeGrowbox: null,
        }),
      ),
    ).toBe(nothing);

    // Renders compact actions wrapper when activeGrowbox or >=2 scopes exist.
    const compact = mountInShadow(
      renderTopChrome(
        makeTopChromeCtx({
          showHeader: false,
          scopeOptions: [],
          activeGrowbox: makeSettingsGrowbox({ entry_id: "e1", name: "Tent One" }),
        }),
      ),
    );
    expect(compact.shadow.querySelector(".sh-compact-actions")).not.toBeNull();
    expect(compact.shadow.querySelector(".kc-card-header")).toBeNull();
    expect(compact.shadow.querySelector('[data-portability-toggle="e1"]')).not.toBeNull();
    assertCleanNavigationAria(compact.shadow);
  });

  it("renders M3 36px tinted icon badge, h2 heading landmark, and omits empty .sh-header-actions when showHeader is true and no actions exist", () => {
    const { shadow } = mountInShadow(
      renderTopChrome(
        makeTopChromeCtx({
          showHeader: true,
          scopeOptions: [],
          activeGrowbox: null,
          integrationUrl: "javascript:alert(1)",
        }),
      ),
    );
    const badge = shadow.querySelector(".kc-icon-badge");
    expect(badge).not.toBeNull();
    const title = shadow.querySelector("h2.kc-card-title");
    expect(title).not.toBeNull();
    expect(title?.textContent?.trim()).toBe("Settings Hub");
    expect(shadow.querySelector(".sh-header-actions")).toBeNull();
    assertCleanNavigationAria(shadow);
  });

  it("fail-closed rejects all unsafe integrationUrl values and accepts/trims safe root-relative HA paths", () => {
    for (const unsafeUrl of UNSAFE_INTEGRATION_URLS) {
      const { shadow } = mountInShadow(
        renderTopChrome(
          makeTopChromeCtx({
            integrationUrl: unsafeUrl as string,
          }),
        ),
      );
      expect(
        shadow.querySelector("a.sh-link-btn"),
        `integration link should be omitted for ${String(unsafeUrl)}`,
      ).toBeNull();
    }

    const validUrls = ["  /config/integrations/integration/kraut_control?entry_id=e1#top  ", "/"];
    for (const rawUrl of validUrls) {
      const trimmed = rawUrl.trim();
      const onDeepLinkClick = vi.fn();
      const { shadow } = mountInShadow(
        renderTopChrome(makeTopChromeCtx({ integrationUrl: rawUrl, onDeepLinkClick })),
      );
      const link = shadow.querySelector<HTMLAnchorElement>("a.sh-link-btn");
      expect(link).not.toBeNull();
      expect(link?.getAttribute("href")).toBe(trimmed);
      expect(link?.textContent?.trim()).toBe("Integration");
      link?.click();
      expect(onDeepLinkClick).toHaveBeenCalledWith(expect.any(MouseEvent), trimmed);
      assertCleanNavigationAria(shadow);
    }
  });

  it("aligns portability button aria-controls with portabilityDrawerId across special/empty/malformed entry IDs and satisfies WCAG 2.5.3", () => {
    for (const entryId of ["entry_alpha", "", "tent 1%a\nb\x00"]) {
      const box = makeSettingsGrowbox({ entry_id: entryId, name: "Blütezelt 1" });
      for (const lang of ["en", "de"] as const) {
        const t = lang === "de" ? tDe : tEn;
        for (const drawerOpen of [false, true]) {
          const onTogglePortability = vi.fn();
          const { shadow } = mountInShadow(html`
            ${renderTopChrome(
              makeTopChromeCtx({
                activeGrowbox: box,
                drawerOpen,
                t,
                onTogglePortability,
              }),
            )}
            ${renderPortabilityDrawer(box, makePortabilityStub(drawerOpen ? entryId : null), t)}
          `);
          const toggleBtn = shadow.querySelector<HTMLButtonElement>("[data-portability-toggle]")!;
          expect(toggleBtn.getAttribute("aria-expanded")).toBe(drawerOpen ? "true" : "false");
          expect(toggleBtn.classList.contains("is-active")).toBe(drawerOpen);
          const expectedDrawerId = portabilityDrawerId(entryId);
          if (drawerOpen) {
            expect(toggleBtn.getAttribute("aria-controls")).toBe(expectedDrawerId);
            const drawer = shadow.getElementById(expectedDrawerId);
            expect(drawer).not.toBeNull();
            expect(drawer?.getAttribute("data-portability-drawer")).toBe(entryId);
          } else {
            expect(toggleBtn.hasAttribute("aria-controls")).toBe(false);
            expect(shadow.getElementById(expectedDrawerId)).toBeNull();
          }
          toggleBtn.click();
          expect(onTogglePortability).toHaveBeenCalledWith(box);
          assertCleanNavigationAria(shadow);
        }
      }
    }

    // Blank or non-string growbox name omits aria-label (no trailing dash); non-string entry_id falls back safely.
    const malformedBox = makeSettingsGrowbox({
      entry_id: null as unknown as string,
      name: null as unknown as string,
    });
    const { shadow } = mountInShadow(
      renderTopChrome(makeTopChromeCtx({ activeGrowbox: malformedBox, drawerOpen: true })),
    );
    const btn = shadow.querySelector<HTMLButtonElement>("[data-portability-toggle]")!;
    expect(btn.hasAttribute("aria-label")).toBe(false);
    expect(btn.getAttribute("aria-controls")).toBe("sh-drawer-default");
    expect(btn.getAttribute("data-portability-toggle")).toBe("");
    assertCleanNavigationAria(shadow);
  });

  it("guards finite non-negative modifiedCount in scope selector, falls back blank labels, syncs drift via live(), and fires onSelectScope", () => {
    const onSelectScope = vi.fn();
    const scopeOptions: SettingsScopeOption[] = [
      {
        id: "e1",
        kind: "growbox",
        label: "Tent NaN",
        modifiedCount: Number.NaN,
        activeLimitCount: 0,
      },
      {
        id: "e2",
        kind: "growbox",
        label: "Tent Inf",
        modifiedCount: Number.POSITIVE_INFINITY,
        activeLimitCount: 0,
      },
      { id: "e3", kind: "growbox", label: "Tent Neg", modifiedCount: -4, activeLimitCount: 0 },
      { id: "e4", kind: "growbox", label: "Tent Float", modifiedCount: 2.9, activeLimitCount: 0 },
      { id: "e5", kind: "growbox", label: "   ", modifiedCount: 0.7, activeLimitCount: 0 },
      {
        id: "global",
        kind: "global",
        label: "Global",
        modifiedCount: "3" as unknown as number,
        activeLimitCount: 0,
      },
    ];
    const ctx = makeTopChromeCtx({
      scopeOptions,
      activeScopeId: "e4",
      onSelectScope,
    });
    const { shadow, rerender } = mountInShadow(renderTopChrome(ctx));
    const select = shadow.querySelector<HTMLSelectElement>("[data-scope-select]")!;
    const texts = [...select.querySelectorAll("option")].map((o) => o.textContent?.trim());
    expect(texts).toEqual(["Tent NaN", "Tent Inf", "Tent Neg", "Tent Float (2)", "e5", "Global"]);
    expect(
      select.querySelector<HTMLOptionElement>('option[value="e4"]')?.hasAttribute("selected"),
    ).toBe(true);
    expect(select.querySelectorAll("option[selected]")).toHaveLength(1);

    // Rerender commits live() value onto the populated options, and external DOM drift snaps back.
    select.value = "global";
    rerender(renderTopChrome(ctx));
    expect(select.value).toBe("e4");

    // User change fires onSelectScope.
    select.value = "global";
    select.dispatchEvent(new Event("change"));
    expect(onSelectScope).toHaveBeenCalledWith("global");
    assertCleanNavigationAria(shadow);
  });
});

describe("renderSearchAndExpertBar — search input, WCAG 2.5.3 expert toggle, whitespace query, and finite counts", () => {
  it("renders search input, live() sync, clear button, and polite atomic result count", () => {
    const onQueryChange = vi.fn();
    const onClearSearch = vi.fn();
    const onToggleExpert = vi.fn();
    const ctx = makeSearchCtx({
      query: "",
      hiddenExpertCount: 0,
      showExpert: false,
      shownCount: 4,
      totalCount: 9,
      onQueryChange,
      onClearSearch,
      onToggleExpert,
    });
    const { shadow, rerender } = mountInShadow(renderSearchAndExpertBar(ctx));
    const input = shadow.querySelector<HTMLInputElement>("[data-settings-search]")!;
    expect(input.getAttribute("type")).toBe("search");
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.classList.contains("has-clear")).toBe(false);
    expect(shadow.querySelector("[data-search-clear]")).toBeNull();
    expect(shadow.querySelector("[data-expert-toggle]")).toBeNull();

    const pill = shadow.querySelector<HTMLElement>("[data-match-count]")!;
    expect(pill.getAttribute("role")).toBe("status");
    expect(pill.getAttribute("aria-live")).toBe("polite");
    expect(pill.getAttribute("aria-atomic")).toBe("true");
    expect(pill.textContent?.trim()).toBe("4 / 9 settings");

    // External DOM drift snaps back via live().
    input.value = "stale";
    rerender(renderSearchAndExpertBar(ctx));
    expect(input.value).toBe("");

    input.value = "vpd";
    input.dispatchEvent(new Event("input"));
    expect(onQueryChange).toHaveBeenCalledWith("vpd");
    assertCleanNavigationAria(shadow);

    // Active search shows clear button and disables expert toggle.
    rerender(
      renderSearchAndExpertBar(
        makeSearchCtx({
          query: "vpd",
          hiddenExpertCount: 2,
          showExpert: true,
          onClearSearch,
          onToggleExpert,
        }),
      ),
    );
    expect(input.classList.contains("has-clear")).toBe(true);
    const clearBtn = shadow.querySelector<HTMLButtonElement>("[data-search-clear]")!;
    clearBtn.click();
    expect(onClearSearch).toHaveBeenCalledTimes(1);
    const expertBtn = shadow.querySelector<HTMLButtonElement>("[data-expert-toggle]")!;
    expect(expertBtn.disabled).toBe(true);
    expect(expertBtn.getAttribute("aria-pressed")).toBe("true");
    expect(expertBtn.classList.contains("is-active")).toBe(true);
    assertCleanNavigationAria(shadow);
  });

  it("keeps Expert toggle enabled on whitespace-only queries, satisfies WCAG 2.5.3 in EN & DE, and guards non-finite counts", () => {
    for (const lang of ["en", "de"] as const) {
      const t = lang === "de" ? tDe : tEn;
      const onToggleExpert = vi.fn();
      const { shadow } = mountInShadow(
        renderSearchAndExpertBar(
          makeSearchCtx({
            query: "   ",
            showExpert: false,
            hiddenExpertCount: 3.9,
            shownCount: Number.NaN,
            totalCount: Number.POSITIVE_INFINITY,
            t,
            onToggleExpert,
          }),
        ),
      );
      // Clear button is shown for spaces, yet Expert toggle stays enabled because trimmed query is empty.
      expect(shadow.querySelector("[data-search-clear]")).not.toBeNull();
      const expertBtn = shadow.querySelector<HTMLButtonElement>("[data-expert-toggle]")!;
      expect(expertBtn.disabled).toBe(false);
      expect(expertBtn.getAttribute("aria-pressed")).toBe("false");
      expect(expertBtn.hasAttribute("aria-label")).toBe(false);
      expect(expertBtn.textContent?.trim()).toBe(lang === "de" ? "Experten (3)" : "Expert (3)");
      const descId = expertBtn.getAttribute("aria-describedby")!;
      const descEl = shadow.getElementById(descId)!;
      expect(descEl.classList.contains("kc-sr-only")).toBe(true);
      expect(descEl.textContent?.trim()).toBe(t("show_expert_aria", { count: 3 }));
      expertBtn.click();
      expect(onToggleExpert).toHaveBeenCalledTimes(1);

      expect(shadow.querySelector("[data-match-count]")?.textContent?.trim()).toBe(
        t("search_results", { shown: 0, total: 0 }),
      );
      assertCleanNavigationAria(shadow);
    }

    // Non-string query + negative/NaN hiddenExpertCount with showExpert=true still renders clean 0.
    const { shadow } = mountInShadow(
      renderSearchAndExpertBar(
        makeSearchCtx({
          query: null as unknown as string,
          showExpert: true,
          hiddenExpertCount: Number.NEGATIVE_INFINITY,
          shownCount: -5,
          totalCount: 2.7,
        }),
      ),
    );
    expect(shadow.querySelector<HTMLInputElement>("[data-settings-search]")?.value).toBe("");
    expect(shadow.querySelector("[data-expert-toggle]")?.textContent?.trim()).toBe("Expert (0)");
    expect(shadow.querySelector("[data-match-count]")?.textContent?.trim()).toBe("0 / 2 settings");
    assertCleanNavigationAria(shadow);
  });
});

describe("renderActiveLimitsBanner — guards, singular/plural headings, fallbacks, and cross-scope disambiguation", () => {
  it("returns nothing for empty or non-array inputs", () => {
    expect(renderActiveLimitsBanner([], tEn, vi.fn())).toBe(nothing);
    expect(
      renderActiveLimitsBanner(null as unknown as readonly ActiveLimitJumpItem[], tEn, vi.fn()),
    ).toBe(nothing);
  });

  it("renders singular banner without redundant aria-label and falls back cleanly for blank label/value_display", () => {
    const onJump = vi.fn();
    const item: ActiveLimitJumpItem = {
      scopeId: "e1",
      scopeLabel: "Tent Alpha",
      groupKey: "exhaust",
      row: makeSettingsRow({ key: "max_exhaust_speed", label: "   ", value_display: "   " }),
    };
    const { shadow } = mountInShadow(renderActiveLimitsBanner([item], tEn, onJump));
    const banner = shadow.querySelector<HTMLElement>("[data-active-limits-banner]")!;
    expect(banner.getAttribute("role")).toBe("region");
    expect(banner.getAttribute("aria-label")).toBe("Active limits");
    expect(shadow.querySelector(".sh-limits-heading")?.textContent?.trim()).toBe(
      tEn("active_limits_banner_one"),
    );
    const chip = shadow.querySelector<HTMLButtonElement>('[data-jump-limit="max_exhaust_speed"]')!;
    expect(chip.textContent?.trim()).toBe("max_exhaust_speed");
    expect(chip.hasAttribute("aria-label")).toBe(false);
    chip.click();
    expect(onJump).toHaveBeenCalledWith(item);
    assertCleanNavigationAria(shadow);
  });

  it("renders plural banner and disambiguates cross-scope chips with WCAG 2.5.3 compliant aria-label", () => {
    const onJump = vi.fn();
    const items: ActiveLimitJumpItem[] = [
      {
        scopeId: "e1",
        scopeLabel: "Tent Alpha",
        groupKey: "exhaust",
        row: makeSettingsRow({
          key: "max_exhaust_speed",
          label: "Max exhaust",
          value_display: "80%",
        }),
      },
      {
        scopeId: "e2",
        scopeLabel: "Tent Beta",
        groupKey: "exhaust",
        row: makeSettingsRow({
          key: "max_exhaust_speed",
          label: "Max exhaust",
          value_display: "75%",
        }),
      },
      {
        scopeId: "e3",
        scopeLabel: "   ",
        groupKey: "exhaust",
        row: makeSettingsRow({
          key: "min_exhaust_speed",
          label: "Min exhaust",
          value_display: "30%",
        }),
      },
    ];
    const { shadow } = mountInShadow(renderActiveLimitsBanner(items, tDe, onJump));
    expect(shadow.querySelector(".sh-limits-heading")?.textContent?.trim()).toBe(
      tDe("active_limits_banner_many", { count: 3 }),
    );
    const chips = [...shadow.querySelectorAll<HTMLButtonElement>(".sh-limit-jump")];
    expect(chips).toHaveLength(3);
    expect(chips[0].textContent?.trim()).toBe("Max exhaust (80%)");
    expect(chips[0].getAttribute("aria-label")).toBe("Max exhaust (80%) — Tent Alpha");
    expect(chips[1].getAttribute("aria-label")).toBe("Max exhaust (75%) — Tent Beta");
    // Blank scopeLabel omits aria-label instead of appending a trailing dash.
    expect(chips[2].hasAttribute("aria-label")).toBe(false);
    chips[1].click();
    expect(onJump).toHaveBeenCalledWith(items[1]);
    assertCleanNavigationAria(shadow);
  });
});

describe("collectRailData — bucket ordering, shared Lung Room extraction, and defensive guards", () => {
  it("extracts shared Lung Room jump, omits empty bucket, and gates limits tab on finite positive counts", () => {
    const sharedLr = makeSharedLungRoom();
    const box = makeSettingsGrowbox({
      entry_id: "entry_a",
      groups: [
        makeSettingsGroup({ key: "exhaust", title: "Exhaust", configured: true }),
        makeSettingsGroup({
          key: "lung_room",
          title: "Lung Room",
          configured: true,
          room_key: "grow_room",
          shared_tents: ["Tent Alpha", "Tent Beta"],
        }),
        makeSettingsGroup({ key: "curing", title: "Curing", configured: false }),
      ],
    });

    const dataNormal = collectRailData(box, [sharedLr], 0);
    expect(dataNormal.sharedLungRoomJump).toBe(sharedLr);
    expect(dataNormal.navBuckets.map((b) => b.bucket.id)).toEqual(["control"]);
    expect(dataNormal.tabIds).toEqual(["changed", "group:exhaust"]);

    // Non-finite / negative / fractional < 1 counts do NOT enable the limits tab.
    for (const badCount of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -3,
      0.5,
    ]) {
      expect(collectRailData(box, [sharedLr], badCount).tabIds).toEqual([
        "changed",
        "group:exhaust",
      ]);
    }

    // Positive finite count or forceShowLimitsTab enables limits tab first.
    expect(collectRailData(box, [sharedLr], 2.4).tabIds).toEqual([
      "limits",
      "changed",
      "group:exhaust",
    ]);
    expect(collectRailData(box, [sharedLr], 0, true).tabIds).toEqual([
      "limits",
      "changed",
      "group:exhaust",
    ]);
  });

  it("handles malformed groups/sharedLungRooms arrays and non-string group keys safely", () => {
    const malformedBox = makeSettingsGrowbox({
      groups: null as unknown as SettingsGroupPayload[],
    });
    const res = collectRailData(malformedBox, null as unknown as readonly SharedLungRoomScope[], 0);
    expect(res.navBuckets).toEqual([]);
    expect(res.sharedLungRoomJump).toBeNull();
    expect(res.tabIds).toEqual(["changed"]);

    const oddKeyBox = makeSettingsGrowbox({
      groups: [
        makeSettingsGroup({
          key: null as unknown as string,
          title: "Odd",
          configured: true,
        }),
      ],
    });
    const oddRes = collectRailData(oddKeyBox, [], 0);
    expect(oddRes.tabIds).toEqual(["changed", "group:"]);
  });
});

describe("renderCategoryRail & renderMobileCategoryBar — ARIA, roving tabindex (LTR/RTL), finite badges, and fallbacks", () => {
  function makeRailFixture() {
    const sharedLr = makeSharedLungRoom();
    const limitGroup = makeSettingsGroup({
      key: "exhaust",
      title: "Exhaust",
      icon: "mdi:fan",
      modified_count: 3,
      rows: [
        makeSettingsRow({ key: "max_exhaust_speed", is_active_limit: true }),
        makeSettingsRow({ key: "min_exhaust_speed", is_active_limit: false }),
      ],
    });
    const modifiedGroup = makeSettingsGroup({
      key: "limits",
      title: "Custom Limits Group",
      icon: "   ",
      modified_count: 2.8,
      rows: [makeSettingsRow({ key: "r1", is_active_limit: false })],
    });
    const weirdKeyGroup = makeSettingsGroup({
      key: "my group/1",
      title: "   ",
      icon: "",
      modified_count: Number.POSITIVE_INFINITY,
      rows: null as unknown as SettingsGroupPayload["rows"],
    });
    const growbox = makeSettingsGrowbox({
      groups: [
        limitGroup,
        modifiedGroup,
        weirdKeyGroup,
        makeSettingsGroup({
          key: "lung_room",
          title: "Lung Room",
          configured: true,
          room_key: "grow_room",
          shared_tents: ["Tent Alpha", "Tent Beta"],
        }),
      ],
    });
    const railData = collectRailData(growbox, [sharedLr], 1);
    const unconfigured = [
      makeSettingsGroup({
        key: "curing",
        title: "Curing Containers",
        configured: false,
        deep_link: "/config/integrations/integration/kraut_control",
      }),
    ];
    return { sharedLr, railData, unconfigured };
  }

  function makeRailCtx(overrides: Partial<CategoryRailContext> = {}): CategoryRailContext {
    const { railData, unconfigured } = makeRailFixture();
    return {
      railData,
      activeNavId: "group:exhaust",
      scopeModifiedCount: 4,
      scopeActiveLimitCount: 1,
      forceShowLimitsTab: false,
      unconfiguredGroups: unconfigured,
      t: tEn,
      onSelectNav: vi.fn(),
      onSelectScope: vi.fn(),
      onDeepLinkClick: vi.fn(),
      ...overrides,
    };
  }

  it("renders valid vertical tablist with aria-hidden section dividers, collision-free tab IDs, finite badges, and unconfigured modules", () => {
    const onSelectNav = vi.fn();
    const onSelectScope = vi.fn();
    const onDeepLinkClick = vi.fn();
    const { shadow } = mountInShadow(
      html`
        ${renderCategoryRail(
          makeRailCtx({
            activeNavId: "group:limits",
            scopeModifiedCount: 4.9,
            scopeActiveLimitCount: 1.9,
            onSelectNav,
            onSelectScope,
            onDeepLinkClick,
          }),
        )}
        <div id="sh-detail-panel" role="tabpanel"></div>
      `,
    );

    const aside = shadow.querySelector("aside.sh-rail");
    expect(aside?.getAttribute("aria-label")).toBe("Settings categories");
    const tablist = shadow.querySelector('[role="tablist"]');
    expect(tablist?.getAttribute("aria-orientation")).toBe("vertical");
    expect(tablist?.getAttribute("aria-label")).toBe("Settings categories");

    // Decorative section headers inside role="tablist" carry aria-hidden="true".
    const dividers = [...shadow.querySelectorAll(".sh-rail-section-label")];
    expect(dividers.length).toBeGreaterThanOrEqual(2);
    for (const divider of dividers) {
      expect(divider.getAttribute("aria-hidden")).toBe("true");
    }

    const tabs = [...shadow.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((t) => t.getAttribute("data-nav-tab"))).toEqual([
      "limits",
      "changed",
      "group:exhaust",
      "group:limits",
      "group:my group/1",
    ]);

    // Reserved group key `group:limits` does not collide with overview `limits` tab ID.
    expect(tabs[0].id).toBe("sh-nav-tab-limits");
    expect(tabs[1].id).toBe("sh-nav-tab-changed");
    expect(tabs[2].id).toBe("sh-nav-tab-exhaust");
    expect(tabs[3].id).toBe(navTabDomId("group:limits"));
    expect(tabs[3].id).not.toBe("sh-nav-tab-limits");
    expect(tabs[4].id).toBe(navTabDomId("group:my group/1"));
    for (const tab of tabs) {
      expect(tab.id).toMatch(/^[a-zA-Z0-9_-]+$/);
      expect(tab.getAttribute("aria-controls")).toBe("sh-detail-panel");
    }

    // Active selection & single roving tabstop.
    expect(tabs.filter((t) => t.getAttribute("tabindex") === "0")).toEqual([tabs[3]]);
    expect(tabs.filter((t) => t.getAttribute("aria-selected") === "true")).toEqual([tabs[3]]);

    // Badge counts: limits=1 (warn), changed=4, exhaust=1 (limitCount wins over modified_count),
    // custom limits group=2 (floored), weirdKeyGroup=none (Infinity guarded to 0), fallback icon/title applied.
    expect(tabs[0].classList.contains("is-warn")).toBe(true);
    expect(tabs[0].querySelector(".sh-rail-count")?.textContent?.trim()).toBe("1");
    expect(tabs[1].querySelector(".sh-rail-count")?.textContent?.trim()).toBe("4");
    expect(tabs[2].querySelector(".sh-rail-count.is-warn")?.textContent?.trim()).toBe("1");
    expect(tabs[3].querySelector(".sh-rail-count")?.textContent?.trim()).toBe("2");
    expect(tabs[3].querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:cog-outline");
    expect(tabs[4].querySelector(".sh-rail-count")).toBeNull();
    expect(tabs[4].querySelector(".sh-rail-label")?.textContent?.trim()).toBe("my group/1");

    // Click handlers for overview tabs, group tabs, shared lung room jump, and unconfigured link.
    tabs[0].click();
    tabs[1].click();
    tabs[2].click();
    expect(onSelectNav.mock.calls).toEqual([["limits"], ["changed"], ["group:exhaust"]]);

    const jumpBtn = shadow.querySelector<HTMLButtonElement>(".sh-rail-jump")!;
    expect(jumpBtn.textContent?.trim()).toBe("Open Grow Room");
    jumpBtn.click();
    expect(onSelectScope).toHaveBeenCalledWith("lung_room:grow_room");

    shadow.querySelector<HTMLAnchorElement>(".sh-unconfigured-item .sh-link-btn")!.click();
    expect(onDeepLinkClick).toHaveBeenCalledWith(
      expect.any(MouseEvent),
      "/config/integrations/integration/kraut_control",
    );

    assertCleanNavigationAria(shadow);
  });

  it("preserves a keyboard tabstop when activeNavId is absent, handles forceShowLimitsTab with 0 limits, and handles non-finite counts", () => {
    const { railData } = makeRailFixture();
    // Stale activeNavId + railData.tabIds out of sync with showLimitsTab=true (via forceShowLimitsTab).
    const driftedRailData: RailData = {
      ...railData,
      tabIds: ["changed"],
      sharedLungRoomJump: null,
    };
    const { shadow } = mountInShadow(
      renderCategoryRail(
        makeRailCtx({
          railData: driftedRailData,
          activeNavId: "group:nonexistent",
          scopeModifiedCount: Number.NaN,
          scopeActiveLimitCount: Number.NEGATIVE_INFINITY,
          forceShowLimitsTab: true,
          unconfiguredGroups: [],
        }),
      ),
    );
    const tabs = [...shadow.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs[0].getAttribute("data-nav-tab")).toBe("limits");
    expect(tabs[0].classList.contains("is-warn")).toBe(false);
    expect(tabs[0].querySelector(".sh-rail-count")).toBeNull();
    expect(tabs[1].querySelector(".sh-rail-count")).toBeNull();
    // First rendered tab becomes the sole tabindex="0" entry point when activeNavId is missing.
    expect(tabs.filter((t) => t.getAttribute("tabindex") === "0")).toEqual([tabs[0]]);
    expect(tabs.filter((t) => t.getAttribute("aria-selected") === "true")).toEqual([]);
    expect(shadow.querySelector(".sh-rail-jump")).toBeNull();
    assertCleanNavigationAria(shadow);

    // Malformed railData.navBuckets & sharedLungRoomJump=undefined still render Changed tab with tabindex="0".
    const { shadow: fallbackShadow } = mountInShadow(
      renderCategoryRail(
        makeRailCtx({
          railData: {
            navBuckets: null as unknown as RailData["navBuckets"],
            sharedLungRoomJump: undefined as unknown as SharedLungRoomScope | null,
            tabIds: [],
          },
          activeNavId: "changed",
          scopeModifiedCount: 0,
          scopeActiveLimitCount: 0,
          forceShowLimitsTab: false,
          unconfiguredGroups: [],
        }),
      ),
    );
    const onlyTabs = [...fallbackShadow.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(onlyTabs).toHaveLength(1);
    expect(onlyTabs[0].getAttribute("data-nav-tab")).toBe("changed");
    expect(onlyTabs[0].getAttribute("tabindex")).toBe("0");
    expect(onlyTabs[0].getAttribute("aria-selected")).toBe("true");
    assertCleanNavigationAria(fallbackShadow);
  });

  it("supports LTR & RTL roving tabindex navigation from focused tab, tablist container, and stale activeNavId", () => {
    const onSelectNav = vi.fn();
    const { shadow } = mountInShadow(
      renderCategoryRail(
        makeRailCtx({
          activeNavId: "group:exhaust",
          scopeActiveLimitCount: 1,
          onSelectNav,
        }),
      ),
    );
    const tablist = shadow.querySelector<HTMLElement>('[role="tablist"]')!;
    const tabs = [...shadow.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    // Tab order: ["limits", "changed", "group:exhaust", "group:limits", "group:my group/1"]

    // 1. Keydown on tablist directly uses activeNavId ("group:exhaust", index 2) -> ArrowDown moves to index 3.
    tablist.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
    );
    expect(onSelectNav).toHaveBeenLastCalledWith("group:limits");
    expect(shadow.activeElement).toBe(tabs[3]);

    // 2. Keydown dispatched from a child span inside a focused tab (tabs[1] = "changed") uses focused tab as origin!
    const labelSpan = tabs[1].querySelector<HTMLElement>(".sh-rail-label")!;
    labelSpan.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
    );
    expect(onSelectNav).toHaveBeenLastCalledWith("group:exhaust");
    expect(shadow.activeElement).toBe(tabs[2]);

    // 3. Home / End / ArrowUp wrapping.
    tabs[0].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
    );
    expect(onSelectNav).toHaveBeenLastCalledWith("group:my group/1");
    expect(shadow.activeElement).toBe(tabs[4]);

    tabs[4].dispatchEvent(
      new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }),
    );
    expect(onSelectNav).toHaveBeenLastCalledWith("limits");
    expect(shadow.activeElement).toBe(tabs[0]);

    tabs[0].dispatchEvent(
      new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }),
    );
    expect(onSelectNav).toHaveBeenLastCalledWith("group:my group/1");
    expect(shadow.activeElement).toBe(tabs[4]);

    // 4. Modifier keys & unhandled keys do not fire onSelectNav.
    const callsBefore = onSelectNav.mock.calls.length;
    tabs[2].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", ctrlKey: true, bubbles: true }),
    );
    tabs[2].dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(onSelectNav).toHaveBeenCalledTimes(callsBefore);

    // 5. RTL mirroring: ArrowLeft moves forward, ArrowRight moves backward; ArrowDown stays forward.
    document.documentElement.dir = "rtl";
    const rtlSelect = vi.fn();
    const { shadow: rtlShadow } = mountInShadow(
      renderCategoryRail(
        makeRailCtx({
          activeNavId: "changed",
          scopeActiveLimitCount: 1,
          onSelectNav: rtlSelect,
        }),
      ),
      { dir: "rtl" },
    );
    const rtlTabs = [...rtlShadow.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    rtlTabs[1].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }),
    );
    expect(rtlSelect).toHaveBeenLastCalledWith("group:exhaust");
    expect(rtlShadow.activeElement).toBe(rtlTabs[2]);

    rtlTabs[1].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
    );
    expect(rtlSelect).toHaveBeenLastCalledWith("limits");
    expect(rtlShadow.activeElement).toBe(rtlTabs[0]);

    rtlTabs[1].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
    );
    expect(rtlSelect).toHaveBeenLastCalledWith("group:exhaust");
    expect(rtlShadow.activeElement).toBe(rtlTabs[2]);

    // 6. Stale activeNavId fallback + safe focus when DOM tabs were externally removed.
    const staleSelect = vi.fn();
    const { shadow: staleShadow } = mountInShadow(
      renderCategoryRail(
        makeRailCtx({
          activeNavId: "group:gone",
          scopeActiveLimitCount: 0,
          forceShowLimitsTab: false,
          onSelectNav: staleSelect,
        }),
      ),
    );
    const staleTablist = staleShadow.querySelector<HTMLElement>('[role="tablist"]')!;
    // Remove last button to verify optional chaining on focus() handles DOM mismatch safely.
    const staleTabs = [...staleShadow.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    staleTabs.at(-1)?.remove();
    staleTablist.dispatchEvent(
      new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }),
    );
    expect(staleSelect).toHaveBeenLastCalledWith("group:my group/1");

    // Non-string key on group inside railData.navBuckets still renders cleanly.
    const { shadow: oddKeyShadow } = mountInShadow(
      renderCategoryRail(
        makeRailCtx({
          railData: {
            navBuckets: [
              {
                bucket: { id: "system", labelKey: "nav_section_system", groupKeys: [] },
                groups: [
                  makeSettingsGroup({
                    key: null as unknown as string,
                    title: "Fallback",
                    icon: "mdi:cog",
                  }),
                ],
              },
            ],
            sharedLungRoomJump: null,
            tabIds: ["changed", "group:"],
          },
          activeNavId: "group:",
          scopeActiveLimitCount: 0,
          unconfiguredGroups: [],
        }),
      ),
    );
    expect(oddKeyShadow.querySelector('[data-nav-tab="group:"]')).not.toBeNull();
  });

  it("renders mobile category select with finite counts, live() sync, fallback jump names, and WCAG 2.5.3 jump aria-label", () => {
    const onSelectNav = vi.fn();
    const onSelectScope = vi.fn();
    const ctx = makeRailCtx({
      activeNavId: "limits",
      scopeModifiedCount: 3.7,
      scopeActiveLimitCount: 2.2,
      t: tDe,
      onSelectNav,
      onSelectScope,
    });
    const { shadow, rerender } = mountInShadow(renderMobileCategoryBar(ctx));
    const select = shadow.querySelector<HTMLSelectElement>("[data-mobile-category-select]")!;
    expect(select.getAttribute("aria-label")).toBe(tDe("nav_categories_label"));
    expect(select.value).toBe("limits");

    const options = [...select.querySelectorAll("option")].map((o) => ({
      value: o.value,
      text: o.textContent?.trim(),
    }));
    expect(options).toEqual([
      { value: "limits", text: "Aktiv begrenzt (2)" },
      { value: "changed", text: "Geändert (3)" },
      { value: "group:exhaust", text: "Exhaust (3)" },
      { value: "group:limits", text: "Custom Limits Group (2)" },
      { value: "group:my group/1", text: "my group/1" },
    ]);

    // DOM drift snaps back via live().
    select.value = "changed";
    rerender(renderMobileCategoryBar(ctx));
    expect(select.value).toBe("limits");

    // User selection triggers onSelectNav.
    select.value = "group:exhaust";
    select.dispatchEvent(new Event("change"));
    expect(onSelectNav).toHaveBeenCalledWith("group:exhaust");

    // Mobile jump button carries WCAG 2.5.3 aria-label containing visible room name.
    const jumpBtn = shadow.querySelector<HTMLButtonElement>(
      '[data-jump-scope="lung_room:grow_room"]',
    )!;
    expect(jumpBtn.textContent?.trim()).toBe("Grow Room");
    expect(jumpBtn.getAttribute("aria-label")).toBe("Grow Room öffnen");
    jumpBtn.click();
    expect(onSelectScope).toHaveBeenCalledWith("lung_room:grow_room");
    assertCleanNavigationAria(shadow);

    // Fallback jump labels: blank name -> roomKey -> scopeId; forceShowLimitsTab with 0 count; non-array navBuckets.
    const { shadow: roomKeyShadow } = mountInShadow(
      renderMobileCategoryBar(
        makeRailCtx({
          railData: {
            navBuckets: [
              {
                bucket: { id: "system", labelKey: "nav_section_system", groupKeys: [] },
                groups: [
                  makeSettingsGroup({
                    key: null as unknown as string,
                    title: "Misc",
                    modified_count: 0,
                  }),
                ],
              },
            ],
            sharedLungRoomJump: makeSharedLungRoom({ name: "   ", roomKey: "basement_lr" }),
            tabIds: ["limits", "changed"],
          },
          activeNavId: "changed",
          scopeModifiedCount: Number.NaN,
          scopeActiveLimitCount: 0,
          forceShowLimitsTab: true,
        }),
      ),
    );
    expect(roomKeyShadow.querySelector('option[value="limits"]')?.textContent?.trim()).toBe(
      "Active limits",
    );
    expect(roomKeyShadow.querySelector('option[value="changed"]')?.textContent?.trim()).toBe(
      "Changed",
    );
    expect(roomKeyShadow.querySelector('option[value="group:"]')?.textContent?.trim()).toBe("Misc");
    const rkJump = roomKeyShadow.querySelector<HTMLButtonElement>("[data-jump-scope]")!;
    expect(rkJump.textContent?.trim()).toBe("basement_lr");
    expect(rkJump.getAttribute("aria-label")).toBe("Open basement_lr");
    assertCleanNavigationAria(roomKeyShadow);

    // Blank name AND blank roomKey fall back to scopeId; absent jump omits button; malformed navBuckets handled.
    const { shadow: scopeIdShadow } = mountInShadow(
      renderMobileCategoryBar(
        makeRailCtx({
          railData: {
            navBuckets: null as unknown as RailData["navBuckets"],
            sharedLungRoomJump: makeSharedLungRoom({
              name: "",
              roomKey: "  ",
              scopeId: "lung_room:fallback_scope",
            }),
            tabIds: [],
          },
          activeNavId: "changed",
          scopeModifiedCount: 0,
          scopeActiveLimitCount: 0,
        }),
      ),
    );
    expect(scopeIdShadow.querySelector('option[value="limits"]')).toBeNull();
    expect(scopeIdShadow.querySelector("[data-jump-scope]")?.textContent?.trim()).toBe(
      "lung_room:fallback_scope",
    );
    assertCleanNavigationAria(scopeIdShadow);

    const { shadow: noJumpShadow } = mountInShadow(
      renderMobileCategoryBar(
        makeRailCtx({
          railData: {
            navBuckets: [],
            sharedLungRoomJump: undefined as unknown as SharedLungRoomScope | null,
            tabIds: ["changed"],
          },
          activeNavId: "changed",
          scopeModifiedCount: 0,
          scopeActiveLimitCount: 0,
        }),
      ),
    );
    expect(noJumpShadow.querySelector("[data-jump-scope]")).toBeNull();
    assertCleanNavigationAria(noJumpShadow);
  });

  it("renders accessible overflow menu with ArrowDown/Escape keyboard triggers and localized labels", () => {
    const onToggleOverflow = vi.fn();
    const onCloseOverflow = vi.fn();
    const onResetFilters = vi.fn();
    const onReportIssue = vi.fn();
    const onTogglePortability = vi.fn();
    const onDeepLinkClick = vi.fn();
    const box = makeSettingsGrowbox({ entry_id: "e_ov", name: "Overflow Tent" });

    // Closed state: button renders with German label, menu panel absent
    const closed = mountInShadow(
      renderTopChrome(
        makeTopChromeCtx({
          lang: "de",
          t: tDe,
          activeGrowbox: box,
          overflowOpen: false,
          onToggleOverflow,
          onCloseOverflow,
        }),
      ),
    );
    const closedBtn = closed.shadow.querySelector<HTMLButtonElement>(
      "[data-overflow-menu-toggle]",
    )!;
    expect(closedBtn.getAttribute("aria-label")).toBe("Weitere Aktionen");
    expect(closedBtn.getAttribute("aria-expanded")).toBe("false");
    expect(closed.shadow.querySelector('[role="menu"]')).toBeNull();

    // ArrowDown on closed trigger invokes onToggleOverflow(true); Escape on closed is ignored
    closedBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(onToggleOverflow).toHaveBeenCalledWith(true);
    closedBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onCloseOverflow).not.toHaveBeenCalled();

    // Open state with all 4 items + divider; ArrowDown focuses first enabled item; Escape closes
    const open = mountInShadow(
      renderTopChrome(
        makeTopChromeCtx({
          lang: "en",
          t: tEn,
          activeGrowbox: box,
          drawerOpen: true,
          overflowOpen: true,
          hasResettableFilters: true,
          reportingIssue: true,
          integrationUrl: "/config/integrations/integration/kraut_control",
          onToggleOverflow,
          onCloseOverflow,
          onResetFilters,
          onReportIssue,
          onTogglePortability,
          onDeepLinkClick,
        }),
      ),
    );
    const openBtn = open.shadow.querySelector<HTMLButtonElement>("[data-overflow-menu-toggle]")!;
    expect(openBtn.getAttribute("aria-label")).toBe("More actions");
    expect(openBtn.getAttribute("aria-expanded")).toBe("true");
    expect(open.shadow.querySelector("hr.kc-menu-divider")).not.toBeNull();
    const items = [...open.shadow.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items).toHaveLength(4);
    openBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(open.shadow.activeElement).toBe(items[0]);
    openBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onCloseOverflow).toHaveBeenCalledTimes(1);

    // Click each enabled menu item -> invokes handler & closes
    items[0].click();
    expect(onTogglePortability).toHaveBeenCalledWith(box);
    items[1].click();
    expect(onResetFilters).toHaveBeenCalledTimes(1);
    items[3].click();
    expect(onDeepLinkClick).toHaveBeenCalledWith(
      expect.any(MouseEvent),
      "/config/integrations/integration/kraut_control",
    );
    assertCleanNavigationAria(open.shadow);
  });
});
