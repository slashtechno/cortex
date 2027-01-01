import type { ClientChannel } from "ssh2";
import type { LiveBox } from "../boxes/live.ts";
import { quote } from "../boxes/shell.ts";
import type { OpenBox } from "../boxes/ssh.ts";
import { type Agent, type Command, ConnectionLost } from "./engine.ts";

/**
 * Each session's agent is a systemd service named after it, whether Cortex talks to it or the user does in a
 * terminal. It ends with everything the agent started, also what left the agent's process group. That is why it
 * is not Pitchfork, which runs what "box keep" starts and has no standard input.
 */
const unit = (sessionId: string) => `cortex-${sessionId}.service`;

function asService(box: LiveBox, sessionId: string, folder: string, agent: Command, options: string) {
  const settings = Object.entries({ ...box.env(), ...agent.env }).map(
    ([name, value]) => `--setenv=${quote(`${name}=${value}`)}`,
  );
  return [
    `mkdir -p ${quote(folder)}; cd ${quote(folder)};`,
    // Or it takes things like ${NAME} out of what an agent is told.
    `exec systemd-run --expand-environment=no --user --quiet --collect --wait --same-dir --unit=${unit(sessionId)}`,
    // Without a description, the whole command goes into the box's log, with the agent's token in it.
    `--description="Cortex session ${sessionId}" --property=TimeoutStopSec=5 ${options} --setenv=PATH="$PATH"`,
    ...settings,
    ...agent.command.map(quote),
  ].join(" ");
}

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
  return box.start(
    `systemctl --user stop ${unit(sessionId)} 2>/dev/null;
    ${asService(box, sessionId, folder, agent, "--pipe")}`,
  );
}

/** The command for a terminal in the box. */
export const terminalCommand = (box: LiveBox, sessionId: string, folder: string, agent: Command) =>
  asService(box, sessionId, folder, agent, "--pty --setenv=COLORTERM");

/** An agent that the user talks to in a terminal. It is done when they leave it. */
export function watchTerminal(box: LiveBox, sessionId: string): Agent {
  const active = `systemctl --user --quiet is-active ${unit(sessionId)}`;
  // The user's terminal starts it a moment after it gets the command.
  const wait = `for i in $(seq 240); do ${active} && break; sleep .25; done; while ${active}; do sleep .5; done`;
  const left = box.run(wait).then(
    () => {
      if (box.closed) throw new ConnectionLost();
    },
    () => {
      throw new ConnectionLost();
    },
  );
  const stopped = Promise.withResolvers<void>(); // or a terminal that never started it would be waited for
  return {
    done: Promise.race([left, stopped.promise]),
    stop: () =>
      void stopAgent(box, sessionId).then(
        () => stopped.resolve(),
        () => {},
      ),
    steer() {},
  };
}

export const stopAgent = (box: OpenBox, sessionId: string) =>
  box.run(`systemctl --user stop ${unit(sessionId)} 2>/dev/null`);
