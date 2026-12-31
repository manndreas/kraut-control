import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, test, vi } from "vitest";

import {
  CARD_METAS,
  type CardTagName,
  cardConfigForm,
  cardMeta,
  isDocumentGerman,
} from "../src/cards/meta.ts";
import { VALID_FIELD_GUIDE_TABS } from "../src/shared/field_guide_links.ts";

interface SelectOption {
  value: string;
  label: string;
}

interface ConfigFormField {
  name: string;
  selector: {
    text?: Record<string, unknown>;
    boolean?: Record<string, unknown>;
    entity?: { integration?: string };
    select?: { mode?: string; options?: SelectOption[] };
  };
}

interface ConfigFormResult {
  schema: ConfigFormField[];
  computeLabel: (field: { name: string }) => string;
}

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const DISALLOWED_BOTANICAL_TERM = ["ca", "nna", "bi", "s"].join("");

function extractPythonCardTags(): string[] {
  const dashboardDir = "custom_components/kraut_control/frontend/dashboard";
  const dashboardFiles = [
    "custom_components/kraut_control/frontend/field_guide.py",
    ...readdirSync(resolve(REPO_ROOT, dashboardDir))
      .filter((name) => name.endsWith(".py"))
      .sort()
      .map((name) => `${dashboardDir}/${name}`),
  ];
  const tags = new Set<string>();
  const re = /"custom:(kraut-control-[a-z0-9-]+-card)"/g;
  for (const rel of dashboardFiles) {
    const src = readFileSync(resolve(REPO_ROOT, rel), "utf8");
    for (const match of src.matchAll(re)) {
      tags.add(match[1]);
    }
  }
  return [...tags].sort();
}

