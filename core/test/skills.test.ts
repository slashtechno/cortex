// Skills in Settings: the user lists, reads, creates, edits and deletes them without approval, inside the skills folder only.
import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { rig, settled, signIn } from "./helpers.ts";

const md = (name: string, description = "When to use it", body = "Steps.") => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;

test("the user creates, lists, reads, edits and deletes a skill, and tasks list it", async () => {
  await using r = rig([{ text: "hi" }]);
  const call = await signIn(r);
  expect(await (await call("GET", "/skills")).json()).toEqual([]);

  const made = await call("POST", "/skills", { text: md("weekly-report", "How to write the weekly report").replace(/\n/g, "\r\n") });
  expect(made.status).toBe(201);
  expect(await made.json()).toMatchObject({ name: "weekly-report", description: "How to write the weekly report", files: 1, others: [], more: 0 });
  // CRLF from a browser is stored as LF.
  expect(readFileSync(join(r.dir, "skills/weekly-report/SKILL.md"), "utf8")).toBe(md("weekly-report", "How to write the weekly report"));
  expect((await call("POST", "/skills", { text: md("weekly-report") })).status).toBe(409);

  mkdirSync(join(r.dir, "skills/weekly-report/scripts"), { recursive: true });
  writeFileSync(join(r.dir, "skills/weekly-report/scripts/run.sh"), "echo hi");
  mkdirSync(join(r.dir, "skills/weekly-report/node_modules/a"), { recursive: true });
  writeFileSync(join(r.dir, "skills/weekly-report/node_modules/a/index.js"), "1");
  writeFileSync(join(r.dir, "skills/weekly-report/node_modules/a/package.json"), "{}");

  const list = await (await call("GET", "/skills")).json();
  expect(list).toEqual([expect.objectContaining({ name: "weekly-report", description: "How to write the weekly report", files: 4 })]);
  const one = await (await call("GET", "/skills/weekly-report")).json();
  expect(one.others).toEqual([
    { path: "node_modules/", bytes: 3, files: 2 },
    { path: "scripts/run.sh", bytes: 7 },
  ]);

  const edited = await call("PUT", "/skills/weekly-report", { text: md("weekly-report", "Edited", "New steps.") });
  expect(edited.status).toBe(200);
  expect((await edited.json()).text).toContain("New steps.");

  // No approval: the change is on disk at once, and the next task lists it.
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "hi");
  await settled(r.store, t.id);
  expect(r.model.requests.at(-1)!.messages[0]!.text).toContain("weekly-report: Edited");

  expect((await call("DELETE", "/skills/weekly-report")).status).toBe(204);
  expect((await call("GET", "/skills/weekly-report")).status).toBe(404);
  expect((await call("DELETE", "/skills/weekly-report")).status).toBe(404);
  expect((await call("PUT", "/skills/weekly-report", { text: md("weekly-report") })).status).toBe(404);
  expect(await (await call("GET", "/skills")).json()).toEqual([]);
});

test("a bad name or frontmatter is refused with its reason", async () => {
  await using r = rig([]);
  const call = await signIn(r);
  const create = async (text: string) => {
    const res = await call("POST", "/skills", { text });
    return [res.status, (await res.json()).error];
  };
  expect(await create(md("Weekly"))).toEqual([400, expect.stringContaining("Lowercase")]);
  expect(await create(md("a".repeat(49)))).toEqual([400, expect.stringContaining("at most 48")]);
  expect(await create(md("../escape"))).toEqual([400, expect.stringContaining("Lowercase")]);
  expect(await create("no frontmatter")).toEqual([400, expect.stringContaining("frontmatter")]);
  // A fence naming another language is not frontmatter: it is never run as code.
  const g = globalThis as { ran?: boolean };
  expect(await create("---js\n{ name: (globalThis.ran = true, 'ok'), description: 'x' }\n---\n")).toEqual([400, expect.stringContaining("frontmatter")]);
  expect(g.ran).toBeUndefined();
  expect(await create("---\nname: [x\n---\n")).toEqual([400, expect.stringContaining("not valid YAML")]);
  expect(await create("---\nname: ok\n---\n")).toEqual([400, "The frontmatter needs a description."]);
  expect(await create(md("ok", "x".repeat(1025)))).toEqual([400, expect.stringContaining("over 1024")]);
  expect((await call("POST", "/skills", { text: md("ok") })).status).toBe(201);
  const renamed = await call("PUT", "/skills/ok", { text: md("other") });
  expect([renamed.status, (await renamed.json()).error]).toEqual([400, expect.stringContaining("must stay ok")]);
});

