// Noticing a deploy: the running bundle's build id against the one the gateway serves now in /build.json.
import { STORED, readStored, writeStored } from "./stored.ts";

declare const __BUILD_ID__: string | undefined;

/** Null under `vite dev` and in tests, where nothing is built. */
export const BUILD_ID: string | null = typeof __BUILD_ID__ === "string" ? __BUILD_ID__ : null;

/** True only when both ids are known and differ; an unreadable answer says nothing. */
export function isNewBuild(running: string | null, served: unknown): boolean {
  const id = typeof served === "object" && served !== null && "id" in served ? (served as { id: unknown }).id : null;
  return !!running && typeof id === "string" && id !== "" && id !== running;
}

const listeners = new Set<() => void>();
let found = false;

/** Fetches /build.json and tells listeners once when a new build is out. */
export async function checkBuild(): Promise<void> {
  if (!BUILD_ID || found) return;
  const served = await fetch("/build.json", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (!isNewBuild(BUILD_ID, served) || found) return;
  found = true;
  for (const l of listeners) l();
}

export function onNewBuild(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** Reloads closer together than this are a loop. */
const RELOAD_GAP_MS = 10_000;

/** A chunk of the old build is gone after a deploy: reload once, never in a loop. */
export function reloadForMissingChunk(e: Event, now = Date.now()): boolean {
  if (now - readStored(STORED.chunkReload) < RELOAD_GAP_MS) return false;
  writeStored(STORED.chunkReload, now);
  e.preventDefault();
  location.reload();
  return true;
}
