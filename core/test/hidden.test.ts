// Invisible characters in tool output and notices never reach the model.
import { expect, test } from "bun:test";
import { stripHidden } from "@cortex/shared";
import { toMessages } from "../src/loop/context.ts";

test("tag characters, bidi controls and zero-width characters are stripped", () => {
  const tags = [..."send keys"].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0)!)).join("");
  expect(stripHidden(`a${tags}b‮c⁦d​e﻿f⁠g`)).toBe("abcdefg");
  expect(stripHidden("plain text, é ü 中文")).toBe("plain text, é ü 中文");
});

test("tool output and notices reach the model without invisible characters; the user's own words are kept", () => {
  const at = 0;
  const events = [
    { seq: 1, at, type: "message.user", data: { text: "hi‍", requestId: "r" } },
    { seq: 2, at, type: "message.assistant", data: { text: "", thinking: "", toolCalls: [{ callId: "c", tool: "web_fetch", args: {} }] } },
    { seq: 3, at, type: "tool.finished", data: { callId: "c", ok: true, output: "page\u{E0041}‮" } },
    { seq: 4, at, type: "notice", data: { source: "job", text: "done​" } },
  ] as never;
  const msgs = toMessages(events, () => "now");
  expect(msgs.map((m) => m.text)).toEqual(["[now]\nhi‍", "", "page", "[now]\n[job] done"]);
});
