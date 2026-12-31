// Puts the agents in a box: the versions Cortex was tested with, in a folder of its own, so the user's own
// copies in the box stay as they are.

import { readFileSync } from "node:fs";
import type { LiveBox } from "../boxes/live.ts";
import { home } from "../boxes/shell.ts";

const sdk = JSON.parse(
  readFileSync(
    new URL("../../node_modules/@anthropic-ai/claude-agent-sdk/package.json", import.meta.url),
    "utf8",
  ),
) as { claudeCodeVersion: string };

const tools = `${home}/.cortex/tools`;
const claudeFolder = `${tools}/claude-${sdk.claudeCodeVersion}`;
const fxVersion = "0.0.21";
const fxFolder = `${tools}/fx-${fxVersion}`;

export const programs = {
  claude: {
    name: "Claude Code",
    path: `${claudeFolder}/bin/claude`,
    install: `npm install --silent --no-fund --no-audit -g --prefix ${claudeFolder} @anthropic-ai/claude-code@${sdk.claudeCodeVersion}`,
  },
  fx: {
    name: "fx",
    path: `${fxFolder}/fx`,
    // Without HOME it leaves the user's shell settings alone.
    install: `curl -fsSL https://fx.sh/setup.sh | env -u HOME FX_INSTALL_DIR=${fxFolder} bash -s -- v${fxVersion}`,
  },
};

const installing = new WeakMap<LiveBox, Map<string, Promise<void>>>();

/** Makes sure an agent is in the box. onStart runs only if it has to be installed, which takes a while. */
export function installed(box: LiveBox, engine: keyof typeof programs, onStart = () => {}): Promise<void> {
  const known = installing.get(box) ?? new Map<string, Promise<void>>();
  installing.set(box, known);
  const { name, path, install } = programs[engine];
  const run = async () => {
    if ((await box.run(`test -x ${path}`)).code === 0) return;
    onStart();
    const folder = path.slice(0, path.lastIndexOf(engine === "claude" ? "/bin/" : "/"));
    // Versions that an older Cortex used.
    const removeOthers = `find ${tools} -maxdepth 1 -name '${engine}-*' ! -path ${folder} -exec rm -rf {} +`;
    const { code, out, err } = await box.run(
      `set -o pipefail; mkdir -p ${folder} && ${install} && ${removeOthers}`,
    );
    if (code !== 0)
      throw new Error(`Could not install ${name} in ${box.name}: ${(err || out).trim().slice(-500)}`);
  };
  let job = known.get(engine);
  if (!job) {
    job = run();
    known.set(engine, job);
    job.catch(() => known.delete(engine)); // so that the next message tries again
  }
  return job;
}
