import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openDb } from "../server/db.ts";

test("two Cortexes cannot run the same sessions twice by sharing a folder", () => {
  const folder = mkdtempSync(join(tmpdir(), "cortex-"));
  const first = openDb(folder);
  assert.throws(() => openDb(folder), /locked/);
  first.close();
  openDb(folder).close();
});
