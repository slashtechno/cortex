// Shared DB/skills-dir fixture (see app/test/setup.ts). Uses distinct skill
// names per test to avoid colliding with skills.test.ts's "test-skill",
// which deliberately ends up hand-tampered (integrity-check test).
import { expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const { proposeSkill, editPendingSkill } = await import("../../src/skills/propose.ts");
const {
  approveSkill,
  deletePendingSkill,
  deactivateSkill,
  reactivateSkill,
  editDeactivatedSkill,
  deleteDeactivatedSkill,
} = await import("../../src/skills/approve.ts");
const { listSkills } = await import("../../src/skills/list.ts");
const { loadSkill } = await import("../../src/skills/registry.ts");

const MINIMAL_INDEX_TS = `
import { z } from "zod";
export const TOOLS = [
  { name: "noop", description: "does nothing", inputSchema: z.object({}), trust: "sandboxed", execute: async () => ({}) },
];
`.trim();

test("deletePendingSkill removes the proposal", async () => {
  await proposeSkill("crud-delete", { "index.ts": MINIMAL_INDEX_TS });
  await deletePendingSkill("crud-delete");

  expect((await listSkills()).find((s) => s.name === "crud-delete")).toBeUndefined();
});

test("editPendingSkill replaces a proposal's files, including dropping a removed one", async () => {
  await proposeSkill("crud-edit", { "index.ts": MINIMAL_INDEX_TS, "extra.txt": "will be dropped" });
  await editPendingSkill("crud-edit", { "index.ts": MINIMAL_INDEX_TS });

  const { readSkillFiles } = await import("../../src/skills/readFiles.ts");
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
  expect((await listSkills()).find((s) => s.name === "crud-deactivate")?.status).toBe("deactivated");
  await expect(loadSkill("crud-deactivate")).rejects.toThrow(/not approved/);

  await reactivateSkill("crud-deactivate");
  expect((await listSkills()).find((s) => s.name === "crud-deactivate")?.status).toBe("approved");
});

test("reactivateSkill fails closed if the on-disk skill was hand-edited while deactivated", async () => {
  await proposeSkill("crud-tamper", { "index.ts": MINIMAL_INDEX_TS });
  await approveSkill("crud-tamper");
  await deactivateSkill("crud-tamper");

  await writeFile(join(process.env.CORTEX_SKILLS_ACTIVE_DIR!, "crud-tamper", "index.ts"), MINIMAL_INDEX_TS + "\n// tampered");
  await expect(reactivateSkill("crud-tamper")).rejects.toThrow(/integrity check/);
});

test("editDeactivatedSkill replaces a deactivated skill's files and updates its hash so reactivate accepts it", async () => {
  await proposeSkill("crud-edit-deactivated", { "index.ts": MINIMAL_INDEX_TS, "extra.txt": "will be dropped" });
  await approveSkill("crud-edit-deactivated");
  await deactivateSkill("crud-edit-deactivated");

  await editDeactivatedSkill("crud-edit-deactivated", { "index.ts": MINIMAL_INDEX_TS });

  const { readSkillFiles } = await import("../../src/skills/readFiles.ts");
  const files = await readSkillFiles("crud-edit-deactivated", "approved");
  expect(Object.keys(files)).toEqual(["index.ts"]);

  await reactivateSkill("crud-edit-deactivated");
  expect((await listSkills()).find((s) => s.name === "crud-edit-deactivated")?.status).toBe("approved");
});

test("editDeactivatedSkill refuses to edit a skill that isn't deactivated", async () => {
  await proposeSkill("crud-edit-active", { "index.ts": MINIMAL_INDEX_TS });
  await approveSkill("crud-edit-active");
  await expect(editDeactivatedSkill("crud-edit-active", { "index.ts": MINIMAL_INDEX_TS })).rejects.toThrow(
    /not deactivated/
  );
});

test("deleteDeactivatedSkill permanently removes a deactivated skill", async () => {
  await proposeSkill("crud-delete-deactivated", { "index.ts": MINIMAL_INDEX_TS });
  await approveSkill("crud-delete-deactivated");
  await deactivateSkill("crud-delete-deactivated");

  await deleteDeactivatedSkill("crud-delete-deactivated");
  expect((await listSkills()).find((s) => s.name === "crud-delete-deactivated")).toBeUndefined();
  await expect(loadSkill("crud-delete-deactivated")).rejects.toThrow();
});

test("deleteDeactivatedSkill refuses to delete a skill that isn't deactivated", async () => {
  await proposeSkill("crud-delete-active", { "index.ts": MINIMAL_INDEX_TS });
  await approveSkill("crud-delete-active");
  await expect(deleteDeactivatedSkill("crud-delete-active")).rejects.toThrow(/not deactivated/);
});

// Regression: editDeactivatedSkill used to recompute dir_hash unconditionally, so an edit that
// broke a tool's inputSchema would still pass reactivateSkill's hash-only check and only crash
// later at load time. It now runs the same asSchema validation approveSkill does, before the
// hash (and thus reactivatability) is updated at all.
test("editDeactivatedSkill rejects an edit that breaks a tool's inputSchema, before updating dir_hash", async () => {
  await proposeSkill("crud-edit-broken-schema", { "index.ts": MINIMAL_INDEX_TS });
  await approveSkill("crud-edit-broken-schema");
  await deactivateSkill("crud-edit-broken-schema");

  const brokenSchema = `
export const TOOLS = [
  { name: "noop", description: "does nothing", inputSchema: { type: "object" }, trust: "sandboxed", execute: async () => ({}) },
];
`.trim();
  await expect(editDeactivatedSkill("crud-edit-broken-schema", { "index.ts": brokenSchema })).rejects.toThrow(
    /invalid inputSchema/
  );

  // reactivate must still work — the on-disk write was rolled back by the hash never changing,
  // so the ORIGINAL (valid) content is what the integrity check compares against.
  await reactivateSkill("crud-edit-broken-schema");
  expect((await listSkills()).find((s) => s.name === "crud-edit-broken-schema")?.status).toBe("approved");
});

// Regression: approveSkill used to cp(proposedDir, activeDir, {recursive:true}) without
// clearing activeDir first — cp merges into an existing directory, so re-approving a name whose
// previous activeDir still had files (e.g. a file dropped between two approvals) would leave
// on-disk content that no longer matches the freshly computed dirHash.
test("re-approving a skill after dropping a file doesn't leave the old file behind", async () => {
  await proposeSkill("crud-reapprove", { "index.ts": MINIMAL_INDEX_TS, "old.txt": "stale" });
  await approveSkill("crud-reapprove");
  await deactivateSkill("crud-reapprove");
  await deleteDeactivatedSkill("crud-reapprove");

  await proposeSkill("crud-reapprove", { "index.ts": MINIMAL_INDEX_TS });
  await approveSkill("crud-reapprove");

  const { readSkillFiles } = await import("../../src/skills/readFiles.ts");
  const files = await readSkillFiles("crud-reapprove", "approved");
  expect(Object.keys(files)).toEqual(["index.ts"]);
});
