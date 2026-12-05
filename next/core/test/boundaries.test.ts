// Enforces the module map: which folder may import which. A new folder must be added here on purpose.
import { expect, test } from "bun:test";
import { Glob } from "bun";
import { dirname, join, relative } from "node:path";

const SRC = join(import.meta.dir, "../src");

const ALLOW: Record<string, string[]> = {
  store: [],
  ports: [],
  "adapters/ollama": ["ports"],
  "adapters/fake": ["ports"],
  loop: ["store", "ports"],
  tasks: ["store"],
  runner: ["store", "ports", "tasks", "loop"],
  http: ["store", "ports", "tasks", "runner"],
  main: ["*"],
};

const moduleOf = (file: string) => {
  const rel = relative(SRC, file);
  if (rel === "main.ts") return "main";
  const [a, b] = rel.split("/");
  return a === "adapters" ? `adapters/${b}` : a!;
};

test("modules import only what the module map allows", async () => {
  const bad: string[] = [];
  for await (const rel of new Glob("**/*.ts").scan(SRC)) {
    const file = join(SRC, rel);
    const from = moduleOf(file);
    const allowed = ALLOW[from];
    if (!allowed) {
      bad.push(`${rel}: module "${from}" is not in the map`);
      continue;
    }
    const src = await Bun.file(file).text();
    for (const [, spec] of src.matchAll(/from\s+"([^"]+)"/g)) {
      if (spec === "bun:sqlite" && from !== "store") bad.push(`${rel}: only store may use SQLite`);
      if (!spec!.startsWith(".")) continue;
      const to = moduleOf(join(dirname(file), spec!));
      if (to !== from && !allowed.includes("*") && !allowed.includes(to)) bad.push(`${rel}: ${from} may not import ${to}`);
    }
  }
  expect(bad).toEqual([]);
});
