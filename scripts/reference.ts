// Writes docs/reference.md from the code: environment variables, `cortex` commands, settings and built-in tools.
// `--check` fails when the file is stale, or when the code reads an environment variable this script does not describe.
import { Glob } from "bun";
import { join } from "node:path";
import { COMMANDS } from "../core/src/system/commands.ts";
import { RECOMMENDED, Settings } from "../core/src/settings/index.ts";
import { builtinTools, toToolDef } from "../core/src/tools/index.ts";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "docs/reference.md");

type Env = { name: string; where: string; does: string };
const ENV: Env[] = [
  {
    name: "CORTEX_BIND",
    where: ".env",
    does: "Address core's port is published on (default `127.0.0.1`; `0.0.0.0` opens it to the network). Inside core, the address core listens on (image: `0.0.0.0`).",
  },
  { name: "CORTEX_PORT", where: ".env", does: "Host port Cortex is published on (default `8791`). Inside core, its own port (default `8792`, or `PORT`)." },
  { name: "PORT", where: "core", does: "The port a managed platform tells the container to listen on; `CORTEX_PORT` wins." },
  {
    name: "CORTEX_URL",
    where: ".env",
    does: "The address Cortex is served at behind a domain, such as `https://cortex.example.com`. Its name is served, `https` makes the sign-in cookie Secure, and apps open at `p<port>.<name>` unless Settings, Access sets another pattern.",
  },
  { name: "CORTEX_HOSTS", where: ".env", does: "More names Cortex is served at, such as a tunnel's, space- or comma-separated. Localhost and IP addresses need none." },
  { name: "CORTEX_VAULT_PASSWORD", where: ".env", does: "The vault key. Unset, core generates one into `vault-password` in the data volume." },
  { name: "CORTEX_TS_NAME", where: ".env", does: "Machine name of the Tailscale sidecar (default `cortex`)." },
  { name: "TS_AUTHKEY", where: ".env", does: "Tailscale auth key for the sidecar. Unset, Settings, Access shows a sign-in link." },
  {
    name: "CORTEX_IP_DNS",
    where: ".env",
    does: "The DNS service behind the hostnames of apps and open ports when Cortex is opened by address (default `sslip.io`). It must resolve `<ip-dashed>.<domain>` and names under it to that IP; `nip.io` is another.",
  },
  { name: "CORTEX_DATA_DIR", where: ".env", does: "A host folder for the data volume (the database, the vault key, backups). Unset, a named volume." },
  { name: "CORTEX_WORK_DIR", where: ".env", does: "A host folder for the workspace. Unset, a named volume." },
  { name: "CORTEX_SKILLS_DIR", where: ".env", does: "A host folder for skills. Unset, a named volume." },
  {
    name: "CORTEX_SOURCE",
    where: ".env",
    does: "The build context of the image (default `.`, this checkout): another folder, or a git URL such as `https://github.com/slashtechno/cortex.git#main`.",
  },
  { name: "CORTEX_IMAGE", where: ".env", does: "The image to run, such as `ghcr.io/slashtechno/cortex:0.9.0`. Unset, the image is built from the checkout and tagged `cortex:<project>`." },
  { name: "CORTEX_PASSWORD", where: "core", does: "The password to set on first start instead of generating one." },
  { name: "CORTEX_DATA", where: "core, box", does: "The data folder (image: `/data`; development: `.dev/data`)." },
  { name: "CORTEX_BOX_URL", where: "core", does: "Where core reaches the box (compose: `http://box:8793`)." },
  { name: "CORTEX_BOX_TOKEN_FILE", where: "core", does: "File core writes the box token to." },
  {
    name: "CORTEX_TRUSTED_PROXY",
    where: ".env",
    does: "Names or addresses of fronts whose `X-Forwarded-For` and `X-Forwarded-Proto` are believed, space-separated (compose: `caddy`, the `https` profile). Without it, sign-in limits count the front's address.",
  },
  { name: "CORTEX_SKILLS", where: "core", does: "The skills folder core writes (compose: `/skills`)." },
  { name: "CORTEX_WORK", where: "core", does: "The workspace folder `cortex restore` writes to (restore profile: `/work`)." },
  { name: "CORTEX_TS_SOCKET", where: "core", does: "The Tailscale sidecar's LocalAPI socket." },
  { name: "CORTEX_TS_SERVE_DIR", where: "core", does: "Folder core writes the sidecar's `serve.json` to." },
  {
    name: "CORTEX_TS_TARGET",
    where: "core",
    does: "Core's listener for the Tailscale sidecar, which core opens when this is set (compose: `http://core-front:8081`). The tailnet app port goes to the next port. Not used by `cortex all`.",
  },
  { name: "CORTEX_WEB", where: "core", does: "The built web app (default `web/dist` in the checkout or image)." },
  { name: "CORTEX_WEB_DEV", where: "core", does: "Development only: Vite's address, which core proxies in place of the built web app." },
  { name: "CORTEX_OLLAMA_URL", where: "core", does: "Development only: seeds a first Ollama provider when there is none." },
  { name: "BOX_ROOT", where: "box", does: "The workspace folder (image: `/work`)." },
  { name: "BOX_BIND", where: "box", does: "Address the box daemon listens on." },
  { name: "BOX_PORT", where: "box", does: "Port the box daemon listens on (default `8793`). Never opened as an app." },
  { name: "BOX_TOKEN", where: "box", does: "The token core sends; `cortex all` and tests set it directly." },
  { name: "BOX_TOKEN_FILE", where: "box", does: "File the box reads core's token from." },
  { name: "BOX_IN_CONTAINER", where: "box", does: "`1` in the image; without it the development box runs commands under a sandbox where the platform has one." },
];

