// Every value components share that the server does not hold: all keys in one list, components on one key kept in step.
// Stored ones are JSON checked by a guard, in step across tabs when device-wide, with memory standing in when storage throws (private mode, a full quota).
import { useCallback, useSyncExternalStore } from "react";
import type { Upload } from "./uploads.ts";

/** "page": in memory until a reload, any value. "session": this tab, kept across reloads and going back. "local": this device, every tab. */
export type Scope = "page" | "session" | "local";

/** `guard` returns the value when stored data is one, else undefined, which reads as `fallback`. */
export type StoredKey<T> = { name: string; scope: Scope; fallback: T; guard: (v: unknown) => T | undefined };

const key = <T>(name: string, scope: Scope, fallback: T, guard: (v: unknown) => T | undefined): StoredKey<T> => ({ name: `cortex:${name}`, scope, fallback, guard });

const pageKey = <T>(name: string, fallback: T): StoredKey<T> => key(name, "page", fallback, () => undefined);

const bool = (v: unknown) => (typeof v === "boolean" ? v : undefined);
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const strings = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : undefined);
const oneOf =
  <T extends string>(...values: T[]) =>
  (v: unknown) =>
    values.includes(v as T) ? (v as T) : undefined;

// One array each: a fallback made anew on every read would look like a change.
const NO_FILES: File[] = [];
const NO_UPLOADS: Upload[] = [];

/** Every key. */
export const STORED = {
  /** Hide steps: tool calls and reasoning out of the task log, on this device. */
  hideSteps: key("hide-steps", "local", false, bool),
  /** Projects folded in the sidebar. */
  foldedProjects: key("folded-projects", "session", [] as string[], strings),
  /** How the Tasks page groups its tasks. */
  tasksBy: key("tasks-by", "local", "state" as "state" | "project", oneOf("state", "project")),
  /** The message being written in a task, or in a new task ("new"). */
  draft: (taskId: string) => key(`draft:${taskId}`, "session", "", str),
  /** A sent message being edited, which starts as it was. */
  edit: (id: string, sent: string) => pageKey(`edit:${id}`, sent),
  /** Files attached to an unsent message, by its draft's name. */
  unsentFiles: (draft: string) => pageKey(`files:${draft}`, NO_FILES),
  /** Uploads under way in Files, or waiting for an answer. */
  uploads: pageKey("uploads", NO_UPLOADS),
  /** The gateway serves a newer build than this page runs. */
  newBuild: pageKey("new-build", false),
  /** A skill's unsaved text, or a new skill's (no name); null when there is none. */
  skillDraft: (name = "") => key<string | null>(`skill:${name}`, "session", null, str),
  /** This tab's id for a task's live browser, so a reload keeps its control. */
  viewer: (taskId: string) => key(`viewer:${taskId}`, "session", "", str),
  /** When a sign-in proxy's redirect last reloaded the page. */
  proxyReload: key("proxy-reload", "session", 0, num),
  /** When a missing chunk last reloaded the page. */
  chunkReload: key("chunk-reload", "session", 0, num),
  /** Folders open in Files, and the one uploads go to. */
  filesOpen: key("files:open", "session", [] as string[], strings),
  filesFolder: key("files:folder", "session", "", str),
  /** Home's "Notifications are off" line, hidden on this device. */
  pushOffHidden: key("push-off-hidden", "local", false, bool),
  /** Where the search palette looks. */
  searchScope: key("search-scope", "session", "all" as "all" | "project", oneOf("all", "project")),
} as const;

const page = new Map<string, unknown>();
const memory = new Map<string, string | null>();
const cache = new Map<string, { raw: string | null; value: unknown }>();
const listeners = new Map<string, Set<() => void>>();
const id = (k: StoredKey<unknown>) => `${k.scope}:${k.name}`;

function area(scope: Scope): Storage | null {
  try {
    return scope === "local" ? globalThis.localStorage : globalThis.sessionStorage;
  } catch {
    return null;
  }
}

function readRaw(k: StoredKey<unknown>): string | null {
  if (memory.has(id(k))) return memory.get(id(k)) ?? null;
  try {
    return area(k.scope)?.getItem(k.name) ?? null;
  } catch {
    return null;
  }
}

function parse<T>(k: StoredKey<T>, raw: string | null): T {
  if (raw === null) return k.fallback;
  try {
    return k.guard(JSON.parse(raw)) ?? k.fallback;
  } catch {
    return k.fallback;
  }
}

/** The stored value, the same object until its stored text changes, so React sees no change where there is none. */
export function readStored<T>(k: StoredKey<T>): T {
  if (k.scope === "page") return page.has(id(k)) ? (page.get(id(k)) as T) : k.fallback;
  const raw = readRaw(k);
  const hit = cache.get(id(k));
  if (hit && hit.raw === raw) return hit.value as T;
  const value = parse(k, raw);
  cache.set(id(k), { raw, value });
  return value;
}

const notify = (key: string) => {
  for (const l of listeners.get(key) ?? []) l();
};

/** Stores a value; the fallback removes the key. When storage refuses, memory keeps it for this page. */
export function writeStored<T>(k: StoredKey<T>, value: T): void {
  if (k.scope === "page") {
    if (value === k.fallback) page.delete(id(k));
    else page.set(id(k), value);
    notify(id(k));
    return;
  }
  const raw = JSON.stringify(value) === JSON.stringify(k.fallback) ? null : JSON.stringify(value);
  try {
    const s = area(k.scope);
    if (!s) throw new Error("no storage");
    if (raw === null) s.removeItem(k.name);
    else s.setItem(k.name, raw);
    memory.delete(id(k));
  } catch {
    memory.set(id(k), raw);
  }
  notify(id(k));
}

function subscribe(key: string, fn: () => void): () => void {
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(fn);
  // Another tab changed a device-wide key; bound to the window current at subscribe time.
  const win = key.startsWith("local:") && typeof window !== "undefined" ? window : null;
  const onTab = (e: StorageEvent) => {
    if (e.key && `local:${e.key}` === key && e.storageArea === area("local")) fn();
  };
  win?.addEventListener("storage", onTab);
  return () => {
    set.delete(fn);
    win?.removeEventListener("storage", onTab);
  };
}

/** A stored value as state; every component on the same key, and every tab for a local one, sees each change. */
export function useStored<T>(k: StoredKey<T>): [T, (next: T | ((prev: T) => T)) => void] {
  const key = id(k);
  const value = useSyncExternalStore(
    useCallback((fn: () => void) => subscribe(key, fn), [key]),
    () => readStored(k),
    () => k.fallback,
  );
  const set = useCallback((next: T | ((prev: T) => T)) => writeStored(k, typeof next === "function" ? (next as (prev: T) => T)(readStored(k)) : next), [k]);
  return [value, set];
}