test("paths stay inside the skills folder: escapes, links and odd names are refused", async () => {
  await using r = rig([]);
  const call = await signIn(r);
  const outside = join(r.dir, "outside");
  mkdirSync(join(outside, "x"), { recursive: true });
  writeFileSync(join(outside, "x/SKILL.md"), md("x", "secret"));
  writeFileSync(join(r.dir, "secret.txt"), "secret");
  mkdirSync(join(r.dir, "skills/linked"), { recursive: true });
  symlinkSync(join(r.dir, "secret.txt"), join(r.dir, "skills/linked/SKILL.md"));
  symlinkSync(join(outside, "x"), join(r.dir, "skills/dirlink"));

  for (const path of ["/skills/..", "/skills/%2E%2E", "/skills/..%2Foutside%2Fx", "/skills/.hidden"]) {
    const res = await call("GET", path);
    expect([400, 404]).toContain(res.status);
  }
  expect((await call("DELETE", "/skills/..%2Foutside")).status).toBe(400);
  // A linked SKILL.md or a linked folder is not read, edited or listed.
  expect((await call("GET", "/skills/linked")).status).toBe(404);
  expect((await call("GET", "/skills/dirlink")).status).toBe(404);
  expect((await call("PUT", "/skills/linked", { text: md("linked") })).status).toBe(404);
  expect(readFileSync(join(r.dir, "secret.txt"), "utf8")).toBe("secret");
  expect(await (await call("GET", "/skills")).json()).toEqual([]);
  expect(await r.skillFiles.list()).toEqual([]);
  // Deleting a linked folder removes the link, not what it points at.
  expect((await call("DELETE", "/skills/dirlink")).status).toBe(204);
  expect(readFileSync(join(outside, "x/SKILL.md"), "utf8")).toContain("secret");
  // A suggested skill's other files stay inside its own folder.
  for (const path of ["../x.sh", "/etc/x", "a/../../x", "SKILL.md"]) expect(() => r.skillSuggestions.suggest({ name: "s", description: "d", body: "b", files: { [path]: "x" } }, null)).toThrow();
});

test("a built-in skill is listed to tasks from its own folder until turned off, stays out of the user's skills, and gives way to one of theirs by the same name", async () => {
  await using r = rig(() => ({ text: "ok" }));
  const call = await signIn(r);
  const told = async () => {
    const t = r.store.createTask({ model: "fake" });
    r.send(t.id, "hi");
    await settled(r.store, t.id);
    return /- app-design: .*\((.*)\)/.exec(r.model.requests.at(-1)!.messages[0]!.text)?.[1];
  };
  await r.boot();
  expect(readFileSync(join(r.dir, "skills/.cortex/app-design/SKILL.md"), "utf8")).toContain("name: app-design");
  expect(await told()).toBe("../../../skills/.cortex/app-design/SKILL.md");
  expect(await (await call("GET", "/skills")).json()).toEqual([]);
  expect((await (await call("GET", "/needs")).json()).suggested.skills).toBe(0);

  expect(await (await call("PUT", "/builtin-skills/app-design", { enabled: false })).json()).toContainEqual(expect.objectContaining({ name: "app-design", enabled: false }));
  expect(await told()).toBeUndefined();
  expect((await call("DELETE", "/skills/.cortex")).status).toBe(400);
  expect((await call("PUT", "/builtin-skills/other", { enabled: true })).status).toBe(404);

  await call("PUT", "/builtin-skills/app-design", { enabled: true });
  await call("POST", "/skills", { text: md("app-design", "Mine") });
  expect(await (await call("GET", "/builtin-skills")).json()).toContainEqual(expect.objectContaining({ name: "app-design", replaced: true }));
  expect(await told()).toBe("../../../skills/app-design/SKILL.md");
});
