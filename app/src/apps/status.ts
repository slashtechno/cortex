// What the Apps page shows: each app with whether it is really up, and its address.
import { loadConfig } from "../config/load.ts";
import { getBox } from "../runtime/index.ts";
import type { Box } from "../box/port.ts";
import { listApps, type App } from "./store.ts";

type AppState = "proposed" | "stopped" | "starting" | "running" | "crashed";

export interface AppView extends App {
  state: AppState;
  // Exit code of the last run, while it is crashed.
  exitCode: number | null;
  url: string | null;
}

const PROBE_MS = 1500;

// Any HTTP answer means the app is serving; a refused or timed-out connection means it is not.
async function answers(host: string, port: number): Promise<boolean> {
  try {
    await fetch(`http://${host}:${port}/`, { signal: AbortSignal.timeout(PROBE_MS), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

const boxHost = () => new URL(process.env.BOX_URL ?? "http://box:8104").hostname;

export const appUrl = (host: string | undefined, port: number) => (host ? `https://${host}:${port}` : null);

export async function describeApps(box: Box = getBox()): Promise<AppView[]> {
  const host = (await loadConfig()).apps?.host?.trim() || undefined;
  const services = new Map((await box.services.list()).map((s) => [s.slug, s]));
  return Promise.all(
    listApps().map(async (app): Promise<AppView> => {
      const service = services.get(app.id);
      let state: AppState = app.status;
      if (app.status === "running") {
        if (service?.running) state = (await answers(boxHost(), app.port)) ? "running" : "starting";
        else state = service ? "crashed" : "starting";
      }
      return { ...app, state, exitCode: state === "crashed" ? (service?.exitCode ?? null) : null, url: appUrl(host, app.port) };
    })
  );
}
