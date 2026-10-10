// Makes the box match the apps table: approved apps run, anything else does not. A crashed app is started again with a growing delay.
import type { Box } from "../box/port.ts";
import { boxHost } from "../box/url.ts";
import { createRepeating } from "../scheduler/interval.ts";
import { getBox } from "../runtime/index.ts";
import { appLogPath, listApps } from "./store.ts";
import { writeServeConfig } from "./serveConfig.ts";

// An app that ends within this long of starting counts as crashing.
const QUICK_EXIT_MS = 30_000;
const FIRST_DELAY_MS = 5_000;
const MAX_DELAY_MS = 5 * 60_000;
const TICK_MS = 10_000;

interface Backoff {
  failures: number;
  notBefore: number;
}

const backoff = new Map<string, Backoff>();
const delayFor = (failures: number) => (failures === 0 ? 0 : Math.min(FIRST_DELAY_MS * 2 ** (failures - 1), MAX_DELAY_MS));

async function reconcileOnce(box: Box, now: number): Promise<void> {
  const live = new Map((await box.services.list()).map((s) => [s.slug, s]));
  const apps = listApps();
  for (const app of apps) {
    const service = live.get(app.id);
    if (app.status !== "running") {
      if (service?.running) await box.services.stop(app.id);
      backoff.delete(app.id);
      continue;
    }
    if (service?.running) {
      if (now - service.startedAt > QUICK_EXIT_MS) backoff.delete(app.id);
      continue;
    }
    const state = backoff.get(app.id) ?? { failures: 0, notBefore: 0 };
    if (now < state.notBefore) continue;
    if (service) state.failures = now - service.startedAt < QUICK_EXIT_MS ? state.failures + 1 : 0;
    state.notBefore = now + delayFor(state.failures);
    backoff.set(app.id, state);
    try {
      await box.services.start({ slug: app.id, command: app.command, cwd: app.directory, logPath: appLogPath(app.id) });
    } catch (err) {
      console.error(`[apps] could not start ${app.id}:`, err);
    }
  }
  // A deleted app may still be running in the box.
  for (const service of live.values()) if (service.running && !apps.some((a) => a.id === service.slug)) await box.services.stop(service.slug);
  writeServeConfig(apps, boxHost());
}

// Calls queue, so a tick and a button press never start the same app twice.
let queue: Promise<void> = Promise.resolve();
export function reconcileApps(box: Box = getBox(), now = Date.now()): Promise<void> {
  queue = queue.then(() => reconcileOnce(box, now)).catch((err) => console.error("[apps] reconcile failed:", err));
  return queue;
}

export const resetBackoff = () => backoff.clear();

const ticker = createRepeating(() => () => void reconcileApps());
export const startAppsTick = () => ticker.start(TICK_MS);
export const stopAppsTick = () => ticker.stop();
