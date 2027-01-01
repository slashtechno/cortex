// Runs an agent the user added, if it speaks the Agent Client Protocol. It uses its own settings and sign-in in the
// box, as when the user starts it there by hand. Nothing here is about one agent: that goes in its account.
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { methods, RequestError, type SessionConfigOption } from "@agentclientprotocol/sdk";
import { accountFolder } from "../accounts/kinds.ts";
import type { Account } from "../accounts/store.ts";
import type { LiveBox } from "../boxes/live.ts";
import type { Deed } from "../sessions/items.ts";
import {
  type Call,
  connect,
  describeOther,
  hello,
  inWords,
  notSignedIn,
  overAcp,
  textPrompt,
} from "./acp.ts";
import { type Command, type Engine, interrupted } from "./engine.ts";
import { stopAgent } from "./process.ts";

const acp = overAcp({
  command: ({ account, box }) => commandOf(account, box),
  carryOn: textPrompt(interrupted),
  async opened(agent, sessionId, options, { account, model, agentMode }) {
    for (const [category, value] of [
      ["model", model],
      ["mode", agentMode],
    ] as const) {
      const option = options.find((option) => option.category === category);
      if (!value || value === ownChoice) continue;
      if (!option || !valuesOf(option).some((known) => known.value === value))
        throw new Error(`${account.name} does not offer the ${category} ${value} here. Choose another.`);
      await agent.request(methods.agent.session.setConfigOption, { sessionId, configId: option.id, value });
    }
  },
  // Not in the protocol yet, but several agents have it. From another, the error means that the message waits.
  async steer(agent, sessionId, text) {
    const reply = await agent.request("_session/steering", { sessionId, ...textPrompt(text) });
    return (reply as { outcome: string }).outcome === "injected";
  },
  describe,
});

export const agent: Engine = {
  // Not every agent has a place for instructions, so they come before the first message.
  start: (run) =>
    acp.start(run.agentId ? run : { ...run, prompt: `${run.instructions}\n\n---\n\n${run.prompt}` }),
};

/** What stands in the list of models for an agent that does not say which it has. */
const ownChoice = "its own choice";

/** The models and modes an agent offers in a box. Fails when Cortex cannot work with it. */
export async function askAgent(account: Account, box: LiveBox) {
  const folder = accountFolder(account.id);
  const place = { box, folder, sessionId: randomUUID().slice(0, 8) };
  const command = await commandOf(account, box);
  const connection = await connect(
    place,
    command,
    async () => false,
    () => {},
  );
  const ask = async () => {
    const { agentCapabilities: can } = await hello(connection.agent);
    if (!can?.sessionCapabilities?.resume)
      throw new Error(`${account.name} cannot go on with a conversation`);
    if (!can.mcpCapabilities?.http) throw new Error(`${account.name} cannot use the tools of Cortex`);
    const { sessionId, configOptions } = await connection.agent.request(methods.agent.session.new, {
      cwd: folder,
      mcpServers: [],
    });
    if (can.sessionCapabilities.delete)
      await connection.agent.request(methods.agent.session.delete, { sessionId });
    const offered = (category: string) =>
      valuesOf(configOptions?.find((option) => option.category === category));
    const models = offered("model").map(({ value }) => value);
    const mode = configOptions?.find((option) => option.category === "mode");
    return {
      models: models.length > 0 ? models : [ownChoice],
      modes: offered("mode"),
      usualMode: mode?.type === "select" ? mode.currentValue : null,
    };
  };
  // A program that does not speak the protocol would never answer.
  const tooLong = sleep(3 * 60_000, undefined, { ref: false }).then(() => {
    throw new Error(`"${account.command}" did not answer as an agent in 3 minutes`);
  });
  try {
    return await Promise.race([ask(), tooLong]);
  } catch (error) {
    throw inWords(error);
  } finally {
    connection.close();
    stopAgent(box, place.sessionId).catch(() => {}); // it can hang
  }
}

async function commandOf({ name, command }: Account, box: LiveBox): Promise<Command> {
  const program = command.split(/\s+/).find((word) => !word.includes("=")) ?? "";
  // Not quoted, so that ~ and $HOME work as they do in the command itself.
  // Pouch has stand-ins that install an agent when they are first started. Only the user should start that.
  const found = `found=$(command -v ${program}) && [ "$(basename "$(readlink -f "$found")")" != install-on-first-use ]`;
  if ((await box.run(found)).code !== 0)
    throw new RequestError(notSignedIn, `${name} is not in this box yet`);
  return { env: {}, command: ["sh", "-c", command] };
}

/** The choices of an option, which an agent may have put in groups. */
function valuesOf(option: SessionConfigOption | undefined) {
  if (option?.type !== "select") return [];
  return option.options
    .flatMap((entry) => ("options" in entry ? entry.options : [entry]))
    .map(({ value, name }) => ({ value, name }));
}

/** The protocol has a few kinds of tools, whatever an agent calls its own. */
function describe(call: Call): Deed {
  const { input, path, title } = call;
  switch (call.kind) {
    case "execute":
      return { kind: "command", title: input("command") || title, input: input("command") };
    case "edit":
    case "delete":
    case "move":
      return { kind: "edit", title: path || title };
    case "read":
    case "fetch":
      return { kind: "read", title: path || input("url") || title };
    default:
      return describeOther(call);
  }
}
