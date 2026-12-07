// Composition root: reads config, builds adapters and modules, serves. The only file that imports adapters.
import { createHash } from "node:crypto";
import { IP_DNS, MAX_UPLOAD_BYTES } from "@cortex/shared";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Delta } from "@cortex/shared";
import { createStore, Downgrade } from "./store/index.ts";
import { createApi, adminRoutes, localPeers, proxyCheck, servesHost } from "./http/index.ts";
import { createFront, type Listener } from "./http/front.ts";
import { account, accountEnv, asAccount, boxOwnsPort, dropError, prepareData, superviseBox } from "./system/allInOne.ts";
import { wireCore } from "./wire.ts";
import { ensurePassword, generateSecret } from "./auth/index.ts";
import { ollama } from "./adapters/ollama/index.ts";
import { aiSdk } from "./adapters/aiSdk/index.ts";
import { boxHttp } from "./adapters/boxHttp/index.ts";
import { decisionReviewer, objectDecisionModel, ollamaDecisionModel } from "./adapters/decision/index.ts";
import { mcp } from "./adapters/mcp/index.ts";
import { mail } from "./adapters/mail/index.ts";
import { calendar } from "./adapters/calendar/index.ts";
import { byKind } from "./ports/connections.ts";
import { web } from "./adapters/web/index.ts";
import { agentBrowser } from "./adapters/browser/index.ts";
import { webPush } from "./adapters/webPush/index.ts";
import { skillsDir } from "./adapters/skillsDir/index.ts";
import { tailscale } from "./adapters/tailscale/index.ts";
import { VERSION } from "./system/version.ts";
import { patternFor } from "./apps/index.ts";
import { publicOnly } from "./net/ssrf.ts";
import type { ModelFactory } from "./ports/model.ts";

const env = (k: string, d: string) => process.env[k] || d;
// `cortex all`: the box runs beside core in this container, under its own uid.
const allInOne = process.argv[2] === "all";
const dataDir = env("CORTEX_DATA", new URL("../../.dev/data", import.meta.url).pathname);
// PORT is what managed platforms set.
const port = Number(env("CORTEX_PORT", env("PORT", "8792")));
const hostname = env("CORTEX_BIND", "127.0.0.1");
// Where Cortex is served, such as https://cortex.example.com: its name is answered to, https makes cookies Secure, and apps default to p<port> under it.
const siteUrl = process.env.CORTEX_URL && URL.canParse(process.env.CORTEX_URL) ? new URL(process.env.CORTEX_URL) : null;
const sitePattern = siteUrl && patternFor(siteUrl);
if (process.env.CORTEX_URL && !siteUrl) console.warn(`core: ignoring CORTEX_URL: ${process.env.CORTEX_URL} is not a URL such as https://cortex.example.com`);
// More hostnames the API answers to, such as a tunnel's, space- or comma-separated. Never a name under the IP DNS domain: those are ports' in the box.
const named = [siteUrl?.hostname ?? "", ...env("CORTEX_HOSTS", "").split(/[\s,]+/)].map((h) => h.trim().toLowerCase()).filter(Boolean);
const ipDns = env("CORTEX_IP_DNS", IP_DNS).toLowerCase();
for (const h of named.filter((h) => h.endsWith(`.${ipDns}`))) console.warn(`core: ignoring ${h} in CORTEX_URL or CORTEX_HOSTS: ${ipDns} names are only for ports in the box`);
const hosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1", ...named.filter((h) => !h.endsWith(`.${ipDns}`))]);

let store: ReturnType<typeof createStore>;
try {
  store = createStore(`${dataDir}/cortex.db`, Date.now, { version: VERSION });
} catch (e) {
  if (!(e instanceof Downgrade)) throw e;
  console.error(`core: refusing to start. ${e.message}`);
  process.exit(1);
}
const passwordFile = `${dataDir}/initial-password`;
if (await ensurePassword(store, passwordFile, process.env.CORTEX_PASSWORD)) {
  // The plaintext stays in the file; the log says only how to print it.
  const show = Bun.which("cortex") ? "cortex password show, in this container (with compose: docker compose exec core cortex password show)" : "bun core/src/cli.ts password show";
  for (const line of ["", "First start: a password for signing in was generated.", `Print it with: ${show}`, ""]) console.log(`core: ${line}`);
}

