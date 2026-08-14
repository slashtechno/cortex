// Shared DB/skills-dir fixture (see app/test/setup.ts). Uses distinct skill
// names per test to avoid colliding with skills.test.ts's "test-skill",
// which deliberately ends up hand-tampered (integrity-check test).
import { expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const { proposeSkill, editPendingSkill } = await import("../src/skills/propose.ts");
const { approveSkill, rejectSkill, deletePendingSkill, deactivateSkill, reactivateSkill } = await import(
  "../src/skills/approve.ts"
);
const { listSkills, listRejections } = await import("../src/skills/list.ts");
const { loadSkill } = await import("../src/skills/registry.ts");

const MINIMAL_INDEX_TS = `
import { z } from "zod";
export const TOOLS = [
  { name: "noop", description: "does nothing", inputSchema: z.object({}), capability: null, execute: async () => ({}) },
];
`.trim();

test("rejectSkill records a reason in skill_rejections and removes the proposal", async () => {
  await proposeSkill("crud-reject", { "index.ts": MINIMAL_INDEX_TS });
  await rejectSkill("crud-reject", "not what I asked for");

  expect(listSkills().find((s) => s.name === "crud-reject")).toBeUndefined();
  const rejections = listRejections();
  const mine = rejections.find((r) => r.name === "crud-reject");
  expect(mine?.reason).toBe("not what I asked for");
});

test("deletePendingSkill removes the proposal without recording a rejection", async () => {
  await proposeSkill("crud-delete", { "index.ts": MINIMAL_INDEX_TS });
  await deletePendingSkill("crud-delete");

  expect(listSkills().find((s) => s.name === "crud-delete")).toBeUndefined();
  expect(listRejections().find((r) => r.name === "crud-delete")).toBeUndefined();
});

test("editPendingSkill replaces a proposal's files, including dropping a removed one", async () => {
  await proposeSkill("crud-edit", { "index.ts": MINIMAL_INDEX_TS, "extra.txt": "will be dropped" });
  await editPendingSkill("crud-edit", { "index.ts": MINIMAL_INDEX_TS });

  const { readSkillFiles } = await import("../src/skills/readFiles.ts");
  const files = await readSkillFiles("crud-edit", "proposed");
  expect(Object.keys(files)).toEqual(["index.ts"]);
});

test("editPendingSkill refuses to edit a skill that isn't a pending proposal", async () => {
  await proposeSkill("crud-edit-approved", { "index.ts": MINIMAL_INDEX_TS });
  await approveSkill("crud-edit-approved");
  await expect(editPendingSkill("crud-edit-approved", { "index.ts": MINIMAL_INDEX_TS })).rejects.toThrow(
    /not a pending proposal/
  );
});

test("deactivateSkill stops it loading; reactivateSkill restores it after re-verifying the hash", async () => {
  await proposeSkill("crud-deactivate", { "index.ts": MINIMAL_INDEX_TS });
  await approveSkill("crud-deactivate");

  await deactivateSkill("crud-deactivate");
  expect(listSkills().find((s) => s.name === "crud-deactivate")?.status).toBe("deactivated");
  await expect(loadSkill("crud-deactivate")).rejects.toThrow(/not approved/);

  await reactivateSkill("crud-deactivate");
  expect(listSkills().find((s) => s.name === "crud-deactivate")?.status).toBe("approved");
});

test("reactivateSkill fails closed if the on-disk skill was hand-edited while deactivated", async () => {
  await proposeSkill("crud-tamper", { "index.ts": MINIMAL_INDEX_TS });
  await approveSkill("crud-tamper");
  await deactivateSkill("crud-tamper");

  await writeFile(join(process.env.CORTEX_SKILLS_ACTIVE_DIR!, "crud-tamper", "index.ts"), MINIMAL_INDEX_TS + "\n// tampered");
  await expect(reactivateSkill("crud-tamper")).rejects.toThrow(/integrity check/);
});
