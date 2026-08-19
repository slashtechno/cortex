// Shared DB/auth/vault/skills-dir fixture (see app/test/setup.ts). Skill
// dirs specifically must stay under the repo tree, set there (not per
// file): skill code imports bare specifiers like "zod", which only resolve
// via the monorepo's node_modules if there's an ancestor node_modules to
// find — /tmp wouldn't have one.
import { beforeAll, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

const { proposeSkill } = await import("../src/skills/propose.ts");
const { approveSkill } = await import("../src/skills/approve.ts");
const { loadSkill, loadAllApprovedSkills } = await import("../src/skills/registry.ts");
const { setVaultSecret } = await import("../src/vault/vault.ts");

const INDEX_TS = `
import { z } from "zod";
import { getSecret } from "../../../app/src/skills/getSecret.ts";
import { greet } from "./helper.ts";

export const REQUIRES = { secrets: ["TEST_SECRET"] };

export const TOOLS = [
  {
    name: "greet_tool",
    description: "Greets someone using a helper module and a declared secret",
    inputSchema: z.object({ who: z.string() }),
    capability: null,
    execute: async (args) => {
      const secret = await getSecret("TEST_SECRET");
      return { message: greet(args.who), secretLength: secret.length };
    },
  },
  {
    name: "bad_tool",
    description: "Tries to read an undeclared secret",
    inputSchema: z.object({}),
    capability: null,
    execute: async () => {
      await getSecret("SOME_OTHER_SECRET");
      return {};
    },
  },
];
`.trim();

const HELPER_TS = `
export function greet(who) {
  return \`Hello, \${who}! (from helper.ts)\`;
}
`.trim();

const SKILL_MD = `---\nname: test-skill\n---\nA multi-file test skill.`;

// Runs in beforeAll, not top level: under bun test's discovery-then-run
// ordering, top-level code in a test file can execute before other files'
// tests finish, racing shared fixtures — an "Unhandled error between
// tests" failure here previously surfaced exactly that class of bug.
beforeAll(async () => {
  // getSecret() reads from the vault, not process.env — this must actually
  // be in the vault for the test below to mean anything, not just set here
  // for documentation value.
  await setVaultSecret("TEST_SECRET", "shh-its-a-secret");
  await proposeSkill("test-skill", { "index.ts": INDEX_TS, "helper.ts": HELPER_TS, "SKILL.md": SKILL_MD });
  await approveSkill("test-skill");
});

test("multi-file skill loads, imports its own helper module, and can read a declared secret", async () => {
  const tools = await loadSkill("test-skill");
  const greetTool = tools.find((t) => t.name === "greet_tool")!;
  const result = (await greetTool.execute({ who: "world" })) as any;
  expect(result.message).toContain("helper.ts");
  expect(result.secretLength).toBe("shh-its-a-secret".length);
});

test("getSecret() denies a secret the skill didn't declare in REQUIRES.secrets", async () => {
  const tools = await loadSkill("test-skill");
  const badTool = tools.find((t) => t.name === "bad_tool")!;
  await expect(badTool.execute({})).rejects.toThrow(/did not declare/);
});

test("assertNotReservedSecretKey rejects exec_env: and mcp_oauth_state: prefixes", async () => {
  const { assertNotReservedSecretKey } = await import("../src/skills/getSecret.ts");
  expect(() => assertNotReservedSecretKey("exec_env:GITHUB_TOKEN")).toThrow(/reserved/);
  expect(() => assertNotReservedSecretKey("mcp_oauth_state:github")).toThrow(/reserved/);
  expect(() => assertNotReservedSecretKey("GITHUB_TOKEN")).not.toThrow();
});

test("loadAllApprovedSkills aggregates tools across every approved skill, grouped by skill name", async () => {
  const results = await loadAllApprovedSkills();
  expect(results.length).toBeGreaterThan(0);
  expect(results.every((r) => r.name && r.tools.length > 0)).toBe(true);
});

test("a hand-edit after approval fails the integrity check on next load", async () => {
  await writeFile(
    join(process.env.CORTEX_SKILLS_ACTIVE_DIR!, "test-skill", "helper.ts"),
    "export function greet(w) { return 'TAMPERED'; }"
  );
  await expect(loadSkill("test-skill")).rejects.toThrow(/integrity check/);
});
