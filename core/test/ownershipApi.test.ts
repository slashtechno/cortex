// The ownership routes: projects, move, impact, files with safe headers, Trash and settings.
import { expect, test } from "bun:test";
import { RECOMMENDED_LIMITS } from "@cortex/shared";
import { rig, signIn } from "./helpers.ts";

async function signedIn() {
  const r = rig([]);
  return { r, call: await signIn(r) };
}

test("projects can be created, renamed, shown with their impact and deleted; Home cannot", async () => {
  const { r, call } = await signedIn();
  await using _ = r;
  const created = await call("POST", "/projects", { name: "Garden plan" });
  expect(created.status).toBe(201);
  const p = await created.json();
  expect(p).toMatchObject({ slug: "garden-plan", name: "Garden plan" });
  expect((await call("POST", "/projects", { name: "" })).status).toBe(400);
  expect(await (await call("PATCH", `/projects/${p.id}`, { name: "Garden" })).json()).toMatchObject({ name: "Garden", slug: "garden-plan" });
  const t = await (await call("POST", "/tasks", { model: "fake", projectId: p.id })).json();
  expect((await call("POST", "/tasks", { model: "fake", projectId: "p_nope" })).status).toBe(404);
  r.box.files.set(`projects/garden-plan/${t.id}/beds.md`, "12345");
  expect(await (await call("POST", "/delete/impact", { projects: [p.id] })).json()).toEqual({ tasks: 1, apps: [], runningJobs: 0, files: 1, bytes: 5, notes: 0 });
  expect(await (await call("POST", "/tasks/move", { ids: [t.id, "t_gone"], projectId: "p_home" })).json()).toMatchObject({ count: 1, failed: [{ error: "No such task or project." }] });
  expect(r.box.files.has(`projects/home/${t.id}/beds.md`)).toBe(true);
  expect((await call("POST", "/delete", { projects: [p.id] })).status).toBe(204);
  expect((await call("POST", "/delete", { projects: ["p_home"] })).status).toBe(409);
  expect((await (await call("GET", "/projects")).json()).map((x: { slug: string }) => x.slug)).toEqual(["home"]);
});

