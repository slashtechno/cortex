// The mock API keeps the contract's shapes, so the pages that run against it also run against `app`.
import { expect, test } from "bun:test";

process.env.MOCK_PORT = "8199";
await import("./server.ts");
const base = "http://localhost:8199/api";
const get = async (path: string) => (await fetch(base + path)).json() as Promise<any>;
const send = (method: string, path: string, body?: unknown) =>
  fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

test("the vault lists a command switch and last use for every key, and the switch can change", async () => {
  const { keys } = await get("/vault");
  expect(keys.every((k: any) => typeof k.shell === "boolean" && "lastUsedAt" in k)).toBe(true);
  const off = await (await send("PUT", "/vault/IMAP_PASS/shell", { enabled: false })).json();
  expect(off.shell).toBe(false);
  expect((await send("PUT", "/vault/NOPE/shell", { enabled: true })).status).toBe(404);
});

test("tools carry the policy that applies and their own setting; a clear follows the service again", async () => {
  const { tools } = await get("/mcp/servers/notion/tools");
  expect(tools.find((t: any) => t.name === "notion-create-pages")).toMatchObject({ readOnly: false, policy: "ask", override: null });
  expect(tools.find((t: any) => t.name === "notion-delete-pages")).toMatchObject({ policy: "deny", override: "deny" });
  await send("PATCH", "/mcp/servers/notion/tools/notion-create-pages", { policy: "auto" });
  expect((await get("/mcp/servers/notion/tools")).tools.find((t: any) => t.name === "notion-create-pages").policy).toBe("auto");
  await send("PATCH", "/mcp/servers/notion/tools/notion-create-pages", { policy: null });
  expect((await get("/mcp/servers/notion/tools")).tools.find((t: any) => t.name === "notion-create-pages").override).toBeNull();
});

test("a running chat refuses to move and a finished one moves into a project", async () => {
  expect((await send("PUT", "/sessions/s-running/project", { projectId: "p-site" })).status).toBe(409);
  expect((await (await send("PUT", "/sessions/s-done/project", { projectId: "p-essay" })).json()).projectId).toBe("p-essay");
  expect((await send("PUT", "/sessions/s-done/project", { projectId: "nope" })).status).toBe(404);
});

test("the stream starts with a full patch of the chat's view", async () => {
  const res = await fetch(`${base}/sessions/s-waiting/stream`);
  const reader = res.body!.getReader();
  let text = "";
  while (!text.includes("\n\n")) text += new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  const patch = JSON.parse(text.split("data: ")[1]!.split("\n")[0]!);
  expect(patch.from).toBe(0);
  expect(patch.meta.status).toBe("WAITING_FOR_CONFIRMATION");
  expect(patch.items.some((i: any) => i.kind === "approval" && i.state === "pending")).toBe(true);
});

test("jobs carry a mode and a project", async () => {
  const jobs = await get("/jobs");
  expect(jobs.every((j: any) => ["strict", "auto"].includes(j.mode) && "projectId" in j)).toBe(true);
});
