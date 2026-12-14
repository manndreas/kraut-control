/**
 * Shared happy-dom & locale setup helper for KrautControl Lit frontend tests.
 *
 * Call `setupDom()` before dynamically importing Lit components so LitElement,
 * ShadowRoot, customElements, and CSSStyleSheet bind to a real DOM per worker.
 */

import fs from "node:fs";
import path from "node:path";
import { Window } from "happy-dom";

import type { FieldGuideLocale } from "../src/types.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
export const LOCALE_DIR = path.join(
  REPO_ROOT,
  "custom_components/kraut_control/locale/field_guide",
);

export function loadFieldGuideLocale(lang: "en" | "de"): FieldGuideLocale {
  return JSON.parse(
    fs.readFileSync(path.join(LOCALE_DIR, `${lang}.json`), "utf8"),
  ) as FieldGuideLocale;
}

let _domWindow: Window | null = null;

export function setupDom(): Window {
  if (_domWindow) return _domWindow;
  const happyWindow = new Window({ url: "http://localhost/" });
  _domWindow = happyWindow;
  Object.assign(globalThis, {
    window: happyWindow,
    document: happyWindow.document,
    Document: happyWindow.Document,
    customElements: happyWindow.customElements,
    HTMLElement: happyWindow.HTMLElement,
    Node: happyWindow.Node,
    Element: happyWindow.Element,
    CSSStyleSheet: happyWindow.CSSStyleSheet,
    ShadowRoot: happyWindow.ShadowRoot,
    Event: happyWindow.Event,
    CustomEvent: happyWindow.CustomEvent,
    KeyboardEvent: happyWindow.KeyboardEvent,
  });

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const file = url.split("/").pop()?.split("?")[0] ?? "";
    const p = path.join(LOCALE_DIR, file);
    if (!fs.existsSync(p)) {
      return { ok: false, status: 404 } as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(fs.readFileSync(p, "utf8")) as unknown,
    } as Response;
  }) as typeof fetch;

  return happyWindow;
}

export async function settle(
  el?: { updateComplete?: Promise<boolean> } | null,
): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 15));
  if (el?.updateComplete) {
    await el.updateComplete;
  }
}
