/**
 * Automated Shadow-DOM WCAG 2.2 AA browser accessibility audit in real Chromium.
 *
 * Complements `a11y_contrast.browser.test.ts` (WCAG 2.1 AA color contrast,
 * IACVT token probes, and tooltip halo clearance) by auditing all 15
 * KrautControl cards, key secondary layouts/states, `<kc-tooltip>`, and
 * `<kc-priority-badge>` across:
 *   1. Accessible names, `<h2>` card heading landmarks, Label in Name (2.5.3),
 *      ARIA state/relationship validity, duplicate-ID detection, and prohibited
 *      generic `aria-label` rules (4.1.2, 1.3.1, 2.5.3)
 *   2. Keyboard operability, `:focus-visible` outline (`>= 2px`) & contrast
 *      (`>= 3.0:1` in Light and Dark), focus-not-obscured (2.4.11), roving
 *      tabindex (LTR/RTL), and Escape dismissal (2.1.1, 2.4.7, 2.4.11)
 *   3. Touch target sizes (`>= 24×24 CSS px`) at mobile (`360px`) and desktop
 *      (`1280px`) (WCAG 2.2 SC 2.5.8)
 *   4. Reduced motion (`prefers-reduced-motion: reduce`) across CSS and Web
 *      Animations API (`getAnimations()`) (2.3.3)
 *   5. Mobile `320px` & `360px` reflow (1.4.10) and RTL (`dir="rtl"`) with
 *      zero horizontal overflow
 */

import { describe, expect, it } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/cards/activity/activity-card.ts";
import "../../src/cards/actuators/actuators-card.ts";
import "../../src/cards/camera/camera-card.ts";
import "../../src/cards/climate_chart/climate-chart-card.ts";
import "../../src/cards/curing/curing-card.ts";
import type { KrautControlFieldGuideCard } from "../../src/cards/field_guide/field-guide-card.ts";
import "../../src/cards/field_guide/field-guide-card.ts";
import "../../src/cards/irrigation/irrigation-card.ts";
import "../../src/cards/journal/journal-card.ts";
import "../../src/cards/light_cycle/light-cycle-card.ts";
import "../../src/cards/nav/nav-card.ts";
import "../../src/cards/overview/overview-card.ts";
import "../../src/cards/phase_tip/phase-tip-card.ts";
import "../../src/cards/run/run-card.ts";
import "../../src/cards/settings/settings-card.ts";
import "../../src/cards/status/status-card.ts";
import { KrautControlPriorityBadge } from "../../src/components/priority_badge.ts";
import { KrautControlTooltip } from "../../src/components/tooltip.ts";
import type { HomeAssistant } from "../../src/types.ts";
import {
  createMockHass,
  makeActivityEventItem,
  makeActivityHistoryPayload,
  makeActuatorDevice,
  makeActuatorSensor,
  makeActuatorsPayload,
  makeCameraItem,
  makeCameraPayload,
  makeCameraSnapshotItem,
  makeClimateTargetsPayload,
  makeCuringContainer,
  makeCuringDrying,
  makeCuringPayload,
  makeIrrigationPayload,
  makeIrrigationZone,
  makeJournalMediaItem,
  makeJournalPayload,
  makeJournalRunSummary,
  makeJournalSnapshotItem,
  makeJournalTimelineItem,
  makeLightCyclePayload,
  makeNavSummaryPayload,
  makeOverviewPayload,
  makePhaseTipPayload,
  makeRunCarbonFilter,
  makeRunPayload,
  makeSettingsCatalogPayload,
  makeSettingsGroup,
  makeSettingsGrowbox,
  makeSettingsRow,
  makeStatusTelemetryPayload,
} from "../fixtures/payloads.ts";
import {
  applyHaTheme,
  assertZeroOverflow,
  compositeOver,
  contrastRatio,
  effectiveHitboxRect,
  installFieldGuideLocaleFetchMock,
  nextFrame,
  parentAcrossShadow,
  parseCssColor,
  type RgbColor,
  renderedBackdrop,
  renderedBackground,
  requireShadow as requireShadowRoot,
  setupBrowserSuite,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

const WCAG_MIN_TARGET_PX = 24;
const TARGET_TOLERANCE_PX = 0.25;
const MIN_FOCUS_OUTLINE_PX = 2;
const WCAG_FOCUS_CONTRAST_RATIO = 3.0;
const MAX_TAB_STEPS_PER_CARD = 240;

const FIXED_NOW_ISO = "2026-06-15T12:00:00Z";
const FIXED_NOW_MS = Date.parse(FIXED_NOW_ISO);

// Valid 1x1 solid PNG so camera/journal previews decode deterministically with zero network requests.
const SOLID_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const SOLID_PNG_DATA_URL = `data:image/png;base64,${SOLID_PNG_BASE64}`;
const SOLID_PNG_BYTES = Uint8Array.from(atob(SOLID_PNG_BASE64), (ch) => ch.charCodeAt(0));

const fakeMediaFetch = async () =>
  new Response(new Blob([SOLID_PNG_BYTES], { type: "image/png" }), {
    status: 200,
    headers: { "content-type": "image/png" },
  });

type KrautCardTag =
  | "kraut-control-status-card"
  | "kraut-control-overview-card"
  | "kraut-control-nav-card"
  | "kraut-control-climate-chart-card"
  | "kraut-control-actuators-card"
  | "kraut-control-light-cycle-card"
  | "kraut-control-irrigation-card"
  | "kraut-control-curing-card"
  | "kraut-control-camera-card"
  | "kraut-control-run-card"
  | "kraut-control-journal-card"
  | "kraut-control-phase-tip-card"
  | "kraut-control-field-guide-card"
  | "kraut-control-settings-card"
  | "kraut-control-activity-card";

interface KrautCardElement extends HTMLElement {
  hass: HomeAssistant | null | undefined;
  setConfig(config: Record<string, unknown>): void;
  updateComplete: Promise<boolean>;
}

interface CardAuditSpec {
  readonly id: string;
  readonly tag: KrautCardTag;
  readonly expectHeading: boolean;
  readonly config: Record<string, unknown>;
  readonly makeHass: () => HomeAssistant;
  readonly waitForSelector: string;
  readonly afterMount?: (card: KrautCardElement) => Promise<void>;
}

interface MountOptions {
  readonly tag: KrautCardTag;
  readonly config: Record<string, unknown>;
  readonly hass: HomeAssistant;
  readonly width: number;
  readonly height?: number;
  readonly hostWidth?: number;
  readonly dark?: boolean;
  readonly rtl?: boolean;
  readonly waitForSelector: string;
}

interface MountedCard {
  readonly card: KrautCardElement;
  readonly haCard: HTMLElement;
  readonly wrap: HTMLDivElement;
  readonly cardBg: RgbColor;
  readonly cleanup: () => void;
}

const INTERACTIVE_SELECTOR = [
  "button",
  "summary",
  "a[href]",
  'input:not([type="hidden"])',
  "select",
  "textarea",
  '[role="button"]',
  '[role="switch"]',
  '[role="slider"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="menuitemradio"]',
  '[role="menuitemcheckbox"]',
  '[role="application"]',
  '[tabindex="0"]',
].join(", ");

const VALID_ARIA_BOOLEAN = new Set(["true", "false"]);
const VALID_ARIA_TRISTATE = new Set(["true", "false", "mixed"]);
const VALID_ARIA_INVALID = new Set(["true", "false", "grammar", "spelling"]);
const VALID_ARIA_LIVE = new Set(["off", "polite", "assertive"]);

// ---------------------------------------------------------------------------
// Shadow DOM & Accessibility Inspection Helpers
// ---------------------------------------------------------------------------

function queryRequired<T extends Element = HTMLElement>(
  root: ParentNode,
  selector: string,
  context: string,
): T {
  const el = root.querySelector<T>(selector);
  expect(el, `${context}: expected element matching "${selector}"`).not.toBeNull();
  if (!el) {
    throw new Error(`${context}: missing "${selector}"`);
  }
  return el;
}

function walkComposedElements(root: ParentNode): Element[] {
  const result: Element[] = [];
  const visit = (node: ParentNode): void => {
    for (const child of Array.from(node.children)) {
      result.push(child);
      if (child.shadowRoot) {
        visit(child.shadowRoot);
      }
      visit(child);
    }
  };
  visit(root);
  return result;
}

function collectShadowRoots(root: ShadowRoot): ShadowRoot[] {
  const roots: ShadowRoot[] = [root];
  for (const el of walkComposedElements(root)) {
    if (el.shadowRoot) {
      roots.push(el.shadowRoot);
    }
  }
  return roots;
}

async function settleNestedLitComponents(root: ParentNode): Promise<void> {
  const nested = walkComposedElements(root).filter(
    (el): el is HTMLElement & { updateComplete: Promise<boolean> } =>
      "updateComplete" in el &&
      typeof (el as { updateComplete?: unknown }).updateComplete === "object",
  );
  await Promise.all(nested.map((el) => el.updateComplete));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

async function mountCard(opts: MountOptions): Promise<MountedCard> {
  await page.viewport(opts.width, opts.height ?? 960);
  const cardBg = applyHaTheme(opts.dark ?? false);
  const wrap = document.createElement("div");
  wrap.style.width = `${opts.hostWidth ?? opts.width - 16}px`;
  wrap.style.margin = "8px";
  if (opts.rtl) wrap.dir = "rtl";

  const card = document.createElement(opts.tag) as KrautCardElement;
  if (typeof card.setConfig !== "function") {
    throw new Error(`Custom element <${opts.tag}> is not registered as a KrautControl card`);
  }
  try {
    card.setConfig(opts.config);
    wrap.appendChild(card);
    document.body.appendChild(wrap);
    card.hass = opts.hass;

    await waitForShadow(card, opts.waitForSelector, 4000);
    await card.updateComplete;
    await settleNestedLitComponents(requireShadowRoot(card, opts.tag));

    const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    if (!haCard) {
      throw new Error(`<${opts.tag}> rendered without an <ha-card> root element`);
    }
    return {
      card,
      haCard,
      wrap,
      cardBg,
      cleanup: () => {
        wrap.remove();
      },
    };
  } catch (err) {
    wrap.remove();
    throw err;
  }
}

async function withMountedCard(
  opts: MountOptions,
  fn: (mounted: MountedCard) => Promise<void> | void,
): Promise<void> {
  const mounted = await mountCard(opts);
  try {
    await fn(mounted);
  } finally {
    mounted.cleanup();
  }
}

function describeElement(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur) {
    const tag = cur.tagName.toLowerCase();
    const idPart = cur.id ? `#${cur.id}` : "";
    const clsList = Array.from(cur.classList).slice(0, 3);
    const clsPart = clsList.length > 0 ? `.${clsList.join(".")}` : "";
    const role = cur.getAttribute("role");
    const rolePart = role ? `[role="${role}"]` : "";
    parts.unshift(`${tag}${idPart}${clsPart}${rolePart}`);
    const root = cur.getRootNode();
    if (root instanceof ShadowRoot) {
      cur = root.host;
    } else {
      break;
    }
  }
  return parts.join(" >> ");
}

function isAriaHiddenInTree(el: Element): boolean {
  let cur: Element | null = el;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    if (cur.getAttribute("aria-hidden") === "true") return true;
    cur = parentAcrossShadow(cur);
  }
  return false;
}

function isSrOnlyClipped(style: CSSStyleDeclaration, rect: DOMRect): boolean {
  return rect.width <= 1.5 && rect.height <= 1.5 && style.overflow === "hidden";
}

function isRenderedNotHidden(el: Element): boolean {
  let cur: Element | null = el;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    if (cur.hasAttribute("hidden")) return false;
    const style = getComputedStyle(cur);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse"
    ) {
      return false;
    }
    cur = parentAcrossShadow(cur);
  }
  return true;
}

function isElementVisible(el: Element): boolean {
  if (!isRenderedNotHidden(el)) return false;
  const style = getComputedStyle(el);
  if (Number.parseFloat(style.opacity) === 0) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (isSrOnlyClipped(style, rect)) return false;

  let cur = parentAcrossShadow(el);
  while (cur && cur !== document.body && cur !== document.documentElement) {
    if (Number.parseFloat(getComputedStyle(cur).opacity) === 0) {
      return false;
    }
    cur = parentAcrossShadow(cur);
  }
  return true;
}

function isControlDisabled(el: Element): boolean {
  if (el.matches(":disabled")) return true;
  if (el.getAttribute("aria-disabled") === "true") return true;
  return false;
}

