// Settings, About: the version, whether the box, each provider and the Tailscale sidecar answer, database sizes and the last backup.
import { statSync } from "node:fs";
import { join } from "node:path";
import type { AboutState, Check } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { Models } from "../models/index.ts";
import type { Access } from "../access/index.ts";
import type { Updates } from "./updates.ts";

export function aboutState(o: { store: Store; box: Box; models: Models; access: Access; updates: Updates; dataDir: string; version: string }) {
  const size = (f: string) => statSync(join(o.dataDir, f), { throwIfNoEntry: false })?.size ?? 0;
  return async (): Promise<AboutState> => {
    const box: Check = await o.box.health().then(
      () => ({ name: "Box", ok: true, detail: "Answers" }),
      (e) => ({ name: "Box", ok: false, detail: e instanceof Error ? e.message : String(e) }),
    );
    const providers: Check[] = (await o.models.lists()).map((p) => ({ name: p.providerName, ok: !p.error, detail: p.error ?? `${p.models.length} models` }));
    const ts = await o.access.refresh();
    const tailscale: Check = {
      name: "Tailscale",
      ok: ts.status === "running" || ts.status === "missing",
      detail: {
        missing: "Not running (optional)",
        "needs-key": "Waiting for an auth key",
        "key-refused": `Auth key refused: ${ts.error ?? ""}`,
        starting: "Starting",
        running: `Up as ${ts.dnsName ?? "?"}`,
        error: ts.error ?? "Error",
      }[ts.status],
    };
    return {
      version: o.version,
      checks: [box, ...providers, tailscale],
      databases: [{ name: "cortex.db", bytes: size("cortex.db") }],
      lastBackupAt: o.store.home().lastBackupAt,
      updates: o.updates.state(),
    };
  };
}
