// The assembled tool list the run loop sees: every built-in tool and its trust tier is named here, so
// adding a tool forces a decision about which tier it belongs to.
import { expect, test } from "bun:test";

const { builtinTools, describeAllTools, assembleTools } = await import("../../src/tools/index.ts");
const { updateConfigOverride } = await import("../../src/config/load.ts");
const { workspaceTools } = await import("../../src/tools/workspace.ts");
const { runWithSession } = await import("../../src/run/context.ts");
const { readSkillFilesTool } = await import("../../src/tools/proposeSkill.ts");
const { proposeSkill } = await import("../../src/skills/propose.ts");
const { approveSkill, deactivateSkill, deleteDeactivatedSkill } = await import("../../src/skills/approve.ts");

const EXPECTED_TRUST: Record<string, "sandboxed" | "egress"> = {
  workspace_read: "sandboxed",
  workspace_list: "sandboxed",
  workspace_write: "sandboxed",
  workspace_delete: "sandboxed",
  workspace_exec: "sandboxed",
  propose_skill: "sandboxed",
  read_skill_guide: "sandboxed",
  read_skill_files: "sandboxed",
  read_skill_notes: "sandboxed",
  // Browser tools resolve per call: egress only while the real, logged-in browser is active.
  browser_open: "sandboxed",
  browser_read: "sandboxed",
  browser_click: "sandboxed",
  browser_fill: "sandboxed",
  browser_screenshot: "sandboxed",
  browser_request_takeover: "sandboxed",
  spawn_process: "sandboxed",
  list_processes: "sandboxed",
  kill_process: "sandboxed",
  propose_scheduled_task: "sandboxed",
  list_scheduled_tasks: "sandboxed",
  propose_job_update: "sandboxed",
  set_heartbeat: "sandboxed",
  session_files_read: "sandboxed",
  session_files_list: "sandboxed",
  session_files_write: "sandboxed",
  session_files_delete: "sandboxed",
  session_files_export: "sandboxed",
  session_files_import: "sandboxed",
  render_artifact: "sandboxed",
  render_image: "sandboxed",
  session_files_list_other_session: "sandboxed",
  session_files_read_other_session: "sandboxed",
  search_chats: "sandboxed",
  math_eval: "sandboxed",
  list_exec_env: "sandboxed",
  http_request: "egress",
  update_memory: "sandboxed",
};

test("every built-in tool has a decided trust tier, and the table names no tool that is gone", () => {
  const actual = Object.fromEntries(builtinTools().map((t) => [t.name, t.trust]));
  expect(actual).toEqual(EXPECTED_TRUST);
});

test("assembleTools() includes every built-in tool, and describeAllTools() marks them builtin", async () => {
  const { tools } = await assembleTools();
  expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(Object.keys(EXPECTED_TRUST)));

  const described = await describeAllTools();
  for (const name of ["workspace_exec", "workspace_read"]) {
    const entry = described.find((t) => t.name === name);
    expect(entry?.source).toBe("builtin");
    expect(entry?.safe).toBe(true);
  }
});

test("[sessions].cross_session = false drops the cross-session tools from assembly and the Tools page", async () => {
  const crossSession = ["search_chats", "session_files_list_other_session", "session_files_read_other_session"];
  await updateConfigOverride({ sessions: { cross_session: false } });
  try {
    const names = (await assembleTools()).tools.map((t) => t.name);
    const described = (await describeAllTools()).map((t) => t.name);
    for (const name of crossSession) {
      expect(names).not.toContain(name);
      expect(described).not.toContain(name);
    }
    expect(names).toContain("workspace_read");
  } finally {
    await updateConfigOverride({ sessions: { cross_session: true } });
  }
  expect((await assembleTools()).tools.map((t) => t.name)).toEqual(expect.arrayContaining(crossSession));
});

test("workspace_write then workspace_read round-trip through the real filesystem", async () => {
  const write = workspaceTools.find((t) => t.name === "workspace_write")!;
  const read = workspaceTools.find((t) => t.name === "workspace_read")!;
  await runWithSession("tools-test", () => write.execute({ path: "tools-test.txt", content: "hello from a tool" }));
  const result = (await runWithSession("tools-test", () => read.execute({ path: "tools-test.txt" }))) as { content: string };
  expect(result.content).toBe("hello from a tool");
});

test("workspace path escape is rejected", async () => {
  const read = workspaceTools.find((t) => t.name === "workspace_read")!;
  await expect(runWithSession("tools-test", () => read.execute({ path: "../../../etc/passwd" }))).rejects.toThrow(/escapes the workspace/);
});

test("read_skill_files reads a proposed skill's files, then the same skill's files once approved", async () => {
  const files = {
    "index.ts": "export const TOOLS = [];\n",
    "notes.md": "some supporting content",
  };
  await proposeSkill("read-files-test-skill", files);

  expect(await readSkillFilesTool.execute({ name: "read-files-test-skill" })).toEqual(files);

  await approveSkill("read-files-test-skill");
  expect(await readSkillFilesTool.execute({ name: "read-files-test-skill" })).toEqual(files);

  await deactivateSkill("read-files-test-skill");
  await deleteDeactivatedSkill("read-files-test-skill");
});

test("read_skill_files rejects an unknown skill name", async () => {
  await expect(readSkillFilesTool.execute({ name: "does-not-exist-skill" })).rejects.toThrow(/does not exist/);
});
