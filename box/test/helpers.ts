// The daemon's app in process, on a temp folder of its own.
import { afterAll } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExecResult } from "@cortex/shared";
import { createBoxApp } from "../src/app.ts";

export const headers = { authorization: "Bearer secret-token", "content-type": "application/json" };

/** Call once at the top of a test file; the folder goes when its tests are done. */
export function testBox() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "cortex-box-")));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const app = createBoxApp({ root, token: () => "secret-token" });

  async function exec(input: object): Promise<{ out: string; result?: ExecResult; error?: unknown }> {
    const text = await (await app.request("/exec", { method: "POST", headers, body: JSON.stringify({ keepBytes: 64 * 1024, ...input }) })).text();
    let out = "";
    let result: ExecResult | undefined;
    let error: unknown;
    for (const block of text.split("\n\n")) {
      const event = block.match(/^event: (.*)$/m)?.[1];
      const data = block.match(/^data: (.*)$/m)?.[1];
      if (!data) continue;
      if (event === "out") out += JSON.parse(data).text;
      if (event === "result") result = JSON.parse(data);
      if (event === "error") error = JSON.parse(data);
    }
    return { out, result, error };
  }

  /** The process id a command wrote to a file. */
  const pidIn = async (path: string) => Number(await Bun.file(join(root, path)).text());
  return { root, app, exec, pidIn };
}

export const lives = (pid: number) => {
  try {
    // A zombie still answers a signal.
    return (
      !Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)])
        .stdout.toString()
        .trim()
        .startsWith("Z") && process.kill(pid, 0)
    );
  } catch {
    return false;
  }
};
