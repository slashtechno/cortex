import { expect, test } from "bun:test";
import type { ConnectionSummary } from "@cortex/shared";
import { askOf, ruleOffer } from "../src/lib/asks.ts";

const call = (command: string, by: "reviewer" | "mode" | "rule" = "reviewer") => ({
  tool: "bash",
  args: { command },
  gate: { verdict: "ask" as const, by, reason: "" },
});

test("an approval offers an exact allow rule only for one plain command the reviewer held", () => {
  expect(ruleOffer(call("bun  test ./core"))).toBe("bun test ./core");
  for (const command of ["ls -la && uname -a", "git commit -m 'x y'", "rm *.log", "echo $HOME", "cat a | wc -l"]) expect(ruleOffer(call(command))).toBeNull();
  expect(ruleOffer(call("bun test", "mode"))).toBeNull();
  expect(ruleOffer(call("bun test", "rule"))).toBeNull();
});

test("an approval that starts an app names it, which the command shown under it does not say", () => {
  expect(askOf({ tool: "bash", args: { command: "bun run server.ts", name: "garden" } }).title).toContain("garden");
});

test("an approval names a connection as the user does now, also when its slug starts like another's, and by its slug once it is gone", () => {
  const all = [
    { slug: "mail", name: "Work mail" },
    { slug: "mail__old", name: "Archive" },
  ] as ConnectionSummary[];
  const title = (tool: string) => askOf({ tool, args: {} }, all).title;
  expect(title("mcp__mail__archive_all")).toBe("Archive all in Work mail");
  expect(title("mcp__mail__old__search")).toBe("Search in Archive");
  expect(title("mcp__notion__update_page")).toBe("Update page in notion");
});
