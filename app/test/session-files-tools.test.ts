// Tool-level coverage for session_files_* (tools/sessionFiles.ts) — the
// capability wiring and the display:true → artifact event behavior, which
// is the one piece of real logic in that module beyond plain file I/O.
import { expect, test } from "bun:test";

const { sessionFilesTools } = await import("../src/tools/sessionFiles.ts");
const { runWithSession } = await import("../src/run/context.ts");
const { createSession } = await import("../src/db/sessions.ts");
const { getSnapshot } = await import("../src/db/events.ts");

function tool(name: string) {
  const t = sessionFilesTools.find((t) => t.name === name);
  if (!t) throw new Error(`no such tool: ${name}`);
  return t;
}

test("session_files_* tools are registered with the right capability buckets", () => {
  expect(tool("session_files_read").capability).toBeNull();
  expect(tool("session_files_list").capability).toBeNull();
  expect(tool("session_files_write").capability).toBe("session_files_write");
  expect(tool("session_files_delete").capability).toBe("session_files_write");
  // Landing a file in the exec-shared sandbox is the same trust tier as
  // running a shell command there — deliberately NOT session_files_write's
  // own bucket, so approving "let the agent touch my session files" doesn't
  // silently also approve "let the agent hand files to the sandbox."
  expect(tool("session_files_export").capability).toBe("workspace_exec");
  expect(tool("session_files_import").capability).toBe("session_files_write");
});

test("session_files_write with display:false writes the file but emits no artifact event", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  await runWithSession(session.id, () => tool("session_files_write").execute({ path: "plain.txt", content: "hi" }));

  const artifactEvents = getSnapshot(session.id).filter((e) => e.payload.type === "artifact");
  expect(artifactEvents).toEqual([]);
});

test("session_files_write with display:true on a renderable extension emits an artifact event referencing the file", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const result = (await runWithSession(session.id, () =>
    tool("session_files_write").execute({ path: "diagram.mmd", content: "graph TD; A-->B", display: true })
  )) as { displayed: boolean };
  expect(result.displayed).toBe(true);

  const artifactEvents = getSnapshot(session.id).filter((e) => e.payload.type === "artifact");
  expect(artifactEvents).toHaveLength(1);
  const payload = artifactEvents[0].payload as { kind: string; path: string; title: string };
  expect(payload.kind).toBe("mermaid");
  expect(payload.path).toBe("diagram.mmd");
  expect(payload.title).toBe("diagram.mmd");
});

test("session_files_write with display:true on a non-renderable extension still saves the file but skips the card", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const result = (await runWithSession(session.id, () =>
    tool("session_files_write").execute({ path: "data.csv", content: "a,b\n1,2", display: true })
  )) as { displayed: boolean; reason: string };
  expect(result.displayed).toBe(false);
  expect(result.reason).toContain(".csv");

  expect(getSnapshot(session.id).filter((e) => e.payload.type === "artifact")).toEqual([]);
});

test("session_files_export copies into the workspace; session_files_import copies back", async () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  await runWithSession(session.id, () =>
    tool("session_files_write").execute({ path: "script.py", content: "print(1)" })
  );
  const exported = (await runWithSession(session.id, () =>
    tool("session_files_export").execute({ path: "script.py" })
  )) as { status: string; workspacePath: string };
  expect(exported.status).toBe("exported");
  expect(exported.workspacePath).toBe("script.py");

  const imported = (await runWithSession(session.id, () =>
    tool("session_files_import").execute({ path: "script-copy.py", workspacePath: "script.py" })
  )) as { path: string };
  expect(imported.path).toBe("script-copy.py");

  const readBack = (await runWithSession(session.id, () =>
    tool("session_files_read").execute({ path: "script-copy.py" })
  )) as { content: string };
  expect(readBack.content).toBe("print(1)");
});
