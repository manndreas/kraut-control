/**
 * Shared Chromium Browser Mode mount, layout, overflow, and mock helpers
 * for KrautControl Lit card tests.
 */

import { expect } from "vitest";

import enFieldGuideLocale from "../../../custom_components/kraut_control/locale/field_guide/en.json";

type LitHost = HTMLElement & { updateComplete?: Promise<boolean> };

/** Wait for Lit's `updateComplete` and a real browser animation frame. */
export async function nextFrame(el?: { updateComplete?: Promise<boolean> } | null): Promise<void> {
  if (el?.updateComplete) {
    await el.updateComplete;
  }
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
}

/** Poll Shadow DOM across animation frames until `selector` appears or `timeoutMs` expires. */
export async function waitForShadow<T extends Element>(
  host: LitHost,
  selector: string,
  timeoutMs = 2000,
): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    await nextFrame(host);
    const found = host.shadowRoot?.querySelector<T>(selector);
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for "${selector}" in <${host.tagName.toLowerCase()}>`);
}

/** Assert zero horizontal overflow (`scrollWidth <= clientWidth + 1px` tolerance). */
export function assertZeroOverflow(el: HTMLElement | null): void {
  expect(el).not.toBeNull();
  expect(el!.scrollWidth).toBeLessThanOrEqual(el!.clientWidth + 1);
}

export interface RectBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Return true if two axis-aligned bounding boxes overlap strictly. */
export function rectsOverlap(a: RectBounds, b: RectBounds): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** Return a `<kc-tooltip>` button hitbox including its 7px expanded touch halo. */
export function tipHitbox(tipHost: HTMLElement): RectBounds {
  const r = tipHost.shadowRoot!.querySelector<HTMLElement>(".kc-tip-btn")!.getBoundingClientRect();
  return { left: r.left - 7, right: r.right + 7, top: r.top - 7, bottom: r.bottom + 7 };
}

/** Mount a card inside a fixed-width wrapper div appended to `document.body`. */
export function mountInWrapper<T extends HTMLElement>(
  widthPx: number,
  card: T,
): { wrapper: HTMLDivElement; cleanup: () => void } {
  const wrapper = document.createElement("div");
  wrapper.style.width = `${widthPx}px`;
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);
  return {
    wrapper,
    cleanup: () => {
      wrapper.remove();
    },
  };
}

/**
 * Intercept `globalThis.fetch` for Field Guide locale JSON URLs matching `urlFragment`
 * and return the bundled English Field Guide locale. Returns a restore callback.
 */
export function installFieldGuideLocaleFetchMock(urlFragment: string): () => void {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes(urlFragment)) {
      return new Response(JSON.stringify(enFieldGuideLocale), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return origFetch(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = origFetch;
  };
}
