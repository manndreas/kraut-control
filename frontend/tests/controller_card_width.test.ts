import type { ReactiveController } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CardWidthController, type CardWidthHost } from "../src/controllers/card_width.ts";

interface MockResizeObserverInstance {
  readonly callback: ResizeObserverCallback;
  observed: Element[];
  unobserved: Element[];
  disconnected: boolean;
}

class FakeWidthHost implements CardWidthHost {
  public controllers: ReactiveController[] = [];
  public clientWidth = 432;
  public renderRoot: ParentNode | null;
  private readonly _rootEl: HTMLDivElement;

  constructor(withCard = true) {
    this._rootEl = document.createElement("div");
    if (withCard) {
      this._rootEl.appendChild(document.createElement("ha-card"));
    }
    this.renderRoot = this._rootEl;
  }

  get card(): Element | null {
    return this._rootEl.querySelector("ha-card");
  }

  replaceCard(newCard: Element | null): void {
    this._rootEl.innerHTML = "";
    if (newCard) {
      this._rootEl.appendChild(newCard);
    }
  }

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    this.controllers = this.controllers.filter((c) => c !== controller);
  }

  requestUpdate(): void {}

  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CardWidthController", () => {
  it("measures initial width from host clientWidth, tracks ResizeObserver contentBoxSize/contentRect, and handles card swaps", () => {
    const instances: MockResizeObserverInstance[] = [];
    class FakeResizeObserver {
      public readonly callback: ResizeObserverCallback;
      public observed: Element[] = [];
      public unobserved: Element[] = [];
      public disconnected = false;

      constructor(cb: ResizeObserverCallback) {
        this.callback = cb;
        instances.push(this);
      }

      observe(target: Element): void {
        this.observed.push(target);
      }

      unobserve(target: Element): void {
        this.unobserved.push(target);
      }

      disconnect(): void {
        this.disconnected = true;
      }
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);

    const widths: number[] = [];
    const host = new FakeWidthHost(true);
    const ctrl = new CardWidthController(host, (w) => widths.push(w));

    expect(ctrl.width).toBe(0);
    // Calling hostUpdated while disconnected is a no-op
    ctrl.hostUpdated();
    expect(instances).toHaveLength(0);

    ctrl.hostConnected();
    expect(ctrl.width).toBe(400);
    expect(widths).toEqual([400]);
    expect(instances).toHaveLength(1);
    const card1 = host.card!;
    expect(instances[0].observed).toEqual([card1]);

    // Redundant hostUpdated with the same ha-card does not re-observe
    ctrl.hostUpdated();
    expect(instances[0].observed).toEqual([card1]);

    // Entry for an unrelated target is skipped; valid contentBoxSize updates width
    const foreignEl = document.createElement("div");
    instances[0].callback(
      [
        {
          target: card1,
          contentBoxSize: [{ inlineSize: 320, blockSize: 100 }],
          contentRect: { width: 310 } as DOMRectReadOnly,
        } as unknown as ResizeObserverEntry,
        {
          target: foreignEl,
          contentBoxSize: [{ inlineSize: 999, blockSize: 100 }],
        } as unknown as ResizeObserverEntry,
      ],
      instances[0] as unknown as ResizeObserver,
    );
    expect(ctrl.width).toBe(320);
    expect(widths).toEqual([400, 320]);

    // Same width does not fire duplicate callback; non-finite/zero widths are ignored
    instances[0].callback(
      [
        {
          target: card1,
          contentBoxSize: [{ inlineSize: 320, blockSize: 100 }],
        } as unknown as ResizeObserverEntry,
      ],
      instances[0] as unknown as ResizeObserver,
    );
    instances[0].callback(
      [
        {
          target: card1,
          contentBoxSize: [{ inlineSize: 0, blockSize: 100 }],
        } as unknown as ResizeObserverEntry,
      ],
      instances[0] as unknown as ResizeObserver,
    );
    expect(widths).toEqual([400, 320]);

    // Falls back to contentRect.width when contentBoxSize is empty
    instances[0].callback(
      [
        {
          target: card1,
          contentBoxSize: [],
          contentRect: { width: 512 } as DOMRectReadOnly,
        } as unknown as ResizeObserverEntry,
      ],
      instances[0] as unknown as ResizeObserver,
    );
    expect(ctrl.width).toBe(512);

    // Replacing ha-card unobserves old card and observes new card
    const card2 = document.createElement("ha-card");
    host.replaceCard(card2);
    ctrl.hostUpdated();
    expect(instances[0].unobserved).toEqual([card1]);
    expect(instances[0].observed).toEqual([card1, card2]);

    // Removing ha-card unobserves without crashing
    host.replaceCard(null);
    ctrl.hostUpdated();
    expect(instances[0].unobserved).toEqual([card1, card2]);

    // Disconnect tears down observer and ignores late callbacks from stale observer
    const staleObserver = instances[0];
    ctrl.hostDisconnected();
    expect(staleObserver.disconnected).toBe(true);
    staleObserver.callback(
      [
        {
          target: card2,
          contentBoxSize: [{ inlineSize: 700, blockSize: 100 }],
        } as unknown as ResizeObserverEntry,
      ],
      staleObserver as unknown as ResizeObserver,
    );
    expect(ctrl.width).toBe(512);
  });

  it("degrades gracefully when ResizeObserver is unavailable or clientWidth is too small", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const widths: number[] = [];
    const host = new FakeWidthHost(false);
    host.clientWidth = 20;
    host.renderRoot = null;
    const ctrl = new CardWidthController(host, (w) => widths.push(w));

    ctrl.hostConnected();
    expect(ctrl.width).toBe(0);
    expect(widths).toEqual([]);

    host.clientWidth = 380;
    ctrl.hostConnected();
    expect(ctrl.width).toBe(348);
    expect(widths).toEqual([348]);
    ctrl.hostDisconnected();
  });
});
