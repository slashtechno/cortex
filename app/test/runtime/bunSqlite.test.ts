import { describe, expect, it } from "bun:test";
import { registerStorageConformance } from "@earendil-works/pi-durable/testing";
import { openBunSqliteStorage } from "../../src/runtime/piDurable/bunSqlite.ts";

registerStorageConformance({ describe, expect: expect as never, it }, "bun:sqlite storage", async (use) => {
  const storage = await openBunSqliteStorage(":memory:");
  try {
    await use(storage);
  } finally {
    await storage.close();
  }
});
