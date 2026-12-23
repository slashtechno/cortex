// Deleting is fast on a long log, and leaves nothing that names what was deleted: rows, search text, notifications or an open browser.
import { expect, test } from "bun:test";
import type { Store } from "../src/store/index.ts";
import { fakeBox } from "../src/adapters/fake/box.ts";
import { fakeBrowser } from "../src/adapters/fake/browser.ts";
import { rig, signIn, waiting } from "./helpers.ts";

/** Every "table.column" that holds one of these texts, in every table there is, so a new table is covered too. */
function holding(store: Store, texts: string[]): string[] {
  const { db } = store;
  const tables = db.query<{ name: string }, []>("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
  return tables.flatMap(({ name }) =>
    db
      .query<{ name: string }, [string]>("SELECT name FROM pragma_table_info(?)")
      .all(name)
      .filter((c) => texts.some((t) => db.query(`SELECT 1 FROM "${name}" WHERE instr(CAST("${c.name}" AS TEXT), ?) LIMIT 1`).get(t)))
      .map((c) => `${name}.${c.name}`),
  );
}

test("a 100,000-event task deletes in one fast cascade", async () => {
  const r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  const run = r.store.queueRun(t.id, "message");
  r.store.tx(() => {
    for (let i = 0; i < 100_000; i++) r.store.append(t.id, "notice", { source: "system", text: `line ${i}` }, i % 1000 === 0 ? run.id : null);
  });
  r.store.createAction({ taskId: t.id, runId: run.id, callId: "c", tool: "bash", args: {}, seq: 1, reason: "test" });
  expect(r.store.db.query<{ n: number }, []>("SELECT count(*) AS n FROM events").get()!.n).toBe(100_000);
  const t0 = performance.now();
  await r.lifecycle.delete({ tasks: [t.id] });
  const ms = performance.now() - t0;
  for (const table of ["tasks", "runs", "events", "actions", "request_ids"])
    expect([table, r.store.db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}${table === "tasks" ? " WHERE kind != 'home'" : ""}`).get()!.n]).toEqual([table, 0]);
  expect(ms).toBeLessThan(1500);
  r.close();
}, 30_000);

for (const by of ["task", "project"] as const)
  test(`deleting a ${by} leaves nothing anywhere that names it or its child, closes its browser and clears its notification`, async () => {
    const browser = fakeBrowser({ "https://shop.example/": "Shop" });
    const r = rig(
      [
        { text: "", calls: [{ tool: "browser", args: { action: "open", url: "https://shop.example/" } }] },
        { text: "", calls: [{ tool: "bash", args: { command: "rm -rf build" } }] },
      ],
      { browser },
    );
    const { store } = r;
    const phone = await signIn(r);
    await phone("PUT", "/push", {
      endpoint: "https://web.push.apple.com/QGx3",
      keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
    });
    const p = await r.projects.create("Garden");
    const t = store.createTask({ projectId: p.id, model: "fake", mode: "strict" });
    const child = store.createTask({ projectId: p.id, model: "fake", parentId: t.id });
    r.send(t.id, "zebrafinch please");
    await waiting(store, t.id);
    await Bun.sleep(20);
    store.append(child.id, "message.assistant", { text: "zebrafinch found", toolCalls: [], reasoning: "" } as never);
    store.createJob({ id: "j_gone", projectId: p.id, taskId: child.id, command: "true", logPath: `jobs/j_gone.log` });
    store.createNote({ projectId: "p_home", kind: "fact", text: "Likes tea", origin: "agent", kept: true, sourceTaskId: child.id, sourceSeq: 1 });
    store.suggestSkill({ name: "tea", text: "tea", files: {}, sourceTaskId: t.id });
    const secretId = r.secrets.set("TOKEN", "v");
    store.recordSecretUse({ secretId, taskId: t.id, tool: "bash", callId: "c" });
    const timing = { kind: "once", at: Date.now() + 3_600_000 } as const;
    r.schedules.create({ title: "Follow up", instruction: "Look", timing, targetTaskId: t.id }, { createdBy: "user" });
    const gone = [t.id, child.id, "j_gone", "zebrafinch", ...(by === "project" ? [p.id] : [])];
    expect(holding(store, gone)).toContain("devices.push_tags");
    expect(holding(store, gone)).toContain("schedules.target_task_id");

    await r.lifecycle.delete(by === "task" ? { tasks: [t.id] } : { projects: [p.id] });
    await Bun.sleep(20);

    // The search index drops deleted words nightly.
    store.tidySearch();
    expect(holding(store, gone)).toEqual([]);
    expect(store.db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    for (const fts of ["chat_fts", "chat_tri", "notes_fts"]) store.db.run(`INSERT INTO ${fts}(${fts}, rank) VALUES ('integrity-check', 1)`);
    expect(browser.calls.at(-1)).toBe(`${t.id} close`);
    // What it saved for the user stays.
    expect(store.projectNotes(["p_home"]).map((n) => n.text)).toEqual(["Likes tea"]);
    await r.close();
  });

test("a delete while the box is away succeeds, and the reconciler removes the files when it is back", async () => {
  const box = fakeBox();
  const r = rig([], { box });
  const t = r.store.createTask({ model: "fake" });
  const path = `projects/home/${t.id}`;
  await box.fs({ op: "write", cwd: path, path: "notes.md", content: "x" });
  const { procs } = box;
  box.procs = async () => {
    throw new Error("the box is not reachable");
  };
  await r.lifecycle.delete({ tasks: [t.id] });
  expect(r.store.task(t.id)).toBeNull();
  box.procs = procs;
  await r.lifecycle.reconcile();
  expect((await box.fs({ op: "trashList" })).entries.map((e) => e.path)).toContain(path);
  await r.close();
});
