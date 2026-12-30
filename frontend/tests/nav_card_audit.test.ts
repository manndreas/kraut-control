/**
 * Deep behavioral, security, accessibility, lifecycle, and CSS design-system
 * verification suite for `frontend/src/cards/nav/nav-card.ts`.
 */

import type { CSSResultGroup } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cardMeta } from "../src/cards/meta.ts";
import {
  formatDevicesNavSubtitle,
  formatFaultBadgeLabel,
  formatJournalNavSubtitle,
  isCurrentNavigationPath,
  KrautControlNavCard,
  type NavCardConfig,
  sanitizeNavPath,
} from "../src/cards/nav/nav-card.ts";
import { ACTIVE_GROWBOX_STORAGE_KEY, readLastActiveGrowbox } from "../src/shared/nav_handoff.ts";
import { KC_TOKENS } from "../src/styles/tokens.ts";
import type { HomeAssistant, NavSummaryPayload } from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makeNavSummaryPayload } from "./fixtures/payloads.ts";

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

interface HaThemePalette {
  readonly name: string;
  readonly cardBg: Rgb;
  readonly vars: Readonly<Record<string, string>>;
}

const HA_THEMES: readonly HaThemePalette[] = [
  {
    name: "HA Light (#f0f0f0)",
    cardBg: [255, 255, 255],
    vars: {
      "--ha-card-background": "#ffffff",
      "--card-background-color": "#ffffff",
      "--secondary-background-color": "#f0f0f0",
      "--primary-text-color": "#212121",
      "--secondary-text-color": "#727272",
      "--divider-color": "rgba(0, 0, 0, 0.12)",
      "--primary-color": "#03a9f4",
      "--warning-color": "#ffa600",
      "--error-color": "#db4437",
    },
  },
  {
    name: "HA Core Light (#e5e5e5)",
    cardBg: [255, 255, 255],
    vars: {
      "--ha-card-background": "#ffffff",
      "--card-background-color": "#ffffff",
      "--secondary-background-color": "#e5e5e5",
      "--primary-text-color": "#212121",
      "--secondary-text-color": "#727272",
      "--divider-color": "rgba(0, 0, 0, 0.12)",
      "--primary-color": "#03a9f4",
      "--warning-color": "#ffa600",
      "--error-color": "#db4437",
    },
  },
  {
    name: "HA Dark (#282828)",
    cardBg: [28, 28, 28],
    vars: {
      "--ha-card-background": "#1c1c1c",
      "--card-background-color": "#1c1c1c",
      "--secondary-background-color": "#282828",
      "--primary-text-color": "#e1e1e1",
      "--secondary-text-color": "#9b9b9b",
      "--divider-color": "rgba(225, 225, 225, 0.14)",
      "--primary-color": "#03a9f4",
      "--warning-color": "#ffa600",
      "--error-color": "#db4437",
    },
  },
];

function flattenCss(styles: CSSResultGroup | unknown): string {
  if (!styles) return "";
  if (Array.isArray(styles)) {
    return styles.map((item) => flattenCss(item)).join("\n");
  }
  if (typeof styles === "object" && "cssText" in styles && typeof styles.cssText === "string") {
    return styles.cssText;
  }
  return "";
}

function getNavOwnCss(): string {
  const styles = KrautControlNavCard.styles;
  expect(Array.isArray(styles)).toBe(true);
  const list = styles as readonly unknown[];
  return flattenCss(list[list.length - 1]);
}

function stripCssComments(cssText: string): string {
  return cssText.replace(/\/\*[\s\S]*?\*\//g, "");
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts;
}

function parseHex(hex: string): Rgba {
  const raw = hex.slice(1);
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
    1,
  ];
}

function resolveVarRefs(expr: string, env: Readonly<Record<string, string>>, depth = 0): string {
  expect(depth).toBeLessThan(12);
  let out = expr;
  while (out.includes("var(")) {
    const idx = out.indexOf("var(");
    let paren = 0;
    let end = -1;
    for (let i = idx + 3; i < out.length; i += 1) {
      if (out[i] === "(") paren += 1;
      else if (out[i] === ")") {
        paren -= 1;
        if (paren === 0) {
          end = i;
          break;
        }
      }
    }
    expect(end).toBeGreaterThan(idx);
    const parts = splitTopLevelCommas(out.slice(idx + 4, end));
    const varName = parts[0];
    const fallback = parts.slice(1).join(", ");
    const resolved = Object.hasOwn(env, varName)
      ? resolveVarRefs(env[varName], env, depth + 1)
      : resolveVarRefs(fallback, env, depth + 1);
    expect(resolved.length).toBeGreaterThan(0);
    out = `${out.slice(0, idx)}${resolved}${out.slice(end + 1)}`;
  }
  return out.trim();
}

