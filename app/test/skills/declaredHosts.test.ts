import { describe, expect, test } from "bun:test";
import { extractDeclaredHosts } from "../../src/skills/declaredHosts.ts";

describe("extractDeclaredHosts", () => {
  test("reads a REQUIRES.hosts array from source text", () => {
    const source = `export const REQUIRES = { secrets: ["X"], hosts: ["api.notion.com", 'example.com', "api.notion.com"] };`;
    expect(extractDeclaredHosts(source)).toEqual(["api.notion.com", "example.com"]);
  });

  test("returns empty when REQUIRES has no hosts", () => {
    expect(extractDeclaredHosts(`export const REQUIRES = { secrets: ["X"] };`)).toEqual([]);
  });
});
