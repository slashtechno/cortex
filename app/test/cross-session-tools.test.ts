// Coverage for tools/crossSession.ts — read-only cross-session access,
// gated by the session_data_cross capability. The load-bearing case is that
// a syntactically valid but nonexistent session id must be rejected via a
// real DB lookup BEFORE it's used to build a filesystem path, not just
// pattern-matched.
import { expect, test } from "bun:test";

const { crossSessionTools } = await import("../src/tools/crossSession.ts");
const { runWithSession } = await import("../src/run/context.ts");
const { createSession } = await import("../src/db/sessions.ts");

function tool(name: string) {
  const t = crossSessionTools.find((t) => t.name === name);
  if (!t) throw new Error(`no such tool: ${name}`);
  return t;
}

test("cross-session tools all share the session_data_cross capability bucket", () => {
  expect(tool("session_files_list_other_session").capability).toBe("session_data_cross");
  expect(tool("session_files_read_other_session").capability).toBe("session_data_cross");
  expect(tool("search_chats").capability).toBe("session_data_cross");
});

test("reading or listing a nonexistent session's files is rejected before touching disk", async () => {
  const caller = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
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
  const caller = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const other = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });

  const { writeSessionFile } = await import("../src/sessionData/store.ts");
  await writeSessionFile(other.id, "shared.txt", "hello from the other session");

  const result = (await runWithSession(caller.id, () =>
    tool("session_files_read_other_session").execute({ sessionId: other.id, path: "shared.txt" })
  )) as { content: string };
  expect(result.content).toBe("hello from the other session");

  // The caller's own directory must NOT be affected or readable through this path.
  await expect(
    runWithSession(caller.id, () =>
      tool("session_files_read_other_session").execute({ sessionId: caller.id, path: "shared.txt" })
    )
  ).rejects.toThrow();
});

test("search_chats tool delegates to the shared search implementation", async () => {
  const caller = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
  const { appendEvent } = await import("../src/db/events.ts");
  appendEvent(caller.id, { type: "user.message", text: "remember the giraffe migration plan" });

  const result = (await runWithSession(caller.id, () =>
    tool("search_chats").execute({ query: "giraffe" })
  )) as { results: { sessionId: string }[] };
  expect(result.results.some((r) => r.sessionId === caller.id)).toBe(true);
});
