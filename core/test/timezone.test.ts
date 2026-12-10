// The time zone: the one chosen in Settings, else the server's (TZ), else UTC; choosing one moves cron schedules to it.
import { expect, test } from "bun:test";
import { join } from "node:path";
import type { TimeZoneState } from "@cortex/shared";
import { createStore } from "../src/store/index.ts";
import { createSettings } from "../src/settings/index.ts";
import { cleanup, rig, signIn, tempDir } from "./helpers.ts";

test("a saved zone wins, then the server's when it is not UTC, then UTC", () => {
  const dir = tempDir();
  const store = createStore(join(dir, "cortex.db"));
  const was = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  const s = createSettings(store);
  expect(s.zoneState()).toEqual({ zone: "Europe/Berlin", source: "server" });
  process.env.TZ = "UTC";
  expect(s.zoneState()).toEqual({ zone: "UTC", source: "default" });
  process.env.TZ = "Etc/UTC";
  expect(s.zoneState().source).toBe("default");
  s.setTimeZone("America/New_York");
  expect(s.zoneState()).toEqual({ zone: "America/New_York", source: "saved" });
  expect(s.timeZone()).toBe("America/New_York");
  expect(() => s.setTimeZone("Mars/Olympus")).toThrow("not a time zone");
  if (was === undefined) delete process.env.TZ;
  else process.env.TZ = was;
  store.close();
  cleanup(dir);
});

test("the endpoint reads and sets the zone, refuses an unknown one, and cron schedules count their next run in the new zone", async () => {
  const r = rig([]);
  const call = await signIn(r);
  r.settings.setTimeZone("Europe/Berlin");
  const c = r.schedules.create({ title: "Brief", instruction: "Brief me.", timing: { kind: "cron", expr: "0 8 * * *" } }, { createdBy: "user" });
  const every = r.schedules.create({ title: "Stretch", instruction: "Stretch.", timing: { kind: "every", minutes: 60 } }, { createdBy: "user" });
  expect(await ((await call("GET", "/settings/timezone")).json() as Promise<TimeZoneState>)).toMatchObject({ zone: "Europe/Berlin", source: "saved" });

  const bad = await call("PUT", "/settings/timezone", { timeZone: "Nowhere/Land" });
  expect(bad.status).toBe(400);
  const changed: string[] = [];
  r.store.onChanged((resource) => changed.push(resource));
  const res = await call("PUT", "/settings/timezone", { timeZone: "Asia/Tokyo" });
  // Every open tab hears of it, not only the one that saved.
  expect(changed).toContain("zone");
  expect(await res.json()).toEqual({ zone: "Asia/Tokyo", source: "saved" });
  const next = r.schedules.get(c.id)!.nextAt!;
  expect(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", hourCycle: "h23" }).format(next)).toBe("08");
  expect(r.schedules.get(every.id)!.nextAt).toBe(every.nextAt);
  r.close();
});
