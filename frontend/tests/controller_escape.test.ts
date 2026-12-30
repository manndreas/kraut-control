import type { ReactiveController } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  EscapeController,
  type EscapeHost,
  EscapeKeyController,
} from "../src/controllers/escape.ts";

function createFakeEscapeHost(initialConnected?: boolean): {
  host: EscapeHost;
  setOwnerDoc: (doc: Document | null | undefined) => void;
} {
  let ownerDoc: Document | null | undefined = document;
  const host: EscapeHost = {
    ...(initialConnected === undefined ? {} : { isConnected: initialConnected }),
    addController: (_c: ReactiveController) => {},
    removeController: (_c: ReactiveController) => {},
    requestUpdate: () => {},
    updateComplete: Promise.resolve(true),
  };
  Object.defineProperty(host, "ownerDocument", {
    configurable: true,
    get: () => ownerDoc,
  });
  return {
    host,
    setOwnerDoc: (doc) => {
      ownerDoc = doc;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EscapeKeyController", () => {
  it("exports EscapeController alias, filters keydown events, and handles sync/stop cleanly", () => {
    expect(EscapeController).toBe(EscapeKeyController);

    const { host } = createFakeEscapeHost();
    const ctrl = new EscapeKeyController(host);
    expect(ctrl.active).toBe(false);

    const received: KeyboardEvent[] = [];
    ctrl.sync(true, (ev) => received.push(ev));
    expect(ctrl.active).toBe(true);

    // Non-Escape, modified, composing, repeat, and defaultPrevented events are ignored
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", altKey: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", ctrlKey: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", metaKey: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", shiftKey: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", repeat: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true }));
    const prevented = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    prevented.preventDefault();
    document.dispatchEvent(prevented);
    expect(received).toHaveLength(0);

    // Clean Escape triggers handler
    const cleanEsc = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    document.dispatchEvent(cleanEsc);
    expect(received).toEqual([cleanEsc]);

    // Updating handler keeps existing document listener without duplicating
    const addSpy = vi.spyOn(document, "addEventListener");
    const secondCalls: number[] = [];
    ctrl.sync(true, () => secondCalls.push(1));
    expect(addSpy).not.toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(secondCalls).toEqual([1]);

    // Disabling via sync(false) or stop() detaches listener
    ctrl.sync(false);
    expect(ctrl.active).toBe(false);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(secondCalls).toEqual([1]);
    addSpy.mockRestore();
  });

  it("defers listener attachment while disconnected, reattaches on connect, and switches ownerDocument", () => {
    const { host, setOwnerDoc } = createFakeEscapeHost(false);
    const ctrl = new EscapeKeyController(host);
    const calls: string[] = [];

    // Syncing while disconnected remembers handler without attaching yet
    ctrl.sync(true, () => calls.push("esc"));
    expect(ctrl.active).toBe(false);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(calls).toEqual([]);

    // Connecting automatically attaches remembered handler
    ctrl.hostConnected();
    expect(ctrl.active).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(calls).toEqual(["esc"]);

    // Switching ownerDocument moves listener cleanly
    const altDoc = document.implementation.createHTMLDocument("alt");
    setOwnerDoc(altDoc);
    ctrl.hostConnected();
    expect(ctrl.active).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(calls).toEqual(["esc"]);
    altDoc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(calls).toEqual(["esc", "esc"]);

    // Disconnecting detaches cleanly
    ctrl.hostDisconnected();
    expect(ctrl.active).toBe(false);
    altDoc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(calls).toEqual(["esc", "esc"]);

    // Missing document degrades without throwing
    setOwnerDoc(undefined);
    vi.stubGlobal("document", undefined);
    ctrl.hostConnected();
    expect(ctrl.active).toBe(false);
    ctrl.stop();
  });
});
