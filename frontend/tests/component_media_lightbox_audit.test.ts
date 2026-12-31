import { html, render } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  KC_MEDIA_LIGHTBOX_STYLES,
  type MediaLightboxProps,
  renderMediaLightbox,
  syncNativeDialogModal,
  trapDialogFocus,
} from "../src/components/media_lightbox.ts";

function makeLightboxProps(overrides: Partial<MediaLightboxProps> = {}): MediaLightboxProps {
  return {
    titleId: "lb-title",
    title: "Day 14 · Early Veg",
    closeLabel: "Close",
    onClose: vi.fn(),
    mediaPath: "/api/kraut_control/snapshots/entry-1/day014.jpg",
    mediaSrc: "blob:lightbox-1",
    mediaFailed: false,
    mediaErrorLabel: "Could not load photo",
    retryLabel: "Retry",
    onImageError: vi.fn(),
    ...overrides,
  };
}

function mountLightbox(props: MediaLightboxProps): {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  dialog: HTMLDialogElement;
  rerender: (next: MediaLightboxProps) => void;
  cleanup: () => void;
} {
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  document.body.appendChild(host);
  render(renderMediaLightbox(props), shadow);
  const dialog = shadow.querySelector<HTMLDialogElement>("dialog.kc-lightbox-dialog");
  if (!dialog) {
    throw new Error("Expected rendered lightbox <dialog>");
  }
  return {
    host,
    shadow,
    dialog,
    rerender: (next) => render(renderMediaLightbox(next), shadow),
    cleanup: () => host.remove(),
  };
}

function setActiveElement(target: object, element: Element | null): void {
  Object.defineProperty(target, "activeElement", {
    configurable: true,
    get: () => element,
  });
}

describe("syncNativeDialogModal", () => {
  it("ignores undefined and non-HTMLElement values", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    expect(() => syncNativeDialogModal(undefined)).not.toThrow();
    expect(() => syncNativeDialogModal(svg)).not.toThrow();
    expect(svg.hasAttribute("open")).toBe(false);
  });

  it("defers showModal via microtask when initially disconnected and guards open/disconnected states", async () => {
    // 1) Disconnected at ref() time, then connected before microtask flushes -> calls showModal()
    const dlgConnectedLater = document.createElement("dialog");
    let calls1 = 0;
    dlgConnectedLater.showModal = () => {
      calls1 += 1;
      dlgConnectedLater.setAttribute("open", "");
    };
    syncNativeDialogModal(dlgConnectedLater);
    expect(calls1).toBe(0);
    document.body.appendChild(dlgConnectedLater);
    await Promise.resolve();
    expect(calls1).toBe(1);
    expect(dlgConnectedLater.open).toBe(true);
    dlgConnectedLater.remove();

    // 2) Stays disconnected when microtask runs -> no-op
    const dlgStaysDetached = document.createElement("dialog");
    let calls2 = 0;
    dlgStaysDetached.showModal = () => {
      calls2 += 1;
    };
    syncNativeDialogModal(dlgStaysDetached);
    await Promise.resolve();
    expect(calls2).toBe(0);
    expect(dlgStaysDetached.hasAttribute("open")).toBe(false);

    // 3) Connected and opened before deferred microtask runs -> skips duplicate showModal()
    const dlgOpenedBeforeFlush = document.createElement("dialog");
    let calls3 = 0;
    dlgOpenedBeforeFlush.showModal = () => {
      calls3 += 1;
    };
    syncNativeDialogModal(dlgOpenedBeforeFlush);
    document.body.appendChild(dlgOpenedBeforeFlush);
    dlgOpenedBeforeFlush.setAttribute("open", "");
    await Promise.resolve();
    expect(calls3).toBe(0);
    dlgOpenedBeforeFlush.remove();
  });

  it("falls back to [open] when showModal is missing or throws, and stays idempotent", () => {
    const dlgNoApi = document.createElement("dialog");
    Object.defineProperty(dlgNoApi, "showModal", {
      configurable: true,
      value: undefined,
    });
    const setAttrSpy = vi.spyOn(dlgNoApi, "setAttribute");

    syncNativeDialogModal(dlgNoApi);
    expect(dlgNoApi.hasAttribute("open")).toBe(true);
    expect(setAttrSpy).toHaveBeenCalledTimes(1);

    // Second call with [open] already present is a no-op
    syncNativeDialogModal(dlgNoApi);
    expect(setAttrSpy).toHaveBeenCalledTimes(1);

    // Connected dialog whose showModal throws falls back to [open]
    const dlgThrows = document.createElement("dialog");
    dlgThrows.showModal = () => {
      throw new Error("InvalidStateError");
    };
    document.body.appendChild(dlgThrows);
    try {
      syncNativeDialogModal(dlgThrows);
      expect(dlgThrows.hasAttribute("open")).toBe(true);
      // Calling again while open returns immediately
      syncNativeDialogModal(dlgThrows);
      expect(dlgThrows.hasAttribute("open")).toBe(true);
    } finally {
      dlgThrows.remove();
    }
  });
});

