import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { accountFolder } from "../server/accounts/kinds.ts";
import type { Account } from "../server/accounts/store.ts";
import type { LiveBox } from "../server/boxes/live.ts";
import { claude } from "../server/engines/claude.ts";

// If one of these were missed, what was said in a terminal would never show, without any error.
test("finds every message in Claude Code's record, also those it took while it worked", async () => {
  const folder = mkdtempSync(join(tmpdir(), "cortex-"));
  const added = (source_uuid: string, commandMode: string, prompt: string) => ({
    type: "attachment",
    uuid: `entry-${source_uuid}`,
    attachment: { type: "queued_command", source_uuid, commandMode, prompt },
  });
  const user = (uuid: string, promptSource: string | undefined, content: string) => ({
    type: "user",
    uuid,
    promptSource,
    message: { role: "user", content },
  });
  const record = [
    user("one", "sdk", "Before"),
    added("two", "prompt", "Added in Cortex"),
    { type: "assistant", uuid: "a", message: { content: [{ type: "text", text: "Done" }] } },
    added("news", "task-notification", "A command has finished"),
    user("three", "typed", "In a terminal"),
    user("model", undefined, "Output of /model"),
    added("four", "prompt", "Added in a terminal"),
  ];
  mkdirSync(join(folder, "projects/shop"), { recursive: true });
  const lines = record.map((entry) => `${JSON.stringify(entry)}\n`).join("");
  writeFileSync(join(folder, "projects/shop/c.jsonl"), `${lines}{"half a li`);
  const box = {
    run: async (command: string) => ({
      code: 0,
      out: execFileSync("bash", ["-c", command.replace(accountFolder("a"), folder)], { encoding: "utf8" }),
    }),
  } as unknown as LiveBox;

  const turns = await claude.history!(box, { id: "a" } as Account, "c", "two");
  assert.deepEqual(
    turns.map(({ point, text, events }) => [point, text, events.length]),
    [
      ["two", "Added in Cortex", 1],
      ["three", "In a terminal", 0],
      ["four", "Added in a terminal", 0],
    ],
  );
});
