// Whether the user's own browser answers on its remote-debugging port, for the real-browser dialog.
import type { RealBrowserStatus } from "@cortex/shared";
import { cdpTarget } from "./agentBrowser.ts";

export async function probeRealBrowser(): Promise<RealBrowserStatus> {
  let endpoint: string;
  try {
    endpoint = await cdpTarget();
  } catch {
    return { endpoint: null, reachable: false };
  }
  try {
    const res = await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(2000) });
    const body = (await res.json()) as { Browser?: string };
    return { endpoint, reachable: res.ok, ...(body.Browser ? { browser: body.Browser } : {}) };
  } catch {
    return { endpoint, reachable: false };
  }
}