describe("trapDialogFocus", () => {
  it("ignores null dialog and non-Tab keys without preventing default", () => {
    const ev = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
    trapDialogFocus(null, null, ev);
    expect(ev.defaultPrevented).toBe(false);

    const dlg = document.createElement("dialog");
    const enterEv = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    trapDialogFocus(null, dlg, enterEv);
    expect(enterEv.defaultPrevented).toBe(false);
  });

  it("filters hidden, disabled, disabled-fieldset, inert, negative/invalid tabindex, and non-focusable elements", () => {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    const dlg = document.createElement("dialog");
    shadow.appendChild(dlg);
    document.body.appendChild(host);

    try {
      // Excluded candidates
      const hiddenInput = document.createElement("input");
      hiddenInput.type = "hidden";
      const disabledAttrBtn = document.createElement("button");
      disabledAttrBtn.setAttribute("disabled", "");
      const disabledPropEl = document.createElement("div");
      disabledPropEl.setAttribute("tabindex", "0");
      Object.defineProperty(disabledPropEl, "disabled", { value: true });

      const disabledFieldset = document.createElement("fieldset");
      disabledFieldset.setAttribute("disabled", "");
      const legend = document.createElement("legend");
      const legendBtn = document.createElement("button");
      legendBtn.textContent = "Legend OK";
      legend.appendChild(legendBtn);
      const fieldsetDisabledBtn = document.createElement("button");
      fieldsetDisabledBtn.textContent = "Fieldset Disabled";
      const fieldsetLink = document.createElement("a");
      fieldsetLink.href = "#stay-enabled";
      fieldsetLink.textContent = "Link in disabled fieldset";
      disabledFieldset.append(legend, fieldsetDisabledBtn, fieldsetLink);

      const disabledFieldsetNoLegend = document.createElement("fieldset");
      disabledFieldsetNoLegend.setAttribute("disabled", "");
      const noLegendInput = document.createElement("input");
      disabledFieldsetNoLegend.appendChild(noLegendInput);

      const negTabBtn = document.createElement("button");
      negTabBtn.setAttribute("tabindex", "-1");
      const neg2TabDiv = document.createElement("div");
      neg2TabDiv.setAttribute("tabindex", "-2");
      const invalidTabDiv = document.createElement("div");
      invalidTabDiv.setAttribute("tabindex", "not-a-number");
      const invalidTabBtn = document.createElement("button");
      invalidTabBtn.setAttribute("tabindex", "not-a-number");
      invalidTabBtn.textContent = "Native button ignores invalid tabindex";

      const hiddenSelf = document.createElement("button");
      hiddenSelf.hidden = true;
      const hiddenParent = document.createElement("div");
      hiddenParent.hidden = true;
      const hiddenChild = document.createElement("button");
      hiddenParent.appendChild(hiddenChild);

      const inertWrap = document.createElement("div");
      inertWrap.setAttribute("inert", "");
      const inertChild = document.createElement("button");
      inertWrap.appendChild(inertChild);

      const displayNoneWrap = document.createElement("div");
      displayNoneWrap.style.display = "none";
      const displayNoneChild = document.createElement("button");
      displayNoneWrap.appendChild(displayNoneChild);

      const visHiddenBtn = document.createElement("button");
      visHiddenBtn.style.visibility = "hidden";
      const visCollapseBtn = document.createElement("button");
      visCollapseBtn.style.visibility = "collapse";
      const visHiddenWrap = document.createElement("div");
      visHiddenWrap.style.visibility = "hidden";
      const visOverrideBtn = document.createElement("button");
      visOverrideBtn.style.visibility = "visible";
      visHiddenWrap.appendChild(visOverrideBtn);

      const noFocusMethod = document.createElement("div");
      noFocusMethod.setAttribute("tabindex", "0");
      Object.defineProperty(noFocusMethod, "focus", { value: undefined });

      // Valid focusable candidates in addition to legendBtn, fieldsetLink, invalidTabBtn, visOverrideBtn
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "Summary";
      details.appendChild(summary);
      const editableDiv = document.createElement("div");
      editableDiv.setAttribute("contenteditable", "true");
      const zeroTabDiv = document.createElement("div");
      zeroTabDiv.setAttribute("tabindex", "0");

      dlg.append(
        hiddenInput,
        disabledAttrBtn,
        disabledPropEl,
        disabledFieldset,
        disabledFieldsetNoLegend,
        negTabBtn,
        neg2TabDiv,
        invalidTabDiv,
        invalidTabBtn,
        hiddenSelf,
        hiddenParent,
        inertWrap,
        displayNoneWrap,
        visHiddenBtn,
        visCollapseBtn,
        visHiddenWrap,
        noFocusMethod,
        details,
        editableDiv,
        zeroTabDiv,
      );

      const focused: HTMLElement[] = [];
      for (const el of [legendBtn, fieldsetLink, invalidTabBtn, visOverrideBtn, zeroTabDiv]) {
        el.focus = () => {
          focused.push(el);
        };
      }

      // First valid focusable is legendBtn, last valid focusable is zeroTabDiv
      setActiveElement(shadow, zeroTabDiv);
      const fwdEv = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(shadow, dlg, fwdEv);
      expect(fwdEv.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(legendBtn);

      setActiveElement(shadow, legendBtn);
      const backEv = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        cancelable: true,
      });
      trapDialogFocus(shadow, dlg, backEv);
      expect(backEv.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(zeroTabDiv);

      // Middle valid focusables (fieldsetLink, invalidTabBtn, visOverrideBtn, summary, editableDiv) let Tab proceed naturally
      for (const mid of [fieldsetLink, invalidTabBtn, visOverrideBtn, summary, editableDiv]) {
        setActiveElement(shadow, mid);
        const midFwd = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
        const midBack = new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          cancelable: true,
        });
        trapDialogFocus(shadow, dlg, midFwd);
        trapDialogFocus(shadow, dlg, midBack);
        expect(midFwd.defaultPrevented).toBe(false);
        expect(midBack.defaultPrevented).toBe(false);
      }

      // When dialog itself is hidden or inert, focusable list becomes empty and Tab is prevented
      dlg.hidden = true;
      const dlgFocusSpy = vi.spyOn(dlg, "focus");
      const hiddenDlgTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(shadow, dlg, hiddenDlgTab);
      expect(hiddenDlgTab.defaultPrevented).toBe(true);
      expect(dlgFocusSpy).toHaveBeenCalledTimes(1);
    } finally {
      host.remove();
    }
  });

  it("handles 0-element and 1-element focus fallback including throwing focus() methods", () => {
    const dlg = document.createElement("dialog");
    dlg.setAttribute("tabindex", "-1");
    document.body.appendChild(dlg);

    try {
      // 0 focusables: prevents Tab and focuses dialog container; tolerates throwing dialog.focus()
      let dlgFocused = 0;
      dlg.focus = () => {
        dlgFocused += 1;
      };
      const emptyEv = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(null, dlg, emptyEv);
      expect(emptyEv.defaultPrevented).toBe(true);
      expect(dlgFocused).toBe(1);

      dlg.focus = () => {
        throw new Error("dialog focus failed");
      };
      const emptyThrowEv = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      expect(() => trapDialogFocus(null, dlg, emptyThrowEv)).not.toThrow();
      expect(emptyThrowEv.defaultPrevented).toBe(true);

      // 1 focusable whose focus() throws falls back to dialog.focus()
      const onlyBtn = document.createElement("button");
      onlyBtn.focus = () => {
        throw new Error("button focus failed");
      };
      dlg.appendChild(onlyBtn);

      dlgFocused = 0;
      dlg.focus = () => {
        dlgFocused += 1;
      };
      const singleFallbackEv = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(null, dlg, singleFallbackEv);
      expect(singleFallbackEv.defaultPrevented).toBe(true);
      expect(dlgFocused).toBe(1);

      // If both target.focus() and dialog.focus() throw, trapDialogFocus still completes safely
      dlg.focus = () => {
        throw new Error("fallback focus failed");
      };
      const bothThrowEv = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        cancelable: true,
      });
      expect(() => trapDialogFocus(null, dlg, bothThrowEv)).not.toThrow();
      expect(bothThrowEv.defaultPrevented).toBe(true);
    } finally {
      dlg.remove();
    }
  });

  it("wraps Tab and Shift+Tab cleanly for light-DOM dialogs, shadow roots, throwing getters, dialog-focused, and boundary non-focusables", () => {
    const dlg = document.createElement("dialog");
    dlg.setAttribute("tabindex", "-1");
    const preHost = document.createElement("div");
    preHost.setAttribute("tabindex", "-1");
    const first = document.createElement("button");
    const mid = document.createElement("button");
    const last = document.createElement("button");
    const postHost = document.createElement("div");
    postHost.setAttribute("tabindex", "-1");
    dlg.append(preHost, first, mid, last, postHost);
    document.body.appendChild(dlg);

    const outside = document.createElement("button");
    document.body.appendChild(outside);

    try {
      const focused: HTMLElement[] = [];
      first.focus = () => focused.push(first);
      last.focus = () => focused.push(last);

      // Light-DOM dialog with shadowRoot === null resolves document.activeElement
      setActiveElement(document, mid);
      const midTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(null, dlg, midTab);
      expect(midTab.defaultPrevented).toBe(false);

      // Active element is dialog itself: Tab focuses first, Shift+Tab focuses last
      setActiveElement(document, dlg);
      const dlgTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(null, dlg, dlgTab);
      expect(dlgTab.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(first);

      const dlgShiftTab = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        cancelable: true,
      });
      trapDialogFocus(null, dlg, dlgShiftTab);
      expect(dlgShiftTab.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(last);

      // Active element outside dialog: Tab -> first, Shift+Tab -> last
      setActiveElement(document, outside);
      const outTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(null, dlg, outTab);
      expect(outTab.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(first);

      const outShiftTab = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        cancelable: true,
      });
      trapDialogFocus(null, dlg, outShiftTab);
      expect(outShiftTab.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(last);

      // Non-focusable element before first wraps on Shift+Tab; after last wraps on Tab
      setActiveElement(document, preHost);
      const preShift = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        cancelable: true,
      });
      trapDialogFocus(null, dlg, preShift);
      expect(preShift.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(last);

      setActiveElement(document, postHost);
      const postFwd = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(null, dlg, postFwd);
      expect(postFwd.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(first);

      // Throwing shadowRoot.activeElement getter falls back safely to null (wraps to first / last)
      const brokenShadow = {
        get activeElement(): Element | null {
          throw new Error("ShadowRoot activeElement unavailable");
        },
      } as unknown as ShadowRoot;
      const errTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(brokenShadow, dlg, errTab);
      expect(errTab.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(first);

      const errShift = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        cancelable: true,
      });
      trapDialogFocus(brokenShadow, dlg, errShift);
      expect(errShift.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(last);

      // Null shadowRoot.activeElement wraps cleanly
      const nullShadow = { activeElement: null } as unknown as ShadowRoot;
      const nullActiveTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(nullShadow, dlg, nullActiveTab);
      expect(nullActiveTab.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(first);

      // Detached dialog with shadowRoot === null has root without activeElement -> wraps cleanly
      dlg.remove();
      const detachedTab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      trapDialogFocus(null, dlg, detachedTab);
      expect(detachedTab.defaultPrevented).toBe(true);
      expect(focused.at(-1)).toBe(first);
    } finally {
      dlg.remove();
      outside.remove();
    }
  });
});

