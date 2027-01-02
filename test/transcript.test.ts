import assert from "node:assert/strict";
import { test } from "node:test";
import type { Item } from "../server/sessions/items.ts";
import { transcript } from "../server/sessions/transcript.ts";

test("a chat as text says who said what, and what the user refused", () => {
  const items = [
    { type: "user", data: { text: "Clean up", sent: true } },
    { type: "text", data: { text: "I will look." } },
    { type: "approval", data: { title: "rm -rf old", detail: "", answer: "refused" } },
    { type: "text", data: { text: "I left it." } },
    { type: "user", data: { text: "Good", sent: true } },
  ] as Item[];
  assert.equal(
    transcript(items, "short"),
    [
      "**User:**\n\nClean up",
      "**Agent:**\n\nI will look.",
      "*Asked the user to allow: rm -rf old (refused)*",
      "I left it.",
      "**User:**\n\nGood",
    ].join("\n\n"),
  );
});
