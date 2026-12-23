/**
 * Shared DOM, locale, and Lit settle helpers for KrautControl Vitest suites.
 */

import fs from "node:fs";
import path from "node:path";

import type { FieldGuideLocale } from "../src/cards/field_guide/types.ts";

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

export function installLocaleFetchMock(): void {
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
}

/** Ensure the local Field Guide fetch mock is active under Vitest's happy-dom env. */
export function setupDom(): void {
  installLocaleFetchMock();
}

export async function settle(el?: { updateComplete?: Promise<boolean> } | null): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 15));
  if (el?.updateComplete) {
    await el.updateComplete;
  }
}
