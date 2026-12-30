import { html, nothing, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import "../src/components/tooltip.ts";
import {
  alertSeverityIcon,
  chipToneClass,
  handleMenuKeydown,
  iconBadgeToneClass,
  renderAlertRow,
  renderCardChromeState,
  renderCardHeader,
  renderCardSkeleton,
  renderDismissibleErrorBox,
  renderEmptyState,
  renderEntityChip,
  renderErrorBox,
  renderExternalLink,
  renderLiveRegion,
  renderMenuPanel,
  renderPostLoadErrorBanner,
} from "../src/cards/chrome.ts";
import { cleanupDom } from "./dom_helper.ts";

function renderInto(tpl: unknown): HTMLDivElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  render(tpl, container);
  return container;
}

afterEach(() => {
  cleanupDom();
});

describe("chrome tone class and severity icon helpers", () => {
  it("normalizes chipToneClass and blocks prototype pollution keys", () => {
    expect(chipToneClass("ok")).toBe(" is-ok");
    expect(chipToneClass(" warn " as "warn")).toBe(" is-warn");
    expect(chipToneClass("error")).toBe(" is-error");
    expect(chipToneClass("info")).toBe(" is-info");
    expect(chipToneClass("muted")).toBe(" is-muted");
    expect(chipToneClass("neutral")).toBe("");
    expect(chipToneClass("")).toBe("");
    expect(chipToneClass(null)).toBe("");
    expect(chipToneClass(undefined)).toBe("");
    expect(chipToneClass("__proto__" as "ok")).toBe("");
    expect(chipToneClass("toString" as "ok")).toBe("");
    expect(chipToneClass(123 as unknown as "ok")).toBe("");
  });

  it("normalizes iconBadgeToneClass and alertSeverityIcon safely", () => {
    expect(iconBadgeToneClass("primary")).toBe("");
    expect(iconBadgeToneClass("ok")).toBe(" is-ok");
    expect(iconBadgeToneClass(" info " as "info")).toBe(" is-info");
    expect(iconBadgeToneClass("warn")).toBe(" is-warn");
    expect(iconBadgeToneClass("error")).toBe(" is-error");
    expect(iconBadgeToneClass("off")).toBe(" is-off");
    expect(iconBadgeToneClass("muted")).toBe(" is-muted");
    expect(iconBadgeToneClass("")).toBe("");
    expect(iconBadgeToneClass(null)).toBe("");
    expect(iconBadgeToneClass("constructor" as "ok")).toBe("");
    expect(iconBadgeToneClass(42 as unknown as "ok")).toBe("");

    expect(alertSeverityIcon("error")).toBe("mdi:alert-circle-outline");
    expect(alertSeverityIcon("warning")).toBe("mdi:alert-outline");
    expect(alertSeverityIcon("info")).toBe("mdi:information-outline");
    expect(alertSeverityIcon("unknown")).toBe("mdi:information-outline");
    expect(alertSeverityIcon(null)).toBe("mdi:information-outline");
  });
});

