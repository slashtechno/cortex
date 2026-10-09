// The runtime port keeps the agent runtime swappable: only the adapter's folder may import its packages, and the
// rest of Cortex never sees a runtime's types.
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(import.meta.dir, "../../src");
const RUNTIME_PACKAGES = /from ["'](@earendil-works\/|@mariozechner\/|eve["'/]|@openai\/agents|@anthropic-ai\/claude-agent-sdk)/;

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (name.endsWith(".ts")) yield path;
  }
}

test("only runtime/piDurable imports a runtime package", () => {
  const offenders = [...files(SRC)]
    .filter((f) => !relative(SRC, f).startsWith("runtime/piDurable/"))
    .filter((f) => RUNTIME_PACKAGES.test(readFileSync(f, "utf-8")))
    .map((f) => relative(SRC, f));
  expect(offenders).toEqual([]);
});

test("the port is eight-ish methods with no runtime types in it", () => {
  const port = readFileSync(join(SRC, "runtime/port.ts"), "utf-8");
  expect(port).not.toMatch(/@earendil-works|pi-durable|pi-ai/);
});

test("the web reads only ChatView, never a runtime's entry shapes", () => {
  const web = join(SRC, "../../web/app");
  const offenders = [...files(web)].filter((f) => /pi\.(assistant|tool-result|user)\b|@earendil-works/.test(readFileSync(f, "utf-8"))).map((f) => relative(web, f));
  expect(offenders).toEqual([]);
});
