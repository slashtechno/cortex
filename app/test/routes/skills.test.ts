import { expect, test } from "bun:test";
import { describe as describeSkill } from "../../src/routes/skills.ts";

test("a front matter description is used, quoted or not, with LF or CRLF line endings", () => {
  expect(describeSkill("---\nname: a\ndescription: Does things\n---\n# A")).toBe("Does things");
  expect(describeSkill('---\r\nname: a\r\ndescription: "Quoted: with colon"\r\n---\r\n# A')).toBe("Quoted: with colon");
});

test("a folded or multi-line description is read as one line", () => {
  expect(describeSkill("---\nname: a\ndescription: >\n  First part\n  second part\n---\n# A")).toBe("First part second part");
});

test("without a front matter description, the first prose line is used", () => {
  expect(describeSkill("# Heading\nBody")).toBe("Heading");
  expect(describeSkill("---\n: : not yaml [\n---\n# Body")).toBeString();
});
