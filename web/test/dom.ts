// A happy-dom window installed as globals for one test file, and removed after, so other workspaces' tests see plain Bun.
import { afterAll, afterEach, beforeAll } from "bun:test";
import type { StreamFrame } from "@cortex/shared";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { createElement, type ReactNode } from "react";

const KEYS = [
  "window",
  "document",
  "navigator",
  "location",
  "HTMLElement",
  "Element",
  "Node",
  "Event",
  "CustomEvent",
  "MutationObserver",
  "IntersectionObserver",
  "ResizeObserver",
  "NodeFilter",
  "localStorage",
  "sessionStorage",
  "StorageEvent",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "CSS",
] as const;

function installDom(url: string) {
  const win = new Window({ url });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const g = globalThis as Record<string, unknown>;
  for (const k of KEYS) {
    saved.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    const v = (win as unknown as Record<string, unknown>)[k];
    Object.defineProperty(globalThis, k, { value: typeof v === "function" && /^[a-z]/.test(k) ? v.bind(win) : v, configurable: true, writable: true });
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.EventSource = FakeEventSource;
  // As in main.tsx: query and mutation state renders before the next event.
  notifyManager.setScheduler(queueMicrotask);
  return async function uninstall() {
    await win.happyDOM.close();
    for (const [k, d] of saved) d ? Object.defineProperty(globalThis, k, d) : delete g[k];
    delete g.IS_REACT_ACT_ENVIRONMENT;
    delete g.EventSource;
  };
}

/** The browser's side of the live stream, driven by the test. */
export class FakeEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static all: FakeEventSource[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  listeners = new Map<string, () => void>();
  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(f: StreamFrame) {
    this.onmessage?.({ data: JSON.stringify(f) });
  }
  fail(closed: boolean) {
    this.readyState = closed ? 2 : 0;
    this.onerror?.();
  }
}

type Library = typeof import("@testing-library/react/pure");
type Wrapper = (o: { children: ReactNode }) => ReactNode;
type Rtl = Omit<Library, "render"> & {
  /** What main.tsx puts around the app. */
  providers: (client: QueryClient) => Wrapper;
  /** Renders inside the providers; without a client of the test's own, queries stay off. */
  render: (node: ReactNode, client?: QueryClient) => ReturnType<Library["render"]>;
};

/**
 * Call once at the top of a test file. Gives its tests a DOM and Testing Library, and takes both down after.
 * A component is imported in the file's own `beforeAll`, since its libraries look for the DOM as they load.
 */
export function useDom(url = "http://localhost/"): Rtl {
  const rtl = {} as Rtl;
  const realFetch = globalThis.fetch;
  let uninstall: () => Promise<void>;
  beforeAll(async () => {
    uninstall = installDom(url);
    // The pure entry registers no test hooks of its own, which Bun refuses at import time.
    const library = await import("@testing-library/react/pure");
    const { Toast } = await import("@base-ui/react/toast");
    const { MemoryRouter } = await import("react-router");
    const providers =
      (client: QueryClient): Wrapper =>
      ({ children }) =>
        createElement(QueryClientProvider, { client }, createElement(Toast.Provider, null, createElement(MemoryRouter, null, children)));
    Object.assign(rtl, library, {
      providers,
      render: (node: ReactNode, client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } })) => library.render(node, { wrapper: providers(client) }),
    });
  });
  afterEach(() => {
    rtl.cleanup();
    globalThis.fetch = realFetch;
    FakeEventSource.all = [];
  });
  afterAll(() => uninstall());
  return rtl;
}
