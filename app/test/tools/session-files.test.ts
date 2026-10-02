// session_files_*: the display:true artifact event, and export/import between session storage and the workspace.
import { expect, test } from "bun:test";
import { findTool, makeSession } from "../helpers/fixtures.ts";

const { sessionFilesTools } = await import("../../src/tools/sessionFiles.ts");
const { runWithSession } = await import("../../src/run/context.ts");
const { getSnapshot } = await import("../../src/db/events.ts");

const tool = (name: string) => findTool(sessionFilesTools, name);

test("session_files_write with display:false writes the file but emits no artifact event", async () => {
  const session = makeSession();
  await runWithSession(session.id, () => tool("session_files_write").execute({ path: "plain.txt", content: "hi" }));

  const artifactEvents = getSnapshot(session.id).filter((e) => e.payload.type === "artifact");
  expect(artifactEvents).toEqual([]);
});

test("session_files_write with display:true on a renderable extension emits an artifact event referencing the file", async () => {
  const session = makeSession();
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
  const session = makeSession();
  const result = (await runWithSession(session.id, () =>
    tool("session_files_write").execute({ path: "data.csv", content: "a,b\n1,2", display: true })
  )) as { displayed: boolean; reason: string };
  expect(result.displayed).toBe(false);
  expect(result.reason).toContain(".csv");

  expect(getSnapshot(session.id).filter((e) => e.payload.type === "artifact")).toEqual([]);
});

test("session_files_export copies into the workspace; session_files_import copies back", async () => {
  const session = makeSession();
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