/** Every variable the code, the compose file, the Dockerfile and the entry script read. */
async function usedNames(): Promise<Set<string>> {
  const names = new Set<string>();
  const code = /process\.env\.([A-Z_]+)|env\("([A-Z_]+)"/g;
  const config = /\$\{?([A-Z][A-Z_]+)/g;
  for (const f of new Glob("{core,box,shared}/src/**/*.ts").scanSync(ROOT)) for (const m of (await Bun.file(join(ROOT, f)).text()).matchAll(code)) names.add((m[1] ?? m[2])!);
  for (const f of ["compose.yml", "Dockerfile", "scripts/cortex.sh"]) for (const m of (await Bun.file(join(ROOT, f)).text()).matchAll(config)) names.add(m[1]!);
  // Set by compose or the images, and Compose's own project name.
  for (const n of ["COMPOSE_PROJECT_NAME", "AGENT_BROWSER_EXECUTABLE_PATH", "BUILDPLATFORM", "TS_HOSTNAME", "TS_STATE_DIR", "TS_USERSPACE", "TS_SOCKET", "TS_SERVE_CONFIG"]) names.delete(n);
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

  out.push(
    "",
    "## Limits",
    "",
    "Settings, Limits, except `sessionDays`, which the page does not edit. Each value applies as set, within its range; the page warns past the recommended one. Token budgets are estimates at four characters a token; the context meter and compaction use the counts the model server reports.",
    "",
  );
  out.push("| Setting | Recommended | Range | What it limits |", "|---|---|---|---|");
  for (const [k, p] of Object.entries(Settings.shape)) out.push(`| \`${k}\` | ${(RECOMMENDED as Record<string, number>)[k] ?? "-"} | ${p.minValue} to ${p.maxValue} | ${cell(p.description ?? "")} |`);

  out.push("", "## Built-in tools", "", "Connection tools are added per project as `mcp__<connection>__<tool>`.", "");
  out.push("| Tool | Reruns after a crash | Description |", "|---|---|---|");
  for (const t of builtinTools().values()) out.push(`| \`${t.name}\` | ${t.replay === "safe" ? "yes" : "no"} | ${cell(toToolDef(t).description)} |`);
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
