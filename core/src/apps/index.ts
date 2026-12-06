// Apps from the gateway's side: their summaries and URLs, the one-time link that opens one, and the forward_auth check on every app request.
import { createHash, randomBytes } from "node:crypto";
import type { AppSummary, CortexAddress } from "@cortex/shared";
import type { Job, Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import { appNameOf, appUrl, parseHost, tailnetAppUrl, type TailnetHosts } from "./hosts.ts";

export { appNameOf, appUrl, cortexAddress, hostModes, parseHost, patternError, sameSite, kindOf, tailnetAppUrl, PATTERN_TOKEN, type TailnetHosts } from "./hosts.ts";

export type Apps = ReturnType<typeof createApps>;

/** The app-only cookie; on the tailnet's shared apps name each app's carries its port. The gateway strips them, and Cortex's own. */
export const appCookieName = (tsPort: number | null) => (tsPort ? `cortex_app_${tsPort}` : "cortex_app");
/** Cookies the gateway never passes to an app: Cortex's session and every app-only cookie, another app's included. */
const isCortexCookie = (name: string) => name === "cortex_session" || name === "__Host-cortex_session" || /^cortex_app(_\d+)?$/.test(name);
const TOKEN_MS = 60_000;
const DAY = 86_400_000;

const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** The Cookie header without Cortex's cookies, as the app should see it. */
export function appCookies(header: string | undefined): string {
  return (header ?? "")
    .split(";")
    .map((c) => c.trim())
    .filter((c) => c && !isCortexCookie(c.slice(0, c.indexOf("=") < 0 ? c.length : c.indexOf("=")).trim()))
    .join("; ");
}

const cookieValue = (header: string | undefined, name: string) => {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
};

/** A path to land on after the exchange: same-origin only. */
export const safeNext = (next: string | undefined) => (next?.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/");

export type AuthAnswer = { status: 200; upstream: string; cookie: string } | { status: 401 | 503; reason: string };

export function createApps(o: {
  store: Store;
  box: Box;
  /** The host the gateway reaches app ports on: `box` in compose, loopback under `bun run dev`. */
  upstreamHost: string;
  sessionDays: () => number;
  pattern: () => string | null;
  /** The sidecars' names; apps open on the apps sidecar when Cortex is opened at its own sidecar's. */
  tailnet?: () => TailnetHosts;
  now?: () => number;
}) {
  const { store, box } = o;
  const now = o.now ?? Date.now;
  // One-time links: short-lived and in memory, so a restart only means opening the app again.
  const tokens = new Map<string, { jobId: string; host: string; tsPort: number | null; expiresAt: number }>();
  const tailnet = () => o.tailnet?.() ?? { cortex: null, apps: null };

  /** Where an app opens from this address: on the tailnet, the apps sidecar's name and the app's port. */
  const urlOf = (cortex: CortexAddress, j: Job): string | null => {
    const t = tailnet();
    if (t.cortex && cortex.host === t.cortex) return t.apps && j.tsPort ? tailnetAppUrl(t.apps, j.tsPort) : null;
    return appUrl(cortex, j.name!, o.pattern());
  };

  /** The app a request is for and the port its sign-in is bound to: by port on the apps sidecar's name, else by hostname. */
  const target = (hostHeader: string | undefined): { host: string; job: Job | null; tsPort: number | null } | null => {
    const p = parseHost(hostHeader);
    if (!p) return null;
    const t = tailnet();
    // A tailnet name with a port is the apps sidecar's, also in the minute before its status is first read.
    if ((t.apps && p.host === t.apps) || (p.port && p.host.endsWith(".ts.net") && p.host !== t.cortex)) {
      const port = Number(p.port);
      return { host: p.host, job: port ? store.appByTailnetPort(port) : null, tsPort: port || null };
    }
    const name = appNameOf(p.host, o.pattern());
    return { host: p.host, job: name ? store.appByName(name) : null, tsPort: null };
  };
  // A session on the shared apps name is bound to its port as well.
  const sessionHost = (host: string, tsPort: number | null) => (tsPort ? `${host}:${tsPort}` : host);

  const stateOf = (j: Job, running: boolean | undefined): AppSummary["state"] =>
    j.state === "running" ? (running === false ? "restarting" : "running") : j.stopReason === "expired" ? "expired" : "stopped";

  return {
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
          url: cortex ? urlOf(cortex, j) : null,
          listening: j.state !== "running" ? false : l ? { address: l.address } : known ? false : null,
        };
      });
    },

    /** A link that signs this browser in to the app once, then lands on `/`. Null when no hostname fits this address. */
    open(jobId: string, cortex: CortexAddress): string | null {
      const j = store.job(jobId);
      if (!j?.keep || !j.name) return null;
      const base = urlOf(cortex, j);
      if (!base) return null;
      for (const [t, v] of tokens) if (v.expiresAt <= now()) tokens.delete(t);
      const token = randomBytes(32).toString("base64url");
      const u = new URL(base);
      const tsPort = u.hostname === tailnet().apps ? Number(u.port) : null;
      tokens.set(hash(token), { jobId, host: u.hostname.toLowerCase(), tsPort, expiresAt: now() + TOKEN_MS });
      return `${base}/__cortex/auth?token=${encodeURIComponent(token)}`;
    },

    /** Trades a one-time token, on the host it was minted for, for an app-only cookie value. Null when used, expired or elsewhere. */
    exchange(hostHeader: string | undefined, token: string | undefined): { name: string; value: string; maxAge: number } | null {
      const p = parseHost(hostHeader);
      if (!token || !p) return null;
      const key = hash(token);
      const t = tokens.get(key);
      tokens.delete(key);
      if (!t || t.expiresAt <= now() || t.host !== p.host || (t.tsPort !== null && String(t.tsPort) !== p.port)) return null;
      const j = store.job(t.jobId);
      if (!j?.keep || (t.tsPort !== null && j.tsPort !== t.tsPort)) return null;
      const value = randomBytes(32).toString("base64url");
      const maxAge = o.sessionDays() * DAY;
      store.createAppSession({ jobId: j.id, token: value, host: sessionHost(p.host, t.tsPort), expiresAt: now() + maxAge });
      return { name: appCookieName(t.tsPort), value, maxAge: maxAge / 1000 };
    },

    /**
     * The gateway's forward_auth call. In: the request's Host and Cookie. Out: 200 with the upstream (`X-Upstream: <host>:<port>`)
     * and the cookies the app may see, 401 when the host names no app or the browser has no cookie for it, 503 when the app is stopped.
     */
    authorize(hostHeader: string | undefined, cookieHeader: string | undefined): AuthAnswer {
      const t = target(hostHeader);
      const j = t?.job;
      if (!t || !j) return { status: 401, reason: "unknown" };
      const value = cookieValue(cookieHeader, appCookieName(t.tsPort));
      const session = value ? store.appSession(value) : null;
      if (!session || session.jobId !== j.id || session.host !== sessionHost(t.host, t.tsPort)) return { status: 401, reason: "signed-out" };
      if (j.state !== "running") return { status: 503, reason: "stopped" };
      return { status: 200, upstream: `${o.upstreamHost}:${j.port}`, cookie: appCookies(cookieHeader) };
    },
  };
}
