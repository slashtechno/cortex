import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../../src/db/client.ts";
import { reconcileApps, resetBackoff } from "../../src/apps/supervisor.ts";
import { serveConfig, writeServeConfig } from "../../src/apps/serveConfig.ts";
import { approveApp, deleteApp, listApps, proposeApp, startApp, stopApp } from "../../src/apps/store.ts";
import { makeMemoryBox } from "../helpers/fakeRuntime.ts";

beforeEach(() => {
  db.query("DELETE FROM apps").run();
  resetBackoff();
});

const propose = (name = "Notes", port = 4000, command = "bun run server.ts") => proposeApp({ name, command, port, sessionId: "s1" });

test("a proposal waits for approval and gets a folder under /workspace/apps", () => {
  const app = propose();
  expect(app).toMatchObject({ id: "notes", status: "proposed", directory: "/workspace/apps/notes", sessionId: "s1" });
});

test("proposing the same values again changes nothing; changing the command or port asks again", () => {
  propose();
  approveApp("notes");
  expect(propose().status).toBe("running");
  expect(propose("Notes", 4000, "bun start").status).toBe("proposed");
  approveApp("notes");
  expect(propose("Notes", 4001, "bun start").status).toBe("proposed");
});

test("a port outside the range, reserved, or used by another app is refused", () => {
  expect(() => propose("a", 80)).toThrow("1024");
  expect(() => propose("a", 8104)).toThrow("belongs to Cortex");
  propose("first", 4000);
  expect(() => propose("second", 4000)).toThrow('used by the app "first"');
});

test("names with accents or non-Latin letters still make a slug", () => {
  expect(propose("Café Notes", 4200).id).toBe("cafe-notes");
  expect(propose("Привет", 4201).id).toBe("privet");
});

test("a directory outside /workspace is refused", () => {
  expect(() => proposeApp({ name: "x", command: "true", port: 4100, directory: "/workspace/../etc" })).toThrow("inside /workspace");
});

test("approve, stop, start follow the wanted state", () => {
  propose();
  expect(() => stopApp("notes")).toThrow("proposed");
  expect(approveApp("notes").status).toBe("running");
  expect(stopApp("notes").status).toBe("stopped");
  expect(startApp("notes").status).toBe("running");
});

test("reconcile starts approved apps, stops the rest, and stops deleted ones", async () => {
  const box = makeMemoryBox();
  propose("One", 4000);
  propose("Two", 4001);
  approveApp("one");
  await reconcileApps(box, 1000);
  expect([...box.running.keys()]).toEqual(["one"]);

  stopApp("one");
  approveApp("two");
  await reconcileApps(box, 2000);
  expect([...box.running.keys()]).toEqual(["two"]);

  deleteApp("two");
  await reconcileApps(box, 4000);
  expect(box.running.size).toBe(0);
});

test("a crashing app is restarted with a growing delay", async () => {
  const box = makeMemoryBox();
  propose();
  approveApp("notes");
  await reconcileApps(box, 1_000);
  const crash = () => ((box.running.get("notes")!.running = false), (box.running.get("notes")!.exitCode = 1));
  const startedAt = () => box.running.get("notes")!.running;

  crash();
  await reconcileApps(box, 2_000); // first crash: restarts at once
  expect(startedAt()).toBe(true);
  crash();
  await reconcileApps(box, 3_000); // second: waits 5 s from the previous start
  await reconcileApps(box, 4_000);
  expect(startedAt()).toBe(false);
  await reconcileApps(box, 8_000);
  expect(startedAt()).toBe(true);
});

test("the serve file lists only running apps and is rewritten only on change", () => {
  const apps = [
    { port: 4000, status: "running" as const },
    { port: 4001, status: "stopped" as const },
  ];
  const config = serveConfig(apps, "box");
  expect(config.TCP).toEqual({ "4000": { HTTPS: true } });
  expect(config.Web["${TS_CERT_DOMAIN}:4000"]!.Handlers["/"]).toEqual({ Proxy: "http://box:4000" });

  const path = join(mkdtempSync(join(tmpdir(), "ts-")), "nested", "apps.json");
  writeServeConfig(apps, "box", path);
  expect(JSON.parse(readFileSync(path, "utf-8")).TCP).toEqual({ "4000": { HTTPS: true } });
  expect(listApps()).toEqual([]);
});