function extractAccessibleText(node: Node, skipNode?: Node): string {
  if (node === skipNode) return "";
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? "";
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  if (el.getAttribute("aria-hidden") === "true") return "";
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return "";

  const ariaLabel = el.getAttribute("aria-label")?.trim();
  if (ariaLabel && (el.getAttribute("role") === "img" || el.tagName === "IMG")) {
    return ariaLabel;
  }

  if (el instanceof HTMLSlotElement) {
    const assigned = el.assignedNodes({ flatten: true });
    if (assigned.length > 0) {
      return assigned.map((child) => extractAccessibleText(child, skipNode)).join(" ");
    }
  }

  let out = "";
  for (const child of Array.from(el.childNodes)) {
    out += ` ${extractAccessibleText(child, skipNode)}`;
  }
  return out;
}

function extractVisibleLabelText(node: Node, skipIds?: ReadonlySet<string>): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? "";
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as Element;
  if (skipIds && el.id && skipIds.has(el.id)) return "";
  if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return "";
  const style = getComputedStyle(el);
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    style.visibility === "collapse" ||
    Number.parseFloat(style.opacity) === 0
  ) {
    return "";
  }
  const rect = el.getBoundingClientRect();
  if (isSrOnlyClipped(style, rect)) return "";

  if (el instanceof HTMLSlotElement) {
    const assigned = el.assignedNodes({ flatten: true });
    if (assigned.length > 0) {
      return assigned.map((child) => extractVisibleLabelText(child, skipIds)).join(" ");
    }
  }

  let out = "";
  for (const child of Array.from(el.childNodes)) {
    const chunk = extractVisibleLabelText(child, skipIds);
    if (!chunk) continue;
    if (!out) {
      out = chunk;
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const childDisplay = getComputedStyle(child as Element).display;
      const needsGap =
        childDisplay !== "inline" ||
        (!/\s$/.test(out) && !/^[\s.,:;!?%)\]}–—]/.test(chunk) && !/[([{–—]$/.test(out));
      out += needsGap ? ` ${chunk}` : chunk;
    } else {
      out += chunk;
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Normalize label strings per W3C WCAG 2.5.3 Label in Name guidance (NFKC,
 * case-insensitive, ignoring punctuation and collapsing whitespace).
 */
function normalizeLabelText(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}%°+−-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasAlphanumericLabel(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

function resolveIdsText(root: Document | ShadowRoot, idList: string): string {
  const parts: string[] = [];
  for (const id of idList.trim().split(/\s+/)) {
    if (!id) continue;
    const target = root.getElementById(id);
    if (!target) continue;
    const labelAttr = target.getAttribute("aria-label")?.trim();
    const text = labelAttr || extractAccessibleText(target).replace(/\s+/g, " ").trim();
    if (text) parts.push(text);
  }
  return parts.join(" ").trim();
}

function computeAccessibleName(el: Element): string {
  const root = el.getRootNode();
  const labelledBy = el.getAttribute("aria-labelledby")?.trim();
  if (labelledBy && (root instanceof Document || root instanceof ShadowRoot)) {
    const fromIds = resolveIdsText(root, labelledBy);
    if (fromIds) return fromIds;
  }

  const ariaLabel = el.getAttribute("aria-label")?.trim();
  if (ariaLabel) return ariaLabel;

  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement
  ) {
    if (el.id && (root instanceof Document || root instanceof ShadowRoot)) {
      const explicitLabel = root.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (explicitLabel) {
        const text = extractAccessibleText(explicitLabel, el).replace(/\s+/g, " ").trim();
        if (text) return text;
      }
    }
    const wrappingLabel = el.closest("label");
    if (wrappingLabel) {
      const text = extractAccessibleText(wrappingLabel, el).replace(/\s+/g, " ").trim();
      if (text) return text;
    }
  }

  return extractAccessibleText(el).replace(/\s+/g, " ").trim();
}

function getDeepActiveElement(root: Document | ShadowRoot = document): Element | null {
  let active = root.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active;
}

function resolveFocusRingElement(focused: Element): Element {
  const selfStyle = getComputedStyle(focused);
  if (
    selfStyle.outlineStyle !== "none" &&
    Number.parseFloat(selfStyle.outlineWidth) >= MIN_FOCUS_OUTLINE_PX
  ) {
    return focused;
  }
  if (focused.matches("input.sh-num-input")) {
    const wrap = focused.closest(".sh-num-wrap, .sh-stepper");
    if (wrap) return wrap;
  }
  return focused;
}

function findOutlineClipAncestor(ringTarget: Element): string | null {
  const style = getComputedStyle(ringTarget);
  const width = Number.parseFloat(style.outlineWidth);
  const offset = Number.parseFloat(style.outlineOffset);
  const outward = (Number.isFinite(width) ? width : 0) + (Number.isFinite(offset) ? offset : 0);
  if (outward <= 0) return null;

  const rect = ringTarget.getBoundingClientRect();
  const outLeft = rect.left - outward;
  const outRight = rect.right + outward;
  const outTop = rect.top - outward;
  const outBottom = rect.bottom + outward;

  let cur = parentAcrossShadow(ringTarget);
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const pStyle = getComputedStyle(cur);
    const clipsX = pStyle.overflowX === "hidden" || pStyle.overflowX === "clip";
    const clipsY = pStyle.overflowY === "hidden" || pStyle.overflowY === "clip";
    if (clipsX || clipsY) {
      const pRect = cur.getBoundingClientRect();
      const clippedX = clipsX && (outLeft < pRect.left - 0.5 || outRight > pRect.right + 0.5);
      const clippedY = clipsY && (outTop < pRect.top - 0.5 || outBottom > pRect.bottom + 0.5);
      if (clippedX || clippedY) {
        return describeElement(cur);
      }
    }
    cur = parentAcrossShadow(cur);
  }
  return null;
}

function findObscuringElement(focused: Element, ringTarget: Element): string | null {
  const rect = ringTarget.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return "zero-area target";
  const cx = Math.min(window.innerWidth - 1, Math.max(1, rect.left + rect.width / 2));
  const cy = Math.min(window.innerHeight - 1, Math.max(1, rect.top + rect.height / 2));

  let hit: Element | null = document.elementFromPoint(cx, cy);
  let lastHit: Element | null = hit;
  while (hit) {
    lastHit = hit;
    if (
      hit === focused ||
      hit === ringTarget ||
      focused.contains(hit) ||
      ringTarget.contains(hit)
    ) {
      return null;
    }
    const slot = hit.assignedSlot;
    if (slot && (focused.contains(slot) || ringTarget.contains(slot))) {
      return null;
    }
    const nextShadowHit: Element | null = hit.shadowRoot?.elementFromPoint(cx, cy) ?? null;
    if (!nextShadowHit || nextShadowHit === hit) break;
    hit = nextShadowHit;
  }
  return lastHit ? describeElement(lastHit) : "none";
}

/** Parse an inset box-shadow focus ring (`inset 0 0 0 >=2px <color>`) when outline is intentionally suppressed. */
function parseInsetBoxShadowFocusRing(
  boxShadow: string,
): { readonly widthPx: number; readonly colorCss: string } | null {
  if (!boxShadow || boxShadow === "none" || !boxShadow.includes("inset")) return null;
  const match =
    /(rgba?\([^)]+\)|color\([^)]+\)|#[0-9a-f]{3,8})\s+0px\s+0px\s+0px\s+(\d+(?:\.\d+)?)px\s+inset/i.exec(
      boxShadow,
    );
  if (!match) return null;
  const widthPx = Number.parseFloat(match[2]);
  return Number.isFinite(widthPx) ? { widthPx, colorCss: match[1] } : null;
}

