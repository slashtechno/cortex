import type { ClientChannel } from "ssh2";
import type { Connection } from "../boxes/connection.ts";
import type { LiveBox } from "../boxes/live.ts";

export const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

export const unitName = (sessionId: string) => `cortex-${sessionId}`;

/**
 * Starts an agent in a box as the systemd service of its session, first stopping what is left of the
 * last one. After a lost connection the old process may still be running, and two would do the work twice.
 */
export function startAgent(
  box: LiveBox,
  sessionId: string,
  folder: string,
  env: Record<string, string>,
  command: string[],
): Promise<ClientChannel> {
  const unit = unitName(sessionId);
  const settings = Object.entries({ ...box.env(), ...env }).map(
    ([name, value]) => `--setenv=${quote(`${name}=${value}`)}`,
  );
  return box.start(
    [
      `mkdir -p ${quote(folder)}; systemctl --user stop ${unit} 2>/dev/null;`,
      `exec systemd-run --user --quiet --collect --pipe --wait --unit=${unit} --working-directory=${quote(folder)}`,
      `--setenv=PATH="$PATH"`,
      ...settings,
      ...command.map(quote),
    ].join(" "),
  );
}

export const stopAgent = (box: Connection, sessionId: string) =>
  box.run(`systemctl --user stop ${unitName(sessionId)} 2>/dev/null`);
