import { render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  createDefaultComposerDraft,
  type JournalEntryDraft,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  MAX_JOURNAL_TAGS,
  PHOTO_PICKER_PAGE_SIZE,
  parseOptionalTrichomeDraft,
} from "../src/cards/journal/formatters.ts";
import {
  type PhotoPickerOptions,
  type PickedPhotosOptions,
  renderPhotoPicker,
  renderPickedPhotos,
  renderTagPicker,
  renderTitleContentFields,
  renderTrichomeFields,
  type TagPickerOptions,
  type TitleContentFieldsOptions,
  type TrichomeFieldKey,
  type TrichomeFieldsOptions,
} from "../src/cards/journal/render_form_parts.ts";
import { JOURNAL_CARD_I18N, type JournalCardLabels } from "../src/generated/i18n/journal_card.ts";
import type { JournalSnapshotItem, JournalTagMeta } from "../src/types.ts";
import { makeJournalSnapshotItem } from "./fixtures/payloads.ts";

const EN: JournalCardLabels = JOURNAL_CARD_I18N.en;
const DE: JournalCardLabels = JOURNAL_CARD_I18N.de;

const OBJECT_PROTOTYPE_KEYS: readonly string[] = [
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "__proto__",
];

const DEFAULT_PRESET_TAGS: readonly JournalTagMeta[] = [
  { id: "note", label: "Note", icon: "mdi:note-text-outline" },
  { id: "watering_feeding", label: "Watering / Feeding", icon: "mdi:watering-can-outline" },
  { id: "training", label: "Training", icon: "mdi:content-cut" },
  { id: "defoliation", label: "Defoliation", icon: "mdi:leaf-off" },
  { id: "trichome_check", label: "Trichome Check", icon: "mdi:magnify" },
  { id: "transplant", label: "Transplant", icon: "mdi:pot-outline" },
  { id: "milestone", label: "Milestone", icon: "mdi:flag-variant-outline" },
];

function makeDraft(overrides: Partial<JournalEntryDraft> = {}): JournalEntryDraft {
  return {
    ...createDefaultComposerDraft(),
    ...overrides,
  };
}

function makeSnap(overrides: Partial<JournalSnapshotItem> = {}): JournalSnapshotItem {
  return makeJournalSnapshotItem({
    entry_id: "entry-1",
    file_path: "snapshots/main_tent/run_002/day014.jpg",
    image_url: "/api/kraut_control/snapshots/entry-1/day014.jpg",
    source: "camera",
    run_day: 14,
    camera_label: "Top View",
    ...overrides,
  });
}

function mountTemplate(tpl: TemplateResult | symbol): {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  rerender: (next: TemplateResult | symbol) => void;
  cleanup: () => void;
} {
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  document.body.appendChild(host);
  render(tpl, shadow);
  return {
    host,
    shadow,
    rerender: (next) => render(next, shadow),
    cleanup: () => host.remove(),
  };
}

function assertValidButtonAndIconHtml(root: ShadowRoot): void {
  for (const btn of root.querySelectorAll("button")) {
    expect(btn.getAttribute("type")).toBe("button");
    expect(btn.querySelector("div")).toBeNull();
    expect(btn.querySelector("kc-tooltip")).toBeNull();
    expect(btn.querySelector("button")).toBeNull();
    if (btn.hasAttribute("title")) {
      expect((btn.getAttribute("title") ?? "").trim().length).toBeGreaterThan(0);
    }
  }
  for (const icon of root.querySelectorAll("ha-icon")) {
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  }
}

