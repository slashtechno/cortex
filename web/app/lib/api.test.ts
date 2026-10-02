import { describe, expect, test } from "bun:test";
import { API_URL, sessionFileUrl } from "./api.ts";

describe("sessionFileUrl", () => {
  test("encodes each path segment and keeps the slashes", () => {
    expect(sessionFileUrl("s1", "uploads/a#b/c?.md")).toBe(`${API_URL}/api/sessions/s1/files/uploads/a%23b/c%3F.md`);
  });

  test("leaves plain paths readable", () => {
    expect(sessionFileUrl("s1", "logo.svg")).toBe(`${API_URL}/api/sessions/s1/files/logo.svg`);
  });
});
