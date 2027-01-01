// Puts the agents in a box: the versions Cortex was tested with, in a folder of its own, so the user's own
// copies in the box stay as they are.

import { readFileSync } from "node:fs";
import { accountFolder, kinds } from "../accounts/kinds.ts";
import type { Account } from "../accounts/store.ts";
import type { LiveBox } from "../boxes/live.ts";
import { home, quote } from "../boxes/shell.ts";

const sdk = JSON.parse(
  readFileSync(
    new URL("../../node_modules/@anthropic-ai/claude-agent-sdk/package.json", import.meta.url),
    "utf8",
  ),
) as { claudeCodeVersion: string };

const tools = `${home}/.cortex/tools`;
const npm = "npm install --silent --no-fund --no-audit -g --prefix";

type Program = {
  name: string;
  folder: string;
  path: string;
  install: string;
  /** What signs in to a plan, and out of it. */
  signIn: string;
  signOut: string;
  /** Has it keep its sign-in and chats in the folder of an account. */
  env(accountFolder: string): Record<string, string>;
};

function claudeCode(version = sdk.claudeCodeVersion): Program {
  const folder = `${tools}/claude-${version}`;
  return {
    name: "Claude Code",
    folder,
    path: `${folder}/bin/claude`,
    install: `${npm} ${folder} @anthropic-ai/claude-code@${version}`,
    signIn: "auth login",
    signOut: "auth logout",
    env: (folder) => ({ CLAUDE_CONFIG_DIR: folder }),
  };
}

function fx(version = "0.0.21"): Program {
  const folder = `${tools}/fx-${version}`;
  return {
    name: "fx",
    folder,
    path: `${folder}/fx`,
    // Without HOME it leaves the user's shell settings alone.
    install: `curl -fsSL https://fx.sh/setup.sh | env -u HOME FX_INSTALL_DIR=${folder} bash -s -- v${version}`,
    signIn: "login codex",
    signOut: "logout codex",
    env: (folder) => ({ FX_HOME: folder, FX_NO_OPEN_BROWSER: "1" }),
  };
}

export const programs = { claude: claudeCode(), fx: fx() };

/** Put before a command in a box, it has an agent use this account. */
export const inAccount = ({ id }: Account, engine: keyof typeof programs) =>
  Object.entries(programs[engine].env(accountFolder(id)))
    .map(([name, value]) => `${name}=${quote(value)}`)
    .join(" ");

const installing = new WeakMap<LiveBox, Map<string, Promise<void>>>();

/** Makes sure an agent is in the box. onStart runs only if it has to be installed, which takes a while. */
export function installed(box: LiveBox, engine: keyof typeof programs, onStart = () => {}): Promise<void> {
  const known = installing.get(box) ?? new Map<string, Promise<void>>();
  installing.set(box, known);
  const { name, folder, path, install } = programs[engine];
  const run = async () => {
    if ((await box.run(`test -x ${path}`)).code === 0) return;
    onStart();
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

/** Signs out of a plan in a box. What was said there stays. */
export async function signOut(account: Account, box: LiveBox) {
  const { engine } = kinds[account.kind];
  if (engine === "agent") throw new Error(`Sign out of ${account.name} in a terminal of the box`);
  const { path, signOut } = programs[engine];
  const { code, out, err } = await box.run(`${inAccount(account, engine)} ${path} ${signOut}`);
  if (code !== 0) throw new Error((err || out).trim());
}

/** Gets an account ready in a box, on a terminal there. */
export function signInCommand(account: Account): string {
  const { engine } = kinds[account.kind];
  if (engine === "agent") return [account.install, account.sign_in].filter(Boolean).join("; ");
  const { path, signIn } = programs[engine];
  return `mkdir -p ${accountFolder(account.id)}; ${inAccount(account, engine)} ${path} ${signIn}`;
}