function measureTargetBox(el: Element): { readonly width: number; readonly height: number } {
  // `.jr-macro-seg` preserves a sleek 8px visual phase bar with a 26px `::after { inset: -9px 0 }` pointer hitbox.
  if (el instanceof HTMLElement && el.classList.contains("jr-macro-seg")) {
    const hit = effectiveHitboxRect(el);
    return { width: hit.right - hit.left, height: hit.bottom - hit.top };
  }
  const rect = el.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

function isRunningAnimation(style: CSSStyleDeclaration): boolean {
  const names = style.animationName.split(",").map((s) => s.trim());
  const durations = style.animationDuration.split(",").map((s) => Number.parseFloat(s.trim()));
  const states = style.animationPlayState.split(",").map((s) => s.trim());

  for (let i = 0; i < names.length; i += 1) {
    const name = names[i];
    if (!name || name === "none") continue;
    const dur = durations[i % durations.length] ?? 0;
    const state = states[i % states.length] ?? "running";
    if (dur > 0 && state !== "paused") {
      return true;
    }
  }
  return false;
}

function getRunningSubtreeAnimations(root: ShadowRoot): Animation[] {
  const seen = new Set<Animation>();
  for (const sr of collectShadowRoots(root)) {
    for (const child of Array.from(sr.children)) {
      if (typeof child.getAnimations === "function") {
        for (const anim of child.getAnimations({ subtree: true })) {
          seen.add(anim);
        }
      }
    }
    if (typeof sr.getAnimations === "function") {
      for (const anim of sr.getAnimations()) {
        seen.add(anim);
      }
    }
  }
  return Array.from(seen).filter((anim) => anim.playState === "running" && anim.playbackRate !== 0);
}

function describeAnimation(label: string, anim: Animation): string {
  const effect = anim.effect;
  const target =
    effect instanceof KeyframeEffect && effect.target instanceof Element
      ? describeElement(effect.target)
      : "unknown-target";
  const cssName = "animationName" in anim ? String((anim as CSSAnimation).animationName) : "";
  const kind = cssName ? `CSSAnimation(${cssName})` : anim.constructor.name;
  return `${label} -> ${target}: ${kind} playState=${anim.playState} playbackRate=${anim.playbackRate}`;
}

// ---------------------------------------------------------------------------
// Fixture Builders for All 15 Cards + Secondary States
// ---------------------------------------------------------------------------

function makeSampleChartHistory(
  entityId: string,
): Record<string, Array<{ s: string; lu: number }>> {
  const t0 = (FIXED_NOW_MS - 3_600_000 * 4) / 1000;
  const t1 = (FIXED_NOW_MS - 3_600_000 * 2) / 1000;
  const t2 = (FIXED_NOW_MS - 60_000) / 1000;
  return {
    [entityId]: [
      { s: "1.08", lu: t0 },
      { s: "1.14", lu: t1 },
      { s: "1.18", lu: t2 },
    ],
  };
}

function makeRichSettingsPayload() {
  return makeSettingsCatalogPayload({
    growboxes: [
      makeSettingsGrowbox({
        entry_id: "e_wcag_settings",
        name: "Flower Tent 1",
        status_entity_id: "sensor.wcag_tent_status",
        view_path: "/kraut-control/flower_tent_1",
        modified_count: 2,
        groups: [
          makeSettingsGroup({
            key: "exhaust",
            title: "Exhaust & Carbon Filter",
            icon: "mdi:fan",
            modified_count: 1,
            rows: [
              makeSettingsRow({
                id: "e_wcag_settings:max_exhaust_speed",
                key: "max_exhaust_speed",
                group: "exhaust",
                label: "Maximum exhaust speed",
                description: "Upper speed cap for exhaust noise control.",
                source: "live_control",
                source_label: "Live control",
                value_display: "80%",
                default_display: "100%",
                unit: "%",
                is_modified: true,
                is_active_limit: true,
                effective_hint: "Currently capping exhaust at 80%.",
                effective_tone: "warn",
                entity_control: {
                  entity_id: "number.wcag_max_exhaust",
                  domain: "number",
                  min: 20,
                  max: 100,
                  step: 5,
                  unit: "%",
                  disabled_in_registry: false,
                },
              }),
              makeSettingsRow({
                id: "e_wcag_settings:quiet_hours_enabled",
                key: "quiet_hours_enabled",
                group: "exhaust",
                label: "Quiet-hours schedule",
                description: "Arms scheduled quiet fan caps.",
                source: "live_control",
                source_label: "Live control",
                value_display: "On",
                default_display: "Off",
                is_modified: true,
                entity_control: {
                  entity_id: "switch.wcag_quiet",
                  domain: "switch",
                  disabled_in_registry: false,
                },
              }),
            ],
          }),
          makeSettingsGroup({
            key: "light_photoperiod",
            title: "Light & Photoperiod",
            icon: "mdi:white-balance-sunny",
            rows: [
              makeSettingsRow({
                id: "e_wcag_settings:light_intensity_mode",
                key: "light_intensity_mode",
                group: "light_photoperiod",
                label: "Light intensity mode",
                description: "Fixed max %, phase preset, or PPFD loop.",
                source: "live_control",
                source_label: "Live control",
                value_display: "Manual max %",
                default_display: "Manual max %",
                entity_control: {
                  entity_id: "select.wcag_light_mode",
                  domain: "select",
                  options: [
                    { value: "manual_percent", label: "Manual max %" },
                    { value: "phase_preset", label: "Phase preset %" },
                    { value: "ppfd_target", label: "PPFD target loop" },
                  ],
                  disabled_in_registry: false,
                },
              }),
            ],
          }),
        ],
        hardware_wiring: {
          bindings: [
            {
              role: "exhaust_fan",
              role_label: "Exhaust fan",
              actuator_id: "exhaust_fan:fan.wcag_exhaust",
              control_entity_id: "fan.wcag_exhaust",
              control_name: "AC Infinity T6",
              power_sensor_entity_id: "sensor.wcag_exhaust_power",
              power_sensor_shared: false,
            },
          ],
          sensors: [
            {
              entity_id: "sensor.wcag_canopy_temp",
              name: "Canopy Temperature",
              metric: "temperature",
              placement: "canopy",
              placement_label: "Canopy",
            },
          ],
          subentries: [
            {
              subentry_id: "sub_irr_1",
              subentry_type: "irrigation_zone",
              subentry_type_label: "Irrigation zones",
              title: "Coco Zone 1",
              entity_ids: ["switch.wcag_pump", "sensor.wcag_vwc"],
            },
          ],
          ambiguous_group_count: 0,
          deep_link: "/config/integrations/integration/kraut_control",
        },
      }),
    ],
  });
}

function makeRichFieldGuideConfig(
  localeBaseUrl: string,
  initialTab:
    | "diagnostics"
    | "ai_check"
    | "calculators"
    | "targets"
    | "chapters"
    | "setup" = "diagnostics",
): Record<string, unknown> {
  return {
    type: "custom:kraut-control-field-guide-card",
    language: "en",
    initial_tab: initialTab,
    available_locales: ["en", "de"],
    locale_base_url: localeBaseUrl,
    settings_view_path: "/kraut-control/settings",
    tent_contexts: [
      {
        entry_id: "fg-wcag",
        name: "Flower Tent 1",
        phase: "early_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        ai_task_entity: "ai_task.local",
        targets: {
          day_temp_c: [24, 25],
          night_temp_c: [20, 21],
          rh_pct: [48, 52],
          max_rh_pct: 58,
          vpd_kpa: [1.2, 1.4],
          dli: [40, 50],
          dp_spread_c: 3.0,
          hours_on: 12,
        },
        entities: {
          status: "sensor.fg_wcag_status",
          temp: "sensor.fg_wcag_temp",
          rh: "sensor.fg_wcag_rh",
          vpd: "sensor.fg_wcag_vpd",
          dp_spread: "sensor.fg_wcag_dp",
          condensation_risk: "binary_sensor.fg_wcag_cond",
          dli: "sensor.fg_wcag_dli",
        },
      },
    ],
    setup_advisor: [
      {
        growbox: "Flower Tent 1",
        setup_stage: "precision",
        observed_hours: 96,
        warmup_hours: 72,
        warmup_complete: true,
        i18n: {
          en: {
            setup_stage_label: "Precision Autopilot",
            capabilities: [
              {
                subsystem: "light",
                label: "Grow light",
                tier: "variable",
                tier_code: "T4",
                tier_label: "Variable / Loop",
                importance: "core",
                importance_label: "Core",
                advisor_status: "",
                detail: "Dimmer + PPFD",
              },
              {
                subsystem: "dehumidification",
                label: "Dehumidification",
                tier: "none",
                tier_code: "T0",
                tier_label: "Not configured",
                importance: "high",
                importance_label: "High",
                advisor_status: "bottleneck",
                recommendation_code: "add_dehumidifier",
                detail: "",
              },
            ],
            recommendations: [
              {
                code: "add_cutoff",
                priority: "P0",
                title: "Add thermal safety relay",
                reason: "Required for high-wattage LED shutoff.",
              },
              {
                code: "add_dehumidifier",
                priority: "P1",
                title: "Dehumidifier (Lung Room)",
                reason: "Humidity exceeded target for 18% of last 96 h.",
              },
            ],
          },
        },
      },
    ],
  };
}

function makeFieldGuideHass(): HomeAssistant {
  return createMockHass({
    user: { is_admin: true },
    states: {
      "sensor.fg_wcag_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.fg_wcag_temp": { state: "24.5" },
      "sensor.fg_wcag_rh": { state: "56" },
      "sensor.fg_wcag_vpd": { state: "1.26" },
      "sensor.fg_wcag_dp": { state: "2.1" },
      "binary_sensor.fg_wcag_cond": { state: "off" },
      "sensor.fg_wcag_dli": { state: "42.0" },
    },
  }).hass;
}

function makeDeterministicCameraHass(darkGuarded = false): HomeAssistant {
  return createMockHass({
    fetchWithAuth: fakeMediaFetch,
    payload: makeCameraPayload({
      entry_id: "e_wcag_cam",
      growbox: "Flower Tent 1",
      field_guide_path: "/kraut-control/field-guide",
      is_lights_on: !darkGuarded,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: !darkGuarded,
      capture_block_reason: darkGuarded ? "dark_period_flowering" : null,
      cameras: [
        makeCameraItem({
          entity_id: "camera.wcag_top",
          label: "Top Canopy",
          recent_snapshots: [
            makeCameraSnapshotItem({
              entry_id: "snap-1",
              run_day: 34,
              file_path: "snaps/d34.jpg",
              image_url: "/api/kraut_control/snapshots/e_wcag_cam/d34.jpg",
              starred: true,
              note: "Dense trichome frost",
            }),
            makeCameraSnapshotItem({
              entry_id: "snap-2",
              run_day: 33,
              file_path: "snaps/d33.jpg",
              image_url: "/api/kraut_control/snapshots/e_wcag_cam/d33.jpg",
            }),
          ],
          compare_snapshot: makeCameraSnapshotItem({
            entry_id: "snap-old",
            run_day: 27,
            file_path: "snaps/d27.jpg",
            image_url: "/api/kraut_control/snapshots/e_wcag_cam/d27.jpg",
          }),
          compare_days_apart: 7,
        }),
        makeCameraItem({
          entity_id: "camera.wcag_side",
          label: "Side View",
          snapshot_count: 4,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
          recent_snapshots: [],
          compare_snapshot: null,
          compare_days_apart: null,
        }),
      ],
    }),
    states: {
      "camera.wcag_top": {
        state: "idle",
        attributes: { entity_picture: SOLID_PNG_DATA_URL },
      },
      "camera.wcag_side": {
        state: "idle",
        attributes: { entity_picture: SOLID_PNG_DATA_URL },
      },
      "sensor.flower_tent_status": { state: "optimal" },
    },
  }).hass;
}

function makeDeterministicJournalHass(): HomeAssistant {
  const runSummary = makeJournalRunSummary({ run_id: "run-wcag", run_name: "Summer Haze" });
  return createMockHass({
    fetchWithAuth: fakeMediaFetch,
    payload: makeJournalPayload({
      runs: [runSummary],
      selected_run: { ...runSummary },
      snapshots: [
        makeJournalSnapshotItem({
          entry_id: "snap-0",
          image_url: "/api/kraut_control/snapshots/entry-1/day010.jpg",
        }),
      ],
      timeline: [
        makeJournalTimelineItem({
          id: "journal-1",
          entry_id: "entry-1",
          tags: ["training", "ai_check"],
          tag_labels: ["Training", "AI Grow Check"],
          primary_tag: "training",
          primary_icon: "mdi:content-cut",
          title: "4th node topping & canopy balance",
          content: "Topped above 4th node and balanced canopy.",
          canopy_temp_c: 24.8,
          canopy_rh_pct: 58,
          leaf_vpd_kpa: 1.12,
          media: [
            makeJournalMediaItem({
              image_url: "/api/kraut_control/snapshots/entry-1/day014.jpg",
            }),
          ],
        }),
        makeJournalTimelineItem({
          id: "journal-2",
          entry_id: "entry-2",
          run_day: 10,
          tags: ["note"],
          tag_labels: ["Note"],
          primary_tag: "note",
          content: [
            "Checked runoff EC and pH across all pots.",
            "- Pot 1: EC 1.4 mS/cm, pH 5.9",
            "- Pot 2: EC 1.5 mS/cm, pH 6.0",
            "- Pot 3: EC 1.4 mS/cm, pH 5.8",
            "- Pot 4: EC 1.4 mS/cm, pH 5.9",
            "Adjusted irrigation pulse duration slightly.",
            "Canopy VPD remained steady throughout lights-on.",
          ].join("\n"),
        }),
      ],
    }),
  }).hass;
}

function buildAllFifteenCardSpecs(fgLocaleUrl: string): readonly CardAuditSpec[] {
  return [
    {
      id: "status",
      tag: "kraut-control-status-card",
      expectHeading: false,
      config: {
        entity: "sensor.wcag_tent_status",
        growbox: "Flower Tent 1",
        show_telemetry: true,
        lung_room_path: "/kraut-control/lung-rooms",
        language: "en",
        alerts: [
          {
            entity: "binary_sensor.wcag_cond",
            kind: "condensation_risk",
            severity: "error",
            detail_attribute: "detail",
          },
        ],
      },
      makeHass: () =>
        createMockHass({
          user: { is_admin: true },
          states: {
            "sensor.wcag_tent_status": {
              state: "dehumidifying",
              attributes: {
                status_reason: "Mold & dew-point ceiling guard active",
                active_priority: "P1_MOLD_GUARD",
                limited_actuators: [
                  {
                    role: "exhaust_fan",
                    role_label: "Exhaust fan",
                    kind: "quiet_hours",
                    unconstrained_pct: 80,
                    applied_pct: 40,
                    relevant: true,
                    safety_purge_capped: false,
                  },
                ],
                action_hints: [
                  {
                    code: "check_filter",
                    severity: "warning",
                    title: "Check carbon filter",
                    detail: "Approaching wear limit.",
                  },
                ],
              },
            },
            "binary_sensor.wcag_cond": {
              state: "on",
              attributes: { detail: "58.5% RH above 55% ceiling" },
            },
          },
          payload: makeStatusTelemetryPayload({
            settings_path: "/kraut-control/settings",
            journal_path: "/kraut-control/journal",
            devices_nav: {
              total_count: 4,
              active_count: 3,
              paused_count: 1,
              fault_count: 0,
              path: "/kraut-control/devices",
            },
          }),
        }).hass,
      waitForSelector: '[data-telemetry-block="true"]',
    },
    {
      id: "overview",
      tag: "kraut-control-overview-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        navigation_path: "/kraut-control/flower_tent_1",
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          payload: makeOverviewPayload({ camera_entity_id: null }),
        }).hass,
      waitForSelector: ".ov-kpi",
    },
    {
      id: "nav",
      tag: "kraut-control-nav-card",
      expectHeading: false,
      config: {
        growbox: "Flower Tent 1",
        journal_path: "/kraut-control/journal",
        devices_path: "/kraut-control/devices",
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          payload: makeNavSummaryPayload({
            devices_fault: 1,
            devices_paused: 1,
            carbon_filter_status: "warning",
            carbon_filter_wear_pct: 84,
          }),
        }).hass,
      waitForSelector: ".nav-row",
    },
    {
      id: "climate_chart",
      tag: "kraut-control-climate-chart-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        default_metric: "vpd",
        default_range: "24h",
        language: "en",
      },
      makeHass: () => {
        const targets = makeClimateTargetsPayload({
          server_now_utc: FIXED_NOW_ISO,
          stratification: {
            temp_delta_c: 3.4,
            temp_top_c: 26.8,
            temp_bottom_c: 23.4,
            is_stratified: true,
          },
        });
        const history = makeSampleChartHistory("sensor.browser_tent_leaf_vpd");
        return createMockHass({
          states: {
            "sensor.browser_tent_leaf_vpd": { state: "1.18" },
            "sensor.browser_tent_temp": { state: "24.5" },
            "sensor.browser_tent_rh": { state: "54.0" },
          },
          callWS: async (msg) => (msg.type === "kraut_control/climate_targets" ? targets : history),
        }).hass;
      },
      waitForSelector: ".cc-plot-svg",
    },
    {
      id: "actuators",
      tag: "kraut-control-actuators-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          user: { is_admin: true },
          payload: makeActuatorsPayload({
            settings_path: "/kraut-control/settings",
            field_guide_path: "/kraut-control/field-guide",
            excluded_count: 1,
            devices: [
              makeActuatorDevice({
                limit: {
                  kind: "quiet_hours",
                  unconstrained_pct: 80,
                  applied_pct: 40,
                  setting_entity_id: null,
                },
                capacity_state: "at_capacity",
              }),
              makeActuatorDevice({
                actuator_id: "fan.circ",
                name: "Circulation Fan",
                role: "circulation_fan",
                role_label: "Circulation",
                control_state: "excluded",
                control_state_label: "Paused",
                excluded: true,
                priority: "P3",
              }),
            ],
            sensors: [
              makeActuatorSensor(),
              makeActuatorSensor({
                entity_id: "sensor.tent_rh",
                name: "Tent Humidity",
                metric: "rh",
                value_label: "54.0%",
              }),
            ],
          }),
        }).hass,
      waitForSelector: ".ac-row",
    },
    {
      id: "light_cycle",
      tag: "kraut-control-light-cycle-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          payload: makeLightCyclePayload({
            quiet_hours_enabled: true,
            dark_period_light_leak_guard: true,
            server_now_utc: FIXED_NOW_ISO,
            lights_on_shift: {
              start_time: "06:00",
              current_time: "07:00",
              target_time: "09:00",
              max_minutes_per_day: 30,
              direction: "later",
              completed_steps: 2,
              total_steps: 6,
            },
          }),
        }).hass,
      waitForSelector: "svg.lc-svg",
    },
    {
      id: "irrigation",
      tag: "kraut-control-irrigation-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          payload: makeIrrigationPayload({
            server_now_utc: FIXED_NOW_ISO,
            zones: [
              makeIrrigationZone({ zone_id: "z1", nutrient_drift: true }),
              makeIrrigationZone({
                zone_id: "z2",
                name: "Bed 2",
                is_locked: true,
                severity: "error",
                status: "locked_no_moisture_response",
                status_label: "Locked",
                lockout_reason: "No VWC rise after watering",
                can_water_now: false,
                can_reset_lockout: true,
              }),
            ],
          }),
        }).hass,
      waitForSelector: ".irr-gauge-needle",
    },
    {
      id: "curing",
      tag: "kraut-control-curing-card",
      expectHeading: true,
      config: {
        growbox: "Drying Tent 60/60",
        show_header: true,
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          payload: makeCuringPayload({
            server_now_utc: FIXED_NOW_ISO,
            drying: makeCuringDrying(),
            containers: [
              makeCuringContainer({ container_id: "jar1", burp_needed: true }),
              makeCuringContainer({
                container_id: "jar2",
                name: "Jar 2 — Mid Buds",
                humidity_pct: 60.2,
                burp_needed: false,
                rh_status: "in_band",
              }),
            ],
          }),
        }).hass,
      waitForSelector: ".cur-gauge-needle",
    },
    {
      id: "camera",
      tag: "kraut-control-camera-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        journal_path: "/kraut-control/journal",
        language: "en",
      },
      makeHass: () => makeDeterministicCameraHass(false),
      waitForSelector: '[data-camera-tabs="true"]',
    },
    {
      id: "run",
      tag: "kraut-control-run-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          payload: makeRunPayload({
            server_now_utc: FIXED_NOW_ISO,
            carbon_filter: makeRunCarbonFilter({
              wear_hours: 6800,
              wear_pct: 85.0,
              status: "warning",
            }),
          }),
        }).hass,
      waitForSelector: ".run-akf-fill",
    },
    {
      id: "journal",
      tag: "kraut-control-journal-card",
      expectHeading: true,
      config: {
        growbox: "Main Tent",
        show_header: true,
        language: "en",
      },
      makeHass: makeDeterministicJournalHass,
      waitForSelector: '[data-toggle-composer="true"]',
    },
    {
      id: "phase_tip",
      tag: "kraut-control-phase-tip-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          payload: makePhaseTipPayload({
            deviations: [
              {
                label: "Day Temp",
                configured: "22–24 °C",
                recommended: "24–26 °C",
                source: "Custom target",
              },
            ],
            substrate_tips: [
              { label: "Substrate", name: "Coco", vwc_band: "50–68", tip: "Keep pH `5.8`." },
            ],
          }),
        }).hass,
      waitForSelector: ".pt-target-item",
    },
    {
      id: "field_guide",
      tag: "kraut-control-field-guide-card",
      expectHeading: true,
      config: makeRichFieldGuideConfig(fgLocaleUrl, "diagnostics"),
      makeHass: makeFieldGuideHass,
      waitForSelector: ".diag-workspace",
    },
    {
      id: "settings",
      tag: "kraut-control-settings-card",
      expectHeading: true,
      config: {
        type: "custom:kraut-control-settings-card",
        scope: "all",
        show_header: true,
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          user: { is_admin: true },
          states: {
            "number.wcag_max_exhaust": { state: "80" },
            "switch.wcag_quiet": { state: "on" },
            "select.wcag_light_mode": { state: "manual_percent" },
          },
          payload: makeRichSettingsPayload(),
        }).hass,
      waitForSelector: "[data-settings-search]",
    },
    {
      id: "activity",
      tag: "kraut-control-activity-card",
      expectHeading: true,
      config: {
        type: "custom:kraut-control-activity-card",
        scope: "growbox",
        growbox: "Flower Tent 1",
        default_range: "24h",
        show_header: true,
        field_guide_path: "/kraut-control/field-guide",
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          payload: makeActivityHistoryPayload({
            server_now_utc: FIXED_NOW_ISO,
            include_linked_lung_room: true,
            truncated: true,
          }),
        }).hass,
      waitForSelector: ".ah-row",
    },
  ];
}

