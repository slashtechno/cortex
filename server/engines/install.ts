// Puts agents in a box, in a folder of Cortex's own, so the user's own copies in the box stay as they are.

import sdk from "../../node_modules/@anthropic-ai/claude-agent-sdk/package.json" with { type: "json" };
import { accountFolder, commandsOf, kinds, serviceOf } from "../accounts/kinds.ts";
import type { Account } from "../accounts/store.ts";
import type { LiveBox } from "../boxes/live.ts";
import { home, quote } from "../boxes/shell.ts";

/** Lets a command find what Cortex installed. */
export const withTools = `export PATH="${home}/.cortex/tools/bin:$PATH"`;

/** The version that the SDK here is made for. */
const claudeFolder = `${home}/.cortex/tools/claude-${sdk.claudeCodeVersion}`;
export const claudePath = `${claudeFolder}/bin/claude`;
const installClaude = `npm install --silent --no-fund --no-audit -g --prefix ${claudeFolder} @anthropic-ai/claude-code@${sdk.claudeCodeVersion}`;

/** Has Claude Code keep its sign-in and chats in the folder of an account. */
export const claudeEnv = ({ id }: Pick<Account, "id">) => ({
  CLAUDE_CONFIG_DIR: accountFolder(id),
  DISABLE_AUTOUPDATER: "1",
});

/** Put before its arguments, it runs Claude Code with an account. */
export const claudeCommand = (account: Account) =>
  `${Object.entries(claudeEnv(account))
    .map(([name, value]) => `${name}=${quote(value)}`)
    .join(" ")} ${claudePath}`;

const installing = new WeakMap<LiveBox, Map<string, Promise<void>>>();

/**
 * Makes sure that the agent of an account is in the box, in the version Cortex wants. One that is signed in to there
 * is installed when the user sets it up. onStart runs only if something has to be installed, which takes a while.
 */
export function installed(account: Account, box: LiveBox, onStart = (_name: string) => {}): Promise<void> {
  const { engine, inBox } = kinds[account.kind];
  if (engine === "agent" && inBox) return Promise.resolve();
  const [name, install] =
    engine === "claude"
      ? ["Claude Code", installClaude]
      : [serviceOf(account)?.agent ?? account.name, commandsOf(account).install!];
  const known = installing.get(box) ?? new Map<string, Promise<void>>();
  installing.set(box, known);
  const run = async () => {
    const list = "~/.cortex/tools/installed"; // the commands that were run
    if ((await box.run(`grep -qxF ${quote(install)} ${list}`)).code === 0) return;
    onStart(name);
    const { code, out, err } = await box.run(
      `set -o pipefail; mkdir -p ~/.cortex/tools && ${install} && echo ${quote(install)} >> ${list}`,
    );
    if (code !== 0)
      throw new Error(`Could not install ${name} in ${box.name}: ${(err || out).trim().slice(-500)}`);
  };
  let job = known.get(install);
  if (!job) {
    job = run();
    known.set(install, job);
    job.catch(() => known.delete(install)); // so that the next message tries again
  }
  return job;
}

/** Runs commands of an account's agent, which find its folder in $CORTEX_ACCOUNT. */
const inAccount = ({ id }: Account, ...commands: (string | undefined)[]) =>
  `(${[
    withTools,
    `export CORTEX_ACCOUNT=${accountFolder(id)}`,
    'mkdir -p "$CORTEX_ACCOUNT"',
    ...commands.filter(Boolean),
  ].join("; ")})`;

/** Signs out of an account in a box. What was said there stays. */
export async function signOut(account: Account, box: LiveBox) {
  const command =
    kinds[account.kind].engine === "claude"
      ? `${claudeCommand(account)} auth logout`
      : commandsOf(account).sign_out;
  if (!command) throw new Error(`${account.name} has no command to sign out`);
  const { code, out, err } = await box.run(inAccount(account, command));
  if (code !== 0) throw new Error((err || out).trim());
}

/** Gets an account ready in a box, on a terminal there. */
export function signInCommand(account: Account): string {
  if (kinds[account.kind].engine === "claude")
    return inAccount(account, `${claudeCommand(account)} auth login`);
  const { install, sign_in } = commandsOf(account);
  return inAccount(account, install, sign_in);
}
