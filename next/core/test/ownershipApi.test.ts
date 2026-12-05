// The ownership routes: projects, move, impact, files with safe headers, Trash, Activity and settings.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { ensurePassword } from "../src/auth/index.ts";
import { rig } from "./helpers.ts";

async function signedIn() {
  const r = rig([]);
  await ensurePassword(r.store, join(r.dir, "pw"), "pw");
  const res = await r.api.request("http://localhost/api/auth/login", { method: "POST", headers: { host: "localhost", "content-type": "application/json" }, body: JSON.stringify({ password: "pw" }) });
  const H = { host: "localhost", "content-type": "application/json", cookie: res.headers.get("set-cookie")!.split(";")[0]! };
  const call = (method: string, path: string, body?: object) => r.api.request(`http://localhost/api${path}`, { method, headers: H, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { r, call };
}

test("projects can be created, renamed, shown with their impact and deleted; Home cannot", async () => {
  const { r, call } = await signedIn();
  const created = await call("POST", "/projects", { name: "Garden plan" });
  expect(created.status).toBe(201);
  const p = await created.json();
  expect(p).toMatchObject({ slug: "garden-plan", name: "Garden plan" });
  expect((await call("POST", "/projects", { name: "" })).status).toBe(400);
  expect(await (await call("PATCH", `/projects/${p.id}`, { name: "Garden" })).json()).toMatchObject({ name: "Garden", slug: "garden-plan" });
  const t = await (await call("POST", "/tasks", { model: "fake", projectId: p.id })).json();
  expect((await call("POST", "/tasks", { model: "fake", projectId: "p_nope" })).status).toBe(404);
  r.box.files.set(`projects/garden-plan/${t.id}/beds.md`, "12345");
  expect(await (await call("GET", `/projects/${p.id}/impact`)).json()).toEqual({ tasks: 1, jobs: 0, runningJobs: 0, files: 1, bytes: 5 });
  expect((await call("POST", `/tasks/${t.id}/move`, { projectId: "p_home" })).status).toBe(204);
  expect(r.box.files.has(`projects/home/${t.id}/beds.md`)).toBe(true);
  expect((await call("DELETE", `/projects/${p.id}`)).status).toBe(204);
  expect((await call("DELETE", "/projects/p_home")).status).toBe(409);
  expect((await (await call("GET", "/projects")).json()).map((x: { slug: string }) => x.slug)).toEqual(["home"]);
  r.close();
});

test("files are listed and served so a browser never runs them, and only under projects/", async () => {
  const { r, call } = await signedIn();
  r.box.files.set("projects/home/shared/page.html", "<script>alert(1)</script>");
  r.box.files.set("projects/home/shared/pic.png", "png");
  const list = await (await call("GET", "/files?path=projects/home/shared")).json();
  expect(list.entries.map((e: { name: string }) => e.name).sort()).toEqual(["page.html", "pic.png"]);
  const html = await call("GET", "/files/raw?path=projects/home/shared/page.html");
  expect(html.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(html.headers.get("x-content-type-options")).toBe("nosniff");
  expect(html.headers.get("content-security-policy")).toStartWith("sandbox");
  expect((await call("GET", "/files/raw?path=projects/home/shared/pic.png")).headers.get("content-type")).toBe("image/png");
  expect((await call("GET", "/files/raw?path=projects/home/shared/page.html&download=1")).headers.get("content-disposition")).toStartWith("attachment");
  expect((await call("GET", "/files?path=.cortex")).status).toBe(403);
  expect((await call("GET", "/files?path=projects/../.cortex")).status).toBe(403);
  const trashed = await (await call("DELETE", "/files?path=projects/home/shared/page.html")).json();
  expect((await (await call("GET", "/trash")).json()).entries.map((e: { id: string }) => e.id)).toEqual([trashed.id]);
  expect(await (await call("POST", "/trash/restore", { id: trashed.id })).json()).toEqual({ path: "projects/home/shared/page.html" });
  await call("DELETE", "/files?path=projects/home/shared/pic.png");
  expect(await (await call("POST", "/trash/empty", {})).json()).toEqual({ removed: 1 });
  r.close();
});

test("Activity lists jobs, which the user can stop and whose log can be read; settings save with their recommended values", async () => {
  const { r, call } = await signedIn();
  const t = r.store.createTask({ model: "fake" });
  await r.jobs.start(t, { id: "j_api00001", command: "npm run dev", cwd: `projects/home/${t.id}` });
  r.box.boxJobs.get("j_api00001")!.log = "ready on 5173\n";
  const a = await (await call("GET", "/activity")).json();
  expect(a.jobs).toMatchObject([{ id: "j_api00001", command: "npm run dev", state: "running", taskId: t.id, taskTitle: expect.any(String) }]);
  expect(await (await call("GET", "/jobs/j_api00001/log?from=0")).json()).toMatchObject({ text: "ready on 5173\n" });
  expect(await (await call("POST", "/jobs/j_api00001/stop")).json()).toEqual({ state: "stopped" });
  expect((await call("POST", "/jobs/j_none/stop")).status).toBe(404);
  const s = await (await call("GET", "/settings")).json();
  expect(s.recommended).toEqual({ jobsPerTask: 10, jobMinutes: 30, jobLogMb: 50, jobRunsInARow: 5, trashDays: 30 });
  expect((await (await call("PATCH", "/settings", { jobsPerTask: 20, trashDays: 7 })).json()).values).toMatchObject({ jobsPerTask: 20, trashDays: 7 });
  expect((await call("PATCH", "/settings", { jobsPerTask: 0 })).status).toBe(400);
  r.close();
});
