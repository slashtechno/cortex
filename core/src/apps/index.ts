// Apps from the gateway's side: their summaries and URLs, the forward_auth check on every app request, and the sign-in a browser without an app cookie is sent through.
import { createHash, randomBytes } from "node:crypto";
import type { AppSummary, CortexAddress } from "@cortex/shared";
import type { Job, Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import { appNameOf, appUrl, cortexUrlOf, parseHost, type AppHosts, type TailnetHosts } from "./hosts.ts";

export { appNameOf, appUrl, cortexAddress, cortexUrlOf, parseHost, patternError, sameSite, kindOf, PATTERN_TOKEN, type AppHosts, type TailnetHosts } from "./hosts.ts";

export type Apps = ReturnType<typeof createApps>;

/** The app-only cookie; the gateway strips it, and Cortex's own, before a request reaches the app. */
export const APP_COOKIE = "cortex_app";
/** Cookies the gateway never passes to an app. */
export const CORTEX_COOKIES = new Set(["cortex_session", "__Host-cortex_session", APP_COOKIE]);
/** The path on an app's host that trades a sign-in code for the app cookie; the gateway sends it to core, never to the app. */
export const EXCHANGE_PATH = "/__cortex/auth";
const CODE_MS = 60_000;
const DAY = 86_400_000;

const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** The Cookie header without Cortex's cookies, as the app should see it. */
export function appCookies(header: string | undefined): string {
  return (header ?? "")
    .split(";")
    .map((c) => c.trim())
    .filter((c) => c && !CORTEX_COOKIES.has(c.slice(0, c.indexOf("=") < 0 ? c.length : c.indexOf("=")).trim()))
    .join("; ");
}

const cookieValue = (header: string | undefined, name: string) => {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
};

const ANY = "http://app.invalid";

/** A path and query on the same host, read the way a browser reads a Location; anything that would leave the host is `/`. */
export function safeNext(next: string | undefined): string {
  const u = next && URL.canParse(next, ANY) ? new URL(next, ANY) : null;
  if (!u || u.origin !== ANY) return "/";
  const path = u.pathname + u.search;
  // `/.//host` normalizes to `//host`, which a browser reads as another host.
  return path.startsWith("//") ? "/" : path;
}

export type AuthAnswer = { status: 200; upstream: string; cookie: string } | { status: 401; reason: "unknown" } | { status: 401; reason: "signed-out"; name: string } | { status: 503; id: string };

export function createApps(o: {
  store: Store;
  box: Box;
  /** The host the gateway reaches app ports on: `box` in compose, loopback under `bun run dev`. */
  upstreamHost: string;
  sessionDays: () => number;
  pattern: () => string | null;
  /** The Tailscale sidecar's name and address; apps open at its address when Cortex is opened at its name. */
  tailnet?: () => TailnetHosts;
  /** Names Cortex is served at; a pattern host's sign-in goes to the first. */
  cortexHosts?: () => string[];
  now?: () => number;
}) {
  const { store, box } = o;
  const now = o.now ?? Date.now;
  // Sign-in codes: short-lived and in memory, so a restart only sends the browser through Cortex again.
  const codes = new Map<string, { jobId: string; host: string; expiresAt: number }>();

  const hosts = (): AppHosts => ({ pattern: o.pattern(), ...(o.tailnet ? { tailnet: o.tailnet() } : {}), ...(o.cortexHosts ? { cortexHosts: o.cortexHosts() } : {}) });

  const stateOf = (j: Job, running: boolean | undefined): AppSummary["state"] =>
    j.state === "running" ? (running === false ? "restarting" : "running") : j.stopReason === "expired" ? "expired" : "stopped";

  return {
    /** Where an app of this name opens from the address this browser uses; null when no hostname fits. */
    urlFor: (cortex: CortexAddress, name: string) => appUrl(cortex, name, hosts()),

    /** Where Cortex is for a request on an app's host. */
    cortexUrl: (appHostHeader: string | undefined, proto: "http" | "https") => cortexUrlOf(appHostHeader, proto, hosts()),

    /** Every app, with its URL from the address this browser uses. */
    async list(cortex: CortexAddress | null): Promise<AppSummary[]> {
      const apps = store.apps();
      if (!apps.length) return [];
      const titles = new Map(store.tasks().map((t) => [t.id, t.title]));
      const procs = new Map((await box.jobs().catch(() => [])).map((b) => [b.id, b.running]));
      // Listeners come from /proc; elsewhere (development on macOS) the list is empty and says nothing.
      const listeners = await box.listeners().catch(() => null);
      const known = !!listeners?.length;
      const h = hosts();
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
          url: cortex ? appUrl(cortex, j.name!, h) : null,
          listening: j.state !== "running" ? false : l ? { address: l.address } : known ? false : null,
        };
      });
    },

    /**
     * Cortex's half of an app sign-in, for a browser signed in to Cortex at this address: the app's exchange URL carrying a code that
     * works once, for a minute, on that host only. Refused when no app has the name, or no hostname fits this address.
     */
    grant(name: string, cortex: CortexAddress, next: string | undefined): { url: string } | { refused: "unknown" | "no-address" } {
      const j = store.appByName(name);
      if (!j) return { refused: "unknown" };
      const base = appUrl(cortex, name, hosts());
      if (!base) return { refused: "no-address" };
      for (const [c, v] of codes) if (v.expiresAt <= now()) codes.delete(c);
      const code = randomBytes(32).toString("base64url");
      codes.set(hash(code), { jobId: j.id, host: parseHost(new URL(base).host)!.host, expiresAt: now() + CODE_MS });
      return { url: `${base}${EXCHANGE_PATH}?code=${code}&next=${encodeURIComponent(safeNext(next))}` };
    },

    /** Trades a code, on the host it was made for, for an app-only cookie value. Null when used, expired or elsewhere. */
    exchange(hostHeader: string | undefined, code: string | undefined): { value: string; maxAge: number } | null {
      const host = parseHost(hostHeader)?.host;
      if (!code || !host) return null;
      const key = hash(code);
      const c = codes.get(key);
      codes.delete(key);
      if (!c || c.expiresAt <= now() || c.host !== host) return null;
      const j = store.job(c.jobId);
      if (!j?.keep) return null;
      const value = randomBytes(32).toString("base64url");
      const maxAge = o.sessionDays() * DAY;
      store.createAppSession({ jobId: j.id, token: value, host, expiresAt: now() + maxAge });
      return { value, maxAge: maxAge / 1000 };
    },

    /**
     * The gateway's forward_auth call. In: the request's Host and Cookie. Out: 200 with the upstream (`<host>:<port>`) and the cookies
     * the app may see, 401 when the host names no app or the browser has no cookie for it, 503 when the app is stopped.
     */
    authorize(hostHeader: string | undefined, cookieHeader: string | undefined): AuthAnswer {
      const host = parseHost(hostHeader)?.host;
      const name = host ? appNameOf(host, o.pattern()) : null;
      const j = name ? store.appByName(name) : null;
      if (!j) return { status: 401, reason: "unknown" };
      const value = cookieValue(cookieHeader, APP_COOKIE);
      const session = value ? store.appSession(value) : null;
      if (!session || session.jobId !== j.id || session.host !== host) return { status: 401, reason: "signed-out", name: j.name! };
      if (j.state !== "running") return { status: 503, id: j.id };
      return { status: 200, upstream: `${o.upstreamHost}:${j.port}`, cookie: appCookies(cookieHeader) };
    },
  };
}
