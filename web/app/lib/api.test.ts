import { describe, expect, test } from "bun:test";
import { API_URL, buildUrl, fileUrl } from "./api.ts";

describe("buildUrl", () => {
  test("fills :params and encodes them", () => {
    expect(buildUrl(["sessions", ":id", "stop"], { param: { id: "a b" } })).toBe(`${API_URL}/api/sessions/a%20b/stop`);
  });

  test("appends only the query values that are set", () => {
    expect(buildUrl(["projects"], { query: { a: "1", b: undefined, c: "x y" } })).toBe(`${API_URL}/api/projects?a=1&c=x%20y`);
  });
});

describe("fileUrl", () => {
  test("puts scope and path in the query so # and ? survive", () => {
    expect(fileUrl("s1", "chat", "uploads/a#b.md")).toBe(`${API_URL}/api/sessions/s1/files/content?scope=chat&path=uploads%2Fa%23b.md`);
  });

  test("asks for a download when told to", () => {
    expect(fileUrl("s1", "project", "x.txt", true)).toContain("download=1");
  });
});
