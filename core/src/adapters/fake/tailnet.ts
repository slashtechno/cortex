// A sidecar for tests: a settable status, certificate requests the test settles, and the modes and ports written.
import type { TailscaleMode } from "@cortex/shared";
import type { Tailnet, TailnetStatus } from "../../ports/tailnet.ts";

type Pending = { domain: string; resolve: () => void; reject: (e: Error) => void };

export function fakeTailnet(
  status: TailnetStatus = { status: "missing", dnsName: null, authUrl: null, error: null, https: false },
): Tailnet & { current: TailnetStatus; written: TailscaleMode[]; ports: (number[] | undefined)[]; certs: Pending[] } {
  const t = {
    current: status,
    written: [] as TailscaleMode[],
    ports: [] as (number[] | undefined)[],
    certs: [] as Pending[],
    status: async () => t.current,
    cert: (domain: string) => new Promise<void>((resolve, reject) => void t.certs.push({ domain, resolve, reject })),
    serve: async (m: TailscaleMode, ports?: number[]) => {
      t.written.push(m);
      t.ports.push(ports);
    },
  };
  return t;
}
