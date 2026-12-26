// Apps as the UI lists them: a kept job with its state and the address its port opens at. Core routes that address in http/front.ts.
import { answers, type AppSummary, type CortexAddress } from "@cortex/shared";
import { appFolder, type Job, type Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import { appAt, portUrl, type AppHosts, type Site, type TailnetHosts } from "./hosts.ts";

export { appAt, cortexAddress, parseHost, portUrl, readTemplate, type AppAt, type AppHosts, type Site, type TailnetHosts } from "./hosts.ts";

export type Apps = ReturnType<typeof createApps>;

export function createApps(o: {
  store: Store;
  box: Box;
  /** CORTEX_URL's addresses, each with its apps template. */
  sites: Site[];
  /** The Tailscale sidecar's name and address; ports open at its address when Cortex is opened at its name. */
  tailnet?: () => TailnetHosts;
}) {
  const { store, box } = o;
  const hosts = (): AppHosts => ({ sites: o.sites, ...(o.tailnet ? { tailnet: o.tailnet() } : {}) });

  /** Where a port in the box opens from the address this browser uses; null when no hostname fits. */
  const urlFor = (cortex: CortexAddress | null, port: number) => (cortex ? portUrl(cortex, port, hosts()) : null);

  const stateOf = (j: Job, running: boolean | undefined): AppSummary["state"] => (j.state === "running" ? (running === false ? "restarting" : "running") : "stopped");

  return {
    urlFor,

    /** The port a hostname names, and the Cortex it belongs to; null when it is no port's. */
    at: (hostHeader: string | undefined | null, proto: "http" | "https" = "http") => appAt(hostHeader, hosts(), proto),

    /** Every app, with its URL from the address this browser uses. */
    async list(cortex: CortexAddress | null): Promise<AppSummary[]> {
      const apps = store.apps();
      if (!apps.length) return [];
      const titles = new Map(store.tasks().map((t) => [t.id, t.title]));
      const procs = new Map((await box.jobs().catch(() => [])).map((b) => [b.id, b.running]));
      const listeners = await box.listeners().catch(() => null);
      return apps.map((j) => {
        return {
          id: j.id,
          name: j.name!,
          port: j.port!,
          projectId: j.projectId,
          taskId: j.taskId,
          taskTitle: (j.taskId && titles.get(j.taskId)) || "",
          folder: appFolder(j.name!),
          command: j.command,
          state: stateOf(j, procs.get(j.id)),
          startedAt: j.startedAt,
          restarts: j.restarts,
          url: urlFor(cortex, j.port!),
          listening: j.state === "running" && answers(listeners, j),
        };
      });
    },
  };
}
