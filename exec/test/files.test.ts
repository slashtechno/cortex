import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { putFile, setUploadIdleMs } = await import("../src/files.ts");

const dir = mkdtempSync(join(tmpdir(), "files-"));
const put = (body: ReadableStream<Uint8Array>) =>
  putFile(new Request(`http://box/fs/file?${new URLSearchParams({ cwd: dir, path: "up/x.bin", max: "1000" })}`, { method: "PUT", body, duplex: "half" } as RequestInit));

test("an upload that stops sending is dropped and leaves no temp file", async () => {
  setUploadIdleMs(100);
  const res = await put(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(10)) }));
  expect(await res.json()).toMatchObject({ ok: false, error: { code: "timeout" } });
  expect(readdirSync(join(dir, "up"))).toEqual([]);
  rmSync(dir, { recursive: true, force: true });
});
