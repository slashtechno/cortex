// Pure: run/toolResultLimit.ts's per-result cap and spill-to-workspace, plus workspace_read's
// offset/limit slice that reads a spilled file back. Shared fixture (see app/test/setup.ts) sets
// CORTEX_DATA_DIR's workspace folder, which resolveInWorkspace roots the spill files under.
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

const { limitToolResult, spillPath } = await import("../../src/run/toolResultLimit.ts");
const { workspaceTools } = await import("../../src/tools/workspace.ts");
const { resolveInWorkspace } = await import("../../src/sessionData/workspacePaths.ts");
const { runWithSession } = await import("../../src/run/context.ts");

const SID = "s-limit";

const CAP = 2_000;

test("a result under the cap is returned untouched", async () => {
  const result = { status: 200, body: "small" };
  expect(await limitToolResult(SID, "c1", result, CAP)).toBe(result);
});

test("an oversized string field is cut to head+tail and spilled whole to the workspace", async () => {
  const body = "H".repeat(3_000) + "MIDDLE" + "T".repeat(3_000);
  const out = (await limitToolResult(SID, "c2", { status: 200, body }, CAP)) as { status: number; body: string };

  expect(out.status).toBe(200);
  expect(out.body.length).toBeLessThan(CAP + 400);
  expect(out.body.startsWith("HHHH")).toBe(true);
  expect(out.body.endsWith("TTTT")).toBe(true);
  expect(out.body).not.toContain("MIDDLE");
  expect(out.body).toContain(spillPath(SID, "c2", "body"));
  expect(out.body).toContain("workspace_read");

  const spilled = await readFile(await resolveInWorkspace(SID, spillPath(SID, "c2", "body")), "utf-8");
  expect(spilled).toBe(body);
});

test("a bare string result spills under the call id alone", async () => {
  const text = "x".repeat(5_000);
  const out = (await limitToolResult(SID, "c3", text, CAP)) as string;
  expect(out).toContain(spillPath(SID, "c3"));
  expect(await readFile(await resolveInWorkspace(SID, spillPath(SID, "c3")), "utf-8")).toBe(text);
});

test("oversize spread across many small values spills the whole JSON with a preview", async () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ id: i, name: `row-${i}`, note: "n".repeat(20) }));
  const out = (await limitToolResult(SID, "c4", { rows }, CAP)) as { truncated: boolean; preview: string; path: string };
  expect(out.truncated).toBe(true);
  expect(out.path).toBe(spillPath(SID, "c4"));
  expect(JSON.parse(await readFile(await resolveInWorkspace(SID, out.path), "utf-8"))).toEqual({ rows });
});

test("the original result object is never mutated", async () => {
  const result = { body: "y".repeat(5_000) };
  await limitToolResult(SID, "c5", result, CAP);
  expect(result.body.length).toBe(5_000);
});

test("workspace_read offset/limit returns a line slice with totals", async () => {
  const read = workspaceTools.find((t) => t.name === "workspace_read")!;
  const text = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`).join("\n");
  await limitToolResult(SID, "c6", text, 10);
  const out = (await runWithSession(SID, () => read.execute({ path: spillPath(SID, "c6"), offset: 11, limit: 5 }))) as {
    content: string;
    offset: number;
    lines: number;
    totalLines: number;
  };
  expect(out.content).toBe("line 11\nline 12\nline 13\nline 14\nline 15");
  expect(out.offset).toBe(11);
  expect(out.lines).toBe(5);
  expect(out.totalLines).toBe(50);
});
