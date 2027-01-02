import type { ClientChannel } from "ssh2";
import type { LiveBox } from "../boxes/live.ts";
import { quote } from "../boxes/shell.ts";
import type { OpenBox } from "../boxes/ssh.ts";
import type { Command } from "./engine.ts";

/**
 * Each session's agent is a systemd service named after it. It ends with everything the agent started, also what
 * left the agent's process group. That is why it is not Pitchfork, which runs what "box keep" starts and has no
 * standard input.
 */
const unit = (sessionId: string) => `cortex-${sessionId}.service`;

/**
 * Starts an agent in a box as the systemd service of its session, first stopping what is left of the
 * last one. After a lost connection the old process may still be running, and two would do the work twice.
 */
export function startAgent(
  box: LiveBox,
  sessionId: string,
  folder: string,
  agent: Command,
): Promise<ClientChannel> {
  const settings = Object.entries({ ...box.env(), ...agent.env }).map(([name, value]) =>
    quote(`${name}=${value}`),
  );
  return box.start(
    [
      `systemctl --user stop ${unit(sessionId)} 2>/dev/null;`,
      // Its name is taken until whoever waited for it is gone too.
      `for try in $(seq 100); do [ "$(systemctl --user show -P LoadState ${unit(sessionId)})" = not-found ] && break; sleep 0.05; done;`,
      `mkdir -p ${quote(folder)}; cd ${quote(folder)};`,
      // Or it takes things like ${NAME} out of what an agent is told.
      `exec systemd-run --expand-environment=no --user --quiet --collect --wait --same-dir --unit=${unit(sessionId)}`,
      // Without a description, the whole command goes into the box's log, with the agent's token in it.
      `--description="Cortex session ${sessionId}" --property=TimeoutStopSec=5 --pipe`,
      // The box's own variables, and then Cortex's, which win.
      `--property=EnvironmentFile=-/etc/environment env PATH="$PATH"`,
      ...settings,
      ...agent.command.map(quote),
    ].join(" "),
  );
}

export const stopAgent = (box: OpenBox, sessionId: string) =>
  box.run(`systemctl --user stop ${unit(sessionId)} 2>/dev/null`);
