// A happy-dom window installed as globals for one test file, and removed after, so other workspaces' tests see plain Bun.
import { notifyManager } from "@tanstack/react-query";
import { Window } from "happy-dom";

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
] as const;

export function installDom(url = "http://localhost/") {
  const win = new Window({ url });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const g = globalThis as Record<string, unknown>;
  for (const k of KEYS) {
    saved.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    const v = (win as unknown as Record<string, unknown>)[k];
    Object.defineProperty(globalThis, k, { value: typeof v === "function" && /^[a-z]/.test(k) ? v.bind(win) : v, configurable: true, writable: true });
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;
  // As in main.tsx: query and mutation state renders before the next event.
  notifyManager.setScheduler(queueMicrotask);
  return {
    win,
    async uninstall() {
      await win.happyDOM.close();
      for (const [k, d] of saved) d ? Object.defineProperty(globalThis, k, d) : delete g[k];
      delete g.IS_REACT_ACT_ENVIRONMENT;
    },
  };
}