describe("chrome live region, error boxes, empty state, skeleton, and card state guard", () => {
  it("renders persistent live regions across empty, alert, status, and custom options", () => {
    const emptyWrap = renderInto(renderLiveRegion({ content: nothing, extraClass: " my-live " }));
    const emptyEl = emptyWrap.querySelector<HTMLElement>(".kc-live-region")!;
    expect(emptyEl.classList.contains("is-empty")).toBe(true);
    expect(emptyEl.classList.contains("my-live")).toBe(true);
    expect(emptyEl.getAttribute("role")).toBe("alert");
    expect(emptyEl.getAttribute("aria-live")).toBe("assertive");
    expect(emptyEl.getAttribute("aria-atomic")).toBe("true");

    const statusWrap = renderInto(
      renderLiveRegion({
        content: html`<span>Updated</span>`,
        role: "status",
        atomic: false,
      }),
    );
    const statusEl = statusWrap.querySelector<HTMLElement>(".kc-live-region")!;
    expect(statusEl.classList.contains("is-empty")).toBe(false);
    expect(statusEl.getAttribute("role")).toBe("status");
    expect(statusEl.getAttribute("aria-live")).toBe("polite");
    expect(statusEl.getAttribute("aria-atomic")).toBe("false");
    expect(statusEl.textContent?.trim()).toBe("Updated");

    const rolelessWrap = renderInto(
      renderLiveRegion({
        content: html`<span>Muted</span>`,
        role: null,
        politeness: "off",
      }),
    );
    const rolelessEl = rolelessWrap.querySelector<HTMLElement>(".kc-live-region")!;
    expect(rolelessEl.getAttribute("role")).toBeNull();
    expect(rolelessEl.getAttribute("aria-live")).toBe("off");
  });

  it("renders error boxes, dismissible error boxes, and post-load banners cleanly", () => {
    expect(renderErrorBox("   ")).toBe(nothing);
    expect(renderDismissibleErrorBox("")).toBe(nothing);

    const onRetry = vi.fn();
    const errWrap = renderInto(renderErrorBox("  WS failed  ", "", onRetry));
    const errBox = errWrap.querySelector<HTMLElement>(".kc-error-box")!;
    expect(errBox.getAttribute("role")).toBe("alert");
    expect(errBox.querySelector(".kc-error-msg span")?.textContent).toBe("WS failed");
    const retryBtn = errBox.querySelector<HTMLButtonElement>("button.kc-retry-btn")!;
    expect(retryBtn.textContent?.trim()).toBe("Retry");
    retryBtn.click();
    expect(onRetry).toHaveBeenCalledTimes(1);

    const plainErrWrap = renderInto(renderErrorBox("Static error", null, null, null));
    const plainErrBox = plainErrWrap.querySelector<HTMLElement>(".kc-error-box")!;
    expect(plainErrBox.getAttribute("role")).toBeNull();
    expect(plainErrBox.querySelector("button")).toBeNull();

    const onDismiss = vi.fn();
    const dismissWrap = renderInto(
      renderDismissibleErrorBox("Action failed", "   ", onDismiss, "alert"),
    );
    const dismissBtn = dismissWrap.querySelector<HTMLButtonElement>("button.kc-retry-btn")!;
    expect(dismissBtn.textContent?.trim()).toBe("Close");
    dismissBtn.click();
    expect(onDismiss).toHaveBeenCalledTimes(1);

    const customDismissWrap = renderInto(
      renderDismissibleErrorBox("Save failed", "Dismiss", onDismiss, null),
    );
    expect(customDismissWrap.querySelector(".kc-error-box")?.getAttribute("role")).toBeNull();
    expect(customDismissWrap.querySelector("button")?.textContent?.trim()).toBe("Dismiss");

    const noDismissWrap = renderInto(renderDismissibleErrorBox("Readonly error", null, null));
    expect(noDismissWrap.querySelector("button")).toBeNull();

    const postEmptyWrap = renderInto(renderPostLoadErrorBanner(null));
    expect(postEmptyWrap.querySelector(".kc-live-region")?.classList.contains("is-empty")).toBe(
      true,
    );

    const postErrWrap = renderInto(
      renderPostLoadErrorBanner("Stale refresh", "Erneut versuchen", onRetry, "post-banner"),
    );
    const postLive = postErrWrap.querySelector<HTMLElement>(".kc-live-region.post-banner")!;
    expect(postLive.classList.contains("is-empty")).toBe(false);
    expect(postLive.querySelector(".kc-error-box")?.getAttribute("role")).toBeNull();
    expect(postLive.querySelector("button")?.textContent?.trim()).toBe("Erneut versuchen");
  });

  it("renders empty states, skeletons with sanitized heights, and card chrome state transitions", () => {
    expect(renderEmptyState("   ")).toBe(nothing);
    const emptyWrap = renderInto(renderEmptyState("  Nothing yet  "));
    const emptyEl = emptyWrap.querySelector<HTMLElement>(".kc-empty-state")!;
    expect(emptyEl.getAttribute("role")).toBe("status");
    expect(emptyEl.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:information-outline");
    expect(emptyEl.textContent?.trim()).toBe("Nothing yet");

    const customIconEmpty = renderInto(renderEmptyState("Paused", "mdi:pause"));
    expect(customIconEmpty.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:pause");

    const skelWrap = renderInto(renderCardSkeleton([20, Number.NaN, -5, 42.4], "Loading card"));
    const skel = skelWrap.querySelector<HTMLElement>(".kc-skeleton")!;
    expect(skel.getAttribute("role")).toBe("status");
    expect(skel.getAttribute("aria-busy")).toBe("true");
    expect(skel.getAttribute("aria-label")).toBe("Loading card");
    const boxes = skel.querySelectorAll<HTMLElement>(".kc-skel-box");
    expect(boxes).toHaveLength(4);
    expect(boxes[0].getAttribute("style")).toContain("height:20px;width:45%");
    expect(boxes[1].getAttribute("style")).toContain("height:16px");
    expect(boxes[2].getAttribute("style")).toContain("height:16px");
    expect(boxes[3].getAttribute("style")).toContain("height:42px");

    const singleSkel = renderInto(renderCardSkeleton([32], "   "));
    expect(singleSkel.querySelector(".kc-skeleton")?.getAttribute("aria-label")).toBeNull();
    expect(singleSkel.querySelector(".kc-skel-box")?.getAttribute("style")).toBe("height:32px");

    // Card chrome states: loading, errorFirst, initial error, empty, ready
    const loadingCard = renderInto(
      renderCardChromeState({
        loading: true,
        hasData: false,
        lang: "de",
        skeletonHeights: [18, 40],
      }),
    );
    expect(loadingCard.querySelector("ha-card.is-chrome-state")).not.toBeNull();
    expect(loadingCard.querySelector(".kc-skeleton")?.getAttribute("aria-label")).toBe(
      "Wird geladen …",
    );

    const onRetry = vi.fn();
    const errorFirstCard = renderInto(
      renderCardChromeState({
        loading: true,
        hasData: false,
        error: "Connection dropped",
        errorFirst: true,
        lang: "de",
        skeletonHeights: [18],
        onRetry,
      }),
    );
    expect(errorFirstCard.querySelector(".kc-error-box")).not.toBeNull();
    expect(errorFirstCard.querySelector("button.kc-retry-btn")?.textContent?.trim()).toBe(
      "Erneut versuchen",
    );

    const errorCard = renderInto(
      renderCardChromeState({
        loading: false,
        hasData: false,
        error: "Offline",
        lang: "en",
        skeletonHeights: [18],
        onRetry,
      }),
    );
    expect(errorCard.querySelector("button.kc-retry-btn")?.textContent?.trim()).toBe("Retry");

    const defaultEmptyCard = renderInto(
      renderCardChromeState({
        loading: false,
        hasData: false,
        lang: "en",
        skeletonHeights: [18],
      }),
    );
    expect(defaultEmptyCard.querySelector(".kc-empty-state")?.textContent?.trim()).toBe(
      "No growbox configured",
    );

    const dataEmptyCard = renderInto(
      renderCardChromeState({
        loading: false,
        hasData: true,
        emptyMessage: "No entries yet",
        emptyIcon: "mdi:notebook-outline",
        skeletonHeights: [18],
      }),
    );
    expect(dataEmptyCard.querySelector(".kc-empty-state ha-icon")?.getAttribute("icon")).toBe(
      "mdi:notebook-outline",
    );

    const ready = renderCardChromeState({
      loading: false,
      hasData: true,
      skeletonHeights: [18],
    });
    expect(ready).toBeNull();

    // Has data while reloading returns null so stale data remains visible
    expect(
      renderCardChromeState({
        loading: true,
        hasData: true,
        skeletonHeights: [18],
      }),
    ).toBeNull();

    // Loading without errorFirst shows skeleton even if an error string is present
    const skelOverErr = renderInto(
      renderCardChromeState({
        loading: true,
        hasData: false,
        error: "Transient",
        errorFirst: false,
        skeletonHeights: [24],
      }),
    );
    expect(skelOverErr.querySelector(".kc-skeleton")).not.toBeNull();
    expect(skelOverErr.querySelector(".kc-error-box")).toBeNull();
  });
});

describe("chrome card header, alert row, entity chip, menu panel, and external link", () => {
  it("renders Material 3 card headers with icon badge tones, custom icons, heading toggle, suffix, and trailing", () => {
    const h2Wrap = renderInto(
      renderCardHeader({
        icon: "mdi:sprout",
        badgeTone: "ok",
        title: "  Flower Tent  ",
        titleSuffix: html`<span class="badge">Veg</span>`,
        trailing: html`<button type="button">Edit</button>`,
      }),
    );
    const badge = h2Wrap.querySelector<HTMLElement>(".kc-icon-badge")!;
    expect(badge.classList.contains("is-ok")).toBe(true);
    expect(badge.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:sprout");
    expect(h2Wrap.querySelector("h2.kc-card-title span")?.textContent).toBe("Flower Tent");
    expect(h2Wrap.querySelector(".badge")?.textContent).toBe("Veg");
    expect(h2Wrap.querySelector("button")?.textContent).toBe("Edit");

    const customWrap = renderInto(
      renderCardHeader({
        iconContent: html`<svg class="custom-glyph"></svg>`,
        badgeTone: "warn",
        title: "Non-heading Title",
        heading: false,
      }),
    );
    expect(customWrap.querySelector(".kc-icon-badge.is-warn svg.custom-glyph")).not.toBeNull();
    expect(customWrap.querySelector("h2")).toBeNull();
    expect(customWrap.querySelector("div.kc-card-title span")?.textContent).toBe(
      "Non-heading Title",
    );

    const blankWrap = renderInto(renderCardHeader({ title: "   ", heading: false }));
    expect(blankWrap.querySelector(".kc-icon-badge")).toBeNull();
    expect(blankWrap.querySelector(".kc-card-title")).toBeNull();

    const defaultToneWrap = renderInto(
      renderCardHeader({
        icon: "mdi:fan",
        title: "Exhaust",
        titleSuffix: nothing,
      }),
    );
    expect(defaultToneWrap.querySelector(".kc-icon-badge")?.className).toBe("kc-icon-badge");
  });

  it("renders static and interactive alert rows and skips empty rows", () => {
    expect(renderAlertRow({ severity: "info", title: "   ", detail: "   " })).toBe(nothing);

    const infoOnlyWrap = renderInto(renderAlertRow({ severity: "info", title: "All clear" }));
    const infoRow = infoOnlyWrap.querySelector<HTMLElement>("div.kc-alert-row.sev-info")!;
    expect(infoRow.getAttribute("role")).toBeNull();
    expect(infoRow.querySelector(".kc-alert-row-title")?.textContent).toBe("All clear");
    expect(infoRow.querySelector(".kc-alert-row-detail")).toBeNull();

    const staticWrap = renderInto(
      renderAlertRow({
        severity: "warning",
        title: "High VPD",
        detail: "1.75 kPa above band",
        extraClass: "custom-row",
        titleClass: "custom-title",
        role: "status",
        action: html`<button type="button">Ack</button>`,
      }),
    );
    const staticRow = staticWrap.querySelector<HTMLElement>("div.kc-alert-row.sev-warning")!;
    expect(staticRow.classList.contains("custom-row")).toBe(true);
    expect(staticRow.getAttribute("role")).toBe("status");
    expect(staticRow.querySelector(".kc-alert-row-icon")?.getAttribute("icon")).toBe(
      "mdi:alert-outline",
    );
    expect(staticRow.querySelector(".custom-title")?.textContent).toBe("High VPD");
    expect(staticRow.querySelector(".kc-alert-row-detail")?.textContent).toBe(
      "1.75 kPa above band",
    );

    const onClick = vi.fn();
    const btnWrap = renderInto(
      renderAlertRow({
        severity: "error",
        icon: "mdi:water-alert",
        title: "",
        detail: "Flood sensor wet",
        onClick,
      }),
    );
    const btnRow = btnWrap.querySelector<HTMLButtonElement>("button.kc-alert-row.sev-error")!;
    expect(btnRow.querySelector(".kc-alert-row-icon")?.getAttribute("icon")).toBe(
      "mdi:water-alert",
    );
    expect(btnRow.querySelector(".kc-alert-row-title")).toBeNull();
    btnRow.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders static, interactive, and tooltip-composite entity chips without nested buttons", () => {
    const host = document.createElement("div");
    const moreInfoEvents: string[] = [];
    host.addEventListener("hass-more-info", (ev) => {
      moreInfoEvents.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });

    const staticWrap = renderInto(
      renderEntityChip(host, {
        label: "  1.2 kPa  ",
        icon: "mdi:gauge",
        tone: "ok",
        compact: true,
        muted: true,
        extraClass: "extra-chip",
        title: "Leaf VPD",
      }),
    );
    const staticChip = staticWrap.querySelector<HTMLElement>("span.kc-chip")!;
    expect(staticChip.className).toContain("is-compact");
    expect(staticChip.className).toContain("is-muted");
    expect(staticChip.className).toContain("is-ok");
    expect(staticChip.className).toContain("extra-chip");
    expect(staticChip.getAttribute("title")).toBe("Leaf VPD");

    const entityWrap = renderInto(
      renderEntityChip(host, {
        entityId: "sensor.tent_vpd",
        label: html`<strong>1.2 kPa</strong>`,
        ariaLabel: "Open VPD details",
        trailing: html`<span class="unit">kPa</span>`,
      }),
    );
    const entityBtn = entityWrap.querySelector<HTMLButtonElement>("button.kc-chip")!;
    expect(entityBtn.getAttribute("aria-label")).toBe("Open VPD details");
    entityBtn.click();
    expect(moreInfoEvents).toEqual(["sensor.tent_vpd"]);

    const customClick = vi.fn();
    const compositeInteractive = renderInto(
      renderEntityChip(host, {
        entityId: "sensor.tent_rh",
        label: "55 %",
        onClick: customClick,
        tooltip: { text: "Relative humidity", label: "RH", position: "bottom" },
      }),
    );
    const compSpan = compositeInteractive.querySelector<HTMLElement>(
      "span.kc-chip.has-tip.is-interactive",
    )!;
    const mainBtn = compSpan.querySelector<HTMLButtonElement>("button.kc-chip-main")!;
    const tip = compSpan.querySelector("kc-tooltip") as HTMLElement & { position: string };
    expect(mainBtn.querySelector("kc-tooltip")).toBeNull();
    expect(tip.position).toBe("bottom");
    mainBtn.click();
    expect(customClick).toHaveBeenCalledTimes(1);

    // EntityId-only composite chip dispatches hass-more-info
    const entityComposite = renderInto(
      renderEntityChip(host, {
        entityId: "sensor.tent_temp",
        label: "   ",
        tooltip: { text: "Canopy temp", label: "Temp" },
      }),
    );
    entityComposite.querySelector<HTMLButtonElement>("button.kc-chip-main")!.click();
    expect(moreInfoEvents).toEqual(["sensor.tent_vpd", "sensor.tent_temp"]);

    // Non-interactive composite chip with tooltip
    const staticTipWrap = renderInto(
      renderEntityChip(host, {
        label: "Manual",
        tooltip: { text: "Manual mode", label: "Mode" },
      }),
    );
    const staticTipChip = staticTipWrap.querySelector<HTMLElement>("span.kc-chip.has-tip")!;
    expect(staticTipChip.classList.contains("is-interactive")).toBe(false);
    expect(staticTipChip.querySelector("button.kc-chip-main")).toBeNull();
    expect(staticTipChip.querySelector("kc-tooltip")).not.toBeNull();

    // Dedupes is-muted when both muted and tone="muted" are set, ignores whitespace tooltip, and handles onClick without entityId
    const clickOnly = vi.fn();
    const dedupWrap = renderInto(
      renderEntityChip(host, {
        label: "",
        muted: true,
        tone: "muted",
        tooltip: { text: "   ", label: "Empty" },
        onClick: clickOnly,
      }),
    );
    const dedupBtn = dedupWrap.querySelector<HTMLButtonElement>("button.kc-chip")!;
    expect(dedupBtn.className).toBe("kc-chip is-muted");
    dedupBtn.click();
    expect(clickOnly).toHaveBeenCalledTimes(1);
  });

  it("renders accessible menu panels and navigates enabled items via keyboard", () => {
    expect(renderMenuPanel({ open: false, items: [] })).toBe(nothing);

    const onSelect = vi.fn();
    const onClose = vi.fn();
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    const focusSpy = vi.spyOn(trigger, "focus");

    const wrap = renderInto(
      renderMenuPanel({
        open: true,
        ariaLabel: "Actions",
        labelledBy: "menu-heading",
        align: "start",
        extraClass: "custom-menu",
        onClose,
        restoreFocusTo: trigger,
        footer: html`<span>Footer info</span>`,
        items: [
          { label: "   " },
          { label: "Overview", icon: "mdi:home", active: true, onSelect },
          "divider",
          {
            label: "Disabled",
            disabled: true,
            href: "/lovelace/disabled",
            role: "menuitemcheckbox",
            active: false,
          },
          {
            label: "Guide",
            href: "/kraut-control/field-guide",
            meta: "Ch. 15",
            extraClass: "guide-item",
            role: "menuitemcheckbox",
            active: true,
          },
          {
            label: "Docs",
            href: "https://example.com/docs",
            active: false,
          },
          {
            label: "Unsafe link becomes button",
            href: "javascript:alert(1)",
          },
          {
            label: "Control char href",
            href: "https://example.com/\nfoo",
          },
          {
            label: "Backslash href",
            href: "/foo\\bar",
          },
        ],
      }),
    );

    const menu = wrap.querySelector<HTMLElement>('.kc-menu-panel[role="menu"]')!;
    expect(menu.classList.contains("is-align-start")).toBe(true);
    expect(menu.classList.contains("custom-menu")).toBe(true);
    expect(menu.getAttribute("aria-label")).toBe("Actions");
    expect(menu.querySelector("hr.kc-menu-divider")).not.toBeNull();
    expect(menu.querySelector(".kc-menu-footer")?.textContent?.trim()).toBe("Footer info");

    const items = Array.from(menu.querySelectorAll<HTMLElement>(".kc-menu-item"));
    expect(items).toHaveLength(7);
    expect(items[0].tagName).toBe("BUTTON");
    expect(items[0].getAttribute("role")).toBe("menuitemradio");
    expect(items[0].getAttribute("aria-checked")).toBe("true");
    expect(items[1].tagName).toBe("BUTTON");
    expect((items[1] as HTMLButtonElement).disabled).toBe(true);
    expect(items[2].tagName).toBe("A");
    expect(items[2].getAttribute("href")).toBe("/kraut-control/field-guide");
    expect(items[2].getAttribute("rel")).toBeNull();
    expect(items[3].tagName).toBe("A");
    expect(items[3].getAttribute("rel")).toBe("noopener noreferrer");
    expect(items[4].tagName).toBe("BUTTON");
    expect(items[5].tagName).toBe("BUTTON");
    expect(items[6].tagName).toBe("BUTTON");

    // Keyboard navigation skips disabled/hidden/aria-disabled items and wraps cleanly
    items[4].setAttribute("aria-disabled", "true");
    items[5].hidden = true;

    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(items[0]);

    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(items[2]);

    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(document.activeElement).toBe(items[6]);

    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(items[0]);

    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(document.activeElement).toBe(items[6]);

    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(document.activeElement).toBe(items[0]);

    // Modifier / non-nav / Shift+Escape / Tab / Escape branches
    expect(
      handleMenuKeydown(new KeyboardEvent("keydown", { key: "ArrowDown", ctrlKey: true }), {
        container: menu,
      }),
    ).toBe(false);
    expect(
      handleMenuKeydown(new KeyboardEvent("keydown", { key: "Escape", shiftKey: true }), {
        container: menu,
      }),
    ).toBe(false);
    expect(handleMenuKeydown(new KeyboardEvent("keydown", { key: "a" }), { container: menu })).toBe(
      false,
    );
    expect(handleMenuKeydown(new KeyboardEvent("keydown", { key: "ArrowDown" }))).toBe(false);
    expect(
      handleMenuKeydown(new KeyboardEvent("keydown", { key: "ArrowUp" }), {
        container: document.createElement("div"),
      }),
    ).toBe(false);

    // ArrowUp with no active item inside menu focuses last enabled item
    trigger.focus();
    expect(
      handleMenuKeydown(new KeyboardEvent("keydown", { key: "ArrowUp" }), { container: menu }),
    ).toBe(true);
    expect(document.activeElement).toBe(items[6]);

    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(1);

    focusSpy.mockClear();
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // Shadow DOM activeElement resolution inside handleMenuKeydown
    const shadowHost = document.createElement("div");
    const shadow = shadowHost.attachShadow({ mode: "open" });
    const shadowMenu = document.createElement("div");
    const b1 = document.createElement("button");
    b1.className = "kc-menu-item";
    const b2 = document.createElement("button");
    b2.className = "kc-menu-item";
    shadowMenu.append(b1, b2);
    shadow.appendChild(shadowMenu);
    document.body.appendChild(shadowHost);
    b1.focus();
    expect(
      handleMenuKeydown(new KeyboardEvent("keydown", { key: "ArrowDown" }), {
        container: shadowMenu,
      }),
    ).toBe(true);
    expect(shadow.activeElement).toBe(b2);

    // Fallback activeElement resolution when container is a plain ParentNode stub without getRootNode
    const plainBtn = document.createElement("button");
    plainBtn.className = "kc-menu-item";
    document.body.appendChild(plainBtn);
    plainBtn.focus();
    const plainContainer = {
      querySelectorAll: () => [plainBtn],
    } as unknown as ParentNode;
    expect(
      handleMenuKeydown(new KeyboardEvent("keydown", { key: "ArrowDown" }), {
        container: plainContainer,
        itemSelector: "   ",
      }),
    ).toBe(true);

    // Default-aligned menu without optional aria/footer/extraClass and non-checkable link/button items
    const minimalMenuWrap = renderInto(
      renderMenuPanel({
        open: true,
        items: [
          { label: "Plain Action" },
          { label: "Plain Link", href: "/lovelace/0", role: "menuitem" },
        ],
      }),
    );
    const minimalMenu = minimalMenuWrap.querySelector<HTMLElement>(".kc-menu-panel")!;
    expect(minimalMenu.className).toBe("kc-menu-panel");
    expect(minimalMenu.getAttribute("aria-label")).toBeNull();
    expect(minimalMenu.getAttribute("aria-labelledby")).toBeNull();
    expect(minimalMenu.querySelector(".kc-menu-footer")).toBeNull();
    expect(minimalMenu.querySelector("button")?.getAttribute("aria-checked")).toBeNull();
    expect(minimalMenu.querySelector("a")?.getAttribute("aria-checked")).toBeNull();
  });

  it("renders wrap-safe external links and rejects unsafe URLs or blank labels", () => {
    expect(renderExternalLink({ href: "javascript:alert(1)", label: "Bad" })).toBe(nothing);
    expect(
      renderExternalLink({ href: "https://example.com", label: null as unknown as string }),
    ).toBe(nothing);
    expect(renderExternalLink({ href: "http:relative", label: "Bad" })).toBe(nothing);
    expect(renderExternalLink({ href: "ftp://example.com", label: "Bad" })).toBe(nothing);
    expect(renderExternalLink({ href: "https://example.com/a\\b", label: "Bad" })).toBe(nothing);
    expect(renderExternalLink({ href: "https://example.com/\x00", label: "Bad" })).toBe(nothing);
    expect(renderExternalLink({ href: "not-a-url", label: "Bad" })).toBe(nothing);
    expect(renderExternalLink({ href: "https://example.com", label: "   " })).toBe(nothing);

    const multiWord = renderInto(
      renderExternalLink({
        href: "https://example.com/guide",
        label: "Open Field Guide",
        newTabLabel: "opens in new tab",
        extraClass: "custom-link",
      }),
    );
    const link = multiWord.querySelector<HTMLAnchorElement>("a.kc-ext-link.custom-link")!;
    expect(link.getAttribute("href")).toBe("https://example.com/guide");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.getAttribute("aria-label")).toBe("Open Field Guide (opens in new tab)");
    expect(link.querySelector(".kc-ext-link-tail")?.textContent).toBe("Guide");
    expect(link.querySelector("ha-icon.kc-ext-link-icon")?.getAttribute("icon")).toBe(
      "mdi:open-in-new",
    );

    const singleWord = renderInto(
      renderExternalLink({
        href: "http://example.com/docs",
        label: "Docs",
      }),
    );
    const singleLink = singleWord.querySelector<HTMLAnchorElement>("a.kc-ext-link")!;
    expect(singleLink.getAttribute("aria-label")).toBeNull();
    expect(singleLink.querySelectorAll("span")).toHaveLength(1);
    expect(singleLink.querySelector(".kc-ext-link-tail")?.textContent).toBe("Docs");
  });
});
