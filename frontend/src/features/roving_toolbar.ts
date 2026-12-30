/**
 * Progressive-enhancement keyboard navigation helper for `role="toolbar"`
 * elements using `focusgroup="toolbar wrap"`.
 *
 * When the browser implements the native HTML `focusgroup` API
 * (`"focusGroup" in HTMLElement.prototype`), this helper stays completely inert.
 * Otherwise it maintains a single roving `tabindex="0"` tab stop and handles
 * RTL-aware `ArrowRight`, `ArrowLeft`, `Home`, and `End` navigation across all
 * toolbar buttons (including `aria-disabled="true"` controls).
 */

export function supportsNativeFocusgroup(): boolean {
  return typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype;
}

export interface RovingToolbarHandle {
  sync(): void;
  destroy(): void;
}

function _getToolbarButtons(toolbar: HTMLElement): HTMLButtonElement[] {
  return Array.from(toolbar.querySelectorAll<HTMLButtonElement>("button:not([disabled])"));
}

function _isRtl(el: HTMLElement): boolean {
  const dir = getComputedStyle(el).direction;
  return (
    dir === "rtl" ||
    (dir !== "ltr" && el.closest("[dir]")?.getAttribute("dir")?.toLowerCase() === "rtl")
  );
}

/**
 * Attach a roving-tabindex fallback to `toolbar` when native `focusgroup` is
 * unavailable. Returns `{ sync, destroy }` for Lit lifecycle integration.
 */
export function attachRovingToolbar(toolbar: HTMLElement): RovingToolbarHandle {
  if (supportsNativeFocusgroup()) {
    return {
      sync: () => {},
      destroy: () => {},
    };
  }

  const applyTabStops = (activeBtn?: HTMLButtonElement | null): void => {
    const items = _getToolbarButtons(toolbar);
    if (items.length === 0) return;

    const root = toolbar.getRootNode();
    const focused = "activeElement" in root ? root.activeElement : null;
    const chosen =
      (activeBtn && items.includes(activeBtn) ? activeBtn : null) ??
      (focused instanceof HTMLButtonElement && items.includes(focused) ? focused : null) ??
      items.find((btn) => btn.getAttribute("tabindex") === "0") ??
      items.find((btn) => btn.getAttribute("aria-pressed") === "true") ??
      items[0];

    for (const btn of items) {
      btn.tabIndex = btn === chosen ? 0 : -1;
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const { key } = event;
    if (key !== "ArrowRight" && key !== "ArrowLeft" && key !== "Home" && key !== "End") {
      return;
    }
    const items = _getToolbarButtons(toolbar);
    if (items.length === 0) return;

    const target = event.target instanceof HTMLButtonElement ? event.target : null;
    const currentIdx = target ? items.indexOf(target) : -1;
    if (currentIdx === -1) return;

    const rtl = _isRtl(toolbar);
    let nextIdx: number;
    if (key === "Home") {
      nextIdx = 0;
    } else if (key === "End") {
      nextIdx = items.length - 1;
    } else {
      const forward = key === "ArrowRight" ? !rtl : rtl;
      nextIdx = (currentIdx + (forward ? 1 : -1) + items.length) % items.length;
    }

    event.preventDefault();
    const nextBtn = items[nextIdx];
    applyTabStops(nextBtn);
    nextBtn.focus();
  };

  const onFocusIn = (event: FocusEvent): void => {
    if (event.target instanceof HTMLButtonElement) {
      applyTabStops(event.target);
    }
  };

  toolbar.addEventListener("keydown", onKeyDown);
  toolbar.addEventListener("focusin", onFocusIn);
  applyTabStops();

  return {
    sync: () => applyTabStops(),
    destroy: () => {
      toolbar.removeEventListener("keydown", onKeyDown);
      toolbar.removeEventListener("focusin", onFocusIn);
    },
  };
}
