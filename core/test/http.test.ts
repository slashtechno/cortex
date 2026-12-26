import { expect, test } from "bun:test";
import { rig, signIn } from "./helpers.ts";

test("only known hosts are served, and state-changing requests need Cortex's own origin", async () => {
  await using r = rig([]);
  const post = (origin: string) => r.api.request("http://localhost/api/auth/logout", { method: "POST", headers: { host: "localhost", origin } });
  expect((await post("https://evil.example")).status).toBe(403);
  // Another program's page on this host carries the session cookie too.
  expect((await post("http://localhost:3000")).status).toBe(403);
  expect((await post("http://localhost")).status).toBe(204);
  // A rebinding page: its own name in both Host and Origin, resolved to this machine.
  expect((await r.api.request("http://attacker.example/api/health/live", { headers: { host: "attacker.example:8792" } })).status).toBe(421);
  expect((await r.api.request("http://localhost/api/health/live", { headers: { host: "localhost:5173" } })).status).toBe(200);
});

test("readiness reports the database and the box", async () => {
  await using r = rig([]);
  const ok = await r.api.request("http://localhost/api/health/ready", { headers: { host: "localhost" } });
  expect(await ok.json()).toEqual({ ok: true, database: true, box: true });
  r.box.listeners = async () => {
    throw new Error("down");
  };
  const down = await r.api.request("http://localhost/api/health/ready", { headers: { host: "localhost" } });
  expect(down.status).toBe(503);
  expect(await down.json()).toMatchObject({ box: false });
});

test("the stream says a task is gone: when it opens on a deleted one, and as the task or its project is deleted", async () => {
  await using r = rig([]);
  const call = await signIn(r);
  const project = r.store.createProject({ slug: "garden", name: "Garden" });
  const task = r.store.createTask({ model: "fake" });
  const owned = r.store.createTask({ model: "fake", projectId: project.id });
  /** Opens the task's stream; the answer reads on until a frame of this type. */
  const open = async (id: string) => {
    const reader = (await call("GET", `/stream?task=${id}`)).body!.pipeThrough(new TextDecoderStream()).getReader();
    return async (type: string) => {
      for (let seen = ""; ; ) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`The stream ended without ${type}: ${seen}`);
        seen += value;
        if (seen.includes(`{"type":"${type}"`)) return type === "gone" && reader.cancel();
      }
    };
  };
  for (const [id, remove] of [
    [task.id, () => r.store.deleteTask(task.id)],
    [owned.id, () => r.store.deleteProject(project.id)],
  ] as const) {
    const until = await open(id);
    await until("snapshot");
    remove();
    await until("gone");
    await (await open(id))("gone");
  }
});
