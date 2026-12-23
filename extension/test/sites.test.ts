import { beforeEach, expect, test } from "bun:test";
import { createSites } from "../src/sites.ts";

let disk: Record<string, unknown>;
const area = (stored: () => Record<string, unknown>) => ({ get: async () => stored(), set: async (v: object) => void Object.assign(stored(), v) });
beforeEach(() => {
  disk = { sites: ["cortex.example.com", "mail.example.com"], cortex: { url: "https://cortex.example.com:8443", name: "laptop" } };
  const memory = {};
  (globalThis as { chrome?: unknown }).chrome = { storage: { local: area(() => disk), session: area(() => memory) } };
});

test("the connected Cortex's own address is never a site, even one allowed before it was connected", async () => {
  const sites = createSites();
  await sites.load();
  await sites.allow("cortex.example.com", "always");
  await sites.allow("cortex.example.com", "now");
  expect([sites.always(), sites.now()]).toEqual([["mail.example.com"], []]);
  expect([sites.open("cortex.example.com"), sites.site("https://cortex.example.com/x"), sites.allows("https://cortex.example.com/settings")]).toEqual([false, null, false]);
});

test("a site allowed for now ends with the last tab that used it, not when a tab moves on, and is never saved", async () => {
  const sites = createSites();
  await sites.load();
  await sites.allow("docs.example.com", "now");
  await sites.left(9);
  await sites.used(1, "https://docs.example.com/a");
  await sites.used(2, "https://docs.example.com/b");
  await sites.used(1, "https://mail.example.com/");
  await sites.left(1);
  expect(sites.allows("https://docs.example.com/")).toBe(true);
  await sites.left(2);
  expect(sites.allows("https://docs.example.com/")).toBe(false);
  await sites.allow("docs.example.com", "now");
  await sites.allow("later.example.com", "now");
  await sites.unused("docs.example.com");
  expect(sites.now()).toEqual(["later.example.com"]);
  expect(disk.sites).not.toContain("docs.example.com");
});
