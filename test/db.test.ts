import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { getSetting, openDb, setSetting } from "../server/db.ts";

test("settings are still there after a restart, and two Cortexes cannot share a folder", () => {
  const folder = mkdtempSync(join(tmpdir(), "cortex-"));
  const first = openDb(folder);
  setSetting(first, "pouch", { url: "https://pouch.example.com" });
  assert.throws(() => openDb(folder), /locked/);
  first.close();
  assert.deepEqual(getSetting(openDb(folder), "pouch"), { url: "https://pouch.example.com" });
});