function extractPythonSettingsGroupKeys(): string[] {
  const src = readFileSync(
    resolve(REPO_ROOT, "custom_components/kraut_control/settings_catalog/specs.py"),
    "utf8",
  );
  const blockMatch = /GROWBOX_GROUP_SPECS[\s\S]*?=\s*\(([\s\S]*?)\n\)/.exec(src);
  assert.ok(blockMatch, "Expected GROWBOX_GROUP_SPECS tuple in specs.py");
  return [...blockMatch[1].matchAll(/SettingGroupSpec\(key="([a-z0-9_]+)"/g)].map((m) => m[1]);
}

function extractDocsDashboardCardTags(): string[] {
  const src = readFileSync(resolve(REPO_ROOT, "docs/DASHBOARD.md"), "utf8");
  const tags = new Set<string>();
  for (const match of src.matchAll(/custom:(kraut-control-[a-z0-9-]+-card)/g)) {
    tags.add(match[1]);
  }
  return [...tags].sort();
}

describe("cards/meta static catalog invariants & parity", () => {
  test("freezes CARD_METAS and every entry's card registration and gridOptions", () => {
    assert.equal(CARD_METAS.length, 15);
    assert.equal(Object.isFrozen(CARD_METAS), true);
    assert.throws(() => {
      (CARD_METAS as unknown as unknown[]).push({});
    }, TypeError);

    const seenTags = new Set<string>();
    for (const meta of CARD_METAS) {
      assert.equal(seenTags.has(meta.tagName), false, `Duplicate tag ${meta.tagName}`);
      seenTags.add(meta.tagName);

      assert.equal(Object.isFrozen(meta), true, `CardMeta not frozen: ${meta.tagName}`);
      assert.equal(
        Object.isFrozen(meta.card),
        true,
        `card registration not frozen: ${meta.tagName}`,
      );
      assert.equal(
        Object.isFrozen(meta.gridOptions),
        true,
        `gridOptions not frozen: ${meta.tagName}`,
      );
      assert.throws(() => {
        (meta as unknown as Record<string, unknown>).cardSize = 999;
      }, TypeError);
      assert.throws(() => {
        (meta.card as unknown as Record<string, unknown>).name = "mutated";
      }, TypeError);
      assert.throws(() => {
        (meta.gridOptions as unknown as Record<string, unknown>).columns = 1;
      }, TypeError);

      assert.equal(meta.card.type, meta.tagName);
      assert.equal(meta.card.preview, true);
      assert.ok(meta.card.name.startsWith("KrautControl "), `Unexpected name: ${meta.card.name}`);
      assert.ok(meta.card.description.trim().length > 20);
      assert.equal(
        meta.card.documentationURL,
        "https://github.com/manndreas/kraut-control/blob/main/docs/DASHBOARD.md",
      );
      assert.equal(Number.isInteger(meta.cardSize) && meta.cardSize > 0, true);
      assert.equal(meta.gridOptions.columns, "full");
      assert.equal(meta.gridOptions.rows, "auto");
    }

    const wideCards = CARD_METAS.filter((m) => m.gridOptions.min_columns !== undefined).map(
      (m) => m.tagName,
    );
    assert.deepEqual(wideCards.sort(), [
      "kraut-control-field-guide-card",
      "kraut-control-journal-card",
      "kraut-control-settings-card",
    ]);
    for (const tag of wideCards) {
      assert.equal(cardMeta(tag).gridOptions.min_columns, 6);
    }
  });

  test("stays in 1:1 parity with Python dashboard builders, Settings catalog, Field Guide tabs, and DASHBOARD.md", () => {
    const metaTags = CARD_METAS.map((m) => m.tagName).sort();
    // Cockpit folds Devices & Control into status-card footer; nav-card stays registered for standalone user dashboards.
    const standaloneOnlyTags: readonly CardTagName[] = ["kraut-control-nav-card"];
    const pythonTags = extractPythonCardTags();
    for (const tag of standaloneOnlyTags) {
      assert.equal(pythonTags.includes(tag), false, `Expected ${tag} to be standalone-only`);
    }
    assert.deepEqual(metaTags, [...new Set([...pythonTags, ...standaloneOnlyTags])].sort());
    assert.deepEqual(metaTags, extractDocsDashboardCardTags());

    const prevLang = document.documentElement.lang;
    try {
      document.documentElement.lang = "en";
      const fgForm = cardConfigForm(
        "kraut-control-field-guide-card",
      ) as unknown as ConfigFormResult;
      const fgTabs = fgForm.schema
        .find((f) => f.name === "initial_tab")
        ?.selector.select?.options?.map((o) => o.value);
      assert.deepEqual(fgTabs, [...VALID_FIELD_GUIDE_TABS]);

      const settingsForm = cardConfigForm(
        "kraut-control-settings-card",
      ) as unknown as ConfigFormResult;
      const settingsScopes = settingsForm.schema
        .find((f) => f.name === "scope")
        ?.selector.select?.options?.map((o) => o.value);
      assert.deepEqual(settingsScopes, [
        "all",
        "global",
        "growbox",
        ...extractPythonSettingsGroupKeys(),
      ]);

      const chartForm = cardConfigForm(
        "kraut-control-climate-chart-card",
      ) as unknown as ConfigFormResult;
      assert.deepEqual(
        chartForm.schema
          .find((f) => f.name === "default_metric")
          ?.selector.select?.options?.map((o) => o.value),
        ["vpd", "temp", "rh"],
      );
      assert.deepEqual(
        chartForm.schema
          .find((f) => f.name === "default_range")
          ?.selector.select?.options?.map((o) => o.value),
        ["6h", "24h", "7d"],
      );

      const actuatorsForm = cardConfigForm(
        "kraut-control-actuators-card",
      ) as unknown as ConfigFormResult;
      assert.deepEqual(
        actuatorsForm.schema
          .find((f) => f.name === "scope")
          ?.selector.select?.options?.map((o) => o.value),
        ["all", "tent", "lung_room"],
      );

      const runForm = cardConfigForm("kraut-control-run-card") as unknown as ConfigFormResult;
      assert.deepEqual(
        runForm.schema
          .find((f) => f.name === "initial_tab")
          ?.selector.select?.options?.map((o) => o.value),
        ["overview", "plan", "energy"],
      );

      const activityForm = cardConfigForm(
        "kraut-control-activity-card",
      ) as unknown as ConfigFormResult;
      assert.deepEqual(
        activityForm.schema
          .find((f) => f.name === "scope")
          ?.selector.select?.options?.map((o) => o.value),
        ["all", "growbox", "lung_room"],
      );
      assert.deepEqual(
        activityForm.schema
          .find((f) => f.name === "default_range")
          ?.selector.select?.options?.map((o) => o.value),
        ["6h", "24h", "7d"],
      );
    } finally {
      document.documentElement.lang = prevLang;
    }
  });

  test("cardMeta rejects unknown tags and Object.prototype keys", () => {
    for (const meta of CARD_METAS) {
      assert.equal(cardMeta(meta.tagName), meta);
    }
    const invalidTags = [
      "",
      "kraut-control-unknown-card",
      "kraut-control-report-download-card",
      "toString",
      "constructor",
      "__proto__",
      "valueOf",
      "hasOwnProperty",
    ];
    for (const bad of invalidTags) {
      assert.throws(() => cardMeta(bad), {
        name: "Error",
        message: `Unknown KrautControl card tag: ${bad}`,
      });
    }
  });

  test("stubConfig returns fresh mutable objects with valid visual-editor defaults", () => {
    const prevLang = document.documentElement.lang;
    try {
      document.documentElement.lang = "en";
      for (const meta of CARD_METAS) {
        const first = meta.stubConfig() as Record<string, unknown>;
        const second = meta.stubConfig() as Record<string, unknown>;
        assert.notEqual(first, second, `Shared stubConfig reference on ${meta.tagName}`);
        assert.equal(
          Object.isFrozen(first),
          false,
          `stubConfig must stay mutable: ${meta.tagName}`,
        );
        assert.equal(first.type, `custom:${meta.tagName}`);
        assert.deepEqual(first, second);

        // Mutating the returned stub must not affect subsequent calls
        first.type = "custom:mutated";
        first.growbox = "Mutated Tent";
        first.show_header = false;
        const third = meta.stubConfig() as Record<string, unknown>;
        assert.deepEqual(third, second);

        // Every select field in configForm must have a matching default value in stubConfig
        const form = meta.configForm() as unknown as ConfigFormResult;
        for (const field of form.schema) {
          const options = field.selector.select?.options;
          if (options) {
            const stubVal = third[field.name];
            assert.ok(
              typeof stubVal === "string" && options.some((opt) => opt.value === stubVal),
              `Missing or invalid stub default for select field ${field.name} on ${meta.tagName}`,
            );
          }
          // Every show_header boolean field defaults to visible in cards -> true in stubConfig
          if (field.name === "show_header") {
            assert.equal(
              third.show_header,
              true,
              `Expected show_header: true in stubConfig for ${meta.tagName}`,
            );
          }
        }
      }

      assert.deepEqual(cardMeta("kraut-control-nav-card").stubConfig(), {
        type: "custom:kraut-control-nav-card",
        show_journal: true,
        show_devices: true,
      });
      assert.deepEqual(cardMeta("kraut-control-journal-card").stubConfig(), {
        type: "custom:kraut-control-journal-card",
        show_header: true,
      });
      assert.deepEqual(cardMeta("kraut-control-actuators-card").stubConfig(), {
        type: "custom:kraut-control-actuators-card",
        scope: "all",
        show_header: true,
      });
      assert.deepEqual(cardMeta("kraut-control-run-card").stubConfig(), {
        type: "custom:kraut-control-run-card",
        show_header: true,
        initial_tab: "overview",
      });
      assert.deepEqual(cardMeta("kraut-control-activity-card").stubConfig(), {
        type: "custom:kraut-control-activity-card",
        scope: "all",
        default_range: "24h",
        show_header: true,
      });
    } finally {
      document.documentElement.lang = prevLang;
    }
  });

  test("cardConfigForm produces fresh, bilingual, Kraut-compliant schemas and guards prototype keys", () => {
    const prevLang = document.documentElement.lang;
    try {
      for (const meta of CARD_METAS) {
        const tag: CardTagName = meta.tagName;
        const textsToCheck: string[] = [meta.card.name, meta.card.description];

        document.documentElement.lang = "en";
        const enFormA = cardConfigForm(tag) as unknown as ConfigFormResult;
        const enFormB = cardConfigForm(tag) as unknown as ConfigFormResult;
        assert.notEqual(enFormA.schema, enFormB.schema);

        // Mutating a returned schema & option must not leak into subsequent calls
        const origSchemaLen = enFormB.schema.length;
        enFormA.schema.push({ name: "injected", selector: { text: {} } });
        assert.equal(enFormB.schema.length, origSchemaLen);
        for (const field of enFormA.schema) {
          if (field.selector.select?.options?.[0]) {
            field.selector.select.options[0].label = "MUTATED";
          }
        }
        const enFormFresh = cardConfigForm(tag) as unknown as ConfigFormResult;

        document.documentElement.lang = "de";
        const deForm = cardConfigForm(tag) as unknown as ConfigFormResult;

        assert.deepEqual(
          enFormFresh.schema.map((f) => f.name),
          deForm.schema.map((f) => f.name),
          `EN/DE schema field mismatch on ${tag}`,
        );

        const seenFields = new Set<string>();
        for (let i = 0; i < enFormFresh.schema.length; i += 1) {
          const enField = enFormFresh.schema[i];
          const deField = deForm.schema[i];
          assert.equal(
            seenFields.has(enField.name),
            false,
            `Duplicate field ${enField.name} on ${tag}`,
          );
          seenFields.add(enField.name);

          document.documentElement.lang = "en";
          const enLabel = enFormFresh.computeLabel({ name: enField.name });
          document.documentElement.lang = "de";
          const deLabel = deForm.computeLabel({ name: deField.name });

          assert.notEqual(enLabel, enField.name, `Missing EN label for ${enField.name} on ${tag}`);
          assert.notEqual(deLabel, deField.name, `Missing DE label for ${deField.name} on ${tag}`);
          textsToCheck.push(enLabel, deLabel);

          if (enField.selector.select) {
            assert.equal(enField.selector.select.mode, "dropdown");
            assert.equal(deField.selector.select?.mode, "dropdown");
            const enOpts = enField.selector.select.options ?? [];
            const deOpts = deField.selector.select?.options ?? [];
            assert.ok(enOpts.length > 0);
            assert.deepEqual(
              enOpts.map((o) => o.value),
              deOpts.map((o) => o.value),
              `EN/DE select value mismatch for ${enField.name} on ${tag}`,
            );
            assert.equal(new Set(enOpts.map((o) => o.value)).size, enOpts.length);
            for (const opt of [...enOpts, ...deOpts]) {
              assert.ok(opt.label.trim().length > 0);
              assert.notEqual(opt.label, "MUTATED");
              textsToCheck.push(opt.label);
            }
          }
          if (enField.name === "entity") {
            assert.equal(enField.selector.entity?.integration, "kraut_control");
          }
        }

        // Prototype keys must never resolve to Object.prototype functions in computeLabel
        for (const lang of ["en", "de"]) {
          document.documentElement.lang = lang;
          for (const protoKey of ["toString", "constructor", "__proto__", "valueOf"]) {
            const label = enFormFresh.computeLabel({ name: protoKey });
            assert.equal(typeof label, "string");
            assert.equal(label, protoKey);
          }
        }

        for (const text of textsToCheck) {
          assert.equal(
            text.toLowerCase().includes(DISALLOWED_BOTANICAL_TERM),
            false,
            `Disallowed terminology in ${tag}: ${text}`,
          );
        }
      }
    } finally {
      document.documentElement.lang = prevLang;
    }
  });
});

describe("isDocumentGerman edge cases & SSR fallback", () => {
  test("falls back from blank or non-string hass.locale.language to hass.language, doc.lang, navigator.language, and false", () => {
    const prevDocLang = document.documentElement.lang;
    const origNavLang = Object.getOwnPropertyDescriptor(navigator, "language");
    const haEl = document.createElement("home-assistant") as HTMLElement & {
      hass?: { locale?: { language?: unknown }; language?: unknown };
    };
    try {
      document.body.appendChild(haEl);

      // Blank locale.language must NOT shadow a valid hass.language
      document.documentElement.lang = "en";
      haEl.hass = { locale: { language: "   " }, language: "de-AT" };
      assert.equal(isDocumentGerman(), true);

      // Non-string locale.language must NOT shadow a valid hass.language
      haEl.hass = { locale: { language: 42 }, language: "DE_CH" };
      assert.equal(isDocumentGerman(), true);

      // Blank shell languages fall back to documentElement.lang (with trimming & case folding)
      haEl.hass = { locale: { language: " " }, language: "" };
      document.documentElement.lang = "  de_DE  ";
      assert.equal(isDocumentGerman(), true);
      document.documentElement.lang = "en-DE";
      assert.equal(isDocumentGerman(), false);

      // Element with no hass + blank documentElement.lang + blank navigator.language -> false
      haEl.hass = undefined;
      document.documentElement.lang = "   ";
      Object.defineProperty(navigator, "language", { configurable: true, value: "   " });
      assert.equal(isDocumentGerman(), false);

      Object.defineProperty(navigator, "language", { configurable: true, value: "" });
      assert.equal(isDocumentGerman(), false);
    } finally {
      haEl.remove();
      document.documentElement.lang = prevDocLang;
      if (origNavLang) {
        Object.defineProperty(navigator, "language", origNavLang);
      }
    }
  });

  test("handles missing documentElement and non-DOM runtimes without throwing", () => {
    try {
      // Document present but documentElement is null -> falls back to navigator.language
      vi.stubGlobal("document", {
        querySelector: () => null,
        documentElement: null,
      });
      vi.stubGlobal("navigator", { language: "de-DE" });
      assert.equal(isDocumentGerman(), true);

      // Non-DOM runtime (document undefined) uses navigator.language
      vi.stubGlobal("document", undefined);
      vi.stubGlobal("navigator", { language: "de" });
      assert.equal(isDocumentGerman(), true);

      vi.stubGlobal("navigator", { language: "fr-FR" });
      assert.equal(isDocumentGerman(), false);

      vi.stubGlobal("navigator", { language: "   " });
      assert.equal(isDocumentGerman(), false);

      // Both document and navigator unavailable -> safe false fallback
      vi.stubGlobal("navigator", undefined);
      assert.equal(isDocumentGerman(), false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