function evalCssColor(expr: string, env: Readonly<Record<string, string>>): Rgba {
  const resolved = resolveVarRefs(expr, env).trim();
  if (resolved === "transparent") return [0, 0, 0, 0];
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(resolved)) return parseHex(resolved);
  const rgbaMatch =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(resolved);
  if (rgbaMatch) {
    return [
      Number.parseFloat(rgbaMatch[1]),
      Number.parseFloat(rgbaMatch[2]),
      Number.parseFloat(rgbaMatch[3]),
      rgbaMatch[4] === undefined ? 1 : Number.parseFloat(rgbaMatch[4]),
    ];
  }
  if (resolved.startsWith("color-mix(") && resolved.endsWith(")")) {
    const args = splitTopLevelCommas(resolved.slice("color-mix(".length, -1));
    expect(args[0]).toBe("in srgb");
    const parseArg = (raw: string): { color: Rgba; pct: number | null } => {
      const m = /^(.*?)\s+([\d.]+)%$/.exec(raw);
      if (m) return { color: evalCssColor(m[1], env), pct: Number.parseFloat(m[2]) / 100 };
      return { color: evalCssColor(raw, env), pct: null };
    };
    const a = parseArg(args[1]);
    const b = parseArg(args[2]);
    const p1 = a.pct ?? (b.pct !== null ? 1 - b.pct : 0.5);
    const p2 = b.pct ?? 1 - p1;
    const sum = p1 + p2;
    const w1 = p1 / sum;
    const w2 = p2 / sum;
    const alpha = a.color[3] * w1 + b.color[3] * w2;
    if (alpha <= 0) return [0, 0, 0, 0];
    return [
      (a.color[0] * a.color[3] * w1 + b.color[0] * b.color[3] * w2) / alpha,
      (a.color[1] * a.color[3] * w1 + b.color[1] * b.color[3] * w2) / alpha,
      (a.color[2] * a.color[3] * w1 + b.color[2] * b.color[3] * w2) / alpha,
      alpha,
    ];
  }
  throw new Error(`Unsupported CSS color expression: ${resolved}`);
}

