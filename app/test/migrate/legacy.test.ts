// Moving from the old design: every chat is exported with matching counts before anything is removed.
import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { makeMemoryBox } from "../helpers/fakeRuntime.ts";
import { makeSession } from "../helpers/fixtures.ts";

process.env.BOX_WORKSPACE = "/workspace";
const { db } = await import("../../src/db/client.ts");
const { dataPath } = await import("../../src/config/paths.ts");
const { runLegacyMigration, renderChatMarkdown } = await import("../../src/migrate/legacy.ts");
const { setVaultSecret, getVaultSecret, listVaultKeys } = await import("../../src/vault/vault.ts");
const { vaultSecrets } = await import("../../src/secrets/vaultSecrets.ts");
const { listProjects } = await import("../../src/projects/projects.ts");

const event = (sessionId: string, seq: number, payload: object) =>
  db.query("INSERT INTO events (session_id, seq, type, payload, ts) VALUES (?, ?, ?, ?, ?)").run(sessionId, seq, (payload as { type: string }).type, JSON.stringify(payload), "2026-09-01T10:00:00Z");

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

test("renders a chat as markdown with its messages, tool calls and errors", () => {
  const md = renderChatMarkdown(
    { id: "abc", title: "Vocab", provider: "p", model: "m", status: "FINISHED", created_at: "2026-09-01" },
    [
      { type: "user.message", ts: "", payload: JSON.stringify({ type: "user.message", text: "hello" }) },
      { type: "tool.call", ts: "", payload: JSON.stringify({ type: "tool.call", toolName: "workspace_exec", args: { command: "ls" } }) },
      { type: "tool.result", ts: "", payload: JSON.stringify({ type: "tool.result", result: "a.txt", isError: false }) },
      { type: "assistant.message", ts: "", payload: JSON.stringify({ type: "assistant.message", text: "done" }) },
      { type: "error", ts: "", payload: JSON.stringify({ type: "error", message: "boom" }) },
    ]
  );
  expect(md).toContain("# Vocab");
  expect(md).toContain("## You\n\nhello");
  expect(md).toContain("Tool call: `workspace_exec`");
  expect(md).toContain("## Agent\n\ndone");
  expect(md).toContain("> Error: boom");
});

test("exports every old chat, moves the old workspaces, converts memory and exec env vars, and drops the old tables", async () => {
  const box = makeMemoryBox();
  // The old design: sessions with no conversation, events, per-chat workspaces and a shared folder.
  const old = [makeSession(), makeSession()];
  for (const s of old) db.query("UPDATE sessions SET conversation_id = NULL, title = ? WHERE id = ?").run(`Old ${s.id.slice(0, 4)}`, s.id);
  event(old[0]!.id, 1, { type: "user.message", text: "first" });
  event(old[0]!.id, 2, { type: "assistant.message", text: "reply" });
  event(old[1]!.id, 1, { type: "user.message", text: "second" });
  const fs = box.fs("/workspace");
  await fs.writeFile(`sessions/${old[0]!.id}/code.py`, "print(1)");
  await fs.writeFile("shared/notes.md", "shared note");
  write(dataPath("memory.json"), JSON.stringify({ next: 3, entries: [{ id: "m1", text: "likes tea" }, { id: "m2", text: "lives in Berlin" }] }));
  write(dataPath("session-data", old[0]!.id, "uploads", "a.txt"), "uploaded");
  await setVaultSecret("exec_env:LEGACY_TOKEN", "legacy-value");

  const result = await runLegacyMigration(box, () => {});
  expect(result).toEqual({ exported: 2 });

  const chats = await fs.listDir("/workspace/archive/chats");
  expect(chats.length).toBe(2);
  expect(await fs.readTextFile(`/workspace/archive/chats/${chats.find((c) => c.name.includes(old[0]!.id.slice(0, 8)))!.name}`)).toContain("reply");
  expect(await fs.exists(`/workspace/archive/workspaces/${old[0]!.id}/code.py`)).toBe(true);
  expect(await fs.exists("/workspace/archive/files/" + old[0]!.id + "/uploads/a.txt")).toBe(true);
  expect(await fs.exists("/workspace/sessions")).toBe(false);

  expect(listProjects().some((p) => p.slug === "shared-files")).toBe(true);
  expect(await fs.readTextFile("/workspace/projects/shared-files/shared/notes.md")).toBe("shared note");
  expect(await fs.readTextFile("/workspace/memory/memory.md")).toContain("- likes tea");
  expect(existsSync(dataPath("memory.json.migrated"))).toBe(true);

  expect(await getVaultSecret("LEGACY_TOKEN")).toBe("legacy-value");
  expect((await listVaultKeys()).includes("exec_env:LEGACY_TOKEN")).toBe(false);
  expect(await vaultSecrets.resolveShell(["LEGACY_TOKEN"])).toEqual({ LEGACY_TOKEN: "legacy-value" });

  expect(db.query("SELECT COUNT(*) AS n FROM sessions WHERE conversation_id IS NULL").get()).toEqual({ n: 0 });
  expect(db.query("SELECT 1 FROM sqlite_master WHERE name = 'events'").get()).toBeNull();
  expect(await runLegacyMigration(box, () => {})).toBe("skipped");
});
