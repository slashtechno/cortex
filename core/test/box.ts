// The real box daemon in a process of its own, on a temp folder.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { boxHttp } from "../src/adapters/boxHttp/index.ts";
import { cleanup, tempDir } from "./helpers.ts";

export async function startBox() {
  const root = tempDir();
  // The token reaches the box as core gives it: in a file.
  const tokenFile = `${root}.token`;
  writeFileSync(tokenFile, "test-token");
  const daemon = Bun.spawn(["bun", join(import.meta.dir, "../../box/src/main.ts")], {
    env: { ...process.env, BOX_ROOT: root, BOX_TOKEN_FILE: tokenFile, BOX_PORT: "0", BOX_IN_CONTAINER: "1" },
    stdout: "pipe",
    stderr: "inherit",
  });
  let out = "";
  const reader = daemon.stdout.getReader();
  while (!/listening on [^,]+:\d+/.test(out)) out += new TextDecoder().decode((await reader.read()).value);
  const url = `http://${out.match(/listening on ([^,]+:\d+)/)![1]}`;
  const stop = () => {
    daemon.kill();
    cleanup(root);
    cleanup(tokenFile);
  };
  return { root, url, box: boxHttp({ url, root, token: () => "test-token" }), stop };
}
