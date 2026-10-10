// The Tailscale Serve file for the apps node: one HTTPS listener per running app, on the app's own port, proxied to the box.
// The sidecar (docker-compose profile `tailscale`) reloads it when it changes.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import writeFileAtomic from "write-file-atomic";
import { dataPath } from "../config/paths.ts";
import type { App } from "./store.ts";

// containerboot replaces this with the node's MagicDNS name.
const HOST = "${TS_CERT_DOMAIN}";

export function serveConfig(apps: Pick<App, "port" | "status">[], boxHost: string) {
  const running = apps.filter((a) => a.status === "running");
  return {
    TCP: Object.fromEntries(running.map((a) => [String(a.port), { HTTPS: true }])),
    Web: Object.fromEntries(running.map((a) => [`${HOST}:${a.port}`, { Handlers: { "/": { Proxy: `http://${boxHost}:${a.port}` } } }])),
  };
}

export const serveConfigPath = () => dataPath("tailscale", "apps.json");

// Replaces the file whole and only when it changed: the sidecar stops on a half-written file and reloads on every write.
export function writeServeConfig(apps: Pick<App, "port" | "status">[], boxHost: string, path = serveConfigPath()): void {
  const next = `${JSON.stringify(serveConfig(apps, boxHost), null, 2)}\n`;
  try {
    if (readFileSync(path, "utf-8") === next) return;
  } catch {}
  mkdirSync(dirname(path), { recursive: true });
  writeFileAtomic.sync(path, next);
}
