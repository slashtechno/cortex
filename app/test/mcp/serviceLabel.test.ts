// The services line names what each service does, so a model can tell that `exa` is web search.
import { expect, test } from "bun:test";
import { serviceLabel } from "../../src/mcp/registry.ts";

test("a service with a description is labelled with it", () => {
  expect(serviceLabel({ id: "exa", description: "Exa — web search." })).toBe("exa (Exa — web search.)");
});

test("a service without one is its bare id", () => {
  expect(serviceLabel({ id: "notion" })).toBe("notion");
});