test("files are listed and served so a browser never runs them, and only under projects/", async () => {
  const { r, call } = await signedIn();
  await using _ = r;
  r.box.files.set("projects/home/shared/page.html", '<script>alert(1)</script><a href="https://example.com/a">out</a><a href="#top">up</a>');
  r.box.files.set("projects/home/shared/pic.png", "png");
  const list = await (await call("GET", "/files?path=projects/home/shared")).json();
  expect(list.entries.map((e: { name: string }) => e.name).sort()).toEqual(["page.html", "pic.png"]);
  const html = await call("GET", "/files/raw?path=projects/home/shared/page.html");
  expect(html.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(html.headers.get("x-content-type-options")).toBe("nosniff");
  expect(html.headers.get("content-security-policy")).toStartWith("sandbox");
  expect((await call("GET", "/files/raw?path=projects/home/shared/pic.png")).headers.get("content-type")).toBe("image/png");
  // HTML renders only when a preview asks for it, still sandboxed.
  const shown = await call("GET", "/files/raw?path=projects/home/shared/page.html&render=1");
  expect([shown.headers.get("content-type"), shown.headers.get("content-security-policy")?.split(";")[0]]).toEqual(["text/html; charset=utf-8", "sandbox allow-popups allow-popups-to-escape-sandbox"]);
  // The frame shows only Cortex, so a link elsewhere opens a tab.
  expect(await shown.text()).toContain('<a href="https://example.com/a" target="_blank" rel="noreferrer">out</a><a href="#top">up</a>');
  expect((await call("GET", "/files/raw?path=projects/home/shared/page.html&download=1")).headers.get("content-disposition")).toStartWith("attachment");
  expect(html.headers.get("content-disposition")).toBe("inline; filename=page.html");
  // A name with a quote, a space and letters outside ASCII is quoted, with the full name in the extended form.
  r.box.files.set('projects/home/shared/żółw "1".txt', "x");
  const odd = await call("GET", `/files/raw?path=${encodeURIComponent('projects/home/shared/żółw "1".txt')}&download=1`);
  expect(odd.headers.get("content-disposition")).toBe(`attachment; filename="???w \\"1\\".txt"; filename*=UTF-8''%C5%BC%C3%B3%C5%82w%20%221%22.txt`);
  expect((await call("GET", "/files?path=.cortex")).status).toBe(403);
  expect((await call("GET", "/files?path=projects/../.cortex")).status).toBe(403);
  const trashed = await (await call("DELETE", "/files?path=projects/home/shared/page.html")).json();
  expect((await (await call("GET", "/trash")).json()).entries.map((e: { id: string }) => e.id)).toEqual([trashed.id]);
  expect(await (await call("POST", "/trash/restore", { id: trashed.id })).json()).toEqual({ path: "projects/home/shared/page.html" });
  await call("DELETE", "/files?path=projects/home/shared/pic.png");
  expect(await (await call("POST", "/trash/empty", {})).json()).toEqual({ removed: 1 });
});

test("running commands are listed, which the user can stop and whose log can be read; settings save with their recommended values", async () => {
  const { r, call } = await signedIn();
  await using _ = r;
  const t = r.store.createTask({ model: "fake" });
  await r.jobs.start(t, { id: "j_api00001", command: "npm run dev", cwd: `projects/home/${t.id}` });
  r.box.boxJobs.get("j_api00001")!.log = "ready on 5173\n";
  await r.jobs.start(t, { id: "j_api00002", command: "bun serve.ts", cwd: ".", app: { name: "notes", port: 8000 } });
  expect(await (await call("GET", "/jobs")).json()).toMatchObject([{ id: "j_api00001", command: "npm run dev", taskId: t.id }]);
  expect(await (await call("GET", "/jobs/j_api00001/log?from=0")).json()).toMatchObject({ text: "ready on 5173\n" });
  expect(await (await call("POST", "/jobs/j_api00001/stop")).json()).toEqual({ state: "stopped" });
  expect(await (await call("GET", "/jobs")).json()).toEqual([]);
  expect((await call("POST", "/jobs/j_none/stop")).status).toBe(404);
  const s = await (await call("GET", "/settings")).json();
  // A fresh database's defaults, from the migrations, are the recommended values.
  expect(s.values).toEqual(RECOMMENDED_LIMITS);
  expect((await (await call("PATCH", "/settings", { trashDays: 7 })).json()).values).toMatchObject({ trashDays: 7 });
  expect((await call("PATCH", "/settings", { trashDays: 0 })).status).toBe(400);
  expect((await call("PATCH", "/settings", { compactAt: 99 })).status).toBe(400);
});

test("files can be uploaded, put in a new folder, renamed, moved and copied, only inside a project's folders", async () => {
  const { r, call } = await signedIn();
  await using _ = r;
  const t = await (await call("POST", "/tasks", { model: "fake" })).json();
  const dir = `projects/home/${t.id}`;
  const put = (path: string, text: string, extra = "") => call("PUT", `/files/raw?path=${encodeURIComponent(path)}${extra}`, text);
  expect(await (await put(`${dir}/in/a.txt`, "hello")).json()).toEqual({ path: `${dir}/in/a.txt`, size: 5, created: true });
  expect(await (await put(`${dir}/in/.gitkeep`, "")).json()).toMatchObject({ size: 0, created: true });
  expect((await put(`${dir}/in/a.txt`, "again")).status).toBe(409);
  expect(await (await put(`${dir}/in/a.txt`, "again", "&exists=replace")).json()).toMatchObject({ created: false });
  for (const bad of ["projects/home/a.txt", "projects/nope/shared/a.txt", "projects/home/t_missing/a.txt", "skills/a.md", ".trash/a"]) expect((await put(bad, "x")).status).toBe(403);

  expect((await call("POST", "/files/folder", { path: "projects/home/shared/reports" })).status).toBe(200);
  expect((await call("POST", "/files/folder", { path: "projects/home/shared/reports" })).status).toBe(403);
  expect((await call("POST", "/files/move", { from: `${dir}/in/a.txt`, to: `${dir}/in/b.txt` })).status).toBe(200);
  expect((await call("POST", "/files/copy", { from: `${dir}/in/b.txt`, to: "projects/home/shared/reports/b.txt" })).status).toBe(200);
  expect(r.box.files.get("projects/home/shared/reports/b.txt")).toBe("again");
  expect(r.box.files.has(`${dir}/in/b.txt`)).toBe(true);
  expect((await call("POST", "/files/copy", { from: `${dir}/in/b.txt`, to: "projects/home/shared/reports/b.txt" })).status).toBe(409);
  expect((await call("POST", "/files/move", { from: dir, to: "projects/home/shared/taken" })).status).toBe(403);
  expect((await call("POST", "/files/move", { from: "projects/home/shared", to: `${dir}/shared` })).status).toBe(403);
  expect((await call("POST", "/files/move", { from: `${dir}/in/b.txt`, to: "projects/home/b.txt" })).status).toBe(403);
});

test("only an upload may carry a large body", async () => {
  const { r, call } = await signedIn();
  await using _ = r;
  expect((await call("POST", "/files/folder", { path: `projects/home/shared/${"x".repeat(9 * 1024 * 1024)}` })).status).toBe(413);
});
