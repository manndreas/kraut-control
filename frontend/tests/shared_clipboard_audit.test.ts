import { afterEach, describe, expect, it, vi } from "vitest";
import { writeTextToClipboard } from "../src/shared/clipboard.ts";

type MutableDocument = Record<string, unknown>;

describe("writeTextToClipboard", () => {
  const origClipboardDesc = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const origExecCommand = (document as unknown as MutableDocument).execCommand;
  const origBodyDesc = Object.getOwnPropertyDescriptor(document, "body");
  const origActiveElDesc = Object.getOwnPropertyDescriptor(document, "activeElement");

  afterEach(() => {
    vi.unstubAllGlobals();
    if (origClipboardDesc) {
      Object.defineProperty(navigator, "clipboard", origClipboardDesc);
    } else {
      Reflect.deleteProperty(navigator, "clipboard");
    }
    if (origExecCommand !== undefined) {
      (document as unknown as MutableDocument).execCommand = origExecCommand;
    } else {
      Reflect.deleteProperty(document, "execCommand");
    }
    if (origBodyDesc) {
      Object.defineProperty(document, "body", origBodyDesc);
    } else {
      Reflect.deleteProperty(document, "body");
    }
    if (origActiveElDesc) {
      Object.defineProperty(document, "activeElement", origActiveElDesc);
    } else {
      Reflect.deleteProperty(document, "activeElement");
    }
  });

  function setClipboard(descriptor: PropertyDescriptor): void {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      ...descriptor,
    });
  }

  function setExecCommand(value: unknown): void {
    (document as unknown as MutableDocument).execCommand = value;
  }

  it("writes via navigator.clipboard.writeText with receiver preserved and skips execCommand", async () => {
    const written: string[] = [];
    const execSpy = vi.fn(() => true);
    setExecCommand(execSpy);

    const clipboardObj = {
      marker: "native-clipboard",
      async writeText(this: { marker: string }, text: string): Promise<void> {
        expect(this.marker).toBe("native-clipboard");
        written.push(text);
      },
    };
    setClipboard({ value: clipboardObj });

    expect(await writeTextToClipboard("hello world")).toBe(true);
    expect(written).toEqual(["hello world"]);
    expect(execSpy).not.toHaveBeenCalled();
  });

  it("falls back to execCommand on rejected Promise, synchronous throw, throwing getter, missing navigator, or incomplete clipboard", async () => {
    const execCalls: string[] = [];
    setExecCommand((cmd: string) => {
      execCalls.push(cmd);
      return true;
    });

    // Rejected Promise from clipboard.writeText
    setClipboard({
      value: {
        writeText: () => Promise.reject(new Error("NotAllowedError")),
      },
    });
    expect(await writeTextToClipboard("rejected-promise")).toBe(true);

    // Synchronous throw from clipboard.writeText
    setClipboard({
      value: {
        writeText: () => {
          throw new Error("sync failure");
        },
      },
    });
    expect(await writeTextToClipboard("sync-throw")).toBe(true);

    // Synchronous SecurityError from reading navigator.clipboard getter
    setClipboard({
      get() {
        throw new Error("SecurityError");
      },
    });
    expect(await writeTextToClipboard("getter-throw")).toBe(true);

    // Incomplete clipboard object without writeText function
    setClipboard({ value: {} });
    expect(await writeTextToClipboard("missing-method")).toBe(true);

    // Undefined global navigator (SSR / non-browser runtime)
    vi.stubGlobal("navigator", undefined);
    expect(await writeTextToClipboard("no-navigator")).toBe(true);

    expect(execCalls).toEqual(["copy", "copy", "copy", "copy", "copy"]);
  });

  it("configures scroll-safe readonly textarea, selects full range for iOS Safari, and removes it on success/false/throw", async () => {
    setClipboard({ value: undefined });

    let capturedFocusOpts: FocusOptions | undefined;
    let capturedSelectionRange: [number, number] | null = null;
    let selectCalled = false;
    let observedSnapshot: {
      value: string;
      readOnly: boolean;
      hasReadOnlyAttr: boolean;
      ariaHidden: string | null;
      tabIndex: number;
      position: string;
      top: string;
      left: string;
      width: string;
      height: string;
      padding: string;
      border: string;
      opacity: string;
      pointerEvents: string;
      fontSize: string;
    } | null = null;

    const origCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === "textarea") {
        const ta = el as HTMLTextAreaElement;
        const origFocus = ta.focus.bind(ta);
        const origSelect = ta.select.bind(ta);
        const origSetRange = ta.setSelectionRange.bind(ta);
        ta.focus = (options?: FocusOptions) => {
          capturedFocusOpts = options;
          origFocus(options);
        };
        ta.select = () => {
          selectCalled = true;
          origSelect();
        };
        ta.setSelectionRange = (start: number | null, end: number | null) => {
          capturedSelectionRange = [start ?? -1, end ?? -1];
          origSetRange(start, end);
        };
      }
      return el;
    });

    try {
      setExecCommand((cmd: string) => {
        expect(cmd).toBe("copy");
        const ta = document.querySelector("textarea");
        expect(ta).not.toBeNull();
        if (ta) {
          observedSnapshot = {
            value: ta.value,
            readOnly: ta.readOnly,
            hasReadOnlyAttr: ta.hasAttribute("readonly"),
            ariaHidden: ta.getAttribute("aria-hidden"),
            tabIndex: ta.tabIndex,
            position: ta.style.position,
            top: ta.style.top,
            left: ta.style.left,
            width: ta.style.width,
            height: ta.style.height,
            padding: ta.style.padding,
            border: ta.style.border,
            opacity: ta.style.opacity,
            pointerEvents: ta.style.pointerEvents,
            fontSize: ta.style.fontSize,
          };
        }
        return true;
      });

      expect(await writeTextToClipboard("line1\r\nline2")).toBe(true);
      expect(selectCalled).toBe(true);
      expect(capturedFocusOpts).toEqual({ preventScroll: true });
      expect(observedSnapshot).toMatchObject({
        readOnly: true,
        hasReadOnlyAttr: true,
        ariaHidden: "true",
        tabIndex: -1,
        position: "fixed",
        top: "0px",
        left: "0px",
        width: "1px",
        height: "1px",
        opacity: "0",
        pointerEvents: "none",
        fontSize: "16px",
      });
      expect(capturedSelectionRange).toEqual([0, observedSnapshot!.value.length]);
      expect(document.querySelectorAll("textarea")).toHaveLength(0);

      // Empty text also runs cleanly and cleans up
      capturedSelectionRange = null;
      expect(await writeTextToClipboard("")).toBe(true);
      expect(capturedSelectionRange).toEqual([0, 0]);
      expect(document.querySelectorAll("textarea")).toHaveLength(0);

      // execCommand returning false removes textarea
      setExecCommand(() => false);
      expect(await writeTextToClipboard("denied")).toBe(false);
      expect(document.querySelectorAll("textarea")).toHaveLength(0);

      // execCommand throwing removes textarea
      setExecCommand(() => {
        throw new Error("exec blocked");
      });
      expect(await writeTextToClipboard("boom")).toBe(false);
      expect(document.querySelectorAll("textarea")).toHaveLength(0);

      // appendChild throwing is caught safely without leaving orphan nodes
      const appendSpy = vi.spyOn(document.body, "appendChild").mockImplementation(() => {
        throw new Error("DOM locked");
      });
      try {
        setExecCommand(() => true);
        expect(await writeTextToClipboard("append-fail")).toBe(false);
      } finally {
        appendSpy.mockRestore();
      }
    } finally {
      createSpy.mockRestore();
    }
  });

  it("returns false safely when document, execCommand, or document.body is unavailable", async () => {
    setClipboard({ value: undefined });

    setExecCommand(undefined);
    expect(await writeTextToClipboard("no-exec")).toBe(false);

    setExecCommand(() => true);
    Object.defineProperty(document, "body", { configurable: true, value: null });
    expect(await writeTextToClipboard("no-body")).toBe(false);

    vi.stubGlobal("document", undefined);
    expect(await writeTextToClipboard("no-document")).toBe(false);
  });

  it("restores focus to light DOM and nested Shadow DOM triggers without scrolling", async () => {
    setClipboard({ value: undefined });
    setExecCommand(() => true);

    // 1. Light DOM button keeps focus after fallback copy and after throwing execCommand
    const lightBtn = document.createElement("button");
    lightBtn.textContent = "Copy";
    document.body.appendChild(lightBtn);
    const lightFocusOpts: Array<FocusOptions | undefined> = [];
    const origLightFocus = lightBtn.focus.bind(lightBtn);
    lightBtn.focus = (opts?: FocusOptions) => {
      lightFocusOpts.push(opts);
      origLightFocus(opts);
    };
    lightBtn.focus();
    lightFocusOpts.length = 0;

    expect(await writeTextToClipboard("light-dom")).toBe(true);
    expect(document.activeElement).toBe(lightBtn);
    expect(lightFocusOpts).toEqual([{ preventScroll: true }]);

    setExecCommand(() => {
      throw new Error("copy blocked");
    });
    lightFocusOpts.length = 0;
    expect(await writeTextToClipboard("light-dom-throw")).toBe(false);
    expect(document.activeElement).toBe(lightBtn);
    expect(lightFocusOpts).toEqual([{ preventScroll: true }]);

    // 2. Nested Shadow DOM button (mirrors HA -> Lit card -> Copy button)
    setExecCommand(() => true);
    const outerHost = document.createElement("div");
    const outerRoot = outerHost.attachShadow({ mode: "open" });
    const innerHost = document.createElement("div");
    const innerRoot = innerHost.attachShadow({ mode: "open" });
    const shadowBtn = document.createElement("button");
    shadowBtn.textContent = "Shadow Copy";
    innerRoot.appendChild(shadowBtn);
    outerRoot.appendChild(innerHost);
    document.body.appendChild(outerHost);

    const shadowFocusCalls: Array<FocusOptions | undefined> = [];
    const origShadowFocus = shadowBtn.focus.bind(shadowBtn);
    shadowBtn.focus = (opts?: FocusOptions) => {
      shadowFocusCalls.push(opts);
      origShadowFocus(opts);
    };
    shadowBtn.focus();
    shadowFocusCalls.length = 0;

    expect(await writeTextToClipboard("nested-shadow")).toBe(true);
    expect(innerRoot.activeElement).toBe(shadowBtn);
    expect(shadowFocusCalls).toEqual([{ preventScroll: true }]);

    // 3. Shadow host itself focused while its shadowRoot.activeElement is null
    const focusableHost = document.createElement("div");
    focusableHost.tabIndex = 0;
    focusableHost.attachShadow({ mode: "open" });
    document.body.appendChild(focusableHost);
    const hostFocusCalls: Array<FocusOptions | undefined> = [];
    const origHostFocus = focusableHost.focus.bind(focusableHost);
    focusableHost.focus = (opts?: FocusOptions) => {
      hostFocusCalls.push(opts);
      origHostFocus(opts);
    };
    focusableHost.focus();
    hostFocusCalls.length = 0;

    expect(await writeTextToClipboard("shadow-host")).toBe(true);
    expect(document.activeElement).toBe(focusableHost);
    expect(hostFocusCalls).toEqual([{ preventScroll: true }]);
  });

  it("handles body, documentElement, null, non-focusable, detached, and throwing focus restoration targets safely", async () => {
    setClipboard({ value: undefined });
    setExecCommand(() => true);

    // 1. document.body activeElement is not re-focused
    const bodyFocusSpy = vi.spyOn(document.body, "focus");
    Object.defineProperty(document, "activeElement", {
      configurable: true,
      get: () => document.body,
    });
    expect(await writeTextToClipboard("body-active")).toBe(true);
    expect(bodyFocusSpy).not.toHaveBeenCalled();

    // 2. document.documentElement activeElement is not re-focused
    const docElFocusSpy = vi.spyOn(document.documentElement, "focus");
    Object.defineProperty(document, "activeElement", {
      configurable: true,
      get: () => document.documentElement,
    });
    expect(await writeTextToClipboard("html-active")).toBe(true);
    expect(docElFocusSpy).not.toHaveBeenCalled();

    // 3. null activeElement
    Object.defineProperty(document, "activeElement", {
      configurable: true,
      get: () => null,
    });
    expect(await writeTextToClipboard("null-active")).toBe(true);

    // 4. Active element without callable focus method
    const nonFocusable = document.createElement("div");
    Object.defineProperty(nonFocusable, "focus", { configurable: true, value: undefined });
    Object.defineProperty(document, "activeElement", {
      configurable: true,
      get: () => nonFocusable,
    });
    expect(await writeTextToClipboard("non-focusable")).toBe(true);

    // 5. Trigger detached during execCommand is not re-focused
    const detachedBtn = document.createElement("button");
    document.body.appendChild(detachedBtn);
    const detachedFocusSpy = vi.spyOn(detachedBtn, "focus");
    Object.defineProperty(document, "activeElement", {
      configurable: true,
      get: () => detachedBtn,
    });
    setExecCommand(() => {
      detachedBtn.remove();
      return true;
    });
    expect(await writeTextToClipboard("detached-during-copy")).toBe(true);
    expect(detachedFocusSpy).not.toHaveBeenCalled();

    // 6. Throwing focus() during restoration does not reject or alter return value
    const throwingBtn = document.createElement("button");
    document.body.appendChild(throwingBtn);
    throwingBtn.focus = () => {
      throw new Error("cannot focus");
    };
    Object.defineProperty(document, "activeElement", {
      configurable: true,
      get: () => throwingBtn,
    });
    setExecCommand(() => true);
    expect(await writeTextToClipboard("throwing-restore")).toBe(true);
  });
});
