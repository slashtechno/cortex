// Cross-session tools: a nonexistent session id must be rejected by a DB lookup before it builds a filesystem path.
import { expect, test } from "bun:test";
import { findTool, makeSession } from "../helpers/fixtures.ts";

const { crossSessionTools } = await import("../../src/tools/crossSession.ts");
const { runWithSession } = await import("../../src/run/context.ts");

const tool = (name: string) => findTool(crossSessionTools, name);

test("reading or listing a nonexistent session's files is rejected before touching disk", async () => {
  const caller = makeSession();
  await expect(
    runWithSession(caller.id, () =>
      tool("session_files_read_other_session").execute({ sessionId: "not-a-real-session-id", path: "x.txt" })
    )
  ).rejects.toThrow(/no such session/i);

  await expect(
    runWithSession(caller.id, () =>
      tool("session_files_list_other_session").execute({ sessionId: "also-fake" })
    )
  ).rejects.toThrow(/no such session/i);
});

test("reading another session's real file works and is scoped to exactly that session's directory", async () => {
  const caller = makeSession();
  const other = makeSession();

  const { writeSessionFile } = await import("../../src/sessionData/store.ts");
  await writeSessionFile(other.id, "shared.txt", "hello from the other session");

  const result = (await runWithSession(caller.id, () =>
    tool("session_files_read_other_session").execute({ sessionId: other.id, path: "shared.txt" })
  )) as { content: string };
  expect(result.content).toBe("hello from the other session");

  await expect(
    runWithSession(caller.id, () =>
      tool("session_files_read_other_session").execute({ sessionId: caller.id, path: "shared.txt" })
    )
  ).rejects.toThrow();
});

test("search_chats tool delegates to the shared search implementation", async () => {
  const caller = makeSession();
  const { appendEvent } = await import("../../src/db/events.ts");
  appendEvent(caller.id, { type: "user.message", text: "remember the giraffe migration plan" });

  const result = (await runWithSession(caller.id, () =>
    tool("search_chats").execute({ query: "giraffe" })
  )) as { results: { sessionId: string }[] };
  expect(result.results.some((r) => r.sessionId === caller.id)).toBe(true);
});
