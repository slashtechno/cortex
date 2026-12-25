// Settings, General: the version, whether the box, each provider and a running Tailscale sidecar answer, database sizes and the last backup.
import { statSync } from "node:fs";
import { join } from "node:path";
import { count, type AboutState, type Check } from "@cortex/shared";
import type { Backups } from "../lifecycle/backup.ts";
import type { Box } from "../ports/box.ts";
import type { Models } from "../models/index.ts";
import type { Access } from "../access/index.ts";

export function aboutState(o: { backups: Backups; box: Box; models: Models; access: Access; dataDir: string; version: string }) {
  const size = (f: string) => statSync(join(o.dataDir, f), { throwIfNoEntry: false })?.size ?? 0;
  return async (): Promise<AboutState> => {
    const box: Check = await o.box.health().then(
      () => ({ name: "Box", ok: true, detail: "Answers" }),
      (e) => ({ name: "Box", ok: false, detail: e instanceof Error ? e.message : String(e) }),
    );
    const providers: Check[] = (await o.models.lists()).map((p) => ({ name: p.providerName, ok: !p.error, detail: p.error ?? count(p.models.length, "model") }));
    const ts = await o.access.refresh();
    // The sidecar is optional, so one that is not running is no failure.
    const tailscale: Check | null =
      ts.status === "missing"
        ? null
        : {
            name: "Tailscale",
            ok: ts.status === "running",
            detail: {
              "needs-key": "Waiting for an auth key",
              "key-refused": `Auth key refused: ${ts.error ?? ""}`,
              starting: "Starting",
              running: `Up as ${ts.dnsName ?? "?"}`,
              error: ts.error ?? "Error",
            }[ts.status],
          };
    return {
      version: o.version,
      checks: [box, ...providers, ...(tailscale ? [tailscale] : [])],
      databases: [{ name: "cortex.db", bytes: size("cortex.db") }],
      lastBackupAt: (await o.backups.last())?.createdAt ?? null,
    };
  };
}
