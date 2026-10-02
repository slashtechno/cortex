import { describe, expect, test } from "bun:test";
import { scanForRedFlags } from "../../src/skills/staticRedFlags.ts";

const patternsOf = (source: string) => scanForRedFlags(source, []).map((f) => f.pattern);

describe("staticRedFlags module imports", () => {
  test.each([
    ['import fs from "node:fs";', "node:fs"],
    ['import { readFile } from "fs/promises";', "node:fs"],
    ['const fs = require("node:fs");', "node:fs"],
    ['const fs = await import("node:fs");', "node:fs"],
    ['await import("fs/promises")', "node:fs"],
    ['import "node:net";', "node:net"],
    ['const { spawn } = await import("node:child_process");', "node:child_process"],
  ])("%s", (source, pattern) => {
    expect(patternsOf(source)).toContain(pattern);
  });

  test("a module whose name merely contains fs is not flagged", () => {
    expect(patternsOf('import x from "./fs-helpers.ts";')).toEqual([]);
  });
});

describe("staticRedFlags Bun and process access", () => {
  test.each([
    ['Bun.spawn(["ls"])', "Bun.spawn/$"],
    ["Bun.spawnSync(['ls'])", "Bun.spawn/$"],
    ["await Bun.$`ls`", "Bun.spawn/$"],
    ['await Bun.file("/etc/passwd").text()', "Bun.file/write"],
    ['await Bun.write("/tmp/x", "y")', "Bun.file/write"],
    ["const k = process.env.CORTEX_VAULT_PASSWORD;", "process.env"],
    ["await import(moduleName)", "dynamic-import"],
    ['await import("https://example.com/x.js".replace("a", "b"))', "dynamic-import"],
  ])("%s", (source, pattern) => {
    expect(patternsOf(source)).toContain(pattern);
  });

  test("a dynamic import of a literal local path is not flagged", () => {
    expect(patternsOf('const m = await import("./helper.ts");')).toEqual([]);
  });
});
