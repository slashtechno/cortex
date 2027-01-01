import type { ClientChannel } from "ssh2";
import type { LiveBox } from "../boxes/live.ts";
import { quote } from "../boxes/shell.ts";
import type { OpenBox } from "../boxes/ssh.ts";
import { type Agent, type Command, ConnectionLost } from "./engine.ts";

/**
 * Each session's agent is a systemd unit named after it: a service when Cortex talks to it, or a scope,
 * which is the same around a program on the user's own terminal. It ends with everything the agent started,
 * also what left the agent's process group. That is why it is not Pitchfork, which also has no standard input.
 */
const service = (sessionId: string) => `cortex-${sessionId}.service`;
const scope = (sessionId: string) => `cortex-${sessionId}.scope`;

function asUnit(box: LiveBox, folder: string, agent: Command, options: string) {
  const settings = Object.entries({ ...box.env(), ...agent.env }).map(
    ([name, value]) => `--setenv=${quote(`${name}=${value}`)}`,
  );
  return [
    `mkdir -p ${quote(folder)}; cd ${quote(folder)};`,
    `exec systemd-run --user --quiet --collect ${options} --setenv=PATH="$PATH"`,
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
    `systemctl --user stop ${service(sessionId)} 2>/dev/null;
    ${asUnit(box, folder, agent, `--pipe --wait --same-dir --unit=${service(sessionId)}`)}`,
  );
}

/** The command for a terminal in the box. */
export const terminalCommand = (box: LiveBox, sessionId: string, folder: string, agent: Command) =>
  asUnit(box, folder, agent, `--scope --unit=${scope(sessionId)}`);

/** An agent that the user talks to in a terminal. It is done when they leave it. */
export function watchTerminal(box: LiveBox, sessionId: string): Agent {
  const active = `systemctl --user --quiet is-active ${scope(sessionId)}`;
  // The user's terminal starts it a moment after it gets the command.
  const wait = `for i in $(seq 60); do ${active} && break; sleep .25; done; while ${active}; do sleep .5; done`;
  return {
    done: box.run(wait).then(
      () => {
        if (box.closed) throw new ConnectionLost();
      },
      () => {
        throw new ConnectionLost();
      },
    ),
    stop: () => void stopAgent(box, sessionId).catch(() => {}),
    steer() {},
  };
}

export const stopAgent = (box: OpenBox, sessionId: string) =>
  box.run(`systemctl --user stop ${service(sessionId)} ${scope(sessionId)} 2>/dev/null`);