// The box reads the shared token from a file only core writes.
if (!store.home().boxToken) store.setHome({ boxToken: generateSecret(32) });
const tokenFile = env("CORTEX_BOX_TOKEN_FILE", `${dataDir}/box/token`);
mkdirSync(dirname(tokenFile), { recursive: true });
writeFileSync(tokenFile, store.home().boxToken!, { mode: 0o600 });
const boxUrl = new URL(env("CORTEX_BOX_URL", "http://127.0.0.1:8793"));
const box = boxHttp({ url: boxUrl.origin, token: () => store.home().boxToken! });

// The vault key comes from CORTEX_VAULT_PASSWORD, or from a password generated once into the data folder.
const vaultFile = `${dataDir}/vault-password`;
if (!process.env.CORTEX_VAULT_PASSWORD && !existsSync(vaultFile)) writeFileSync(vaultFile, generateSecret(32), { mode: 0o600 });
const vaultPassword = process.env.CORTEX_VAULT_PASSWORD || readFileSync(vaultFile, "utf8").trim();

const skillsPath = env("CORTEX_SKILLS", `${dataDir}/work/skills`);
// In one container the box and the browser each run as a user of their own; neither ever runs as core's.
const passwd = allInOne ? readFileSync("/etc/passwd", "utf8") : "";
const [boxAccount, browserAccount] = allInOne ? [account(passwd, "box"), account(passwd, "browser")] : [null, null];
if (allInOne) {
  const refused = dropError(boxAccount, "box") ?? dropError(browserAccount, "browser");
  if (refused) {
    console.error(`core: refusing to start in one container: ${refused}. Run core and the box as two containers (compose.yml) instead.`);
    process.exit(1);
  }
}

const makeModel: ModelFactory = (p) =>
  p.kind === "openai-compatible"
    ? aiSdk({ url: p.url, ...(p.apiKey ? { apiKey: p.apiKey } : {}) })
    : ollama({ url: p.url, ...(p.apiKey ? { apiKey: p.apiKey } : {}), ...(p.kind === "ollama" ? { numCtx: p.options.numCtx, keepAlive: p.options.keepAlive } : {}) });
// One connections port: an MCP server, a mail account or a calendar link, by the address.
const connections = byKind({ mcp: mcp({ guard: publicOnly }), mail: mail(), calendar: calendar({ guard: publicOnly }) });
let searchKey = (): string | null => null;
const webPort = web({ guard: publicOnly, connections, searchKey: () => searchKey() });

const deltas = new Map<string, Delta>();
const deltaListeners = new Set<(taskId: string, d: Delta | null) => void>();
const onDelta = (taskId: string, d: Delta | null) => {
  if (d) deltas.set(taskId, d);
  else deltas.delete(taskId);
  for (const l of deltaListeners) l(taskId, d);
};

