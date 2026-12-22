import { expect, test } from "bun:test";
import { createSites } from "../src/sites.ts";

test("the connected Cortex's own address is never a site, even one allowed before it was connected", async () => {
  const stored: Record<string, unknown> = { sites: ["cortex.example.com", "mail.example.com"], cortex: { url: "https://cortex.example.com:8443", name: "laptop" } };
  (globalThis as { chrome?: unknown }).chrome = { storage: { local: { get: async () => stored, set: async (v: object) => void Object.assign(stored, v) } } };
  const sites = createSites();
  await sites.load();
  await sites.allow("cortex.example.com");
  expect(sites.list()).toEqual(["mail.example.com"]);
  expect([sites.open("cortex.example.com"), sites.allows("https://cortex.example.com/settings"), sites.allows("https://mail.example.com/")]).toEqual([false, false, true]);
});
