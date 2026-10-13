import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Runs the real box daemon in this process against a scratch directory: the same code the box container runs.
process.env.EXEC_TOKEN = "t";
const { default: daemon, setToken } = await import("../../../exec/src/index.ts");
setToken(() => "t");
const { HttpBox } = await import("../../src/box/http.ts");
const { BoxError } = await import("../../src/box/port.ts");

let server: ReturnType<typeof Bun.serve>;
let box: InstanceType<typeof HttpBox>;
const dir = mkdtempSync(join(tmpdir(), "box-test-"));

beforeAll(() => {
  server = Bun.serve({ port: 0, fetch: daemon.fetch, idleTimeout: 0 });
  box = new HttpBox({ url: `http://localhost:${server.port}`, token: () => "t" });
});
afterAll(() => server.stop(true));

describe("box files", () => {
  it("round-trips text and binary, lists, renames and removes", async () => {
    const fs = box.fs(dir);
    await fs.createDir("a/b", { recursive: true });
    await fs.writeFile("a/b/note.txt", "hello");
    await fs.writeFile("a/bin", new Uint8Array([0, 255, 7]));
    expect(await fs.readTextFile("a/b/note.txt")).toBe("hello");
    expect([...(await fs.readBinaryFile("a/bin"))]).toEqual([0, 255, 7]);
    expect((await fs.listDir("a")).map((e) => e.name).sort()).toEqual(["b", "bin"]);
    await fs.renameFile("a/b", "c");
    expect(await fs.exists("c/note.txt")).toBe(true);
    await fs.remove("c", { recursive: true });
    expect(existsSync(join(dir, "c"))).toBe(false);
  });

  it("reports a missing file as not_found", async () => {
    const err = await box.fs(dir).readTextFile("nope.txt").catch((e) => e);
    expect(err).toBeInstanceOf(BoxError);
    expect((err as InstanceType<typeof BoxError>).code).toBe("not_found");
  });

  it("rejects calls without the token", async () => {
    const bad = new HttpBox({ url: `http://localhost:${server.port}`, token: () => "wrong" });
    expect(await bad.fs(dir).exists("x").catch((e) => e)).toBeInstanceOf(BoxError);
  });
});

const bodyOf = (chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const chunk of chunks) c.enqueue(chunk);
      c.close();
    },
  });

describe("box file streams", () => {
  it("streams a file larger than the old 25MB cap in and back out unchanged", async () => {
    const fs = box.fs(dir);
    const chunk = new Uint8Array(1024 * 1024).fill(7);
    const out = await fs.writeStream("big/blob.bin", bodyOf(Array.from({ length: 30 }, () => chunk)), { maxBytes: 100 * 1024 * 1024 });
    expect(out.size).toBe(30 * 1024 * 1024);
    const back = await fs.readStream("big/blob.bin");
    expect(back.size).toBe(30 * 1024 * 1024);
    expect((await new Response(back.body).arrayBuffer()).byteLength).toBe(30 * 1024 * 1024);
  });

  it("refuses a body past maxBytes and leaves neither the file nor a partial one", async () => {
    const fs = box.fs(dir);
    const err = await fs.writeStream("cap/x.bin", bodyOf([new Uint8Array(600), new Uint8Array(600)]), { maxBytes: 1000 }).catch((e) => e);
    expect(err).toBeInstanceOf(BoxError);
    expect((err as InstanceType<typeof BoxError>).code).toBe("too_large");
    expect(readdirSync(join(dir, "cap"))).toEqual([]);
  });

  it("an upload cut off mid-body leaves nothing, and keeps the file it would have replaced", async () => {
    const abort = new AbortController();
    const fs = box.fs(dir, abort.signal);
    await fs.writeFile("keep/x.txt", "old");
    const stalled = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(10));
        setTimeout(() => abort.abort(), 50);
      },
    });
    expect(await fs.writeStream("keep/x.txt", stalled, { maxBytes: 1000 }).catch((e) => e)).toBeInstanceOf(BoxError);
    await Bun.sleep(600);
    expect(readFileSync(join(dir, "keep/x.txt"), "utf-8")).toBe("old");
    expect(readdirSync(join(dir, "keep"))).toEqual(["x.txt"]);
  });

  it("a body that errors mid-way leaves the file it would have replaced untouched", async () => {
    const fs = box.fs(dir);
    await fs.writeFile("keep2/x.txt", "old");
    const broken = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(10));
      },
      async pull(c) {
        await Bun.sleep(20);
        c.error(new Error("client went away"));
      },
    });
    await fs.writeStream("keep2/x.txt", broken, { maxBytes: 1000 }).catch((e) => e);
    await Bun.sleep(300);
    expect(readFileSync(join(dir, "keep2/x.txt"), "utf-8")).toBe("old");
    expect(readdirSync(join(dir, "keep2"))).toEqual(["x.txt"]);
  });

  it("reports a missing file and a directory as errors", async () => {
    const fs = box.fs(dir);
    await fs.createDir("somedir");
    const miss = (await fs.readStream("nope.bin").catch((e) => e)) as InstanceType<typeof BoxError>;
    expect(miss.code).toBe("not_found");
    expect(((await fs.readStream("somedir").catch((e) => e)) as InstanceType<typeof BoxError>).code).toBe("is_directory");
  });
});

describe("box exec", () => {
  it("streams output, passes per-call env and reports the exit code", async () => {
    writeFileSync(join(dir, "f.txt"), "x");
    const chunks: string[] = [];
    const r = await box.exec('echo "tok=$MY_TOKEN"; ls f.txt; exit 3', { cwd: dir, env: { MY_TOKEN: "abc" }, onOutput: (t) => chunks.push(t) });
    expect(r.exitCode).toBe(3);
    expect(chunks.join("")).toContain("tok=abc");
    expect(chunks.join("")).toContain("f.txt");
  });

  it("does not leak a per-call env var into the next command", async () => {
    await box.exec("true", { cwd: dir, env: { ONLY_ONCE: "1" } });
    const out: string[] = [];
    await box.exec("echo [$ONLY_ONCE]", { cwd: dir, onOutput: (t) => out.push(t) });
    expect(out.join("")).toContain("[]");
  });

  it("kills the command when the caller aborts", async () => {
    const marker = join(dir, "still-running");
    const ctl = new AbortController();
    const started = Date.now();
    const run = box.exec(`sleep 30; touch ${marker}`, { cwd: dir, signal: ctl.signal }).catch((e) => e);
    setTimeout(() => ctl.abort(), 300);
    const err = await run;
    expect(err).toBeInstanceOf(BoxError);
    expect(Date.now() - started).toBeLessThan(5000);
    await Bun.sleep(300);
    expect(existsSync(marker)).toBe(false);
  });

  it("honors the timeout", async () => {
    const err = await box.exec("sleep 5", { cwd: dir, timeoutSec: 1 }).catch((e) => e);
    expect(err).toBeInstanceOf(BoxError);
    expect((err as InstanceType<typeof BoxError>).code).toBe("timeout");
  });
});