describe("renderMediaLightbox", () => {
  it("renders minimal defaults, accessible names, close label, and aria-label fallbacks", () => {
    const onClose = vi.fn();
    const mounted = mountLightbox(makeLightboxProps({ onClose }));
    try {
      const { dialog } = mounted;
      expect(dialog.className).toBe("kc-lightbox-dialog");
      expect(dialog.getAttribute("role")).toBe("dialog");
      expect(dialog.getAttribute("tabindex")).toBe("-1");
      expect(dialog.getAttribute("aria-modal")).toBe("true");
      expect(dialog.getAttribute("aria-labelledby")).toBe("lb-title");
      expect(dialog.getAttribute("aria-label")).toBeNull();
      expect(dialog.hasAttribute("data-camera-lightbox")).toBe(false);
      expect(dialog.querySelector(".kc-lb-stage")?.className).toBe("kc-lb-stage");

      const closeBtn = dialog.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]');
      expect(closeBtn?.getAttribute("aria-label")).toBe("Close");
      closeBtn?.click();
      expect(onClose).toHaveBeenCalledTimes(1);

      // Missing titleId falls back to aria-label using title text and omits empty id
      mounted.rerender(makeLightboxProps({ titleId: "   ", title: "Canopy View" }));
      expect(dialog.getAttribute("aria-labelledby")).toBeNull();
      expect(dialog.getAttribute("aria-label")).toBe("Canopy View");
      expect(dialog.querySelector("h2.kc-lb-title")?.hasAttribute("id")).toBe(false);

      // Blank title falls back to closeLabel so <dialog> always retains an accessible name
      mounted.rerender(
        makeLightboxProps({ titleId: "lb-title", title: "   ", closeLabel: "Dismiss" }),
      );
      expect(dialog.getAttribute("aria-labelledby")).toBeNull();
      expect(dialog.getAttribute("aria-label")).toBe("Dismiss");
    } finally {
      mounted.cleanup();
    }
  });

  it("handles backdrop clicks without false dismissal on text-selection drags or border clicks", () => {
    const onClose = vi.fn();
    const mounted = mountLightbox(makeLightboxProps({ onClose }));
    try {
      const { dialog } = mounted;
      const titleEl = dialog.querySelector<HTMLElement>("h2.kc-lb-title")!;
      const surfaceEl = dialog.querySelector<HTMLElement>(".kc-lightbox-surface")!;

      // 1) Synthetic dialog.click() (zero coordinates, no prior pointer press) dismisses
      dialog.click();
      expect(onClose).toHaveBeenCalledTimes(1);

      // 2) Drag starting inside (e.g. text selection) and ending on ::backdrop MUST NOT dismiss
      titleEl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      dialog.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 5, clientY: 5 }));
      expect(onClose).toHaveBeenCalledTimes(1);

      // 3) Drag starting on ::backdrop and ending inside surface MUST NOT dismiss
      dialog.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      surfaceEl.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
      dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 5, clientY: 5 }));
      expect(onClose).toHaveBeenCalledTimes(1);

      // 4) Click bubbling from inside child does not trigger backdrop dismiss
      titleEl.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(onClose).toHaveBeenCalledTimes(1);

      // 5) Right-click inside does not set press origin; real click outside rect dismisses
      dialog.getBoundingClientRect = () =>
        ({
          left: 100,
          right: 500,
          top: 80,
          bottom: 480,
          width: 400,
          height: 400,
          x: 100,
          y: 80,
          toJSON: () => ({}),
        }) as DOMRect;
      titleEl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 2 }));
      dialog.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      dialog.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 20, clientY: 200 }));
      expect(onClose).toHaveBeenCalledTimes(2);

      // 6) Click landing inside the dialog bounding box (e.g. 1px dialog border) does NOT dismiss
      dialog.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      dialog.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 100, clientY: 200 }));
      expect(onClose).toHaveBeenCalledTimes(2);

      // 7) Click with clientX === 0 and non-zero clientY outside rect still evaluates rect and dismisses
      dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 0, clientY: 200 }));
      expect(onClose).toHaveBeenCalledTimes(3);

      // 8) Non-zero coords with zero-sized rect (e.g. jsdom/happy-dom default) still dismisses
      dialog.getBoundingClientRect = () =>
        ({
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          width: 0,
          height: 0,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect;
      dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 10, clientY: 10 }));
      expect(onClose).toHaveBeenCalledTimes(4);

      // 9) Native cancel event stops propagation, prevents default, and calls onClose
      let hostSawCancel = false;
      mounted.host.addEventListener("cancel", () => {
        hostSawCancel = true;
      });
      const cancelEv = new Event("cancel", { cancelable: true, bubbles: true });
      dialog.dispatchEvent(cancelEv);
      expect(cancelEv.defaultPrevented).toBe(true);
      expect(hostSawCancel).toBe(false);
      expect(onClose).toHaveBeenCalledTimes(5);
    } finally {
      mounted.cleanup();
    }
  });

  it("validates mediaSrc URLs, renders loading placeholders, and handles error/retry states", () => {
    const onImageError = vi.fn();
    const onRetryMedia = vi.fn();
    const mounted = mountLightbox(makeLightboxProps({ onImageError, onRetryMedia }));
    try {
      const { dialog } = mounted;

      // Safe schemes: blob:, root-relative /, https://, http://, and raster data:image/*;base64
      for (const safeUrl of [
        "blob:https://ha.local/1234",
        "/api/kraut_control/snapshots/e1/photo.jpg?authSig=abc",
        "https://ha.example.com/snapshots/photo.jpg",
        "http://192.168.1.10:8123/local/photo.jpg",
        "data:image/png;base64,iVBORw0KGgo=",
      ]) {
        mounted.rerender(makeLightboxProps({ mediaSrc: safeUrl, onImageError }));
        const img = dialog.querySelector<HTMLImageElement>(".kc-lb-stage img");
        expect(img, `Expected <img> for safe URL ${safeUrl}`).not.toBeNull();
        expect(img?.getAttribute("src")).toBe(safeUrl);
        expect(img?.getAttribute("decoding")).toBe("async");
      }

      // Image error event forwards mediaPath
      dialog.querySelector<HTMLImageElement>(".kc-lb-stage img")!.dispatchEvent(new Event("error"));
      expect(onImageError).toHaveBeenCalledWith("/api/kraut_control/snapshots/entry-1/day014.jpg");

      // Unsafe URLs never populate <img src> and instead render the honest alert error state
      for (const unsafeUrl of [
        "javascript:alert(1)",
        "data:image/svg+xml;base64,PHN2Zy8+",
        "data:text/html,<script>alert(1)</script>",
        "//evil.example.com/photo.jpg",
        "https://user:pass@evil.example.com/photo.jpg",
        "blob:",
        "/api/snap\nmalicious.jpg",
      ]) {
        mounted.rerender(makeLightboxProps({ mediaSrc: unsafeUrl, onRetryMedia }));
        expect(dialog.querySelector(".kc-lb-stage img"), `Blocked ${unsafeUrl}`).toBeNull();
        expect(dialog.querySelector('[data-lightbox-error="true"]')).not.toBeNull();
      }

      // Media failed without onRetryMedia omits Retry button
      mounted.rerender(makeLightboxProps({ mediaFailed: true, onRetryMedia: undefined }));
      const errBox = dialog.querySelector('[data-lightbox-error="true"]');
      expect(errBox?.getAttribute("role")).toBe("alert");
      expect(dialog.querySelector('[data-lightbox-retry="true"]')).toBeNull();

      // Media failed with onRetryMedia renders Retry button and invokes callback
      mounted.rerender(makeLightboxProps({ mediaFailed: true, onRetryMedia }));
      dialog.querySelector<HTMLButtonElement>('[data-lightbox-retry="true"]')!.click();
      expect(onRetryMedia).toHaveBeenCalledWith("/api/kraut_control/snapshots/entry-1/day014.jpg");

      // Missing or whitespace-only mediaSrc renders polite status placeholder
      mounted.rerender(
        makeLightboxProps({
          mediaSrc: "   ",
          placeholderSpin: true,
          placeholderIcon: "mdi:loading",
          placeholderText: "Generating timelapse…",
        }),
      );
      const placeholder = dialog.querySelector<HTMLElement>(".kc-lb-placeholder");
      expect(placeholder?.getAttribute("role")).toBe("status");
      expect(placeholder?.getAttribute("aria-live")).toBe("polite");
      expect(placeholder?.getAttribute("aria-busy")).toBe("true");
      expect(placeholder?.querySelector("ha-icon")?.classList.contains("kc-lb-spin")).toBe(true);
      expect(placeholder?.textContent).toContain("Generating timelapse…");

      // Default placeholder omits aria-busy, spin class, and text
      mounted.rerender(makeLightboxProps({ mediaSrc: undefined }));
      const defaultPh = dialog.querySelector<HTMLElement>(".kc-lb-placeholder");
      expect(defaultPh?.hasAttribute("aria-busy")).toBe(false);
      expect(defaultPh?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:camera-outline");
      expect(defaultPh?.querySelector("span")).toBeNull();
    } finally {
      mounted.cleanup();
    }
  });

  it("renders optional slots, clamps navigation counters, suppresses empty nav, and includes responsive/a11y CSS", () => {
    const onStep = vi.fn();
    const mounted = mountLightbox(
      makeLightboxProps({
        dialogClass: "custom-dlg",
        stageClass: "custom-stage",
        subtitle: "24.5 °C · 58%",
        subtitleClass: "custom-sub",
        cameraLightboxAttr: true,
        titleBadge: html`<span data-badge="true">Top Cam</span>`,
        headerActions: html`<button type="button" data-extra-act="true">Star</button>`,
        topSlot: html`<div data-top="true">Top Banner</div>`,
        bottomSlot: html`<p class="kc-lb-note" data-bottom="true">Caption</p>`,
        nav: {
          navClass: "custom-nav",
          currentIndex: 99,
          totalCount: 3,
          prevLabel: "Prev",
          nextLabel: "Next",
          onStep,
        },
      }),
    );

    try {
      const { dialog } = mounted;
      expect(dialog.classList.contains("custom-dlg")).toBe(true);
      expect(dialog.getAttribute("data-camera-lightbox")).toBe("true");
      expect(dialog.querySelector('[data-badge="true"]')).not.toBeNull();
      expect(dialog.querySelector('[data-extra-act="true"]')).not.toBeNull();
      expect(dialog.querySelector('[data-top="true"]')).not.toBeNull();
      expect(dialog.querySelector('[data-bottom="true"]')).not.toBeNull();
      expect(dialog.querySelector(".custom-stage")).not.toBeNull();
      expect(dialog.querySelector(".custom-sub")).not.toBeNull();

      // Out-of-bounds currentIndex is clamped to [1, totalCount]
      const counter = dialog.querySelector(".custom-nav .kc-tabular");
      expect(counter?.textContent?.trim()).toBe("3 / 3");
      expect(counter?.getAttribute("aria-live")).toBe("polite");
      expect(counter?.getAttribute("aria-atomic")).toBe("true");

      dialog.querySelector<HTMLButtonElement>('[data-lightbox-prev="true"]')!.click();
      dialog.querySelector<HTMLButtonElement>('[data-lightbox-next="true"]')!.click();
      expect(onStep).toHaveBeenNthCalledWith(1, -1);
      expect(onStep).toHaveBeenNthCalledWith(2, 1);

      // Negative or non-finite index clamps to 1; non-positive/non-finite totalCount hides nav cleanly
      mounted.rerender(
        makeLightboxProps({
          nav: {
            currentIndex: -5,
            totalCount: 4,
            prevLabel: "Prev",
            nextLabel: "Next",
            onStep,
          },
        }),
      );
      expect(dialog.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim()).toBe("1 / 4");

      mounted.rerender(
        makeLightboxProps({
          nav: {
            currentIndex: Number.NaN,
            totalCount: 3,
            prevLabel: "Prev",
            nextLabel: "Next",
            onStep,
          },
        }),
      );
      expect(dialog.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim()).toBe("1 / 3");

      mounted.rerender(
        makeLightboxProps({
          nav: {
            currentIndex: 0,
            totalCount: 0,
            prevLabel: "Prev",
            nextLabel: "Next",
            onStep,
          },
        }),
      );
      expect(dialog.querySelector(".kc-lb-nav")).toBeNull();

      mounted.rerender(
        makeLightboxProps({
          nav: {
            currentIndex: 0,
            totalCount: Number.NaN,
            prevLabel: "Prev",
            nextLabel: "Next",
            onStep,
          },
        }),
      );
      expect(dialog.querySelector(".kc-lb-nav")).toBeNull();

      // Verify responsive mobile, reduced-motion, Forced Colors, coarse pointer, scroll containment, RTL, and dark-stage contrast CSS rules exist
      const cssText = KC_MEDIA_LIGHTBOX_STYLES.cssText;
      expect(cssText).toContain("@media (max-width: 520px)");
      expect(cssText).toContain("@media (prefers-reduced-motion: reduce)");
      expect(cssText).toContain("@media (forced-colors: active)");
      expect(cssText).toContain("@media (pointer: coarse)");
      expect(cssText).toContain("overscroll-behavior: contain");
      expect(cssText).toContain("var(--kc-surface-tonal)");
      expect(cssText).toContain(".kc-lb-error .kc-btn-secondary:focus-visible");
      expect(cssText).toContain("overflow-y: auto");
      expect(cssText).toContain("scale: -1 1");
    } finally {
      mounted.cleanup();
    }
  });

  it("rejects dot-segment traversal, encoded control chars, and unsafe blob schemes in mediaSrc", () => {
    const mounted = mountLightbox(makeLightboxProps({ mediaSrc: "/api/%2e%2e/secret.jpg" }));
    try {
      const { dialog } = mounted;
      expect(dialog.querySelector("img")).toBeNull();
      expect(dialog.querySelector(".kc-lb-error")).not.toBeNull();

      for (const badSrc of [
        "/api/../secret.jpg",
        "/api/photo%00.jpg",
        "/api/photo%0d%0a.jpg",
        "blob:javascript:alert(1)",
        "https://ha.local/api/%2e%2e/secret.jpg",
      ]) {
        mounted.rerender(makeLightboxProps({ mediaSrc: badSrc }));
        expect(dialog.querySelector("img")).toBeNull();
        expect(dialog.querySelector(".kc-lb-error")).not.toBeNull();
      }
    } finally {
      mounted.cleanup();
    }
  });
});