// The Tailscale sidecar's targets: core's HTTPS-fronted listener for Cortex, and the next port for the tailnet app port. Only with the sidecar's compose setup.
const tsTarget = allInOne ? null : (process.env.CORTEX_TS_TARGET ?? null);
const tsUrl = new URL(tsTarget ?? "http://127.0.0.1:8081");
const tsAppsPort = Number(tsUrl.port) + 1;
const core = wireCore({
  ipDns,
  ...(sitePattern ? { sitePattern } : {}),
  tailnet: tailscale({
    socket: env("CORTEX_TS_SOCKET", "/var/run/tailscale/tailscaled.sock"),
    serveDir: env("CORTEX_TS_SERVE_DIR", `${dataDir}/tailscale`),
    target: tsUrl.origin,
    appTarget: `${tsUrl.hostname}:${tsAppsPort}`,
  }),
  dataDir,
  skillsDir: skillsPath,
  version: VERSION,
  store,
  box,
  makeModel,
  makeReviewer: (p, model, o) =>
    decisionReviewer(o.decision ? ollamaDecisionModel(model, { url: p.url, ...(p.apiKey ? { apiKey: p.apiKey } : {}) }) : objectDecisionModel(makeModel(p), model), o.window),
  connections,
  web: webPort,
  // The image sets AGENT_BROWSER_EXECUTABLE_PATH to Debian's chromium; elsewhere agent-browser finds an installed Chrome.
  // Named by the data folder, so a restart finds its own earlier sessions.
  browser: agentBrowser({
    owner: createHash("sha256").update(dataDir).digest("hex").slice(0, 8),
    ...(browserAccount ? { runAs: { prefix: asAccount(browserAccount), env: accountEnv(browserAccount, { TMPDIR: `${browserAccount.home}/tmp` }) } } : {}),
  }),
  notifier: webPush(),
  // Only core writes skills; the box mounts the same folder read-only at /work/skills. Under `bun run dev` it sits in the box's root.
  skills: skillsDir(skillsPath),
  guard: publicOnly,
  vaultPassword,
  // Where a local Ollama answers: this machine, or the host when core runs in a container.
  ollamaCandidates: [...new Set([process.env.CORTEX_OLLAMA_URL, "http://localhost:11434", "http://host.docker.internal:11434"].filter((u): u is string => !!u))],
  bootId: Bun.randomUUIDv7(),
  onDelta,
});
searchKey = core.searchKey;
let stopBox = () => {};
if (boxAccount) {
  const workDir = env("CORTEX_WORK", `${dataDir}/work`);
  prepareData(dataDir, workDir, skillsPath);
  stopBox = superviseBox({ user: boxAccount, script: new URL("../../box/src/main.ts", import.meta.url).pathname, root: workDir, port: Number(boxUrl.port || 80), token: store.home().boxToken! });
  // Boot reconciles against the box, so it waits up to 15 s for the daemon to answer.
  const boxUp = () =>
    fetch(`${boxUrl.origin}/health`).then(
      (r) => r.ok,
      () => false,
    );
  for (let i = 0; i < 60 && !(await boxUp()); i++) await Bun.sleep(250);
}
// In development, CORTEX_OLLAMA_URL seeds a first provider so the setup can be skipped; it never changes one that exists.
if (process.env.CORTEX_OLLAMA_URL && !store.providers().length) core.models.add({ kind: "ollama", name: "Ollama", url: process.env.CORTEX_OLLAMA_URL });
const apiDeps = {
  hosts,
  store,
  ...core,
  box,
  deltas,
  onDelta: deltaListeners,
  ...(process.env.CORTEX_TRUSTED_PROXY ? { proxy: proxyCheck(process.env.CORTEX_TRUSTED_PROXY) } : {}),
  secureCookies: siteUrl?.protocol === "https:",
  passwordFile,
};
const api = createApi(apiDeps);

// The box never calls core: beside core, every local address is the box's; in compose, the box container's address.
const boxLocal = ["127.0.0.1", "localhost", "[::1]"].includes(boxUrl.hostname);
const boxPeer = allInOne ? localPeers() : boxLocal ? undefined : proxyCheck(boxUrl.hostname);
const webRoot = env("CORTEX_WEB", new URL("../../web/dist", import.meta.url).pathname);
const front = createFront({
  api: (req, e) => api.fetch(req, e),
  ipDns,
  serves: servesHost(apiDeps),
  underPattern: (h) => core.apps.underPattern(h),
  boxHost: boxUrl.hostname.replace(/^\[|\]$/g, ""),
  boxPort: Number(boxUrl.port || 80),
  ...(boxPeer ? { boxPeer } : {}),
  ...(boxAccount ? { portAllowed: boxOwnsPort(boxAccount.uid) } : {}),
  webRoot: existsSync(`${webRoot}/index.html`) ? webRoot : null,
  webDev: process.env.CORTEX_WEB_DEV || null,
});

void core.boot();
const stopTicks = core.startTicks();
const listen = (p: number, kind: Listener) => Bun.serve({ hostname, port: p, idleTimeout: 0, maxRequestBodySize: MAX_UPLOAD_BYTES, fetch: front.fetch(kind), websocket: front.websocket });
const servers = [listen(port, "main"), ...(tsTarget ? [listen(Number(tsUrl.port), "tailnet"), listen(tsAppsPort, "tailnetApps")] : [])];
console.log(`core listening on ${hostname}:${servers[0]!.port}${tsTarget ? ` and ${tsUrl.port}, ${tsAppsPort} for the Tailscale sidecar` : ""}, data in ${dataDir}`);
const adminSocket = `${dataDir}/core.sock`;
rmSync(adminSocket, { force: true });
const admin = adminRoutes({ store, passwordFile, applyTailscale: () => core.access.boot() });
const adminServer = Bun.serve({ unix: adminSocket, fetch: admin.fetch });
chmodSync(adminSocket, 0o600);

// Runs stay marked running; the next boot takes them over.
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    stopTicks();
    stopBox();
    for (const s of servers) s.stop(true);
    adminServer.stop(true);
    store.close();
    process.exit(0);
  });