function buildSecondaryVariantSpecs(fgLocaleUrl: string): readonly CardAuditSpec[] {
  return [
    {
      id: "activity_no_header",
      tag: "kraut-control-activity-card",
      expectHeading: true,
      config: {
        type: "custom:kraut-control-activity-card",
        scope: "all",
        default_range: "7d",
        show_header: false,
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          payload: makeActivityHistoryPayload({
            scope: "all",
            range: "7d",
            server_now_utc: FIXED_NOW_ISO,
            recorder_unavailable: true,
            items: [
              makeActivityEventItem({
                id: "ev-wcag-p0",
                timestamp_utc: "2026-06-15T11:50:00+00:00",
                category: "safety",
                kind: "safety",
                priority: "P0",
                message: "Thermal cutoff engaged on grow light",
                target_entity_id: "light.grow_light",
                marker_tone: "critical",
              }),
              makeActivityEventItem({
                id: "ev-wcag-static",
                timestamp_utc: "2026-06-14T10:15:00+00:00",
                category: "manual_lifecycle",
                kind: "phase_change",
                priority: null,
                message: "Growth phase switched to Late Flower",
                target_entity_id: null,
                entity_id: null,
              }),
            ],
          }),
        }).hass,
      waitForSelector: ".ah-row",
    },
    {
      id: "climate_chart_markers",
      tag: "kraut-control-climate-chart-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        default_metric: "vpd",
        default_range: "24h",
        activity_path: "/kraut-control/flower-tent-1-activity",
        language: "en",
      },
      makeHass: () => {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const targets = makeClimateTargetsPayload({
          server_now_utc: nowIso,
        });
        const history = {
          "sensor.browser_tent_leaf_vpd": [
            { s: "1.08", lu: (nowMs - 3_600_000 * 16) / 1000 },
            { s: "1.14", lu: (nowMs - 3_600_000 * 6) / 1000 },
            { s: "1.18", lu: (nowMs - 60_000) / 1000 },
          ],
        };
        const activityRes = makeActivityHistoryPayload({
          scope: "growbox",
          range: "24h",
          server_now_utc: nowIso,
          markers: [
            {
              id: "wcag-m1",
              timestamp_utc: new Date(nowMs - 4 * 3_600_000).toISOString(),
              tone: "critical",
              kind: "safety",
              reason_key: "mold_guard_purge",
              icon: "mdi:alert",
              message: "Mold guard purge engaged",
              zone_name: "Flower Tent 1",
              priority: "P1",
            },
            {
              id: "wcag-m2",
              timestamp_utc: new Date(nowMs - 4 * 3_600_000 + 180_000).toISOString(),
              tone: "warning",
              kind: "safety",
              reason_key: "mold_guard_purge",
              icon: "mdi:fan",
              message: "Exhaust stepped up to 80%",
              zone_name: "Flower Tent 1",
              priority: "P1",
            },
            {
              id: "wcag-m3",
              timestamp_utc: new Date(nowMs - 14 * 3_600_000).toISOString(),
              tone: "info",
              kind: "phase_change",
              reason_key: "phase_change",
              icon: "mdi:sprout",
              message: "Phase switched to Early Flower",
              zone_name: "Flower Tent 1",
              priority: null,
            },
          ],
        });
        return createMockHass({
          states: {
            "sensor.browser_tent_leaf_vpd": { state: "1.18" },
            "sensor.browser_tent_temp": { state: "24.5" },
            "sensor.browser_tent_rh": { state: "54.0" },
          },
          callWS: async (msg) => {
            if (msg.type === "kraut_control/climate_targets") return targets;
            if (msg.type === "kraut_control/activity_history") return activityRes;
            return history;
          },
        }).hass;
      },
      waitForSelector: ".cc-event-pin",
    },
    {
      id: "run_compact",
      tag: "kraut-control-run-card",
      expectHeading: false,
      config: {
        growbox: "Flower Tent 1",
        show_header: false,
        compact: true,
        navigation_path: "/kraut-control/journal",
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          payload: makeRunPayload({ server_now_utc: FIXED_NOW_ISO }),
        }).hass,
      waitForSelector: 'ha-card[data-run-compact="true"]',
    },
    {
      id: "run_plan_harvest",
      tag: "kraut-control-run-card",
      expectHeading: true,
      config: {
        growbox: "Drying Tent",
        show_header: true,
        initial_tab: "plan",
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          payload: makeRunPayload({
            phase: "drying",
            phase_label: "Drying (60/60)",
            server_now_utc: FIXED_NOW_ISO,
          }),
        }).hass,
      waitForSelector: '[data-lifecycle-action="finish_curing"]',
    },
    {
      id: "status_lung_room",
      tag: "kraut-control-status-card",
      expectHeading: false,
      config: {
        entity: "sensor.wcag_lr_status",
        name: "Grow Room (Lung Room)",
        context_links: [
          { label: "Flower Tent 1", path: "/kraut-control/flower_tent_1" },
          { label: "Drying Tent 60/60", path: "/kraut-control/drying_tent" },
        ],
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          states: {
            "sensor.wcag_lr_status": {
              state: "optimal",
              attributes: { status_reason: "Room climate steady", active_priority: "P3" },
            },
          },
        }).hass,
      waitForSelector: ".st-context-link-btn",
    },
    {
      id: "actuators_lung_room",
      tag: "kraut-control-actuators-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        scope: "lung_room",
        show_header: true,
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          user: { is_admin: true },
          payload: makeActuatorsPayload({
            devices: [
              makeActuatorDevice({
                actuator_id: "humidifier.lr_dehum",
                name: "Room Dehumidifier",
                scope: "lung_room",
                scope_label: "Lung Room",
                role: "dehumidifier",
                role_label: "Dehumidifier",
                icon: "mdi:air-humidifier-off",
                actual_label: "On · 48%",
                target_label: "On",
                priority: "P1",
                reason_label: "lung-room moisture demand",
              }),
            ],
            sensors: [
              makeActuatorSensor({
                entity_id: "sensor.lr_temp",
                name: "Lung Room Temp",
                placement: "monitor_only",
                placement_label: "Lung Room",
                value_label: "21.0 °C",
              }),
            ],
          }),
        }).hass,
      waitForSelector: ".ac-row",
    },
    {
      id: "climate_chart_lung_room",
      tag: "kraut-control-climate-chart-card",
      expectHeading: true,
      config: {
        entity: "sensor.wcag_lr_status",
        scope: "lung_room",
        default_metric: "temp",
        show_header: true,
        language: "en",
      },
      makeHass: () => {
        const lrPayload = makeClimateTargetsPayload({
          scope: "lung_room",
          room_name: "Grow Room",
          phase_label: undefined,
          server_now_utc: FIXED_NOW_ISO,
          entities: {
            temp: "sensor.wcag_lr_temp",
            rh: "sensor.wcag_lr_rh",
            vpd: "sensor.wcag_lr_vpd",
            status: "sensor.wcag_lr_status",
            phase: null,
          },
          live: { temp_c: 21.0, rh_pct: 48.0, vpd_kpa: 1.29 },
          targets: {
            vpd_kpa: null,
            day_temp_c: [18.0, 24.0],
            night_temp_c: [18.0, 24.0],
            rh_pct: null,
            hard_max_rh_pct: 65.0,
          },
          room_diagnostics: {
            dew_point_c: 9.4,
            dew_point_entity_id: "sensor.wcag_lr_dp",
            abs_humidity_g_m3: 8.6,
            abs_humidity_entity_id: "sensor.wcag_lr_ah",
            moisture_deltas: [
              { growbox: "Flower Tent 1", delta_g_m3: 1.2, entity_id: "sensor.wcag_t1_d" },
            ],
          },
        });
        const history = makeSampleChartHistory("sensor.wcag_lr_temp");
        return createMockHass({
          states: {
            "sensor.wcag_lr_temp": { state: "21.0" },
            "sensor.wcag_lr_rh": { state: "48.0" },
            "sensor.wcag_lr_vpd": { state: "1.29" },
            "sensor.wcag_lr_status": { state: "optimal" },
          },
          callWS: async (msg) =>
            msg.type === "kraut_control/climate_targets" ? lrPayload : history,
        }).hass;
      },
      waitForSelector: '[data-room-diag="true"]',
    },
    {
      id: "camera_compare",
      tag: "kraut-control-camera-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        journal_path: "/kraut-control/journal",
        language: "en",
      },
      makeHass: () => makeDeterministicCameraHass(false),
      waitForSelector: '[data-action="toggle-compare"]',
      afterMount: async (card) => {
        const root = requireShadowRoot(card, "camera_compare");
        queryRequired<HTMLButtonElement>(
          root,
          '[data-action="toggle-compare"]',
          "camera_compare",
        ).click();
        await waitForShadow(card, ".cam-compare-grid");
      },
    },
    {
      id: "camera_dark_guard",
      tag: "kraut-control-camera-card",
      expectHeading: true,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        journal_path: "/kraut-control/journal",
        language: "en",
      },
      makeHass: () => makeDeterministicCameraHass(true),
      waitForSelector: '[data-camera-stage="dark-protected"]',
    },
    {
      id: "settings_overflow_and_wiring",
      tag: "kraut-control-settings-card",
      expectHeading: true,
      config: {
        type: "custom:kraut-control-settings-card",
        scope: "all",
        show_header: true,
        language: "en",
      },
      makeHass: () =>
        createMockHass({
          user: { is_admin: true },
          states: {
            "number.wcag_max_exhaust": { state: "80" },
            "switch.wcag_quiet": { state: "on" },
            "select.wcag_light_mode": { state: "manual_percent" },
          },
          payload: makeRichSettingsPayload(),
        }).hass,
      waitForSelector: "[data-overflow-menu-toggle]",
      afterMount: async (card) => {
        const root = requireShadowRoot(card, "settings_overflow_and_wiring");
        queryRequired<HTMLButtonElement>(
          root,
          "[data-overflow-menu-toggle]",
          "settings_overflow_and_wiring",
        ).click();
        await waitForShadow(card, '.sh-overflow-menu[role="menu"]');
        expect(root.querySelector("[data-wiring-binding]")).not.toBeNull();
      },
    },
    {
      id: "field_guide_setup",
      tag: "kraut-control-field-guide-card",
      expectHeading: true,
      config: makeRichFieldGuideConfig(fgLocaleUrl, "setup"),
      makeHass: makeFieldGuideHass,
      waitForSelector: ".setup-rec-link",
    },
    {
      id: "field_guide_calculators",
      tag: "kraut-control-field-guide-card",
      expectHeading: true,
      config: makeRichFieldGuideConfig(fgLocaleUrl, "calculators"),
      makeHass: makeFieldGuideHass,
      waitForSelector: ".calc-status-pill",
    },
    {
      id: "field_guide_targets",
      tag: "kraut-control-field-guide-card",
      expectHeading: true,
      config: makeRichFieldGuideConfig(fgLocaleUrl, "targets"),
      makeHass: makeFieldGuideHass,
      waitForSelector: ".targets-active-pill",
    },
    {
      id: "field_guide_chapters",
      tag: "kraut-control-field-guide-card",
      expectHeading: true,
      config: makeRichFieldGuideConfig(fgLocaleUrl, "chapters"),
      makeHass: makeFieldGuideHass,
      waitForSelector: ".hb-mode-btn",
    },
    {
      id: "field_guide_ai_check",
      tag: "kraut-control-field-guide-card",
      expectHeading: true,
      config: makeRichFieldGuideConfig(fgLocaleUrl, "ai_check"),
      makeHass: makeFieldGuideHass,
      waitForSelector: "#in-ai-focus",
    },
    {
      id: "journal_composer_filter_export",
      tag: "kraut-control-journal-card",
      expectHeading: true,
      config: {
        growbox: "Main Tent",
        show_header: true,
        language: "en",
      },
      makeHass: makeDeterministicJournalHass,
      waitForSelector: '[data-toggle-composer="true"]',
      afterMount: async (card) => {
        const root = requireShadowRoot(card, "journal_composer_filter_export");
        queryRequired<HTMLButtonElement>(
          root,
          '[data-toggle-search="true"]',
          "journal search",
        ).click();
        queryRequired<HTMLButtonElement>(
          root,
          '[data-toggle-composer="true"]',
          "journal composer",
        ).click();
        await waitForShadow(card, "#jr-title-input");
        await waitForShadow(card, "#jr-content-input");
        await waitForShadow(card, '[data-journal-search="true"]');
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// 1. Accessible Names, <h2> Landmarks, Label in Name & Valid ARIA (4.1.2 / 1.3.1 / 2.5.3)
// ---------------------------------------------------------------------------

describe("WCAG 2.2 AA — Accessible Names, Headings, Label in Name & ARIA Semantics (4.1.2 / 1.3.1 / 2.5.3)", () => {
  it("enforces h2 landmarks, non-empty accessible names, Label in Name, unique IDs, and valid ARIA across all 15 cards and secondary states", async () => {
    const fgUrl = "/__browser_wcag_aria_fg";
    const restoreFetch = installFieldGuideLocaleFetchMock(fgUrl);
    try {
      const specs = [...buildAllFifteenCardSpecs(fgUrl), ...buildSecondaryVariantSpecs(fgUrl)];
      const violations: string[] = [];

      for (const spec of specs) {
        await withMountedCard(
          {
            tag: spec.tag,
            width: 1280,
            hostWidth: 960,
            config: spec.config,
            hass: spec.makeHass(),
            waitForSelector: spec.waitForSelector,
          },
          async ({ card }) => {
            if (spec.afterMount) {
              await spec.afterMount(card);
            }
            const root = requireShadowRoot(card, spec.id);
            await settleNestedLitComponents(root);

            // 1a. No duplicate IDs within any individual ShadowRoot.
            for (const sr of collectShadowRoots(root)) {
              const seenIds = new Set<string>();
              for (const node of Array.from(sr.querySelectorAll("[id]"))) {
                const id = node.id.trim();
                if (!id) continue;
                if (seenIds.has(id)) {
                  violations.push(
                    `${spec.id} -> duplicate id="#${id}" in ${describeElement(sr.host)}`,
                  );
                }
                seenIds.add(id);
              }
            }

            // 1b. Strict semantic <h2> heading landmark check for all header-bearing cards.
            if (spec.expectHeading) {
              const heading = root.querySelector("h2");
              if (!heading || !isElementVisible(heading) || !computeAccessibleName(heading)) {
                violations.push(
                  `${spec.id}: card header must render a visible non-empty semantic <h2> heading landmark`,
                );
              }
            }

            const allElements = walkComposedElements(root);
            let interactiveCount = 0;

            for (const el of allElements) {
              const localRoot = el.getRootNode();
              const desc = `${spec.id} -> ${describeElement(el)}`;

              // 1c. Validate ARIA state attributes.
              const ariaExpanded = el.getAttribute("aria-expanded");
              if (ariaExpanded !== null && !VALID_ARIA_BOOLEAN.has(ariaExpanded)) {
                violations.push(`${desc}: invalid aria-expanded="${ariaExpanded}"`);
              }
              const ariaPressed = el.getAttribute("aria-pressed");
              if (ariaPressed !== null && !VALID_ARIA_TRISTATE.has(ariaPressed)) {
                violations.push(`${desc}: invalid aria-pressed="${ariaPressed}"`);
              }
              const ariaChecked = el.getAttribute("aria-checked");
              if (ariaChecked !== null && !VALID_ARIA_TRISTATE.has(ariaChecked)) {
                violations.push(`${desc}: invalid aria-checked="${ariaChecked}"`);
              }
              const ariaSelected = el.getAttribute("aria-selected");
              if (ariaSelected !== null && !VALID_ARIA_BOOLEAN.has(ariaSelected)) {
                violations.push(`${desc}: invalid aria-selected="${ariaSelected}"`);
              }
              const ariaInvalid = el.getAttribute("aria-invalid");
              if (ariaInvalid !== null && !VALID_ARIA_INVALID.has(ariaInvalid)) {
                violations.push(`${desc}: invalid aria-invalid="${ariaInvalid}"`);
              }
              const ariaBusy = el.getAttribute("aria-busy");
              if (ariaBusy !== null && !VALID_ARIA_BOOLEAN.has(ariaBusy)) {
                violations.push(`${desc}: invalid aria-busy="${ariaBusy}"`);
              }
              const ariaLive = el.getAttribute("aria-live");
              if (ariaLive !== null && !VALID_ARIA_LIVE.has(ariaLive)) {
                violations.push(`${desc}: invalid aria-live="${ariaLive}"`);
              }

              // 1d. Verify ARIA IDREF relationships resolve within local ShadowRoot/Document.
              if (localRoot instanceof ShadowRoot || localRoot instanceof Document) {
                for (const refAttr of [
                  "aria-controls",
                  "aria-labelledby",
                  "aria-describedby",
                ] as const) {
                  const raw = el.getAttribute(refAttr)?.trim();
                  if (!raw) continue;
                  // Collapsed disclosures/comboboxes may point to lazy-rendered popup panels.
                  if (refAttr === "aria-controls" && el.getAttribute("aria-expanded") === "false") {
                    continue;
                  }
                  for (const id of raw.split(/\s+/)) {
                    if (!localRoot.getElementById(id)) {
                      violations.push(`${desc}: dangling ${refAttr}="#${id}"`);
                    }
                  }
                }
              }

              // 1e. Named ARIA landmarks/widgets expose accessible names & required attrs.
              const role = el.getAttribute("role");
              if (
                (role === "region" ||
                  role === "table" ||
                  role === "progressbar" ||
                  role === "tablist" ||
                  role === "menu") &&
                isElementVisible(el)
              ) {
                if (!computeAccessibleName(el)) {
                  violations.push(`${desc}: [role="${role}"] missing accessible name`);
                }
                if (role === "progressbar") {
                  if (!el.getAttribute("aria-valuemin") || !el.getAttribute("aria-valuemax")) {
                    violations.push(`${desc}: [role="progressbar"] missing valuemin/valuemax`);
                  }
                  if (
                    !el.getAttribute("aria-valuetext")?.trim() &&
                    !el.getAttribute("aria-valuenow")?.trim()
                  ) {
                    violations.push(
                      `${desc}: [role="progressbar"] missing aria-valuenow/aria-valuetext`,
                    );
                  }
                }
              }

              // 1f. Visible <ha-icon> and <svg> must be aria-hidden (directly or via ancestor) or role="img" + name.
              const tag = el.tagName.toLowerCase();
              if ((tag === "ha-icon" || tag === "svg") && isRenderedNotHidden(el)) {
                const hidden = isAriaHiddenInTree(el);
                const isImgRole = role === "img";
                if (!hidden) {
                  if (!isImgRole) {
                    violations.push(
                      `${desc}: visible <${tag}> missing aria-hidden="true" or role="img"`,
                    );
                  } else if (!computeAccessibleName(el)) {
                    violations.push(`${desc}: <${tag} role="img"> missing accessible name`);
                  }
                }
              }

              // 1g. Every <button> must declare explicit type="button" (or type="submit" inside a <form>).
              if (
                tag === "button" &&
                el.getAttribute("type") !== "button" &&
                !(el.getAttribute("type") === "submit" && el.closest("form") !== null)
              ) {
                violations.push(`${desc}: <button> missing explicit type="button"`);
              }

              // 1h. Prohibited naming on generic role: <span>/<div> must not carry aria-label without an explicit ARIA role.
              if (
                (tag === "span" || tag === "div") &&
                el.hasAttribute("aria-label") &&
                !role?.trim()
              ) {
                violations.push(
                  `${desc}: generic <${tag}> must not have aria-label without an explicit ARIA role`,
                );
              }

              // 1i. Every visible interactive control has a non-empty accessible name and is not aria-hidden.
              if (el.matches(INTERACTIVE_SELECTOR) && isElementVisible(el)) {
                interactiveCount += 1;
                const name = computeAccessibleName(el);
                if (!name) {
                  violations.push(`${desc}: visible interactive control has empty accessible name`);
                }
                if (!isControlDisabled(el) && isAriaHiddenInTree(el)) {
                  violations.push(
                    `${desc}: enabled interactive control is inside aria-hidden="true"`,
                  );
                }

                // 1j. WCAG 2.5.3 Label in Name on visible <button>/<a> with explicit aria-label.
                if ((tag === "button" || tag === "a") && el.getAttribute("aria-label")?.trim()) {
                  const describedIds = new Set(
                    (el.getAttribute("aria-describedby") ?? "").trim().split(/\s+/).filter(Boolean),
                  );
                  const visibleLabel = extractVisibleLabelText(
                    el,
                    describedIds.size > 0 ? describedIds : undefined,
                  );
                  if (
                    hasAlphanumericLabel(visibleLabel) &&
                    !normalizeLabelText(name).includes(normalizeLabelText(visibleLabel))
                  ) {
                    violations.push(
                      `${desc}: WCAG 2.5.3 Label in Name violation — visible text "${visibleLabel}" not contained in accessible name "${name}"`,
                    );
                  }
                }
              }
            }

            expect(
              interactiveCount,
              `${spec.id}: expected at least 1 visible interactive control`,
            ).toBeGreaterThan(0);
          },
        );
      }

      expect(violations, `ARIA / accessible-name violations:\n${violations.join("\n")}`).toEqual(
        [],
      );
    } finally {
      restoreFetch();
    }
  });

  it("verifies <kc-tooltip> Top-Layer popover, hover/focus/tap & Escape dismissal, and <kc-priority-badge> interactive P0-P4 navigation", async () => {
    await page.viewport(640, 800);
    applyHaTheme(false);

    // 1. Plain <kc-tooltip>: popover="manual", >= 24x24px raw hitbox, hover, focus, tap, Escape
    const host = document.createElement("div");
    host.style.cssText = "padding: 80px 40px; display: flex; gap: 24px; align-items: center;";
    const tip = new KrautControlTooltip();
    tip.label = "Leaf VPD explanation";
    tip.text = "Leaf VPD tracks vapor pressure deficit at leaf surface temperature.";

    const badge = new KrautControlPriorityBadge();
    badge.priority = "P1";
    badge.lang = "en";
    badge.fieldGuidePath = "/kraut-control/field-guide";

    host.append(tip, badge);
    document.body.appendChild(host);

    try {
      await nextFrame(tip);
      await nextFrame(badge);

      const tipRoot = requireShadowRoot(tip, "kc-tooltip");
      const tipBtn = queryRequired<HTMLButtonElement>(tipRoot, "button.kc-tip-btn", "kc-tooltip");
      const tipBubble = queryRequired<HTMLElement>(tipRoot, "#kc-tip-bubble", "kc-tooltip");
      expect(tipBubble.getAttribute("popover")).toBe("manual");
      expect(tipBubble.getAttribute("role")).toBe("tooltip");
      expect(tipBtn.getAttribute("aria-describedby")).toBe("kc-tip-bubble");
      expect(tipBtn.getAttribute("aria-expanded")).toBe("false");
      const tipBox = measureTargetBox(tipBtn);
      expect(tipBox.width).toBeGreaterThanOrEqual(WCAG_MIN_TARGET_PX - TARGET_TOLERANCE_PX);
      expect(tipBox.height).toBeGreaterThanOrEqual(WCAG_MIN_TARGET_PX - TARGET_TOLERANCE_PX);

      // Hover open -> Top-Layer :popover-open active
      await userEvent.hover(tipBtn);
      await nextFrame(tip);
      expect(tipBtn.getAttribute("aria-expanded")).toBe("true");
      expect(tipBubble.classList.contains("is-open")).toBe(true);
      expect(tipBubble.matches(":popover-open")).toBe(true);

      // Escape dismisses open hover tooltip cleanly
      await userEvent.keyboard("{Escape}");
      await nextFrame(tip);
      expect(tipBtn.getAttribute("aria-expanded")).toBe("false");
      expect(tipBubble.classList.contains("is-open")).toBe(false);
      await userEvent.unhover(tipBtn);

      // Keyboard focus opens tooltip; Escape closes it
      tipBtn.focus();
      await nextFrame(tip);
      expect(tipBtn.getAttribute("aria-expanded")).toBe("true");
      await userEvent.keyboard("{Escape}");
      await nextFrame(tip);
      expect(tipBtn.getAttribute("aria-expanded")).toBe("false");

      // Tap / click pins tooltip open and second click toggles closed
      tipBtn.click();
      await nextFrame(tip);
      expect(tipBtn.getAttribute("aria-expanded")).toBe("true");
      expect(tipBubble.matches(":popover-open")).toBe(true);
      tipBtn.click();
      await nextFrame(tip);
      expect(tipBtn.getAttribute("aria-expanded")).toBe("false");

      // 2. <kc-priority-badge>: interactive P0-P4 5-tier preview & keyboard navigation
      const badgeRoot = requireShadowRoot(badge, "kc-priority-badge");
      const badgeTip = queryRequired<KrautControlTooltip>(
        badgeRoot,
        "kc-tooltip",
        "kc-priority-badge",
      );
      await nextFrame(badgeTip);
      const badgeTipRoot = requireShadowRoot(badgeTip, "kc-priority-badge tooltip");
      const badgeTrigger = queryRequired<HTMLButtonElement>(
        badgeTipRoot,
        "button.kc-tip-btn",
        "kc-priority-badge trigger",
      );
      const badgeBubble = queryRequired<HTMLElement>(
        badgeTipRoot,
        "#kc-tip-bubble",
        "kc-priority-badge bubble",
      );
      expect(badgeTrigger.getAttribute("aria-controls")).toBe("kc-tip-bubble");
      expect(badgeBubble.getAttribute("role")).toBe("region");
      expect(computeAccessibleName(badgeBubble)).not.toBe("");

      badgeTrigger.click();
      await nextFrame(badge);
      await nextFrame(badgeTip);
      expect(badgeTrigger.getAttribute("aria-expanded")).toBe("true");
      expect(badgeBubble.matches(":popover-open")).toBe(true);

      const tierRows = Array.from(
        badgeRoot.querySelectorAll<HTMLButtonElement>("button.kc-prio-stack-row"),
      );
      expect(tierRows).toHaveLength(5);
      expect(tierRows.map((r) => r.dataset.tier)).toEqual(["P0", "P1", "P2", "P3", "P4"]);
      expect(tierRows[1].getAttribute("aria-current")).toBe("true");
      expect(tierRows[1].getAttribute("aria-pressed")).toBe("true");

      const detailPanel = queryRequired<HTMLElement>(
        badgeRoot,
        '.kc-prio-tip-detail[aria-live="polite"]',
        "kc-priority-badge detail",
      );
      const p1Detail = detailPanel.textContent?.trim() ?? "";
      expect(p1Detail).not.toBe("");

      // Focus P1 row and navigate via ArrowDown / End / Home across P0-P4
      tierRows[1].focus();
      await userEvent.keyboard("{ArrowDown}");
      await nextFrame(badge);
      expect(badgeRoot.activeElement).toBe(tierRows[2]);
      expect(tierRows[2].getAttribute("aria-pressed")).toBe("true");
      expect(detailPanel.textContent?.trim()).not.toBe(p1Detail);

      await userEvent.keyboard("{End}");
      await nextFrame(badge);
      expect(badgeRoot.activeElement).toBe(tierRows[4]);
      expect(tierRows[4].getAttribute("aria-pressed")).toBe("true");

      await userEvent.keyboard("{Home}");
      await nextFrame(badge);
      expect(badgeRoot.activeElement).toBe(tierRows[0]);
      expect(tierRows[0].getAttribute("aria-pressed")).toBe("true");

      // Escape dismisses rich popover and restores focus cleanly to trigger button
      await userEvent.keyboard("{Escape}");
      await nextFrame(badge);
      await nextFrame(badgeTip);
      expect(badgeTrigger.getAttribute("aria-expanded")).toBe("false");
      expect(badgeBubble.matches(":popover-open")).toBe(false);
    } finally {
      host.remove();
    }
  });

  it("exposes accessible error alert, retry button, and empty-state status semantics with zero overflow at 360px", async () => {
    await withMountedCard(
      {
        tag: "kraut-control-actuators-card",
        width: 360,
        hostWidth: 344,
        config: { growbox: "Error Tent", show_header: true, language: "en" },
        hass: createMockHass({
          callWS: async () => {
            throw new Error("Backend offline");
          },
        }).hass,
        waitForSelector: ".kc-error-box",
      },
      ({ card, haCard }) => {
        const root = requireShadowRoot(card, "error chrome");
        const alertBox = queryRequired<HTMLElement>(root, '.kc-error-box[role="alert"]', "error");
        expect(alertBox.textContent).toContain("Backend offline");
        const retryBtn = queryRequired<HTMLButtonElement>(root, "button.kc-retry-btn", "error");
        expect(retryBtn.getAttribute("type")).toBe("button");
        expect(computeAccessibleName(retryBtn)).not.toBe("");
        const rect = retryBtn.getBoundingClientRect();
        expect(rect.width).toBeGreaterThanOrEqual(WCAG_MIN_TARGET_PX);
        expect(rect.height).toBeGreaterThanOrEqual(WCAG_MIN_TARGET_PX);
        assertZeroOverflow(haCard);
      },
    );

    await withMountedCard(
      {
        tag: "kraut-control-actuators-card",
        width: 360,
        hostWidth: 344,
        config: { growbox: "Empty Tent", show_header: true, language: "en" },
        hass: createMockHass({
          payload: makeActuatorsPayload({ found: false }),
        }).hass,
        waitForSelector: ".kc-empty-state",
      },
      ({ card, haCard }) => {
        const root = requireShadowRoot(card, "empty chrome");
        const statusBox = queryRequired<HTMLElement>(
          root,
          '.kc-empty-state[role="status"]',
          "empty",
        );
        expect(statusBox.textContent?.trim()).not.toBe("");
        assertZeroOverflow(haCard);
      },
    );
  });
});

// ---------------------------------------------------------------------------
// 2. Keyboard Operability, Focus Visibility, Focus Not Obscured & Escape (2.1.1 / 2.4.7 / 2.4.11)
// ---------------------------------------------------------------------------

describe("WCAG 2.2 AA — Keyboard Operability, Focus Visibility & Escape Dismissal (2.1.1 / 2.4.7 / 2.4.11)", () => {
  for (const scenario of [
    { label: "desktop Light (1280px)", width: 1280, hostWidth: 960, dark: false },
    { label: "mobile Dark (360px)", width: 360, hostWidth: 344, dark: true },
  ] as const) {
    it(`tabs cleanly through all 15 cards at ${scenario.label} with >= 2px high-contrast :focus-visible outline, unobscured focus, and zero keyboard trap`, async () => {
      const fgUrl = `/__browser_wcag_kbd_${scenario.width}`;
      const restoreFetch = installFieldGuideLocaleFetchMock(fgUrl);
      try {
        const specs = buildAllFifteenCardSpecs(fgUrl);
        const focusViolations: string[] = [];

        for (const spec of specs) {
          const beforeBtn = document.createElement("button");
          beforeBtn.type = "button";
          beforeBtn.textContent = "Before card";
          const afterBtn = document.createElement("button");
          afterBtn.type = "button";
          afterBtn.textContent = "After card";

          const mounted = await mountCard({
            tag: spec.tag,
            width: scenario.width,
            height: 960,
            hostWidth: scenario.hostWidth,
            dark: scenario.dark,
            config: spec.config,
            hass: spec.makeHass(),
            waitForSelector: spec.waitForSelector,
          });

          try {
            if (spec.afterMount) {
              await spec.afterMount(mounted.card);
            }
            await settleNestedLitComponents(requireShadowRoot(mounted.card, spec.id));
            document.body.insertBefore(beforeBtn, mounted.wrap);
            document.body.appendChild(afterBtn);

            beforeBtn.focus();
            expect(document.activeElement).toBe(beforeBtn);

            const visited = new Set<Element>();
            let reachedAfter = false;

            for (let step = 0; step < MAX_TAB_STEPS_PER_CARD; step += 1) {
              await userEvent.tab();
              const active = getDeepActiveElement();
              if (active === afterBtn) {
                reachedAfter = true;
                break;
              }
              if (!active || active === document.body || active === beforeBtn) {
                focusViolations.push(`${spec.id}: unexpected focus drop at tab step ${step + 1}`);
                break;
              }
              if (visited.has(active)) {
                focusViolations.push(
                  `${spec.id}: keyboard trap detected on ${describeElement(active)}`,
                );
                break;
              }
              visited.add(active);

              // Check visible :focus-visible outline (>= 2px) or inset box-shadow ring and WCAG 1.4.11 >= 3.0:1 contrast.
              const ringTarget = resolveFocusRingElement(active);
              const style = getComputedStyle(ringTarget);
              const outlineWidth = Number.parseFloat(style.outlineWidth);
              const hasOutlineRing =
                style.outlineStyle !== "none" &&
                Number.isFinite(outlineWidth) &&
                outlineWidth >= MIN_FOCUS_OUTLINE_PX;
              const insetRing = hasOutlineRing
                ? null
                : parseInsetBoxShadowFocusRing(style.boxShadow);
              if (!hasOutlineRing && (!insetRing || insetRing.widthPx < MIN_FOCUS_OUTLINE_PX)) {
                focusViolations.push(
                  `${spec.id} -> ${describeElement(active)}: missing visible focus ring (outline=${style.outlineStyle} ${style.outlineWidth}, boxShadow=${style.boxShadow})`,
                );
              } else {
                const outlineOffset = Number.parseFloat(style.outlineOffset);
                const isInset =
                  !hasOutlineRing || (Number.isFinite(outlineOffset) && outlineOffset < 0);
                // Outset outlines paint over the element's backdrop; inset rings paint over its own background.
                // `.cam-fullscreen-btn` is positioned over sibling `.cam-stage` (#11161c) rather than inside it.
                const stageSibling =
                  !isInset && ringTarget.matches(".cam-fullscreen-btn")
                    ? ringTarget.closest(".cam-stage-wrap")?.querySelector(".cam-stage")
                    : null;
                const ringSurface = isInset
                  ? renderedBackground(ringTarget, mounted.cardBg, mounted.haCard)
                  : stageSibling
                    ? renderedBackground(stageSibling, mounted.cardBg, mounted.haCard)
                    : renderedBackdrop(ringTarget, mounted.cardBg, mounted.haCard);
                const ringColorCss = hasOutlineRing
                  ? style.outlineColor
                  : (insetRing?.colorCss ?? style.outlineColor);
                const ringRgb = compositeOver(parseCssColor(ringColorCss), ringSurface);
                const ratio = contrastRatio(ringRgb, ringSurface);
                if (ratio < WCAG_FOCUS_CONTRAST_RATIO) {
                  focusViolations.push(
                    `${spec.id} -> ${describeElement(active)}: focus ring contrast ${ratio.toFixed(2)}:1 < ${WCAG_FOCUS_CONTRAST_RATIO}:1`,
                  );
                }
              }

              if (hasOutlineRing) {
                const clippedBy = findOutlineClipAncestor(ringTarget);
                if (clippedBy) {
                  focusViolations.push(
                    `${spec.id}@${scenario.width} -> ${describeElement(active)}: focus outline clipped by ${clippedBy}`,
                  );
                }
              }

              // WCAG 2.4.11 Focus Not Obscured: focused element has rendered area, sits in viewport, and is unobscured at center.
              const rect = ringTarget.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 0) {
                focusViolations.push(
                  `${spec.id} -> ${describeElement(active)}: focused element has zero rendered area`,
                );
              } else if (
                rect.bottom <= 0 ||
                rect.top >= window.innerHeight ||
                rect.right <= 0 ||
                rect.left >= window.innerWidth
              ) {
                focusViolations.push(
                  `${spec.id} -> ${describeElement(active)}: focused element is outside viewport`,
                );
              } else {
                const obscuredBy = findObscuringElement(active, ringTarget);
                if (obscuredBy !== null) {
                  focusViolations.push(
                    `${spec.id} -> ${describeElement(active)}: focused element is obscured at center by ${obscuredBy}`,
                  );
                }
              }
            }

            expect(
              reachedAfter,
              `${spec.id}: Tab must exit card cleanly to trailing sentinel within ${MAX_TAB_STEPS_PER_CARD} steps`,
            ).toBe(true);
            expect(
              visited.size,
              `${spec.id}: expected keyboard-reachable controls`,
            ).toBeGreaterThanOrEqual(2);

            await userEvent.tab({ shift: true });
            const shiftedActive = getDeepActiveElement();
            expect(shiftedActive, `${spec.id}: Shift+Tab should re-enter card`).not.toBe(afterBtn);
            expect(shiftedActive, `${spec.id}: Shift+Tab should land inside card`).not.toBe(
              beforeBtn,
            );
          } finally {
            beforeBtn.remove();
            afterBtn.remove();
            mounted.cleanup();
          }
        }

        expect(
          focusViolations,
          `Focus / keyboard violations (${scenario.label}):\n${focusViolations.join("\n")}`,
        ).toEqual([]);
      } finally {
        restoreFetch();
      }
    });
  }

  it("supports Escape dismissal and roving keyboard navigation across Settings overflow, Field Guide tabs, Climate Chart, Journal, and Run confirm bars", async () => {
    const fgUrl = "/__browser_wcag_escape_fg";
    const restoreFetch = installFieldGuideLocaleFetchMock(fgUrl);
    try {
      // 1. Settings Hub mobile overflow menu dismisses on Escape and restores focus
      await withMountedCard(
        {
          tag: "kraut-control-settings-card",
          width: 412,
          hostWidth: 396,
          config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
          hass: createMockHass({
            user: { is_admin: true },
            states: { "number.wcag_max_exhaust": { state: "80" } },
            payload: makeRichSettingsPayload(),
          }).hass,
          waitForSelector: "[data-overflow-menu-toggle]",
        },
        async ({ card }) => {
          const root = requireShadowRoot(card, "settings overflow escape");
          const trigger = queryRequired<HTMLButtonElement>(
            root,
            "[data-overflow-menu-toggle]",
            "settings overflow",
          );
          trigger.click();
          await waitForShadow(card, '.sh-overflow-menu[role="menu"]');
          expect(trigger.getAttribute("aria-expanded")).toBe("true");
          await userEvent.keyboard("{Escape}");
          await nextFrame(card);
          expect(root.querySelector('.sh-overflow-menu[role="menu"]')).toBeNull();
          expect(trigger.getAttribute("aria-expanded")).toBe("false");
          expect(root.activeElement).toBe(trigger);
        },
      );

      // 2. Field Guide horizontal tablist roving ArrowRight/ArrowLeft in LTR & RTL
      for (const rtl of [false, true] as const) {
        document.documentElement.dir = rtl ? "rtl" : "ltr";
        await withMountedCard(
          {
            tag: "kraut-control-field-guide-card",
            width: 960,
            rtl,
            config: makeRichFieldGuideConfig(fgUrl, "diagnostics"),
            hass: makeFieldGuideHass(),
            waitForSelector: '[role="tab"]',
          },
          async ({ card }) => {
            const root = requireShadowRoot(
              card as KrautControlFieldGuideCard,
              `fg tabs rtl=${rtl}`,
            );
            const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
            expect(tabs.length).toBeGreaterThanOrEqual(4);
            const activeTab = tabs.find((t) => t.getAttribute("aria-selected") === "true");
            expect(activeTab).toBeDefined();
            if (!activeTab) return;
            const startIdx = tabs.indexOf(activeTab);
            activeTab.focus();
            await userEvent.keyboard("{ArrowRight}");
            await nextFrame(card);
            const expectedIdx = rtl
              ? (startIdx - 1 + tabs.length) % tabs.length
              : (startIdx + 1) % tabs.length;
            expect(root.activeElement).toBe(tabs[expectedIdx]);
            expect(tabs[expectedIdx].getAttribute("aria-selected")).toBe("true");
          },
        );
      }
      document.documentElement.removeAttribute("dir");

      // 3. Run card dry-yield inline confirm bar dismisses on Escape and restores focus
      await withMountedCard(
        {
          tag: "kraut-control-run-card",
          width: 480,
          config: { growbox: "Dry Tent", show_header: true, language: "en" },
          hass: createMockHass({
            payload: makeRunPayload({ phase: "drying", phase_label: "Drying (60/60)" }),
          }).hass,
          waitForSelector: '[data-lifecycle-action="finish_curing"]',
        },
        async ({ card }) => {
          const root = requireShadowRoot(card, "run confirm escape");
          const btn = queryRequired<HTMLButtonElement>(
            root,
            '[data-lifecycle-action="finish_curing"]',
            "run finish curing",
          );
          btn.click();
          await waitForShadow(card, ".kc-confirm-bar");
          await userEvent.keyboard("{Escape}");
          await nextFrame(card);
          expect(root.querySelector(".kc-confirm-bar")).toBeNull();
          expect(root.activeElement).toBe(btn);
        },
      );

      // 4. Journal search query clears & entry row menu dismisses cleanly on Escape restoring focus
      await withMountedCard(
        {
          tag: "kraut-control-journal-card",
          width: 760,
          config: { growbox: "Main Tent", show_header: true, language: "en" },
          hass: makeDeterministicJournalHass(),
          waitForSelector: '[data-toggle-search="true"]',
        },
        async ({ card }) => {
          const root = requireShadowRoot(card, "journal escape");
          queryRequired<HTMLButtonElement>(
            root,
            '[data-toggle-search="true"]',
            "journal search btn",
          ).click();
          const searchInput = await waitForShadow<HTMLInputElement>(
            card,
            '[data-journal-search="true"]',
          );
          searchInput.focus();
          searchInput.value = "topped";
          searchInput.dispatchEvent(new Event("input", { bubbles: true }));
          await nextFrame(card);
          expect(searchInput.value).toBe("topped");
          await userEvent.keyboard("{Escape}");
          await nextFrame(card);
          expect(searchInput.value).toBe("");

          const menuToggle = queryRequired<HTMLButtonElement>(
            root,
            "[data-entry-menu-toggle]",
            "journal entry menu toggle",
          );
          menuToggle.click();
          await waitForShadow(card, "[data-entry-menu]");
          await userEvent.keyboard("{Escape}");
          await nextFrame(card);
          expect(root.querySelector("[data-entry-menu]")).toBeNull();
          expect(root.activeElement).toBe(menuToggle);
        },
      );

      // 5. Climate Chart metric tablist roving nav & keyboard scrub crosshair Escape dismissal
      await withMountedCard(
        {
          tag: "kraut-control-climate-chart-card",
          width: 960,
          config: {
            growbox: "Flower Tent 1",
            show_header: true,
            default_metric: "vpd",
            default_range: "24h",
            language: "en",
          },
          hass: (() => {
            const targets = makeClimateTargetsPayload({ server_now_utc: FIXED_NOW_ISO });
            const history = makeSampleChartHistory("sensor.browser_tent_leaf_vpd");
            return createMockHass({
              states: {
                "sensor.browser_tent_leaf_vpd": { state: "1.18" },
                "sensor.browser_tent_temp": { state: "24.5" },
                "sensor.browser_tent_rh": { state: "54.0" },
              },
              callWS: async (msg) =>
                msg.type === "kraut_control/climate_targets" ? targets : history,
            }).hass;
          })(),
          waitForSelector: ".cc-plot-wrap",
        },
        async ({ card }) => {
          const root = requireShadowRoot(card, "climate chart keyboard");
          const plotWrap = queryRequired<HTMLElement>(root, ".cc-plot-wrap", "climate chart");
          plotWrap.focus();
          await userEvent.keyboard("{ArrowRight}");
          await nextFrame(card);
          expect(root.querySelector(".cc-tooltip")).not.toBeNull();
          await userEvent.keyboard("{Escape}");
          await nextFrame(card);
          expect(root.querySelector(".cc-tooltip")).toBeNull();

          const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
          expect(tabs.length).toBe(3);
          tabs[0].focus();
          await userEvent.keyboard("{ArrowRight}");
          await nextFrame(card);
          expect(root.activeElement).toBe(tabs[1]);
          expect(tabs[1].getAttribute("aria-selected")).toBe("true");
        },
      );

      // 6. Settings Hub desktop vertical rail roving keyboard navigation (ArrowDown / End / Home)
      await withMountedCard(
        {
          tag: "kraut-control-settings-card",
          width: 1280,
          hostWidth: 960,
          config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
          hass: createMockHass({
            user: { is_admin: true },
            states: {
              "number.wcag_max_exhaust": { state: "80" },
              "switch.wcag_quiet": { state: "on" },
              "select.wcag_light_mode": { state: "manual_percent" },
            },
            payload: makeRichSettingsPayload(),
          }).hass,
          waitForSelector: '.sh-rail [role="tab"]',
        },
        async ({ card }) => {
          const root = requireShadowRoot(card, "settings desktop rail");
          const railTabs = Array.from(
            root.querySelectorAll<HTMLButtonElement>('.sh-rail [role="tab"]'),
          );
          expect(railTabs.length).toBeGreaterThanOrEqual(3);
          const activeTab = railTabs.find((t) => t.getAttribute("aria-selected") === "true");
          expect(activeTab).toBeDefined();
          if (!activeTab) return;
          activeTab.focus();
          await userEvent.keyboard("{End}");
          await nextFrame(card);
          expect(root.activeElement).toBe(railTabs[railTabs.length - 1]);
          expect(railTabs[railTabs.length - 1].getAttribute("aria-selected")).toBe("true");
          await userEvent.keyboard("{Home}");
          await nextFrame(card);
          expect(root.activeElement).toBe(railTabs[0]);
          expect(railTabs[0].getAttribute("aria-selected")).toBe("true");
        },
      );
    } finally {
      restoreFetch();
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Touch Target Sizes >= 24×24 CSS px (WCAG 2.2 SC 2.5.8)
// ---------------------------------------------------------------------------

describe("WCAG 2.2 AA — Touch Target Size >= 24×24 CSS px (SC 2.5.8)", () => {
  for (const width of [360, 1280] as const) {
    it(`enforces >= 24×24px interactive touch targets across all 15 cards and secondary states at ${width}px`, async () => {
      const fgUrl = `/__browser_wcag_targets_${width}`;
      const restoreFetch = installFieldGuideLocaleFetchMock(fgUrl);
      try {
        const specs = [...buildAllFifteenCardSpecs(fgUrl), ...buildSecondaryVariantSpecs(fgUrl)];
        const violations: string[] = [];
        let measuredTooltips = 0;

        for (const spec of specs) {
          await withMountedCard(
            {
              tag: spec.tag,
              width,
              height: 1600,
              hostWidth: width === 360 ? 344 : 1080,
              config: spec.config,
              hass: spec.makeHass(),
              waitForSelector: spec.waitForSelector,
            },
            async ({ card }) => {
              if (spec.afterMount) {
                await spec.afterMount(card);
              }
              const root = requireShadowRoot(card, `${spec.id}@${width}`);
              await settleNestedLitComponents(root);

              const controls = walkComposedElements(root).filter(
                (el) =>
                  el.matches(INTERACTIVE_SELECTOR) &&
                  isElementVisible(el) &&
                  !isControlDisabled(el),
              );
              expect(
                controls.length,
                `${spec.id}@${width}: expected visible enabled controls`,
              ).toBeGreaterThan(0);

              for (const el of controls) {
                if (el.matches("button.kc-tip-btn")) {
                  measuredTooltips += 1;
                }
                const box = measureTargetBox(el);
                if (
                  box.width < WCAG_MIN_TARGET_PX - TARGET_TOLERANCE_PX ||
                  box.height < WCAG_MIN_TARGET_PX - TARGET_TOLERANCE_PX
                ) {
                  violations.push(
                    `${spec.id}@${width} -> ${describeElement(el)}: raw ${box.width.toFixed(1)}×${box.height.toFixed(1)}px < ${WCAG_MIN_TARGET_PX}×${WCAG_MIN_TARGET_PX}px`,
                  );
                }
              }
            },
          );
        }

        expect(
          measuredTooltips,
          `expected visible <kc-tooltip> triggers audited at ${width}px`,
        ).toBeGreaterThan(0);
        expect(
          violations,
          `WCAG 2.5.8 touch target violations at ${width}px:\n${violations.join("\n")}`,
        ).toEqual([]);
      } finally {
        restoreFetch();
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 4. Reduced Motion (WCAG 2.3.3)
// ---------------------------------------------------------------------------

describe("WCAG 2.2 AA — Reduced Motion (2.3.3)", () => {
  it("cancels and suppresses all CSS and WAAPI animations across skeletons, pulsing indicators, menus, confirm bars, and tooltips under prefers-reduced-motion: reduce", async () => {
    const runningAnimations: string[] = [];
    const assertNoRunningAnimationsInRoot = (label: string, root: ShadowRoot): void => {
      for (const anim of getRunningSubtreeAnimations(root)) {
        runningAnimations.push(describeAnimation(label, anim));
      }
      for (const el of walkComposedElements(root)) {
        const style = getComputedStyle(el);
        if (isRunningAnimation(style)) {
          runningAnimations.push(
            `${label} -> ${describeElement(el)}: CSS animationName=${style.animationName}, duration=${style.animationDuration}, playState=${style.animationPlayState}`,
          );
        }
      }
    };

    try {
      // 4a. Baseline under no-preference: loading skeleton & pulsing actuator/irrigation indicators animate.
      await commands.setReducedMotion("no-preference");
      expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(false);

      await withMountedCard(
        {
          tag: "kraut-control-actuators-card",
          width: 480,
          config: { growbox: "Anim Tent", show_header: true, language: "en" },
          hass: createMockHass({
            callWS: () => new Promise(() => {}),
          }).hass,
          waitForSelector: ".kc-skel-box",
        },
        async ({ card }) => {
          const root = requireShadowRoot(card, "skeleton live reduced-motion toggle");
          const skel = queryRequired(root, ".kc-skel-box", "skeleton box");
          expect(getComputedStyle(skel).animationName).not.toBe("none");

          await commands.setReducedMotion("reduce");
          await nextFrame(card);
          expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
          assertNoRunningAnimationsInRoot("actuators(skeleton->reduce)", root);
        },
      );

      await commands.setReducedMotion("reduce");

      // 4b. Active pulsing actuator dot under reduced motion
      await withMountedCard(
        {
          tag: "kraut-control-actuators-card",
          width: 640,
          config: { growbox: "Pulse Tent", show_header: true, language: "en" },
          hass: createMockHass({
            payload: makeActuatorsPayload({
              devices: [makeActuatorDevice({ actual_is_on: true, control_state: "active" })],
            }),
          }).hass,
          waitForSelector: ".ac-row",
        },
        ({ card }) => {
          assertNoRunningAnimationsInRoot(
            "actuators(active)",
            requireShadowRoot(card, "actuators reduced motion"),
          );
        },
      );

      // 4c. Pulsing irrigation badge + inline confirm bar under reduced motion
      await withMountedCard(
        {
          tag: "kraut-control-irrigation-card",
          width: 480,
          config: { growbox: "Irr Tent", show_header: true, language: "en" },
          hass: createMockHass({
            payload: makeIrrigationPayload({
              server_now_utc: FIXED_NOW_ISO,
              zones: [
                makeIrrigationZone({
                  zone_id: "z1",
                  is_pulsing: true,
                  status: "pulsing",
                  status_label: "Pulsing",
                  pulse_ends_at_iso: "2026-06-15T12:00:45Z",
                }),
              ],
            }),
          }).hass,
          waitForSelector: ".irr-status-badge",
        },
        async ({ card }) => {
          const root = requireShadowRoot(card, "irrigation reduced motion");
          assertNoRunningAnimationsInRoot("irrigation(pulsing)", root);
          const waterBtn = root.querySelector<HTMLButtonElement>('[data-water-now="z1"]');
          if (waterBtn && !waterBtn.disabled) {
            waterBtn.click();
            await nextFrame(card);
            assertNoRunningAnimationsInRoot("irrigation(confirm-bar)", root);
          }
        },
      );

      // 4d. Settings Hub overflow menu & confirm panel under reduced motion
      await withMountedCard(
        {
          tag: "kraut-control-settings-card",
          width: 412,
          config: { type: "custom:kraut-control-settings-card", scope: "all", language: "en" },
          hass: createMockHass({
            user: { is_admin: true },
            states: { "number.wcag_max_exhaust": { state: "80" } },
            payload: makeRichSettingsPayload(),
          }).hass,
          waitForSelector: "[data-overflow-menu-toggle]",
        },
        async ({ card }) => {
          const root = requireShadowRoot(card, "settings reduced motion");
          queryRequired<HTMLButtonElement>(
            root,
            "[data-overflow-menu-toggle]",
            "settings overflow",
          ).click();
          await waitForShadow(card, '.sh-overflow-menu[role="menu"]');
          assertNoRunningAnimationsInRoot("settings(overflow-menu)", root);
        },
      );

      // 4e. Standalone <kc-tooltip> & <kc-priority-badge> transitions/animations under reduced motion
      const tip = new KrautControlTooltip();
      tip.label = "Reduced motion tooltip";
      tip.text = "No transitions or running animations under reduced motion.";
      document.body.appendChild(tip);
      await nextFrame(tip);
      const tipRoot = requireShadowRoot(tip, "tooltip reduced motion");
      queryRequired<HTMLButtonElement>(tipRoot, "button.kc-tip-btn", "tip").click();
      await nextFrame(tip);
      assertNoRunningAnimationsInRoot("kc-tooltip(open)", tipRoot);
      tip.remove();

      expect(
        runningAnimations,
        `Active CSS/WAAPI animations found under prefers-reduced-motion: reduce:\n${runningAnimations.join("\n")}`,
      ).toEqual([]);
    } finally {
      await commands.setReducedMotion("no-preference");
    }
  });
});

// ---------------------------------------------------------------------------
// 5. Mobile 320px & 360px Reflow (1.4.10) & RTL (dir="rtl") Zero Overflow
// ---------------------------------------------------------------------------

describe("WCAG 2.2 AA — Mobile 320px / 360px Reflow & RTL Zero Overflow (1.4.10)", () => {
  for (const width of [320, 360] as const) {
    it(`renders all 15 cards, secondary states, and shared components under dir="rtl" at ${width}px with zero horizontal overflow`, async () => {
      const fgUrl = `/__browser_wcag_rtl_${width}`;
      const restoreFetch = installFieldGuideLocaleFetchMock(fgUrl);
      try {
        const specs = [...buildAllFifteenCardSpecs(fgUrl), ...buildSecondaryVariantSpecs(fgUrl)];
        const hostWidth = width - 16;
        document.documentElement.dir = "rtl";

        for (const spec of specs) {
          await withMountedCard(
            {
              tag: spec.tag,
              width,
              height: 1600,
              hostWidth,
              rtl: true,
              config: spec.config,
              hass: spec.makeHass(),
              waitForSelector: spec.waitForSelector,
            },
            async ({ card, haCard, wrap }) => {
              if (spec.afterMount) {
                await spec.afterMount(card);
              }
              await settleNestedLitComponents(requireShadowRoot(card, `${spec.id} RTL@${width}`));

              expect(getComputedStyle(haCard).direction, `${spec.id} RTL direction`).toBe("rtl");
              assertZeroOverflow(haCard);
              assertZeroOverflow(wrap);
              assertZeroOverflow(document.documentElement);
            },
          );
        }

        // Standalone <kc-tooltip> & <kc-priority-badge> under dir="rtl" at 320px/360px
        await page.viewport(width, 720);
        const wrap = document.createElement("div");
        wrap.dir = "rtl";
        wrap.style.cssText = `width: ${hostWidth}px; margin: 8px; box-sizing: border-box; display: flex; gap: 8px; flex-wrap: wrap;`;
        const tip = new KrautControlTooltip();
        tip.label = "Info";
        tip.text = `Tooltip reflow check under RTL at ${width}px width.`;
        const badge = new KrautControlPriorityBadge();
        badge.priority = "P0";
        badge.lang = "en";
        wrap.append(tip, badge);
        document.body.appendChild(wrap);
        try {
          await nextFrame(tip);
          await nextFrame(badge);
          assertZeroOverflow(wrap);
          assertZeroOverflow(document.documentElement);
        } finally {
          wrap.remove();
        }
      } finally {
        document.documentElement.removeAttribute("dir");
        restoreFetch();
      }
    });
  }
});
