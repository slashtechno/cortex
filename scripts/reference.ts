// Writes docs/reference.md from the code: environment variables, `cortex` commands, settings and built-in tools.
// `--check` fails when the file is stale, or when the code reads an environment variable this script does not describe.
import { Glob } from "bun";
import { join } from "node:path";
import { COMMANDS } from "../core/src/system/commands.ts";
import { LIMITS, RECOMMENDED_LIMITS, type Settings as Limits } from "../shared/src/index.ts";
import { Settings } from "../core/src/settings/index.ts";
import { builtinTools, toToolDef, userBrowser, type OtherBrowser } from "../core/src/tools/index.ts";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "docs/reference.md");

type Env = { name: string; where: string; does: string };
const ENV: Env[] = [
  {
    name: "CORTEX_BIND",
    where: ".env",
    does: "Address core's port is published on (default `127.0.0.1`; `0.0.0.0` opens it to the network). Inside core, the address core listens on (image: `0.0.0.0`).",
  },
  { name: "CORTEX_PORT", where: ".env", does: "Host port Cortex is published on (default `8791`). Inside core, its own port (default `8792`)." },
  {
    name: "CORTEX_URL",
    where: ".env",
    does: "The addresses Cortex is served at behind a domain, such as `https://cortex.example.com`, separated by spaces. Each name is served, requests to it count as sent over its protocol (`https` makes the sign-in cookie Secure and sets the passkey origin), and its apps open at `p<port>.<name>`.",
  },
  {
    name: "CORTEX_APPS_URL",
    where: ".env",
    does: "Where apps open in place of `p<port>.<name>`: a template with `{port}` in its first name, under one of `CORTEX_URL`'s names or their parent, such as `https://p{port}-cortex.example.com` beside `https://cortex.example.com`. Several separated by spaces, one per address.",
  },
  {
    name: "CORTEX_PROXY",
    where: ".env",
    does: "The proxies in front: container names or addresses, separated by spaces. From them alone, `X-Forwarded-For` (sign-in limits) and, for a name not in `CORTEX_URL`, `X-Forwarded-Proto` are believed.",
  },
  {
    name: "CORTEX_SIGN_IN_PROXY",
    where: ".env",
    does: "A sign-in proxy in front (Caddy with Tinyauth, Authelia, oauth2-proxy), whose `Remote-User` is believed as well. It must replace a client's own copy of that header; a tunnel that passes headers on must not be named here.",
  },
  {
    name: "CORTEX_PROXY_USER",
    where: ".env",
    does: "The user the sign-in proxy names for you. A browser it sends with that user is signed in without Cortex's password, and opens apps; another user is refused. Needs `CORTEX_SIGN_IN_PROXY`.",
  },
  { name: "CORTEX_PROXY_NETWORK", where: ".env", does: "With `compose.proxy.yml`: the reverse proxy's Docker network, where core is `<project>-core:8792`." },
  { name: "CORTEX_IMAGE", where: ".env", does: "A published image to run in place of building one, such as `ghcr.io/slashtechno/cortex:0.8.0`; `docker compose pull` fetches it." },
  {
    name: "CORTEX_SECRETS_KEY",
    where: ".env",
    does: "The key saved keys and tokens are sealed with, kept out of the data volume and its backups. Unset, core generates `secrets-key` in the data volume. Never both: at the next start the variable replaces the file ([operations, Secrets key](operations.md#secrets-key)).",
  },
  {
    name: "TZ",
    where: ".env",
    does: "The time zone schedules, Home and the clock line a model reads use until one is chosen in Settings, General, such as `Europe/Berlin`. Unset, the host machine's zone outside Docker, else UTC.",
  },
  { name: "CORTEX_TS_NAME", where: ".env", does: "Machine name of the Tailscale sidecar (default `cortex`)." },
  { name: "TS_AUTHKEY", where: ".env", does: "Tailscale auth key for the sidecar. Unset, Settings, Access shows a sign-in link." },
  { name: "CORTEX_DATA_DIR", where: ".env", does: "A host folder for the data volume (the database, the `secrets-key` file, backups). Unset, a named volume." },
  { name: "CORTEX_WORK_DIR", where: ".env", does: "A host folder for the workspace. Unset, a named volume." },
  { name: "CORTEX_SKILLS_DIR", where: ".env", does: "A host folder for skills. Unset, a named volume." },
  { name: "CORTEX_PASSWORD", where: "core", does: "The password to set on first start instead of generating one." },
  { name: "CORTEX_DATA", where: "core, box", does: "The data folder (image: `/data`; development: `.dev/data`)." },
  { name: "CORTEX_BOX_URL", where: "core", does: "Where core reaches the box (compose: `http://box:8793`)." },
  { name: "CORTEX_BOX_TOKEN_FILE", where: "core", does: "File core writes the box token to." },
  { name: "CORTEX_SKILLS", where: "core", does: "The skills folder core writes (compose: `/skills`)." },
  { name: "CORTEX_WORK", where: "core", does: "The workspace folder `cortex restore` writes to (restore profile: `/work`)." },
  { name: "CORTEX_TS_SOCKET", where: "core", does: "The Tailscale sidecar's LocalAPI socket." },
  { name: "CORTEX_TS_SERVE_DIR", where: "core", does: "Folder core writes the sidecar's `serve.json` to." },
  {
    name: "CORTEX_TS_TARGET",
    where: "core",
    does: "Core's listener for the Tailscale sidecar, which core opens when this is set (compose: `http://core-front:8081`). The tailnet app port goes to core's main port.",
  },
  { name: "CORTEX_WEB_DEV", where: "core", does: "Development only: Vite's address, which core proxies in place of the built web app." },
  { name: "CORTEX_OLLAMA_URL", where: "core", does: "Development only: seeds a first Ollama provider when there is none." },
  { name: "BOX_ROOT", where: "box", does: "The workspace folder (image: `/work`)." },
  { name: "BOX_BIND", where: "box", does: "Address the box daemon listens on." },
  { name: "BOX_PORT", where: "box", does: "Port the box daemon listens on (default `8793`). Never opened as an app." },
  { name: "BOX_TOKEN_FILE", where: "box", does: "File the box reads core's token from." },
  { name: "BOX_IN_CONTAINER", where: "box", does: "`1` in the image; without it the development box runs commands under a sandbox where the platform has one." },
];

