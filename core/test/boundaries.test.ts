// Enforces the module map: which folder may import which. A new folder must be added here on purpose.
import { expect, test } from "bun:test";
import { Glob } from "bun";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = join(import.meta.dir, "../..");
const SRC = join(ROOT, "core/src");

const ALLOW: Record<string, string[]> = {
  store: [],
  ports: [],
  // The URL guard, guarded fetch and HTML read as text, shared by the adapters that reach addresses a user or model chose.
  net: [],
  "adapters/ollama": ["ports"],
  "adapters/aiSdk": ["ports"],
  "adapters/decision": ["ports"],
  "adapters/mcp": ["ports", "net"],
  "adapters/mail": ["ports", "net"],
  "adapters/calendar": ["ports", "net"],
  "adapters/web": ["ports", "net"],
  "adapters/browser": ["ports", "net"],
  "adapters/fake": ["ports"],
  "adapters/boxHttp": ["ports"],
  "adapters/webPush": ["ports"],
  "adapters/skillsDir": ["ports"],
  "adapters/tailscale": ["ports"],
  settings: ["store"],
  auth: ["store", "vault"],
  vault: ["store"],
  models: ["store", "ports", "vault", "net"],
  gate: ["store", "ports"],
  tasks: ["store", "gate"],
  jobs: ["store", "ports", "tasks"],
  memories: ["store"],
  skills: ["store", "ports"],
  search: ["store"],
  schedules: ["store", "ports", "tasks"],
  push: ["store", "ports", "vault", "net"],
  browser: ["ports"],
  tools: ["store", "ports", "jobs", "vault", "gate", "memories", "skills", "schedules", "browser", "search"],
  connections: ["store", "ports", "vault", "net", "tools"],
  link: ["ports"],
  userBrowser: ["store", "ports", "browser", "tools"],
  loop: ["store", "ports", "gate", "tools", "memories", "net"],
  sources: ["store", "gate", "loop", "tools", "schedules"],
  runner: ["store", "ports", "tasks", "gate", "loop"],
  lifecycle: ["store", "ports", "vault"],
  projects: ["store", "ports", "lifecycle"],
  apps: ["store", "ports"],
  access: ["store", "ports", "apps"],
  system: ["store", "ports", "models", "access"],
  http: [
    "browser",
    "store",
    "ports",
    "tasks",
    "runner",
    "auth",
    "settings",
    "jobs",
    "lifecycle",
    "projects",
    "models",
    "connections",
    "link",
    "vault",
    "memories",
    "skills",
    "search",
    "schedules",
    "push",
    "apps",
    "access",
    "system",
  ],
  cli: ["store", "auth", "lifecycle", "system"],
  wire: [
    "browser",
    "store",
    "skills",
    "ports",
    "net",
    "settings",
    "vault",
    "models",
    "connections",
    "link",
    "userBrowser",
    "tasks",
    "jobs",
    "runner",
    "lifecycle",
    "projects",
    "tools",
    "memories",
    "search",
    "schedules",
    "sources",
    "push",
    "gate",
    "loop",
    "apps",
    "access",
    "auth",
    "system",
  ],
  main: ["*"],
};

const moduleOf = (file: string) => {
  const rel = relative(SRC, file);
  if (rel === "main.ts") return "main";
  if (rel === "cli.ts") return "cli";
  if (rel === "wire.ts") return "wire";
  const [a, b] = rel.split("/");
  return a === "adapters" ? `adapters/${b}` : a!;
};

const imports = (src: string) => [...src.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map((m) => m[1]!);

test("core modules import only what the module map allows", async () => {
  const bad: string[] = [];
  for await (const rel of new Glob("**/*.ts").scan(SRC)) {
    const file = join(SRC, rel);
    const from = moduleOf(file);
    const allowed = ALLOW[from];
    if (!allowed) {
      bad.push(`${rel}: module "${from}" is not in the map`);
      continue;
    }
    for (const spec of imports(await Bun.file(file).text())) {
      if (spec === "bun:sqlite" && from !== "store") bad.push(`${rel}: only store may use SQLite`);
      if (!spec.startsWith(".")) continue;
      const to = moduleOf(join(dirname(file), spec));
      if (to !== from && !allowed.includes("*") && !allowed.includes(to)) bad.push(`${rel}: ${from} may not import ${to}`);
    }
  }
  expect(bad).toEqual([]);
});

test("shared imports nothing from the repo; box, web and extension import only shared", async () => {
  const bad: string[] = [];
  for (const ws of ["shared", "box", "web", "extension"]) {
    const dir = join(ROOT, ws);
    for await (const rel of new Glob("{src,test}/**/*.{ts,tsx}").scan(dir)) {
      const file = join(dir, rel);
      for (const spec of imports(await Bun.file(file).text())) {
        if (spec.startsWith("@cortex/") && (ws === "shared" || spec !== "@cortex/shared")) bad.push(`${ws}/${rel}: imports ${spec}`);
        if (spec.startsWith(".") && !resolve(dirname(file), spec).startsWith(`${dir}/`)) bad.push(`${ws}/${rel}: reaches outside ${ws}/ with ${spec}`);
      }
    }
  }
  expect(bad).toEqual([]);
});
