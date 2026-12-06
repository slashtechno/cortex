// Apps as the UI lists them: a kept job with its state and the address its port opens at. The gateway routes that address itself, asking core only whether a name is under the owner's pattern.
import type { AppSummary, CortexAddress } from "@cortex/shared";
import type { Job, Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import { portUrl, underIpDns, underPattern, type TailnetHosts } from "./hosts.ts";

export { cortexAddress, parseHost, patternError, portUrl, underPattern, kindOf, PATTERN_TOKEN, type AppHosts, type TailnetHosts } from "./hosts.ts";

export type Apps = ReturnType<typeof createApps>;

export function createApps(o: {
  store: Store;
  box: Box;
  /** The IP DNS domain, from CORTEX_IP_DNS. */
  ipDns: string;
  pattern: () => string | null;
  /** The Tailscale sidecar's name and address; ports open at its address when Cortex is opened at its name. */
  tailnet?: () => TailnetHosts;
}) {
  const { store, box } = o;

  /** Where a port in the box opens from the address this browser uses; null when no hostname fits. */
  const urlFor = (cortex: CortexAddress | null, port: number) => (cortex ? portUrl(cortex, port, { ipDns: o.ipDns, pattern: o.pattern(), ...(o.tailnet ? { tailnet: o.tailnet() } : {}) }) : null);

  const stateOf = (j: Job, running: boolean | undefined): AppSummary["state"] =>
    j.state === "running" ? (running === false ? "restarting" : "running") : j.stopReason === "expired" ? "expired" : "stopped";

  return {
    urlFor,

    /** Whether a hostname is under the IP DNS domain, where Cortex is never served. */
    underIpDns: (host: string) => underIpDns(host, o.ipDns),

    /** The gateway's question for a port name that is neither localhost's nor the IP DNS domain's: whether the owner's pattern gives it. */
    underPattern: (hostHeader: string | undefined) => underPattern(hostHeader, o.pattern()),

    /** Every app, with its URL from the address this browser uses. */
    async list(cortex: CortexAddress | null): Promise<AppSummary[]> {
      const apps = store.apps();
      if (!apps.length) return [];
      const titles = new Map(store.tasks().map((t) => [t.id, t.title]));
      const procs = new Map((await box.jobs().catch(() => [])).map((b) => [b.id, b.running]));
      // Listeners come from /proc; elsewhere (development on macOS) the list is empty and says nothing.
      const listeners = await box.listeners().catch(() => null);
      const known = !!listeners?.length;
      return apps.map((j) => {
        const l = listeners?.find((x) => x.port === j.port && (x.owner?.jobId === j.id || !x.owner));
        return {
          id: j.id,
          name: j.name!,
          port: j.port!,
          projectId: j.projectId,
          taskId: j.taskId,
          taskTitle: (j.taskId && titles.get(j.taskId)) || "",
          command: j.command,
          state: stateOf(j, procs.get(j.id)),
          startedAt: j.startedAt,
          restarts: j.restarts,
          expiresAt: j.state === "running" ? j.expiresAt : null,
          url: urlFor(cortex, j.port!),
          listening: j.state !== "running" ? false : l ? { address: l.address } : known ? false : null,
        };
      });
    },
  };
}