describe("renderTagPicker", () => {
  function makeTagOpts(overrides: Partial<TagPickerOptions> = {}): TagPickerOptions {
    return {
      entryId: null,
      draft: makeDraft(),
      presetTags: DEFAULT_PRESET_TAGS,
      labels: EN,
      onToggleTag: vi.fn(),
      onToggleMoreTags: vi.fn(),
      onCustomTagInput: vi.fn(),
      onCommitCustomTag: vi.fn(),
      ...overrides,
    };
  }

  it("normalizes preset/custom tag matching, deduplicates custom tags, and enforces valid button/icon HTML", () => {
    const onToggleTag = vi.fn();
    const mounted = mountTemplate(
      renderTagPicker(
        makeTagOpts({
          draft: makeDraft({
            tags: ["  Training  ", "   ", "Pheno-1", "pheno-1", "  runoff  "],
            showMoreTags: false,
          }),
          presetTags: [
            ...DEFAULT_PRESET_TAGS,
            { id: "   ", label: "Blank ID", icon: "" },
            { id: "ipm", label: "   ", icon: "" },
          ],
          onToggleTag,
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      const group = shadow.querySelector(".jr-cat-pills");
      expect(group?.getAttribute("role")).toBe("group");
      expect(group?.getAttribute("aria-label")).toBe(EN.tags_label);

      // Whitespace-padded "  Training  " matches preset "training" and is not duplicated as custom
      const trainingBtn = shadow.querySelector<HTMLButtonElement>('[data-journal-tag="training"]')!;
      expect(trainingBtn.getAttribute("aria-pressed")).toBe("true");
      expect(trainingBtn.classList.contains("is-selected")).toBe(true);
      trainingBtn.click();
      expect(onToggleTag).toHaveBeenCalledWith("training");

      // Custom tags deduplicate case-insensitively and skip blank entries
      const customBtns = [
        ...shadow.querySelectorAll<HTMLButtonElement>("button.jr-cat-pill"),
      ].filter((b) => b.hasAttribute("title"));
      expect(customBtns.map((b) => b.getAttribute("data-journal-tag"))).toEqual([
        "Pheno-1",
        "runoff",
      ]);
      expect(customBtns[0].getAttribute("aria-label")).toBe("Remove tag: Pheno-1");
      expect(customBtns[0].getAttribute("title")).toBe("Remove tag: Pheno-1");
      customBtns[0].click();
      expect(onToggleTag).toHaveBeenCalledWith("Pheno-1");

      // Expand to inspect preset with blank label falling back to tag.id
      mounted.rerender(
        renderTagPicker(
          makeTagOpts({
            draft: makeDraft({ tags: ["note"], showMoreTags: true }),
            presetTags: [
              ...DEFAULT_PRESET_TAGS,
              { id: "   ", label: "Blank ID", icon: "" },
              { id: "ipm", label: "   ", icon: "" },
            ],
          }),
        ),
      );
      const ipmBtn = shadow.querySelector<HTMLButtonElement>('[data-journal-tag="ipm"]')!;
      expect(ipmBtn.textContent?.trim()).toBe("ipm");
      assertValidButtonAndIconHtml(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("handles composer vs edit mode, whitespace/percent entryId sanitization, and MAX_JOURNAL_TAGS caps", () => {
    const onToggleMoreTags = vi.fn();
    const maxTags = Array.from({ length: MAX_JOURNAL_TAGS }, (_, idx) =>
      idx === 0 ? "note" : `custom-${idx}`,
    );

    // 1) Blank entryId falls back to composer mode cleanly
    const mounted = mountTemplate(
      renderTagPicker(
        makeTagOpts({
          entryId: "   ",
          draft: makeDraft({ tags: ["note"], showMoreTags: true }),
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      expect(shadow.querySelector("#jr-composer-custom-tag")).not.toBeNull();
      expect(shadow.querySelector('[data-toggle-composer-more-tags="true"]')).not.toBeNull();
      expect(shadow.querySelector("[data-edit-more-tags]")).toBeNull();

      // 2) Edit mode with whitespace & "%" encodes DOM id without breaking data-edit-* attributes
      mounted.rerender(
        renderTagPicker(
          makeTagOpts({
            entryId: "  entry 1%a  ",
            draft: makeDraft({ tags: ["note", "custom-a"], showMoreTags: true }),
            onToggleMoreTags,
          }),
        ),
      );
      const editInput = shadow.querySelector<HTMLInputElement>(
        '[data-edit-custom-tag="entry 1%a"]',
      );
      expect(editInput?.id).toBe("jr-edit-tag-in-entry%201%25a");
      expect(editInput?.id).not.toMatch(/\s/);
      expect(editInput?.getAttribute("autocomplete")).toBe("off");
      expect(editInput?.getAttribute("enterkeyhint")).toBe("done");
      expect(shadow.querySelector('[data-edit-tag="note"]')).not.toBeNull();
      expect(shadow.querySelector('[data-edit-tag="custom-a"]')).not.toBeNull();
      const moreBtn = shadow.querySelector<HTMLButtonElement>('[data-edit-more-tags="entry 1%a"]')!;
      expect(moreBtn.getAttribute("aria-expanded")).toBe("true");
      moreBtn.click();
      expect(onToggleMoreTags).toHaveBeenCalledTimes(1);

      // 3) At MAX_JOURNAL_TAGS with <= 5 presets and showMoreTags=false -> toggle hidden, unselected presets disabled
      mounted.rerender(
        renderTagPicker(
          makeTagOpts({
            presetTags: DEFAULT_PRESET_TAGS.slice(0, 3),
            draft: makeDraft({ tags: maxTags, showMoreTags: false }),
          }),
        ),
      );
      expect(shadow.querySelector(".jr-more-tags-btn")).toBeNull();
      expect(shadow.querySelector(".jr-custom-tag-row")).toBeNull();
      expect(shadow.querySelector<HTMLButtonElement>('[data-journal-tag="note"]')?.disabled).toBe(
        false,
      );
      expect(
        shadow.querySelector<HTMLButtonElement>('[data-journal-tag="training"]')?.disabled,
      ).toBe(true);

      // 4) At MAX_JOURNAL_TAGS with showMoreTags=true -> "Fewer tags" stays visible while custom input row is hidden
      mounted.rerender(
        renderTagPicker(
          makeTagOpts({
            presetTags: DEFAULT_PRESET_TAGS.slice(0, 3),
            draft: makeDraft({ tags: maxTags, showMoreTags: true }),
          }),
        ),
      );
      expect(shadow.querySelector(".jr-more-tags-btn")?.textContent).toContain(EN.fewer_tags_btn);
      expect(shadow.querySelector(".jr-custom-tag-row")).toBeNull();
      assertValidButtonAndIconHtml(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("handles custom tag input events, Enter/comma commits, blank guards, IME composition, and modifier shortcuts", () => {
    const onCustomTagInput = vi.fn();
    const onCommitCustomTag = vi.fn();
    const mounted = mountTemplate(
      renderTagPicker(
        makeTagOpts({
          draft: makeDraft({ showMoreTags: true, customTagInput: "" }),
          onCustomTagInput,
          onCommitCustomTag,
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      const input = shadow.querySelector<HTMLInputElement>("#jr-composer-custom-tag")!;
      const addBtn = shadow.querySelector<HTMLButtonElement>('[data-composer-add-tag="true"]')!;
      expect(addBtn.disabled).toBe(true);

      // Plain key does nothing special
      const letterEv = new KeyboardEvent("keydown", { key: "a", cancelable: true });
      input.dispatchEvent(letterEv);
      expect(letterEv.defaultPrevented).toBe(false);

      // Enter on blank input prevents accidental form submit without invoking onCommitCustomTag
      const emptyEnter = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
      input.dispatchEvent(emptyEnter);
      expect(emptyEnter.defaultPrevented).toBe(true);
      expect(onCommitCustomTag).not.toHaveBeenCalled();

      // IME composition Enter and modified Enter/comma chords are never intercepted
      input.value = "ec-check";
      for (const init of [
        { key: "Enter", isComposing: true },
        { key: "Enter", ctrlKey: true },
        { key: "Enter", metaKey: true },
        { key: ",", altKey: true },
      ]) {
        const ev = new KeyboardEvent("keydown", { ...init, cancelable: true });
        input.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(false);
      }
      expect(onCommitCustomTag).not.toHaveBeenCalled();

      // Input event forwards value; Enter commits using live DOM value
      input.dispatchEvent(new Event("input"));
      expect(onCustomTagInput).toHaveBeenCalledWith("ec-check");
      const enterEv = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
      input.dispatchEvent(enterEv);
      expect(enterEv.defaultPrevented).toBe(true);
      expect(onCommitCustomTag).toHaveBeenCalledTimes(1);

      // Comma commits even when DOM input is empty if draft.customTagInput is non-empty
      mounted.rerender(
        renderTagPicker(
          makeTagOpts({
            draft: makeDraft({ showMoreTags: true, customTagInput: "runoff" }),
            onCustomTagInput,
            onCommitCustomTag,
          }),
        ),
      );
      expect(addBtn.disabled).toBe(false);
      input.value = "";
      const commaEv = new KeyboardEvent("keydown", { key: ",", cancelable: true });
      input.dispatchEvent(commaEv);
      expect(commaEv.defaultPrevented).toBe(true);
      expect(onCommitCustomTag).toHaveBeenCalledTimes(2);

      // Clicking enabled Add button commits
      addBtn.click();
      expect(onCommitCustomTag).toHaveBeenCalledTimes(3);
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderTitleContentFields", () => {
  function makeTitleContentOpts(
    overrides: Partial<TitleContentFieldsOptions> = {},
  ): TitleContentFieldsOptions {
    return {
      entryId: null,
      title: "",
      content: "",
      labels: EN,
      onTitleInput: vi.fn(),
      onContentInput: vi.fn(),
      ...overrides,
    };
  }

  it("links unique <label for> and input/textarea ids across composer, edit, and whitespace/percent entryIds", () => {
    const onTitleInput = vi.fn();
    const onContentInput = vi.fn();
    const mounted = mountTemplate(
      renderTitleContentFields(
        makeTitleContentOpts({
          title: "Initial title",
          content: "Initial content",
          onTitleInput,
          onContentInput,
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      const labels = [...shadow.querySelectorAll<HTMLLabelElement>("label.kc-field-label")];
      const titleInput = shadow.querySelector<HTMLInputElement>("input.kc-input")!;
      const textarea = shadow.querySelector<HTMLTextAreaElement>("textarea.jr-content-textarea")!;
      expect(labels[0].getAttribute("for")).toBe("jr-title-input");
      expect(titleInput.id).toBe("jr-title-input");
      expect(titleInput.getAttribute("data-composer-title")).toBe("true");
      expect(titleInput.hasAttribute("data-edit-title")).toBe(false);
      expect(titleInput.getAttribute("maxlength")).toBe("120");
      expect(titleInput.value).toBe("Initial title");

      expect(labels[1].getAttribute("for")).toBe("jr-content-input");
      expect(textarea.id).toBe("jr-content-input");
      expect(textarea.getAttribute("data-composer-content")).toBe("true");
      expect(textarea.hasAttribute("data-edit-content")).toBe(false);
      expect(textarea.getAttribute("maxlength")).toBe("8000");
      expect(textarea.value).toBe("Initial content");

      titleInput.value = "Updated title";
      titleInput.dispatchEvent(new Event("input"));
      expect(onTitleInput).toHaveBeenCalledWith("Updated title");

      textarea.value = "Updated content";
      textarea.dispatchEvent(new Event("input"));
      expect(onContentInput).toHaveBeenCalledWith("Updated content");

      // Blank entryId stays in composer mode
      mounted.rerender(
        renderTitleContentFields(makeTitleContentOpts({ entryId: "   ", title: "", content: "" })),
      );
      expect(titleInput.id).toBe("jr-title-input");
      expect(titleInput.getAttribute("data-composer-title")).toBe("true");
      expect(textarea.id).toBe("jr-content-input");
      expect(textarea.getAttribute("data-composer-content")).toBe("true");

      // Edit mode with space & % keeps single-token DOM ids and exact data-edit-* attributes
      mounted.rerender(
        renderTitleContentFields(
          makeTitleContentOpts({ entryId: "row 2%x", title: "Edit title", content: "Edit" }),
        ),
      );
      expect(titleInput.id).toBe("jr-edit-title-row%202%25x");
      expect(labels[0].getAttribute("for")).toBe("jr-edit-title-row%202%25x");
      expect(titleInput.getAttribute("data-edit-title")).toBe("row 2%x");
      expect(titleInput.hasAttribute("data-composer-title")).toBe(false);

      expect(textarea.id).toBe("jr-edit-content-row%202%25x");
      expect(labels[1].getAttribute("for")).toBe("jr-edit-content-row%202%25x");
      expect(textarea.getAttribute("data-edit-content")).toBe("row 2%x");
      expect(textarea.hasAttribute("data-composer-content")).toBe(false);
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderTrichomeFields", () => {
  function makeTriOpts(overrides: Partial<TrichomeFieldsOptions> = {}): TrichomeFieldsOptions {
    const draft = overrides.draft ?? makeDraft();
    return {
      entryId: null,
      draft,
      triState:
        overrides.triState ??
        parseOptionalTrichomeDraft(draft.trichomeClear, draft.trichomeCloudy, draft.trichomeAmber),
      invalid: false,
      showSumHint: true,
      labels: EN,
      onChange: vi.fn(),
      ...overrides,
    };
  }

  it("associates unique labels, links aria-describedby to sum hint or role=alert error, and emits field changes", () => {
    const onChange = vi.fn<(field: TrichomeFieldKey, value: string) => void>();
    const draft = makeDraft({ trichomeClear: "10", trichomeCloudy: "75", trichomeAmber: "15" });
    const mounted = mountTemplate(
      renderTrichomeFields(makeTriOpts({ draft, labels: DE, onChange })),
    );
    try {
      const { shadow } = mounted;
      const box = shadow.querySelector(".jr-trichome-box")!;
      expect(box.getAttribute("role")).toBe("group");
      expect(box.getAttribute("aria-label")).toBe(DE.trichome_toggle_add);
      expect(box.getAttribute("data-composer-trichomes")).toBe("true");

      const ids = ["jr-tri-clear", "jr-tri-cloudy", "jr-tri-amber"] as const;
      const fields: readonly TrichomeFieldKey[] = [
        "trichomeClear",
        "trichomeCloudy",
        "trichomeAmber",
      ];
      ids.forEach((id, idx) => {
        const input = shadow.querySelector<HTMLInputElement>(`#${id}`)!;
        const label = shadow.querySelector<HTMLLabelElement>(`label[for="${id}"]`)!;
        expect(label).not.toBeNull();
        expect(input.type).toBe("number");
        expect(input.getAttribute("inputmode")).toBe("numeric");
        expect(input.getAttribute("aria-invalid")).toBe("false");
        expect(input.getAttribute("aria-describedby")).toBe("jr-composer-tri-sum");

        input.value = String(idx + 1);
        input.dispatchEvent(new Event("input"));
        expect(onChange).toHaveBeenCalledWith(fields[idx], String(idx + 1));
      });
      expect(shadow.querySelector("#jr-composer-tri-sum")?.textContent).toBe("Summe: 100\u00a0%");

      // Without showSumHint, valid state omits aria-describedby and renders no hint/alert span
      mounted.rerender(renderTrichomeFields(makeTriOpts({ draft, showSumHint: false })));
      expect(shadow.querySelector("#jr-tri-clear")?.hasAttribute("aria-describedby")).toBe(false);
      expect(shadow.querySelector(".jr-field-hint")).toBeNull();
      expect(shadow.querySelector('[role="alert"]')).toBeNull();

      // Edit mode with space in entryId encodes IDREFs safely and exposes data-edit-tri-err on alert
      mounted.rerender(
        renderTrichomeFields(
          makeTriOpts({
            entryId: "tri row",
            draft: makeDraft({ trichomeClear: "10", trichomeCloudy: "70", trichomeAmber: "10" }),
            invalid: true,
          }),
        ),
      );
      const alert = shadow.querySelector<HTMLElement>('[role="alert"]')!;
      expect(alert.id).toBe("jr-edit-tri-err-tri%20row");
      expect(alert.getAttribute("data-edit-tri-err")).toBe("tri row");
      expect(alert.hasAttribute("data-composer-tri-err")).toBe(false);
      for (const key of ["clear", "cloudy", "amber"] as const) {
        const input = shadow.querySelector<HTMLInputElement>(`[data-edit-tri="${key}"]`)!;
        expect(input.id).toBe(`jr-edit-tri-${key}-tri%20row`);
        expect(shadow.querySelector(`label[for="${input.id}"]`)).not.toBeNull();
        expect(input.getAttribute("aria-invalid")).toBe("true");
        expect(input.getAttribute("aria-describedby")).toBe("jr-edit-tri-err-tri%20row");
      }
    } finally {
      mounted.cleanup();
    }
  });

  it("guards against NaN, Infinity, negative sums, inconsistent triState, and malformed raw draft strings", () => {
    const mounted = mountTemplate(renderTrichomeFields(makeTriOpts()));
    try {
      const { shadow } = mounted;

      // Empty draft with valid non-provided triState truncates sum cleanly
      mounted.rerender(
        renderTrichomeFields(
          makeTriOpts({
            draft: makeDraft(),
            triState: { provided: false, valid: true, sum: 0.9, clear: 0, cloudy: 0, amber: 0 },
            invalid: false,
            showSumHint: true,
          }),
        ),
      );
      expect(shadow.querySelector("#jr-composer-tri-sum")?.textContent).toBe("Sum: 0%");

      // Non-finite or negative triState.sum NEVER renders "Sum: NaN%" / "Sum: Infinity%"
      for (const badSum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -10]) {
        mounted.rerender(
          renderTrichomeFields(
            makeTriOpts({
              draft: makeDraft(),
              triState: {
                provided: false,
                valid: true,
                sum: badSum,
                clear: 0,
                cloudy: 0,
                amber: 0,
              },
              invalid: false,
              showSumHint: true,
            }),
          ),
        );
        const alert = shadow.querySelector('[role="alert"]');
        expect(alert, `Expected alert for sum=${String(badSum)}`).not.toBeNull();
        expect(shadow.textContent).not.toContain("NaN");
        expect(shadow.textContent).not.toContain("Infinity");
        expect(shadow.querySelector("#jr-tri-clear")?.getAttribute("aria-invalid")).toBe("true");
      }

      // Provided triState claiming valid=false or sum!=100 forces invalid even if caller passed invalid=false
      for (const badTriState of [
        { provided: true, valid: false, sum: 90, clear: 10, cloudy: 70, amber: 10 },
        { provided: true, valid: true, sum: 99, clear: 10, cloudy: 70, amber: 19 },
      ]) {
        mounted.rerender(
          renderTrichomeFields(
            makeTriOpts({
              draft: makeDraft(),
              triState: badTriState,
              invalid: false,
            }),
          ),
        );
        expect(shadow.querySelector('[data-composer-tri-err="true"]')).not.toBeNull();
      }

      // Malformed raw draft strings force invalid even when caller passes stale invalid=false & valid triState
      const validTriState = {
        provided: true,
        valid: true,
        sum: 100,
        clear: 10,
        cloudy: 75,
        amber: 15,
      };
      for (const badDraft of [
        { trichomeClear: "-0", trichomeCloudy: "80", trichomeAmber: "20" },
        { trichomeClear: "10.5", trichomeCloudy: "70", trichomeAmber: "19.5" },
        { trichomeClear: "1e2", trichomeCloudy: "0", trichomeAmber: "0" },
        { trichomeClear: "NaN", trichomeCloudy: "50", trichomeAmber: "50" },
        { trichomeClear: "101", trichomeCloudy: "0", trichomeAmber: "0" },
        { trichomeClear: "50", trichomeCloudy: "", trichomeAmber: "" },
        { trichomeClear: "10", trichomeCloudy: "70", trichomeAmber: "10" },
      ]) {
        mounted.rerender(
          renderTrichomeFields(
            makeTriOpts({
              draft: makeDraft(badDraft),
              triState: validTriState,
              invalid: false,
            }),
          ),
        );
        expect(
          shadow.querySelector('[data-composer-tri-err="true"]'),
          `Expected validation alert for ${JSON.stringify(badDraft)}`,
        ).not.toBeNull();
        expect(shadow.querySelector("#jr-tri-clear")?.getAttribute("aria-invalid")).toBe("true");
        expect(shadow.querySelector("#jr-tri-clear")?.getAttribute("aria-describedby")).toBe(
          "jr-composer-tri-err",
        );
      }
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderPickedPhotos", () => {
  function makePickedOpts(overrides: Partial<PickedPhotosOptions> = {}): PickedPhotosOptions {
    return {
      entryId: null,
      snapshotPaths: ["snapshots/main_tent/run_002/day014.jpg"],
      snapshots: [makeSnap()],
      mediaUrls: {},
      labels: EN,
      onRemove: vi.fn(),
      ...overrides,
    };
  }

  it("returns nothing for empty/blank paths, deduplicates paths, and formats finite vs NaN run_day labels", () => {
    const onRemove = vi.fn();
    const mounted = mountTemplate(renderPickedPhotos(makePickedOpts({ snapshotPaths: [] })));
    try {
      const { shadow } = mounted;
      expect(shadow.querySelector(".jr-picked-strip")).toBeNull();

      mounted.rerender(renderPickedPhotos(makePickedOpts({ snapshotPaths: ["", "   "] })));
      expect(shadow.querySelector(".jr-picked-strip")).toBeNull();

      const snaps = [
        makeSnap({
          file_path: "snaps/a.jpg",
          image_url: null,
          run_day: 14.8,
          camera_label: "  Top View  ",
        }),
        makeSnap({
          file_path: "snaps/b.jpg",
          image_url: "   ",
          run_day: 7,
          camera_label: "   ",
        }),
        makeSnap({
          file_path: "snaps/c.jpg",
          image_url: null,
          run_day: Number.NaN,
          camera_label: "Side Cam",
        }),
        makeSnap({
          file_path: "snaps/d.jpg",
          image_url: null,
          run_day: Number.POSITIVE_INFINITY,
          camera_label: null,
        }),
        makeSnap({
          file_path: "   ",
          image_url: null,
          run_day: -1,
          camera_label: null,
        }),
      ];
      mounted.rerender(
        renderPickedPhotos(
          makePickedOpts({
            snapshotPaths: [
              "snaps/a.jpg",
              "snaps/a.jpg",
              "snaps/b.jpg",
              "snaps/c.jpg",
              "snaps/d.jpg",
              "unmatched/orphan.jpg",
              "/",
            ],
            snapshots: snaps,
            onRemove,
          }),
        ),
      );

      const strip = shadow.querySelector(".jr-picked-strip")!;
      expect(strip.getAttribute("role")).toBe("group");
      expect(strip.getAttribute("aria-label")).toBe(EN.filter_photos);
      const labels = [...shadow.querySelectorAll(".jr-picked-label")].map((el) => el.textContent);
      expect(labels).toEqual([
        "Day 14 · Top View",
        "Day 7",
        "Side Cam",
        "d.jpg",
        "orphan.jpg",
        "/",
      ]);
      expect(shadow.textContent).not.toContain("NaN");
      expect(shadow.textContent).not.toContain("Infinity");

      // Blank/null image_url omits data-media-path and renders normal image-outline placeholder
      const firstChip = shadow.querySelector<HTMLElement>('[data-picked-path="snaps/a.jpg"]')!;
      expect(firstChip.hasAttribute("data-media-path")).toBe(false);
      expect(firstChip.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:image-outline");

      // Remove button scopes accessible name and invokes onRemove
      const removeBtn = shadow.querySelector<HTMLButtonElement>(
        '[data-remove-picked-photo="snaps/a.jpg"]',
      )!;
      expect(removeBtn.getAttribute("aria-label")).toBe("Remove photo: Day 14 · Top View");
      expect(removeBtn.getAttribute("title")).toBe("Remove photo: Day 14 · Top View");
      removeBtn.click();
      expect(onRemove).toHaveBeenCalledWith("snaps/a.jpg");
      assertValidButtonAndIconHtml(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("blocks Object.prototype keys in mediaUrls and mediaTimelapseExclusions, and guards unsafe media URLs", () => {
    const onToggleTimelapse = vi.fn();
    const mounted = mountTemplate(
      renderPickedPhotos(
        makePickedOpts({
          entryId: "e-1",
          snapshotPaths: [...OBJECT_PROTOTYPE_KEYS],
          snapshots: OBJECT_PROTOTYPE_KEYS.map((key) =>
            makeSnap({
              file_path: key,
              image_url: key,
              source: "upload",
              run_day: 3,
              camera_label: null,
            }),
          ),
          mediaUrls: {},
          mediaTimelapseExclusions: {},
          onToggleTimelapse,
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      // Prototype keys never resolve Object.prototype.* as <img src>, data-media-path, or camera timelapse flags
      expect(shadow.querySelectorAll("img")).toHaveLength(0);
      expect(shadow.querySelectorAll("[data-media-path]")).toHaveLength(0);
      expect(shadow.querySelectorAll("[data-edit-toggle-timelapse]")).toHaveLength(0);

      // Even when snapshot metadata is missing, prototype keys in mediaTimelapseExclusions never trigger isCamera/isExcluded
      mounted.rerender(
        renderPickedPhotos(
          makePickedOpts({
            entryId: "e-1",
            snapshotPaths: [...OBJECT_PROTOTYPE_KEYS],
            snapshots: [],
            mediaUrls: {},
            mediaTimelapseExclusions: {},
            onToggleTimelapse,
          }),
        ),
      );
      expect(shadow.querySelectorAll("[data-edit-toggle-timelapse]")).toHaveLength(0);

      // Safe media URLs render decorative <img alt="" decoding="async">; unsafe URLs fall back to broken icon
      const snap = makeSnap();
      for (const safeUrl of [
        "/api/kraut_control/snapshots/entry-1/day014.jpg?authSig=tok",
        "blob:journal-1",
        "https://ha.example.com/snap.jpg",
        "http://192.168.1.5:8123/local/snap.jpg",
        "data:image/png;base64,iVBORw0KGgo=",
      ]) {
        mounted.rerender(
          renderPickedPhotos(
            makePickedOpts({
              snapshotPaths: [snap.file_path],
              snapshots: [snap],
              mediaUrls: { [snap.image_url!]: safeUrl },
            }),
          ),
        );
        const img = shadow.querySelector<HTMLImageElement>("img.jr-picked-thumb");
        expect(img, `Expected <img> for safe URL ${safeUrl}`).not.toBeNull();
        expect(img?.getAttribute("src")).toBe(safeUrl);
        expect(img?.getAttribute("alt")).toBe("");
        expect(img?.getAttribute("decoding")).toBe("async");
      }

      for (const unsafeUrl of [
        "javascript:alert(1)",
        "data:image/svg+xml;base64,PHN2Zy8+",
        "data:text/html,<script>alert(1)</script>",
        "//evil.example/a.jpg",
        "https://user:pass@evil.example/a.jpg",
        "blob:",
        "/api/snap\nmalicious.jpg",
        "",
        123 as unknown as string,
      ]) {
        mounted.rerender(
          renderPickedPhotos(
            makePickedOpts({
              snapshotPaths: [snap.file_path],
              snapshots: [snap],
              mediaUrls: { [snap.image_url!]: unsafeUrl },
            }),
          ),
        );
        expect(shadow.querySelector("img.jr-picked-thumb")).toBeNull();
        expect(shadow.querySelector("ha-icon")?.getAttribute("icon")).toBe(
          "mdi:image-broken-variant",
        );
      }

      // isMediaFailed switches pending placeholder to broken-image icon
      mounted.rerender(
        renderPickedPhotos(
          makePickedOpts({
            snapshotPaths: [snap.file_path],
            snapshots: [snap],
            mediaUrls: {},
            isMediaFailed: (path) => path === snap.image_url,
          }),
        ),
      );
      expect(shadow.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );
    } finally {
      mounted.cleanup();
    }
  });

  it("keeps timelapse toggle aria-label anchored to pressed state, omits empty title='', and supports unknown camera exclusion keys", () => {
    const onToggleTimelapse = vi.fn();
    const fp = "snaps/camera_only.jpg";
    const mounted = mountTemplate(
      renderPickedPhotos(
        makePickedOpts({
          entryId: "e-edit",
          snapshotPaths: [fp],
          snapshots: [],
          mediaTimelapseExclusions: { [fp]: false },
          onToggleTimelapse,
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      const tlBtn = shadow.querySelector<HTMLButtonElement>(
        `[data-edit-toggle-timelapse="${fp}"]`,
      )!;
      expect(tlBtn.getAttribute("aria-pressed")).toBe("false");
      expect(tlBtn.getAttribute("aria-label")).toBe("Exclude from timelapse: camera_only.jpg");
      expect(tlBtn.getAttribute("title")).toBe("Exclude from timelapse");
      expect(tlBtn.classList.contains("is-excluded")).toBe(false);
      tlBtn.click();
      expect(onToggleTimelapse).toHaveBeenCalledWith(fp);

      // When excluded, aria-pressed="true" while aria-label stays anchored to exclude_timelapse
      mounted.rerender(
        renderPickedPhotos(
          makePickedOpts({
            entryId: "e-edit",
            snapshotPaths: [fp],
            snapshots: [
              makeSnap({ file_path: fp, source: "camera", run_day: 9, camera_label: null }),
            ],
            mediaTimelapseExclusions: { [fp]: true },
            onToggleTimelapse,
          }),
        ),
      );
      expect(tlBtn.getAttribute("aria-pressed")).toBe("true");
      expect(tlBtn.getAttribute("aria-label")).toBe("Exclude from timelapse: Day 9");
      expect(tlBtn.getAttribute("title")).toBe("Include in timelapse");
      expect(tlBtn.classList.contains("is-excluded")).toBe(true);
      expect(tlBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:movie-off-outline");

      // Empty label string omits title attribute rather than emitting title=""
      mounted.rerender(
        renderPickedPhotos(
          makePickedOpts({
            entryId: "e-edit",
            snapshotPaths: [fp],
            snapshots: [
              makeSnap({ file_path: fp, source: "camera", run_day: 9, camera_label: null }),
            ],
            mediaTimelapseExclusions: { [fp]: true },
            labels: { ...EN, include_timelapse: "   " },
            onToggleTimelapse,
          }),
        ),
      );
      expect(tlBtn.hasAttribute("title")).toBe(false);
      assertValidButtonAndIconHtml(shadow);
    } finally {
      mounted.cleanup();
    }
  });
});

describe("renderPhotoPicker", () => {
  function makePickerOpts(overrides: Partial<PhotoPickerOptions> = {}): PhotoPickerOptions {
    return {
      entryId: null,
      open: true,
      snapshots: [makeSnap()],
      selectedPaths: [],
      visibleCount: PHOTO_PICKER_PAGE_SIZE,
      mediaUrls: {},
      labels: EN,
      onTogglePhoto: vi.fn(),
      onLoadMore: vi.fn(),
      ...overrides,
    };
  }

  it("returns nothing when closed or empty and sanitizes NaN/negative/zero/Infinity/fractional visibleCount", () => {
    const snaps = Array.from({ length: 30 }, (_, idx) =>
      makeSnap({
        file_path: `snaps/p${idx + 1}.jpg`,
        image_url: `/api/kraut_control/snapshots/entry-1/p${idx + 1}.jpg`,
        run_day: idx + 1,
        camera_label: null,
      }),
    );

    const mounted = mountTemplate(
      renderPhotoPicker(makePickerOpts({ open: false, snapshots: snaps })),
    );
    try {
      const { shadow } = mounted;
      expect(shadow.querySelector(".jr-photo-picker")).toBeNull();

      mounted.rerender(renderPhotoPicker(makePickerOpts({ open: true, snapshots: [] })));
      expect(shadow.querySelector(".jr-photo-picker")).toBeNull();

      // Negative, zero, NaN, and -Infinity fall back to PHOTO_PICKER_PAGE_SIZE (never slicing from end!)
      for (const badCount of [-1, 0, Number.NaN, Number.NEGATIVE_INFINITY]) {
        mounted.rerender(
          renderPhotoPicker(makePickerOpts({ snapshots: snaps, visibleCount: badCount })),
        );
        const tiles = shadow.querySelectorAll<HTMLButtonElement>("[data-pick-snapshot]");
        expect(tiles.length, `visibleCount=${String(badCount)}`).toBe(PHOTO_PICKER_PAGE_SIZE);
        // Reversed order: newest snapshot (p30) appears first
        expect(tiles[0].getAttribute("data-pick-snapshot")).toBe("snaps/p30.jpg");
        expect(shadow.querySelector('[data-picker-load-more="true"]')).not.toBeNull();
      }

      // Fractional positive visibleCount floors cleanly
      mounted.rerender(renderPhotoPicker(makePickerOpts({ snapshots: snaps, visibleCount: 3.9 })));
      expect(shadow.querySelectorAll("[data-pick-snapshot]")).toHaveLength(3);
      expect(shadow.querySelector(".jr-picker-more")?.textContent).toContain("Showing 3 of 30");

      // +Infinity displays all snapshots and hides Load more
      mounted.rerender(
        renderPhotoPicker(
          makePickerOpts({ snapshots: snaps, visibleCount: Number.POSITIVE_INFINITY }),
        ),
      );
      expect(shadow.querySelectorAll("[data-pick-snapshot]")).toHaveLength(30);
      expect(shadow.querySelector(".jr-picker-more")).toBeNull();
    } finally {
      mounted.cleanup();
    }
  });

  it("enforces MAX_JOURNAL_SNAPSHOT_PATHS, ARIA group linkage, safe URLs, Object.hasOwn, and callbacks", () => {
    const onTogglePhoto = vi.fn();
    const onLoadMore = vi.fn();
    const snaps: JournalSnapshotItem[] = Array.from({ length: 10 }, (_, idx) =>
      makeSnap({
        file_path: `snaps/p${idx + 1}.jpg`,
        image_url:
          idx === 0
            ? "toString"
            : idx === 1
              ? "/api/kraut_control/snapshots/entry-1/p2.jpg"
              : idx === 2
                ? "/api/kraut_control/snapshots/entry-1/p3.jpg"
                : idx === 3
                  ? null
                  : `/api/kraut_control/snapshots/entry-1/p${idx + 1}.jpg`,
        run_day: idx === 3 ? Number.NaN : idx + 1,
        camera_label: idx === 1 ? "Canopy" : null,
      }),
    );
    const maxSelected = [
      "   ",
      "snaps/p10.jpg",
      "snaps/p10.jpg",
      "snaps/p9.jpg",
      "snaps/p8.jpg",
      "snaps/p7.jpg",
      "snaps/p6.jpg",
      "snaps/p5.jpg",
      "snaps/p4.jpg",
      "snaps/p3.jpg",
    ];
    expect(new Set(maxSelected.filter((p) => p.trim())).size).toBe(MAX_JOURNAL_SNAPSHOT_PATHS);

    const mounted = mountTemplate(
      renderPhotoPicker(
        makePickerOpts({
          entryId: "edit 1%z",
          snapshots: snaps,
          selectedPaths: maxSelected,
          visibleCount: 9,
          mediaUrls: {
            "/api/kraut_control/snapshots/entry-1/p2.jpg": "blob:picker-2",
            "/api/kraut_control/snapshots/entry-1/p3.jpg": "javascript:alert(1)",
          },
          isMediaFailed: (path) => path === "/api/kraut_control/snapshots/entry-1/p5.jpg",
          onTogglePhoto,
          onLoadMore,
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      const picker = shadow.querySelector('[data-edit-photo-picker="edit 1%z"]')!;
      const hint = picker.querySelector<HTMLElement>(".jr-photo-picker-hint")!;
      const grid = picker.querySelector<HTMLElement>(".jr-photo-picker-grid")!;
      expect(hint.id).toBe("jr-edit-photo-hint-edit%201%25z");
      expect(hint.getAttribute("aria-live")).toBe("polite");
      expect(hint.textContent?.trim()).toBe(
        `Maximum ${MAX_JOURNAL_SNAPSHOT_PATHS} photos attached`,
      );
      expect(grid.getAttribute("role")).toBe("group");
      expect(grid.getAttribute("aria-label")).toBe(EN.pick_photos_btn);
      expect(grid.getAttribute("aria-describedby")).toBe("jr-edit-photo-hint-edit%201%25z");

      // Selected tile remains enabled with check mark; unselected tile is disabled at cap
      const selTile = shadow.querySelector<HTMLButtonElement>(
        '[data-edit-pick-snapshot="snaps/p10.jpg"]',
      )!;
      expect(selTile.disabled).toBe(false);
      expect(selTile.getAttribute("aria-pressed")).toBe("true");
      expect(selTile.querySelector(".jr-picker-check ha-icon")?.getAttribute("aria-hidden")).toBe(
        "true",
      );
      selTile.click();
      expect(onTogglePhoto).toHaveBeenCalledWith("snaps/p10.jpg");

      // Safe blob URL renders <img alt="" decoding="async">
      const p2Tile = shadow.querySelector<HTMLButtonElement>(
        '[data-edit-pick-snapshot="snaps/p2.jpg"]',
      )!;
      expect(p2Tile.disabled).toBe(true);
      expect(p2Tile.getAttribute("aria-pressed")).toBe("false");
      const p2Img = p2Tile.querySelector<HTMLImageElement>("img")!;
      expect(p2Img.getAttribute("src")).toBe("blob:picker-2");
      expect(p2Img.getAttribute("alt")).toBe("");
      expect(p2Img.getAttribute("decoding")).toBe("async");
      expect(p2Tile.querySelector(".jr-picker-caption")?.textContent).toBe("Day 2 · Canopy");

      // Blocked javascript: URL and isMediaFailed both show mdi:image-broken-variant without <img>
      const p3Tile = shadow.querySelector<HTMLButtonElement>(
        '[data-edit-pick-snapshot="snaps/p3.jpg"]',
      )!;
      expect(p3Tile.querySelector("img")).toBeNull();
      expect(p3Tile.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );

      const p5Tile = shadow.querySelector<HTMLButtonElement>(
        '[data-edit-pick-snapshot="snaps/p5.jpg"]',
      )!;
      expect(p5Tile.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );

      // NaN run_day falls back cleanly to file name, never "Day NaN"
      const p4Tile = shadow.querySelector<HTMLButtonElement>(
        '[data-edit-pick-snapshot="snaps/p4.jpg"]',
      )!;
      expect(p4Tile.querySelector(".jr-picker-caption")?.textContent).toBe("p4.jpg");
      expect(p4Tile.hasAttribute("data-media-path")).toBe(false);

      // Load more reveals p1 (prototype key image_url "toString") and calls onLoadMore
      const loadMoreBtn = shadow.querySelector<HTMLButtonElement>(
        '[data-edit-picker-load-more="edit 1%z"]',
      )!;
      loadMoreBtn.click();
      expect(onLoadMore).toHaveBeenCalledTimes(1);

      mounted.rerender(
        renderPhotoPicker(
          makePickerOpts({
            entryId: "edit 1%z",
            snapshots: snaps,
            selectedPaths: ["snaps/p10.jpg"],
            visibleCount: 10,
            mediaUrls: {},
          }),
        ),
      );
      const p1Tile = shadow.querySelector<HTMLButtonElement>(
        '[data-edit-pick-snapshot="snaps/p1.jpg"]',
      )!;
      expect(p1Tile.querySelector("img")).toBeNull();
      expect(p1Tile.hasAttribute("data-media-path")).toBe(false);
      expect(p1Tile.querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );
      assertValidButtonAndIconHtml(shadow);
    } finally {
      mounted.cleanup();
    }
  });

  it("falls back to filter_photos label when snapshot run_day is invalid and file_path is blank", () => {
    const mounted = mountTemplate(
      renderPhotoPicker(
        makePickerOpts({
          snapshots: [
            makeSnap({
              file_path: "   ",
              image_url: null,
              run_day: Number.NaN,
              camera_label: null,
            }),
          ],
        }),
      ),
    );
    try {
      const { shadow } = mounted;
      expect(shadow.querySelector(".jr-picker-caption")?.textContent).toBe(EN.filter_photos);
      assertValidButtonAndIconHtml(shadow);
    } finally {
      mounted.cleanup();
    }
  });
});