function compositeOver(fg: Rgba, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, fg[3]));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function relativeLuminance([r, g, b]: Rgb): number {
  const lin = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractKcTokens(): Record<string, string> {
  const clean = stripCssComments(KC_TOKENS.cssText);
  const match = /:host\s*\{([^}]*)\}/.exec(clean);
  expect(match).not.toBeNull();
  const out: Record<string, string> = {};
  for (const m of match![1].matchAll(/(--kc-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim().replace(/\s+/g, " ");
  }
  return out;
}

function setBrowserLocation(url: string): void {
  window.history.replaceState(null, "", url);
}

afterEach(() => {
  cleanupDom();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  try {
    window.sessionStorage?.removeItem(ACTIVE_GROWBOX_STORAGE_KEY);
  } catch {
    // Ignore restricted sessionStorage in stubbed environments.
  }
  setBrowserLocation("/");
});

describe("nav-card navigation security and path sanitization", () => {
  it("sanitizes safe Lovelace paths and rejects schemes, protocol-relative, backslash, whitespace, and control chars", () => {
    expect(sanitizeNavPath("growbox-andi-journal")).toBe("growbox-andi-journal");
    expect(sanitizeNavPath("  /kraut-control/tent-devices  ")).toBe("/kraut-control/tent-devices");
    expect(sanitizeNavPath("/kraut-control/journal?tab=photos#top")).toBe(
      "/kraut-control/journal?tab=photos#top",
    );

    const rejected: readonly unknown[] = [
      undefined,
      null,
      42,
      {},
      "",
      "   ",
      "//evil.example/phish",
      "///sub/view",
      "/\\evil.example/x",
      "\\/evil.example/x",
      "\\\\evil.example/x",
      "javascript:alert(1)",
      "JaVaScRiPt:void(0)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "https://evil.example/login",
      "http://evil.example",
      "blob:https://evil.example/id",
      "file:///etc/passwd",
      "/kraut-control/a\x00b",
      "/kraut-control/a\x1fb",
      "/kraut-control/a\nb",
      "/kraut-control/a\rb",
      "/kraut-control/a\tb",
      "/kraut-control/a\x7fb",
      "/kraut-control/a\u0085b",
      "/kraut-control/a\u009fb",
      "/kraut-control/has space",
      "/kraut-control/a\u00a0b",
    ];
    for (const bad of rejected) {
      expect(sanitizeNavPath(bad), `expected rejection for ${JSON.stringify(bad)}`).toBe("");
    }
  });

  it("fails closed on unsafe config or WS paths without rendering dead buttons or silently redirecting", async () => {
    const pushSpy = vi.spyOn(window.history, "pushState");
    const el = await mountCard(KrautControlNavCard, {
      config: {
        journal_path: "javascript:alert(1)",
        devices_path: "//evil.example/devices",
      },
      hass: createMockHass({
        language: "en",
        payload: makeNavSummaryPayload({
          journal_path: "/kraut-control/safe-journal",
          devices_path: "/kraut-control/safe-devices",
        }),
      }).hass,
    });

    expect(el.shadowRoot!.querySelectorAll("button.nav-row")).toHaveLength(0);
    expect(el.shadowRoot!.querySelector(".kc-empty-state")).not.toBeNull();
    expect(el.getCardSize()).toBe(1);
    expect(pushSpy).not.toHaveBeenCalled();

    // Unsafe or non-string backend payload paths are also rejected when config paths are omitted.
    el.setConfig({ growbox: "Untrusted Backend" });
    el.hass = createMockHass({
      language: "en",
      payload: {
        ...makeNavSummaryPayload({ growbox: "Untrusted Backend" }),
        journal_path: "https://evil.example/phish",
        devices_path: 123 as unknown as string,
      },
    }).hass;
    await settle(el);

    expect(el.shadowRoot!.querySelectorAll("button.nav-row")).toHaveLength(0);
    expect(el.shadowRoot!.querySelector(".kc-empty-state")).not.toBeNull();
  });

  it("remembers the active growbox on click when entry_id is present and skips storage when absent", async () => {
    const pushed: string[] = [];
    vi.spyOn(window.history, "pushState").mockImplementation((_s, _t, url) => {
      pushed.push(String(url ?? ""));
    });

    const el = await mountCard(KrautControlNavCard, {
      config: {
        growbox: "Alpha Tent",
        journal_path: "/kraut-control/alpha-journal",
        devices_path: "/kraut-control/alpha-devices",
      },
      hass: createMockHass({
        language: "en",
        payload: makeNavSummaryPayload({
          entry_id: "entry_alpha",
          growbox: "Alpha Tent",
        }),
      }).hass,
    });

    const journalBtn = el.shadowRoot!.querySelector<HTMLButtonElement>(
      'button[data-nav="journal"]',
    );
    expect(journalBtn).not.toBeNull();
    journalBtn!.click();
    expect(pushed).toEqual(["/kraut-control/alpha-journal"]);
    expect(readLastActiveGrowbox()).toEqual({ entryId: "entry_alpha", growbox: "Alpha Tent" });

    // Without entry_id, navigation still succeeds without clobbering stored active growbox.
    window.sessionStorage.removeItem(ACTIVE_GROWBOX_STORAGE_KEY);
    el.setConfig({
      growbox: "Nameless",
      devices_path: "/kraut-control/nameless-devices",
    });
    el.hass = createMockHass({
      language: "en",
      payload: {
        found: true,
        language: "en",
        run_day: 2,
        devices_total: 1,
        devices_active: 1,
      },
    }).hass;
    await settle(el);

    const devicesBtn = el.shadowRoot!.querySelector<HTMLButtonElement>(
      'button[data-nav="devices"]',
    );
    expect(devicesBtn).not.toBeNull();
    devicesBtn!.click();
    expect(pushed).toEqual(["/kraut-control/alpha-journal", "/kraut-control/nameless-devices"]);
    expect(readLastActiveGrowbox()).toBeNull();
  });
});

describe("nav-card aria-current and route listener lifecycle", () => {
  it("evaluates isCurrentNavigationPath across relative, absolute, trailing-slash, query, hash, and unsafe targets", () => {
    expect(isCurrentNavigationPath("/kraut-control/tent-journal", "tent-journal")).toBe(true);
    expect(
      isCurrentNavigationPath("/kraut-control/tent-journal/", "/kraut-control/tent-journal"),
    ).toBe(true);
    expect(
      isCurrentNavigationPath("kraut-control/tent-journal", "/kraut-control/tent-journal#top"),
    ).toBe(true);
    expect(isCurrentNavigationPath("", "/")).toBe(true);
    expect(isCurrentNavigationPath("   ", "/")).toBe(true);
    expect(isCurrentNavigationPath("/kraut-control/tent-main", "tent-journal")).toBe(false);
    expect(
      isCurrentNavigationPath(
        "/kraut-control/tent-journal",
        "/kraut-control/tent-journal?tab=photos",
        "?tab=photos",
      ),
    ).toBe(true);
    expect(
      isCurrentNavigationPath(
        "/kraut-control/tent-journal",
        "/kraut-control/tent-journal?tab=photos",
        "?tab=all",
      ),
    ).toBe(false);
    expect(isCurrentNavigationPath("/kraut-control/tent", "javascript:alert(1)")).toBe(false);
    expect(isCurrentNavigationPath("/kraut-control/tent", "//evil.example/x")).toBe(false);
  });

  it("marks active route with aria-current='page', updates on location-changed/popstate, and cleans up on disconnect", async () => {
    setBrowserLocation("/kraut-control/tent-journal");
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const el = await mountCard(KrautControlNavCard, {
      config: {
        journal_path: "tent-journal",
        devices_path: "tent-devices",
      },
      hass: createMockHass({
        language: "en",
        payload: makeNavSummaryPayload(),
      }).hass,
    });

    const journalBtn = () =>
      el.shadowRoot!.querySelector<HTMLButtonElement>('button[data-nav="journal"]');
    const devicesBtn = () =>
      el.shadowRoot!.querySelector<HTMLButtonElement>('button[data-nav="devices"]');

    expect(journalBtn()?.getAttribute("aria-current")).toBe("page");
    expect(devicesBtn()?.getAttribute("aria-current")).toBeNull();

    // Repeated connectedCallback must not duplicate window route listeners.
    const addsBefore = addSpy.mock.calls.filter(
      ([ev]) => ev === "location-changed" || ev === "popstate",
    ).length;
    el.connectedCallback();
    const addsAfter = addSpy.mock.calls.filter(
      ([ev]) => ev === "location-changed" || ev === "popstate",
    ).length;
    expect(addsAfter).toBe(addsBefore);

    // Same-location event is a no-op (no unnecessary state churn).
    window.dispatchEvent(new CustomEvent("location-changed"));
    await settle(el);
    expect(journalBtn()?.getAttribute("aria-current")).toBe("page");

    // Moving to devices subview updates aria-current via location-changed.
    setBrowserLocation("/kraut-control/tent-devices");
    window.dispatchEvent(new CustomEvent("location-changed"));
    await settle(el);
    expect(journalBtn()?.getAttribute("aria-current")).toBeNull();
    expect(devicesBtn()?.getAttribute("aria-current")).toBe("page");

    // Moving via browser history back/forward updates aria-current via popstate.
    setBrowserLocation("/kraut-control/tent-devices?scope=lung");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await settle(el);
    expect(devicesBtn()?.getAttribute("aria-current")).toBe("page");

    setBrowserLocation("/kraut-control/tent-main");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await settle(el);
    expect(journalBtn()?.getAttribute("aria-current")).toBeNull();
    expect(devicesBtn()?.getAttribute("aria-current")).toBeNull();

    // Disconnecting removes both listeners and ignores subsequent route events.
    el.remove();
    const removedEvents = removeSpy.mock.calls.map(([ev]) => ev);
    expect(removedEvents).toContain("location-changed");
    expect(removedEvents).toContain("popstate");

    // Extra disconnectedCallback call is safely idempotent.
    el.disconnectedCallback();

    setBrowserLocation("/kraut-control/tent-journal");
    window.dispatchEvent(new CustomEvent("location-changed"));
    await settle(el);
    expect(journalBtn()?.getAttribute("aria-current")).toBeNull();
  });

  it("handles missing window or non-string window.location properties safely", () => {
    const el = new KrautControlNavCard();
    vi.stubGlobal("window", undefined);
    expect(() => el.connectedCallback()).not.toThrow();
    expect(() => el.disconnectedCallback()).not.toThrow();

    vi.stubGlobal("window", {
      location: { pathname: 123, search: null },
      addEventListener: undefined,
      removeEventListener: undefined,
    });
    expect(() => el.connectedCallback()).not.toThrow();

    // Attaching with a live window and disconnecting after window is torn down stays safe.
    vi.unstubAllGlobals();
    el.connectedCallback();
    vi.stubGlobal("window", undefined);
    expect(() => el.disconnectedCallback()).not.toThrow();
  });
});

describe("nav-card Object.hasOwn guards, config normalization, and watch-key stability", () => {
  it("normalizes malformed/prototype-inherited configs and guards display-only updates", async () => {
    let wsCalls = 0;
    const hass = createMockHass({
      language: "en",
      callWS: async () => {
        wsCalls += 1;
        return makeNavSummaryPayload({ growbox: "Tent A" });
      },
    }).hass;

    const el = await mountCard(KrautControlNavCard, { settle: false });

    // Non-object / array / primitive configs reset cleanly to {}.
    el.setConfig(null as unknown as NavCardConfig);
    el.setConfig([] as unknown as NavCardConfig);
    el.setConfig("invalid" as unknown as NavCardConfig);

    // Inherited prototype fields are ignored via Object.hasOwn.
    const inherited = Object.create({
      growbox: "Proto Box",
      entity: "sensor.proto",
      journal_path: "/proto-journal",
      show_journal: false,
    }) as NavCardConfig;
    el.setConfig(inherited);
    el.hass = hass;
    await settle(el);
    expect(wsCalls).toBe(1);

    // Non-string/non-boolean own fields never throw in buildStandardWsParams or render.
    el.setConfig({
      growbox: 123 as unknown as string,
      entity: false as unknown as string,
      language: null as unknown as string,
      journal_path: 99 as unknown as string,
      show_journal: "false" as unknown as boolean,
      show_devices: true,
    });
    await settle(el);
    expect(wsCalls).toBe(1);

    // Setting trimmed target triggers resync once; whitespace-equivalent config does not resync.
    el.setConfig({ growbox: "  Tent A  ", journal_path: "j-a", devices_path: "d-a" });
    await settle(el);
    expect(wsCalls).toBe(2);

    el.setConfig({ growbox: "Tent A", journal_path: "j-b", devices_path: "d-b" });
    await settle(el);
    expect(wsCalls).toBe(2);
  });

  it("uses Object.hasOwn on hass.states and status attributes, ignoring prototype keys and malformed actuator lists", async () => {
    let wsCalls = 0;
    const buildHass = (
      states: HomeAssistant["states"],
      payloadOverride: Partial<NavSummaryPayload> = {},
    ): HomeAssistant =>
      createMockHass({
        language: "en",
        states,
        callWS: async () => {
          wsCalls += 1;
          return {
            ...makeNavSummaryPayload({
              status_entity_id: "toString",
              run_day_entity_id: "constructor",
              phase_entity_id: "valueOf",
              carbon_filter_entity_id: "sensor.akf",
              actuator_entity_ids: ["hasOwnProperty", 42 as unknown as string, "fan.main"],
            }),
            ...payloadOverride,
          };
        },
      }).hass;

    const el = await mountCard(KrautControlNavCard, {
      config: { entity: "toString", journal_path: "j", devices_path: "d" },
      hass: buildHass({
        "sensor.akf": { state: "100" },
        "fan.main": { state: "on" },
      }),
    });
    expect(wsCalls).toBe(1);

    // Changing carbon_filter_entity_id triggers watch-key refresh.
    el.hass = buildHass({
      "sensor.akf": { state: "200" },
      "fan.main": { state: "on" },
    });
    await settle(el);
    expect(wsCalls).toBe(2);

    // Status attributes with own null/boolean values and non-array actuator_entity_ids never throw.
    const statusAttrsWithProto = Object.assign(
      Object.create({ manual_override_active: "inherited_leak" }),
      { excluded_actuators_count: null },
    ) as Record<string, unknown>;
    el.hass = buildHass(
      {
        "sensor.real_status": {
          state: "optimal",
          attributes: statusAttrsWithProto,
        },
      },
      {
        status_entity_id: "sensor.real_status",
        actuator_entity_ids: "not-an-array" as unknown as string[],
      },
    );
    await settle(el);
    expect(wsCalls).toBe(3);

    // Switching manual_override_active to own boolean refreshes; missing states is handled safely.
    el.hass = buildHass(
      {
        "sensor.real_status": {
          state: "manual_override",
          attributes: { manual_override_active: true, excluded_actuators_count: 1 },
          last_updated: "2026-12-28T10:00:00Z",
        },
      },
      { status_entity_id: "sensor.real_status" },
    );
    await settle(el);
    expect(wsCalls).toBe(4);

    el.hass = buildHass(undefined, { status_entity_id: "sensor.real_status" });
    await settle(el);
    expect(wsCalls).toBe(5);
  });
});

describe("nav-card formatting, cold-start sizing, metadata, focus recovery, and polling guards", () => {
  it("handles numeric strings, booleans, null, NaN, Infinity, and blank language fallbacks in formatters", () => {
    const payload = {
      found: true,
      language: "de",
      run_day: "14" as unknown as number,
      snapshot_count: "  " as unknown as number,
      journal_count: "2" as unknown as number,
      has_camera: false,
      devices_total: "4" as unknown as number,
      devices_active: "bad" as unknown as number,
      devices_paused: true as unknown as number,
      devices_fault: null as unknown as number,
    };
    // Blank explicit lang falls back to payload.language ("de").
    expect(formatJournalNavSubtitle(payload, "   ")).toBe("Tag 14 · 2 Notizen");
    expect(formatDevicesNavSubtitle(payload, "   ")).toBe("0 / 4 aktiv");

    // Non-finite sensors_total falls back to calm climate-sensors label instead of "No devices".
    expect(
      formatDevicesNavSubtitle({
        found: true,
        language: "en",
        devices_total: 0,
        sensors_total: Number.NaN,
      }),
    ).toBe("Climate sensors");
    expect(
      formatDevicesNavSubtitle({
        found: true,
        language: "en",
        devices_total: 0,
        sensors_total: Number.POSITIVE_INFINITY,
      }),
    ).toBe("Climate sensors");
    expect(
      formatDevicesNavSubtitle({
        found: true,
        language: "en",
        devices_total: 0,
        sensors_total: -1,
      }),
    ).toBe("No devices");

    // Fault badge grammar handles non-number, non-finite, and blank/missing language fallbacks.
    expect(formatFaultBadgeLabel(true as unknown as number, null)).toBe("1 fault");
    expect(formatFaultBadgeLabel(Number.POSITIVE_INFINITY, { found: true, language: "  " })).toBe(
      "1 fault",
    );
    expect(formatFaultBadgeLabel(1.6, { found: true, language: "de" }, "")).toBe("2 Störungen");
  });

  it("matches meta.ts cold-start getCardSize(), exposes getGridOptions()/getConfigForm(), and sizes skeletons accurately", async () => {
    const meta = cardMeta("kraut-control-nav-card");
    const form = KrautControlNavCard.getConfigForm() as {
      schema: Array<{ name: string }>;
    };
    expect(form.schema.map((f) => f.name)).toEqual(
      expect.arrayContaining(["journal_path", "devices_path", "show_journal", "show_devices"]),
    );

    const el = await mountCard(KrautControlNavCard, { settle: false });
    expect(el.getCardSize()).toBe(meta.cardSize);
    expect(el.getGridOptions()).toEqual(meta.gridOptions);
    expect(el.getGridOptions()).not.toBe(meta.gridOptions);

    // Cold-start after setConfig(stubConfig) BEFORE hass attaches still matches meta.ts (zero jump).
    el.setConfig(KrautControlNavCard.getStubConfig());
    expect(el.getCardSize()).toBe(meta.cardSize);

    // Cold-start with only devices allowed reserves 1 row and renders 1 skeleton row while loading.
    el.setConfig({ show_journal: false });
    expect(el.getCardSize()).toBe(1);

    let resolveWs!: (v: NavSummaryPayload) => void;
    el.hass = {
      locale: { language: "en" },
      states: {},
      callWS: <T>(): Promise<T> =>
        new Promise<T>((resolve) => {
          resolveWs = (v) => resolve(v as T);
        }),
    };
    await settle(el);
    expect(el.getCardSize()).toBe(1);
    expect(el.shadowRoot!.querySelectorAll(".nav-skel-row")).toHaveLength(1);

    // Cold-start with only journal allowed also reserves 1 row and renders 1 skeleton row.
    el.setConfig({ show_devices: false });
    await settle(el);
    expect(el.getCardSize()).toBe(1);
    expect(el.shadowRoot!.querySelectorAll(".nav-skel-row")).toHaveLength(1);

    // Not-found payload with whitespace-only empty_message uses fallback label and getCardSize() === 1.
    resolveWs({ found: false, language: "en", empty_message: "   " });
    await settle(el);
    expect(el.getCardSize()).toBe(1);
    expect(el.shadowRoot!.querySelector(".kc-empty-state")?.textContent).toContain(
      "No active KrautControl growbox found.",
    );
  });

  it("handles AKF warning without finite percentage, retry re-failure focus, in-flight focus wait, and poll guards", async () => {
    vi.useFakeTimers();

    const pending: Array<{
      resolve: (v: NavSummaryPayload) => void;
      reject: (e: unknown) => void;
    }> = [];
    const el = await mountCard(KrautControlNavCard, {
      config: { journal_path: "tent-journal", devices_path: "tent-devices" },
      hass: {
        locale: { language: "en" },
        states: {},
        callWS: <T>(): Promise<T> =>
          new Promise<T>((resolve, reject) => {
            pending.push({ resolve: (v) => resolve(v as T), reject });
          }),
      },
      settle: false,
    });
    await settle(el);
    expect(pending).toHaveLength(1);

    // Background 60s tick while a request is already in flight must NOT spawn a duplicate callWS.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(pending).toHaveLength(1);

    // Resolve with AKF warning + null wear_pct -> no broken AKF badge.
    pending[0].resolve(
      makeNavSummaryPayload({
        language: "en",
        carbon_filter_status: "warning",
        carbon_filter_wear_pct: null,
        devices_paused: 0,
        devices_fault: 0,
      }),
    );
    await settle(el);
    expect(el.shadowRoot!.querySelector("[data-nav-akf]")).toBeNull();

    // Background poll fails AFTER initial data -> footer appears; clicking Refresh waits until settled.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(pending).toHaveLength(2);
    pending[1].reject(new Error("Transient outage"));
    await settle(el);

    const retryBtn1 = el.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn");
    expect(retryBtn1).not.toBeNull();
    retryBtn1!.focus();
    retryBtn1!.click();
    await settle(el);
    expect(pending).toHaveLength(3);
    // While retry #3 is still in flight, focus must NOT prematurely jump to button.nav-row.
    expect(el.shadowRoot!.activeElement).toBeNull();

    // Retry #3 fails again -> focus restores back to .kc-retry-btn.
    pending[2].reject(new Error("Still down"));
    await settle(el);
    const retryBtn2 = el.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn");
    expect(retryBtn2).not.toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(retryBtn2);

    // During cooldown window, tab-resume visibilitychange respects retryAfterMs and skips refresh.
    await vi.advanceTimersByTimeAsync(5_000);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(el);
    expect(pending).toHaveLength(3);

    // If user already moved focus inside shadowRoot while retry settles, do not steal focus.
    retryBtn2!.click();
    await settle(el);
    expect(pending).toHaveLength(4);
    const devicesBtn = el.shadowRoot!.querySelector<HTMLButtonElement>(
      'button[data-nav="devices"]',
    )!;
    devicesBtn.focus();
    pending[3].resolve(makeNavSummaryPayload({ language: "en" }));
    await settle(el);
    expect(el.shadowRoot!.activeElement).toBe(devicesBtn);

    // Setting hass = null immediately stops background polling.
    (el as KrautControlNavCard).hass = null;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(pending).toHaveLength(4);
  });

  it("enforces HTML5 button content, decorative icon aria-hidden, and non-empty title attributes", async () => {
    const el = await mountCard(KrautControlNavCard, {
      config: { journal_path: "tent-journal", devices_path: "tent-devices" },
      hass: createMockHass({
        language: "en",
        callWS: async () => {
          throw new Error("Offline");
        },
      }).hass,
    });

    const root = el.shadowRoot!;
    const nav = root.querySelector("nav.nav-list");
    expect(nav?.getAttribute("aria-label")).toBe("Growbox navigation");

    // Zero block <div> elements inside any <button>.
    for (const btn of root.querySelectorAll("button")) {
      expect(btn.querySelector("div")).toBeNull();
    }

    // Every <ha-icon> carries aria-hidden="true".
    const icons = Array.from(root.querySelectorAll("ha-icon"));
    expect(icons.length).toBeGreaterThanOrEqual(4);
    for (const icon of icons) {
      expect(icon.getAttribute("aria-hidden")).toBe("true");
    }

    // Zero empty or whitespace-only title attributes.
    for (const titled of root.querySelectorAll("[title]")) {
      expect((titled.getAttribute("title") ?? "").trim().length).toBeGreaterThan(0);
    }

    // Localized HA error codes render in German when no static row paths are configured.
    const errEl = await mountCard(KrautControlNavCard, {
      config: { growbox: "Err Tent", language: "de" },
      hass: createMockHass({
        language: "de",
        callWS: async () => {
          throw { code: "unauthorized" };
        },
      }).hass,
    });
    expect(errEl.shadowRoot!.querySelector(".kc-error-box")?.textContent).toContain(
      "Nicht autorisiert",
    );
  });
});

describe("nav-card embedded CSS geometry, contrast, fallbacks, focus rings, RTL, and reduced motion", () => {
  it("enforces Tile-Adjacent 56px geometry, RTL logical properties, color-mix fallbacks, and valid focus rings", () => {
    const navCss = stripCssComments(getNavOwnCss());

    // Tile-Adjacent 56px compact geometry & logical padding/alignment.
    expect(navCss).toMatch(/\.nav-row\s*\{[^}]*box-sizing:\s*border-box/);
    expect(navCss).toMatch(/\.nav-row\s*\{[^}]*min-height:\s*56px/);
    expect(navCss).toMatch(/\.nav-row\s*\{[^}]*padding-block:\s*10px/);
    expect(navCss).toMatch(/\.nav-row\s*\{[^}]*padding-inline:\s*10px 12px/);
    expect(navCss).toMatch(/\.nav-row\s*\{[^}]*text-align:\s*start/);
    expect(navCss).toMatch(/\.nav-skel-row\s*\{[^}]*min-height:\s*56px/);
    expect(navCss).toMatch(/\.nav-skel-row\s*\{[^}]*padding-inline:\s*10px 12px/);

    // No physical left/right corner radii or text-align: left in nav-card CSS.
    expect(navCss).not.toMatch(/text-align:\s*left/);
    expect(navCss).not.toMatch(/border-(?:top|bottom)-(?:left|right)-radius/);

    // Valid inset focus ring & Forced Colors fallback; never pass --kc-focus-ring into box-shadow or double outline.
    expect(navCss).toMatch(
      /\.nav-row:focus-visible\s*\{[^}]*box-shadow:\s*inset 0 0 0 2px var\(--kc-primary-accent/,
    );
    expect(navCss).toMatch(
      /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*?\.nav-icon-wrap\s*\{[^}]*border:\s*1px solid CanvasText/,
    );
    expect(navCss).toMatch(
      /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*?\.nav-row\[aria-current="page"\]\s*\{[^}]*outline:\s*1px solid Highlight/,
    );
    expect(navCss).toMatch(
      /@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*?\.nav-row:focus-visible\s*\{[^}]*outline:\s*2px solid Highlight/,
    );
    expect(navCss).not.toMatch(/outline:\s*2px\s+solid\s+var\(--kc-focus-ring/);
    expect(navCss).not.toMatch(/box-shadow:[^;]*var\(--kc-focus-ring/);

    // Symmetric retry button padding (no legacy asymmetric optical padding hacks).
    expect(navCss).toMatch(
      /\.nav-counter-fallback\s+\.kc-retry-btn\s*\{[^}]*min-height:\s*28px[^}]*padding-block:\s*4px[^}]*padding-inline:\s*10px/,
    );

    // Every var(...) inside color-mix(...) includes an explicit fallback value.
    for (const m of navCss.matchAll(/color-mix\(([^;]+)\)/g)) {
      const inner = m[1];
      for (const v of inner.matchAll(/var\(([^)]+)\)/g)) {
        expect(v[1], `missing fallback inside color-mix var(${v[1]})`).toContain(",");
      }
    }

    // Progressive enhancement fallback for --nav-journal-accent and direct color-mix() backgrounds.
    expect(navCss).toMatch(/:host\s*\{[^}]*--nav-journal-accent:\s*#[0-9a-f]{6}/i);
    expect(navCss).toMatch(/@supports\s*\(color:\s*color-mix\(/);
    expect(navCss).toMatch(/\.nav-icon-wrap\.is-journal\s*\{[^}]*background:\s*rgba\(/);
    expect(navCss).toMatch(/\.nav-row\[aria-current="page"\]\s*\{[^}]*background:\s*rgba\(/);
    expect(navCss).toMatch(/\.nav-row:active\s*\{[^}]*background:\s*rgba\(/);

    // RTL mirroring on chevron at rest, on hover, and under prefers-reduced-motion.
    expect(navCss).toMatch(
      /:host\(:dir\(rtl\)\)\s+\.nav-chevron\s*\{[^}]*transform:\s*scaleX\(-1\)/,
    );
    expect(navCss).toMatch(
      /:host\(:dir\(rtl\)\)\s+\.nav-row:hover\s+\.nav-chevron\s*\{[^}]*transform:\s*translateX\(-2px\)\s*scaleX\(-1\)/,
    );
    const reducedMatch = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*)\}\s*$/.exec(
      navCss,
    );
    expect(reducedMatch).not.toBeNull();
    const reducedBody = reducedMatch![1];
    expect(reducedBody).toMatch(/\.nav-row,\s*\.nav-chevron\s*\{[^}]*transition:\s*none/);
    expect(reducedBody).toMatch(/\.nav-row:hover\s+\.nav-chevron\s*\{[^}]*transform:\s*none/);
    expect(reducedBody).toMatch(
      /:host\(:dir\(rtl\)\)\s+\.nav-row:hover\s+\.nav-chevron\s*\{[^}]*transform:\s*scaleX\(-1\)/,
    );
  });

  it("meets WCAG 2.1 AA contrast across Light, Core Light, and Dark HA themes", () => {
    const kcTokens = extractKcTokens();

    for (const theme of HA_THEMES) {
      const env: Record<string, string> = {
        ...theme.vars,
        ...kcTokens,
        "--nav-journal-accent":
          "color-mix(in srgb, #26a69a 72%, var(--primary-text-color, #212121))",
      };

      // 1. Primary icon wrap (>= 3:1)
      const primaryBg = compositeOver(evalCssColor("var(--kc-active-fill)", env), theme.cardBg);
      const primaryIcon = compositeOver(
        evalCssColor("var(--kc-primary-accent, #0d7db0)", env),
        primaryBg,
      );
      expect(
        contrastRatio(primaryIcon, primaryBg),
        `${theme.name} primary icon wrap`,
      ).toBeGreaterThanOrEqual(3.0);

      // 2. Journal icon wrap: both color-mix and static fallback (#288b81) clear >= 3:1
      const journalBg = compositeOver(
        evalCssColor("color-mix(in srgb, #26a69a 14%, var(--kc-surface-card, #fff))", env),
        theme.cardBg,
      );
      const journalIconMix = compositeOver(
        evalCssColor("var(--nav-journal-accent)", env),
        journalBg,
      );
      const journalIconFallback = compositeOver(evalCssColor("#288b81", env), journalBg);
      expect(
        contrastRatio(journalIconMix, journalBg),
        `${theme.name} journal icon (color-mix)`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(journalIconFallback, journalBg),
        `${theme.name} journal icon (fallback)`,
      ).toBeGreaterThanOrEqual(3.0);

      // 3. Warn & danger icon wraps (>= 3:1)
      const warnBg = compositeOver(evalCssColor("var(--kc-tint-warn)", env), theme.cardBg);
      const warnIcon = compositeOver(evalCssColor("var(--kc-warn-accent)", env), warnBg);
      expect(contrastRatio(warnIcon, warnBg), `${theme.name} warn icon`).toBeGreaterThanOrEqual(
        3.0,
      );

      const dangerBg = compositeOver(evalCssColor("var(--kc-tint-error)", env), theme.cardBg);
      const dangerIcon = compositeOver(evalCssColor("var(--kc-error-accent)", env), dangerBg);
      expect(
        contrastRatio(dangerIcon, dangerBg),
        `${theme.name} danger icon`,
      ).toBeGreaterThanOrEqual(3.0);

      // 4. Current-page tinted row subtitle & chevron (>= 4.5:1 text, >= 3.0:1 chevron at 0.85 opacity)
      const currentRowBg = compositeOver(
        evalCssColor(
          "color-mix(in srgb, var(--primary-color, #03a9f4) 9%, var(--kc-surface-card, #fff))",
          env,
        ),
        theme.cardBg,
      );
      const mutedText = compositeOver(evalCssColor("var(--kc-subtle-muted)", env), currentRowBg);
      expect(
        contrastRatio(mutedText, currentRowBg),
        `${theme.name} current-page subtitle`,
      ).toBeGreaterThanOrEqual(4.5);

      const chevronRaw = evalCssColor("var(--kc-subtle-muted)", env);
      const chevronRest = compositeOver(
        [chevronRaw[0], chevronRaw[1], chevronRaw[2], chevronRaw[3] * 0.85],
        currentRowBg,
      );
      expect(
        contrastRatio(chevronRest, currentRowBg),
        `${theme.name} chevron on current row`,
      ).toBeGreaterThanOrEqual(3.0);

      // 5. Counter-unavailable fallback footer text on --kc-surface-tonal (>= 4.5:1)
      const tonalBg = compositeOver(evalCssColor("var(--kc-surface-tonal)", env), theme.cardBg);
      const footerFg = compositeOver(evalCssColor("var(--kc-subtle-muted)", env), tonalBg);
      expect(
        contrastRatio(footerFg, tonalBg),
        `${theme.name} counter-fallback footer`,
      ).toBeGreaterThanOrEqual(4.5);

      // 6. Focus ring against card background (>= 3.0:1)
      const focusRing = compositeOver(
        evalCssColor("var(--kc-primary-accent, #0d7db0)", env),
        theme.cardBg,
      );
      expect(
        contrastRatio(focusRing, theme.cardBg),
        `${theme.name} focus ring`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });
});
