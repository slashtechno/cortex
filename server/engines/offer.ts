// What starts an agent in a box, and which models and modes it has there.
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { RequestError, type SessionConfigOption } from "@agentclientprotocol/sdk/experimental/v2";
import { accountFolder, commandsOf } from "../accounts/kinds.ts";
import type { Account } from "../accounts/store.ts";
import type { LiveBox } from "../boxes/live.ts";
import { cortexServer, inWords, notSignedIn, startTalk, type Talk } from "./acp.ts";
import type { Command, Run } from "./engine.ts";
import { withTools } from "./install.ts";
import { stopAgent } from "./process.ts";

/** What stands in the list of models for an agent that does not say which it has. */
export const ownChoice = "its own choice";

/** The models and modes an agent offers in a box. Fails when Cortex cannot work with it. */
export async function askAgent(account: Account, box: LiveBox) {
  const folder = accountFolder(account.id);
  const { command, ask_mode, auto_mode } = commandsOf(account);
  const place = { box, folder, sessionId: randomUUID().slice(0, 8) };
  let talk: Talk | undefined;
  const ask = async () => {
    const listener = {
      update() {},
      ended() {},
      ask: async () => ({ outcome: { outcome: "cancelled" as const } }),
      question: async () => ({ action: "cancel" as const }),
    };
    talk = await startTalk(place, await commandOf(account, box), listener);
    if (!talk.canResume) throw new Error(`${account.name} cannot go on with a chat after it was closed`);
    if (!talk.canUseTools) throw new Error(`${account.name} cannot use the tools of Cortex`);
    const { sessionId, configOptions } = await talk.open({
      cwd: folder,
      mcpServers: cortexServer({ box, token: "" }), // as in a session, because its settings can be about them
    });
    if (talk.canDelete) await talk.delete(sessionId);
    const option = (category: string) => configOptions?.find((option) => option.category === category);
    const models = valuesOf(option("model")).map(({ value }) => value);
    const mode = option("mode");
    return {
      models: models.length > 0 ? models : [ownChoice],
      // With modes for Ask and Auto, the choice between those two is enough.
      modes: ask_mode || auto_mode ? [] : valuesOf(mode),
      usualMode: mode?.type === "select" ? String(mode.currentValue) : null,
    };
  };
  // A program that does not speak the protocol would never answer.
  const tooLong = sleep(3 * 60_000, undefined, { ref: false }).then(() => {
    throw new Error(`"${command}" did not answer as an agent in 3 minutes`);
  });
  try {
    return await Promise.race([ask(), tooLong]);
  } catch (error) {
    throw inWords(error);
  } finally {
    talk?.close();
    stopAgent(box, place.sessionId).catch(() => {}); // it can hang
  }
}

/** Starts the agent of an account. In a session it can reach that session's models, where Cortex adds the key. */
export async function commandOf(
  account: Account,
  box: LiveBox,
  session?: Pick<Run, "token" | "model">,
): Promise<Command> {
  const { name, reviewer } = account;
  const { command = "" } = commandsOf(account);
  const program = command.split(/\s+/).find((word) => !word.includes("=")) ?? "";
  const env = {
    CORTEX_ACCOUNT: accountFolder(account.id),
    ...(session && {
      CORTEX_MODELS: `http://127.0.0.1:${box.port}/models`,
      CORTEX_TOKEN: session.token,
      CORTEX_MODEL: session.model,
      CORTEX_REVIEWER: reviewer,
    }),
  };
  // Not quoted, so that ~ and $HOME work as they do in the command itself.
  // Pouch has stand-ins that install an agent when they are first started. Only the user should start that.
  const found = `${withTools}; found=$(command -v ${program}) && [ "$(basename "$(readlink -f "$found")")" != install-on-first-use ]`;
  if ((await box.run(found)).code !== 0)
    throw new RequestError(notSignedIn, `${name} is not in this box yet`);
  return { env, command: ["sh", "-c", `${withTools}; mkdir -p "$CORTEX_ACCOUNT"; ${command}`] };
}

/** The choices of an option, which an agent may have put in groups. */
export function valuesOf(option: SessionConfigOption | undefined) {
  if (option?.type !== "select") return [];
  const entries = option.options as (
    | { value: string; name: string }
    | { options: { value: string; name: string }[] }
  )[];
  return entries
    .flatMap((entry) => ("options" in entry ? entry.options : [entry]))
    .map(({ value, name }) => ({ value, name }));
}
