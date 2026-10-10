import { beforeEach, expect, test } from "bun:test";
import { db } from "../../src/db/client.ts";
import { getApp } from "../../src/apps/store.ts";
import { appTools } from "../../src/runtime/tools/apps.ts";

const propose = appTools.find((t) => t.name === "propose_app")!;
const ctx = { sessionId: "s1" } as Parameters<typeof propose.run>[1];

beforeEach(() => db.query("DELETE FROM apps").run());

test("propose_app records a proposal for the chat and reports it is waiting", async () => {
  const result = await propose.run({ name: "Todo", command: "bun server.ts", port: 5000 }, ctx);
  expect(JSON.parse(result.text!)).toMatchObject({ id: "todo", status: "proposed", directory: "/workspace/apps/todo" });
  expect(getApp("todo")).toMatchObject({ status: "proposed", sessionId: "s1" });
});

test("propose_app refuses a reserved port with the reason", async () => {
  await expect(propose.run({ name: "Todo", command: "bun server.ts", port: 8103 }, ctx)).rejects.toThrow("belongs to Cortex");
});

test("list_apps may be replayed after a crash; propose_app is not marked safe", () => {
  expect(appTools.find((t) => t.name === "list_apps")!.replay).toBe("safe");
  expect(propose.replay).not.toBe("safe");
});
