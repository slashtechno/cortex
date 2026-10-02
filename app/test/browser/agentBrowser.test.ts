import { afterAll, expect, test } from "bun:test";
import { BrowserError, fill, openUrl } from "../../src/browser/agentBrowser.ts";
import { runProcess } from "../../src/lib/proc.ts";

const installed = Bun.which("agent-browser") !== null;
const SESSION = `fill-test-${crypto.randomUUID().slice(0, 8)}`;
const cli = (...args: string[]) => runProcess(["agent-browser", "--session", `cortex-${SESSION}`, ...args], { timeoutMs: 30_000 });

afterAll(async () => {
  if (installed) await cli("close").catch(() => {});
});

test.skipIf(!installed)(
  "fill types text that starts with '-' instead of rejecting or parsing it as a flag",
  async () => {
    await openUrl(SESSION, "isolated", "data:text/html,<input id=a>");
    for (const text of ["-5", "- item", "--profile"]) {
      await fill(SESSION, "isolated", "#a", text);
      expect((await cli("get", "value", "#a")).stdout.trim()).toBe(text);
    }
  },
  90_000
);

test.skipIf(!installed)(
  "fill reports a missing element as a BrowserError",
  async () => {
    await openUrl(SESSION, "isolated", "data:text/html,<input id=a>");
    await expect(fill(SESSION, "isolated", "#missing", "x")).rejects.toBeInstanceOf(BrowserError);
  },
  90_000
);

test("fill still refuses a selector that looks like a flag", async () => {
  await expect(fill("any", "isolated", "--profile", "x")).rejects.toBeInstanceOf(BrowserError);
});