/** Every variable the code, the compose file, the Dockerfile and the entry script read. */
async function usedNames(): Promise<Set<string>> {
  const names = new Set<string>();
  const code = /process\.env\.([A-Z_]+)|env\("([A-Z_]+)"/g;
  const config = /\$\{?([A-Z][A-Z_]+)/g;
  for (const f of new Glob("{core,box,shared}/src/**/*.ts").scanSync(ROOT)) for (const m of (await Bun.file(join(ROOT, f)).text()).matchAll(code)) names.add((m[1] ?? m[2])!);
  for (const f of ["compose.yml", "compose.proxy.yml", "Dockerfile", "scripts/cortex.sh"]) for (const m of (await Bun.file(join(ROOT, f)).text()).matchAll(config)) names.add(m[1]!);
  // Set by compose, the Dockerfile or the images, and Compose's own project name.
  for (const n of ["COMPOSE_PROJECT_NAME", "AGENT_BROWSER_EXECUTABLE_PATH", "BUILDPLATFORM", "BUN_VERSION", "TS_HOSTNAME", "TS_STATE_DIR", "TS_USERSPACE", "TS_SOCKET", "TS_SERVE_CONFIG"])
    names.delete(n);
  return names;
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

function render(): string {
  const out = ["<!-- Generated by scripts/reference.ts (`bun run docs:gen`). Do not edit. -->", "", "# Reference", ""];

  out.push("## Environment", "", "`.env` rows go in a `.env` file beside `compose.yml`; none is needed. The others are set by the images and `compose.yml`.", "");
  out.push("| Variable | Read by | What it does |", "|---|---|---|");
  for (const e of ENV) out.push(`| \`${e.name}\` | ${e.where} | ${cell(e.does)} |`);

  out.push(
    "",
    "## Commands",
    "",
    "Run inside the core container: `docker compose exec core <command>`, or `docker exec <container> <command>` for a single container. A restore with compose is `docker compose run --rm restore <file>`.",
    "",
  );
  out.push("| Command | What it does |", "|---|---|");
  for (const c of COMMANDS) out.push(`| \`${c.usage}\` | ${cell(c.does)} |`);

  out.push("", "## Limits", "", "Settings, Limits. Token budgets are estimates at four characters a token; the context meter and compaction use the counts the model server reports.", "");
  const range = (k: keyof typeof Settings.shape) => `${Settings.shape[k].minValue} to ${Settings.shape[k].maxValue}`;
  out.push("| Limit | Key | Recommended | Range | Notes |", "|---|---|---|---|---|");
  for (const [k, l] of Object.entries(LIMITS) as [keyof Limits, (typeof LIMITS)[keyof Limits]][])
    out.push(`| ${l.label} | \`${k}\` | ${RECOMMENDED_LIMITS[k]} | ${range(k)} ${l.unit} | ${cell([l.detail, Settings.shape[k].minValue === 0 && "0 is no limit."].filter(Boolean).join(" "))} |`);
  out.push("", `\`sessionDays\` is not on the page. ${Settings.shape.sessionDays.description}.`);

  out.push("", "## Built-in tools", "", "Connection tools are added per project as `mcp__<connection>__<tool>`, and `user_browser` replaces `browser` in a task set to the user's own browser.", "");
  out.push("| Tool | Reruns after a crash | Description |", "|---|---|---|");
  // Only its name and description are read here.
  for (const t of [...builtinTools().values(), userBrowser({} as OtherBrowser)]) out.push(`| \`${t.name}\` | ${t.replay === "safe" ? "yes" : "no"} | ${cell(toToolDef(t).description)} |`);
  return `${out.join("\n")}\n`;
}

const text = render();
const used = await usedNames();
const described = new Set(ENV.map((e) => e.name));
const missing = [...used].filter((n) => !described.has(n));
const unused = [...described].filter((n) => !used.has(n));
if (missing.length || unused.length) {
  if (missing.length) console.error(`Read by the code but not described in scripts/reference.ts: ${missing.join(", ")}`);
  if (unused.length) console.error(`Described in scripts/reference.ts but no longer read: ${unused.join(", ")}`);
  process.exit(1);
}
if (process.argv.includes("--check")) {
  const current = await Bun.file(OUT)
    .text()
    .catch(() => "");
  if (current !== text) {
    console.error("docs/reference.md is stale. Run `bun run docs:gen`.");
    process.exit(1);
  }
} else await Bun.write(OUT, text);
