import { expect, test } from "bun:test";
import { mkdir, readFile, symlink, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "bun:test";

const { proposeSkill, editPendingSkill, writeSkillFiles } = await import("../../src/skills/propose.ts");
const { editDeactivatedSkill, approveSkill, deactivateSkill, deleteDeactivatedSkill, deletePendingSkill } = await import(
  "../../src/skills/approve.ts"
);
const { requireSkillStatus, getSkillStatus } = await import("../../src/skills/status.ts");
const { importSkillModule } = await import("../../src/skills/registry.ts");
const { PROPOSED_DIR } = await import("../../src/skills/paths.ts");

const dir = await mkdtemp(join(tmpdir(), "cortex-skill-files-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

const INDEX = `import { z } from "zod";
export const TOOLS = [{ name: "noop", description: "x", inputSchema: z.object({}), trust: "sandboxed", execute: async () => ({}) }];`;

test("writeSkillFiles writes nested files and rejects traversal and absolute paths", async () => {
  const target = join(dir, "ok");
  await writeSkillFiles(target, { "index.ts": "a", "lib/util.ts": "b" });
  expect(await readFile(join(target, "lib/util.ts"), "utf-8")).toBe("b");
  await expect(writeSkillFiles(target, { "../escape.ts": "x" })).rejects.toThrow("Invalid file path in skill");
  await expect(writeSkillFiles(target, { "/tmp/abs.ts": "x" })).rejects.toThrow("Invalid file path in skill");
});

test("writeSkillFiles refuses to write through a symlink that points outside the skill directory", async () => {
  const target = join(dir, "linked");
  const outside = join(dir, "outside");
  await mkdir(outside);
  await mkdir(target);
  await symlink(outside, join(target, "out"));
  await expect(writeSkillFiles(target, { "out/pwned.ts": "x" })).rejects.toThrow("Invalid file path in skill");
  expect(await Bun.file(join(outside, "pwned.ts")).exists()).toBe(false);
});

test("a proposal with an escaping path is rejected", async () => {
  await expect(proposeSkill("files-escape", { "../../x.ts": "x" })).rejects.toThrow("Invalid file path");
});

test("requireSkillStatus names the status the skill needs", async () => {
  await proposeSkill("files-status", { "index.ts": INDEX });
  expect(getSkillStatus("files-status")).toBe("proposed");
  expect(() => requireSkillStatus("files-status", "proposed")).not.toThrow();
  expect(() => requireSkillStatus("files-status", "approved")).toThrow('Skill "files-status" is not approved');
  expect(() => requireSkillStatus("files-status", "deactivated")).toThrow('Skill "files-status" is not deactivated');
  expect(() => requireSkillStatus("files-missing", "proposed")).toThrow('is not a pending proposal');
  await expect(editDeactivatedSkill("files-status", { "index.ts": INDEX })).rejects.toThrow("is not deactivated");
  await deletePendingSkill("files-status");
  expect(getSkillStatus("files-status")).toBeNull();
});

test("editDeactivatedSkill rejects an escaping path and leaves the live files alone", async () => {
  await proposeSkill("files-edit", { "index.ts": INDEX });
  await approveSkill("files-edit");
  await deactivateSkill("files-edit");
  await expect(editDeactivatedSkill("files-edit", { "index.ts": INDEX, "../../evil.ts": "x" })).rejects.toThrow(
    "Invalid file path"
  );
  await editDeactivatedSkill("files-edit", { "index.ts": INDEX, "notes.md": "hi" });
  await deleteDeactivatedSkill("files-edit");
});

test("importSkillModule shares one module per cache key and evaluates fresh without one", async () => {
  await proposeSkill("files-cache", { "index.ts": `${INDEX}\nexport const STAMP = Math.random();` });
  const skillDir = join(PROPOSED_DIR, "files-cache");
  const a = (await importSkillModule(skillDir, "hash-1")) as unknown as { STAMP: number };
  const b = (await importSkillModule(skillDir, "hash-1")) as unknown as { STAMP: number };
  const c = (await importSkillModule(skillDir)) as unknown as { STAMP: number };
  const d = (await importSkillModule(skillDir)) as unknown as { STAMP: number };
  expect(a.STAMP).toBe(b.STAMP);
  expect(c.STAMP).not.toBe(d.STAMP);
  await deletePendingSkill("files-cache");
});

test("writeSkillFiles accepts a file name that merely starts with two dots", async () => {
  const target = join(dir, "dots");
  await writeSkillFiles(target, { "..notes.md": "ok" });
  expect(await readFile(join(target, "..notes.md"), "utf-8")).toBe("ok");
});
