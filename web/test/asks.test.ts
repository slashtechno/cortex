import { expect, test } from "bun:test";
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

test("an approval that starts an app names the app and its port, which the command shown under it does not say", () => {
  const { title } = askOf({ tool: "bash", args: { command: "bun run server.ts", name: "garden", port: 8080 } });
  expect(title).toContain("garden");
  expect(title).toContain("8080");
});
