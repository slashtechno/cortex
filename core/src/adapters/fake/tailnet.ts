// A sidecar for tests: a settable status, and the modes written.
import type { TailscaleMode } from "@cortex/shared";
import type { Tailnet, TailnetStatus } from "../../ports/tailnet.ts";

export function fakeTailnet(status: TailnetStatus = { status: "missing", dnsName: null, authUrl: null, error: null }): Tailnet & { current: TailnetStatus; written: TailscaleMode[] } {
  const t = {
    current: status,
    written: [] as TailscaleMode[],
    status: async () => t.current,
    serve: async (m: TailscaleMode) => void t.written.push(m),
  };
  return t;
}
