// The concrete regression test for the "agent has zero tools" gap: builtin
// workspace/propose_skill tools must actually reach the assembled list the
// run loop uses, not just exist as unreferenced modules. Shared DB/auth/
// vault fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";

const { builtinTools, describeAllTools, assembleTools, filterToolsForMode } = await import("../src/tools/index.ts");
const { workspaceTools } = await import("../src/tools/workspace.ts");
const { readSkillFilesTool } = await import("../src/tools/proposeSkill.ts");
const { proposeSkill } = await import("../src/skills/propose.ts");
const { approveSkill, deactivateSkill, deleteDeactivatedSkill } = await import("../src/skills/approve.ts");

test("builtin tools include workspace read/write/list/delete/exec and propose_skill", () => {
  const names = builtinTools().map((t) => t.name);
  expect(names).toEqual(
    expect.arrayContaining(["workspace_read", "workspace_list", "workspace_write", "workspace_delete", "workspace_exec", "propose_skill"])
  );
});

test("read/list are safe (capability null); write/delete/exec are gated as workspace_exec", () => {
  const byName = Object.fromEntries(workspaceTools.map((t) => [t.name, t]));
  expect(byName.workspace_read!.capability).toBeNull();
  expect(byName.workspace_list!.capability).toBeNull();
  expect(byName.workspace_write!.capability).toBe("workspace_exec");
  expect(byName.workspace_delete!.capability).toBe("workspace_exec");
  expect(byName.workspace_exec!.capability).toBe("workspace_exec");
});

test("workspace_write then workspace_read round-trip through the real filesystem", async () => {
  const write = workspaceTools.find((t) => t.name === "workspace_write")!;
  const read = workspaceTools.find((t) => t.name === "workspace_read")!;
  await write.execute({ path: "tools-test.txt", content: "hello from a tool" });
  const result = (await read.execute({ path: "tools-test.txt" })) as { content: string };
  expect(result.content).toBe("hello from a tool");
});

test("workspace path escape is rejected", async () => {
  const read = workspaceTools.find((t) => t.name === "workspace_read")!;
  await expect(read.execute({ path: "../../../etc/passwd" })).rejects.toThrow(/escapes the workspace/);
});

test("assembleTools() and describeAllTools() include the builtin set", async () => {
  const { tools } = await assembleTools();
  expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(["workspace_exec", "propose_skill"]));

  const described = await describeAllTools();
  const workspaceExec = described.find((t) => t.name === "workspace_exec");
  expect(workspaceExec?.source).toBe("builtin");
  expect(workspaceExec?.safe).toBe(false);
  const workspaceRead = described.find((t) => t.name === "workspace_read");
  expect(workspaceRead?.safe).toBe(true);
});

test("basic mode excludes gated tools from the model's tool list entirely (CHECKLIST.md section E)", () => {
  const filtered = filterToolsForMode(builtinTools(), "basic");
  expect(filtered.map((t) => t.name)).toEqual(expect.arrayContaining(["workspace_read", "workspace_list", "propose_skill"]));
  expect(filtered.map((t) => t.name)).not.toEqual(expect.arrayContaining(["workspace_write", "workspace_delete", "workspace_exec"]));
});

test("ask/dangerous modes see every tool, including gated ones", () => {
  for (const mode of ["ask", "dangerous"] as const) {
    const filtered = filterToolsForMode(builtinTools(), mode);
    expect(filtered.map((t) => t.name)).toEqual(expect.arrayContaining(["workspace_exec"]));
  }
});

test("read_skill_files reads a proposed skill's files, then the same skill's files once approved", async () => {
  const files = {
    "index.ts": "export const TOOLS = [];\n",
    "notes.md": "some supporting content",
  };
  await proposeSkill("read-files-test-skill", files);

  const proposed = (await readSkillFilesTool.execute({ name: "read-files-test-skill" })) as Record<string, string>;
  expect(proposed).toEqual(files);

  await approveSkill("read-files-test-skill");
  const approved = (await readSkillFilesTool.execute({ name: "read-files-test-skill" })) as Record<string, string>;
  expect(approved).toEqual(files);

  await deactivateSkill("read-files-test-skill");
  await deleteDeactivatedSkill("read-files-test-skill");
});

test("read_skill_files rejects an unknown skill name", async () => {
  await expect(readSkillFilesTool.execute({ name: "does-not-exist-skill" })).rejects.toThrow(/does not exist/);
});
