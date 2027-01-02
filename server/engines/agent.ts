// Runs any agent that speaks the Agent Client Protocol.
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  RequestError,
  type RequestPermissionRequest,
  type SessionConfigOption,
  type SessionUpdate,
} from "@agentclientprotocol/sdk/experimental/v2";
import { accountFolder, commandsOf } from "../accounts/kinds.ts";
import type { Account } from "../accounts/store.ts";
import type { LiveBox } from "../boxes/live.ts";
import { inWords, notSignedIn, startTalk, type Talk, toolsFor } from "./acp.ts";
import {
  type Agent,
  type Command,
  ConnectionLost,
  ConversationGone,
  type Engine,
  interrupted,
  NotSignedIn,
  type Run,
  type SlashCommand,
} from "./engine.ts";
import { withTools } from "./install.ts";
import { stopAgent } from "./process.ts";
import { reader } from "./reader.ts";

/** After something in the background ends, the agent may still want to say something about it. */
const lastWords = 10_000;

export const agent: Engine = {
  start(run) {
    const { read, deedOf, nextReply } = reader(run.on);
    const offers = offered();
    const ended = Promise.withResolvers<void>();
    ended.promise.catch(() => {}); // it can end before anything waits for that
    const waiting: { id: number; text: string }[] = []; // messages for after the reply
    let talk: Talk | undefined;
    let conversation = "";
    // "sent" until the agent shows that it is at work on the message
    let state: "starting" | "sent" | "working" | "replied" = "starting";
    let taken: (() => void) | undefined; // runs once the agent shows that it has the message
    let stopped = false;
    let hadBackground = false;
    let open = false; // it has replied, and nothing is known to run
    let timer: NodeJS.Timeout | undefined;

    async function send(text: string, onTaken: () => void) {
      clearTimeout(timer);
      nextReply();
      state = "sent";
      open = false;
      // A command has to come first in a message, so then the instructions wait for the next one.
      const instructions = talk!.takesInstructions || text.startsWith("/") ? "" : run.untold();
      const whole = instructions ? `${instructions}\n\n---\n\n${text}` : text;
      taken = () => {
        onTaken();
        if (instructions) run.on({ type: "told", instructions });
      };
      try {
        await talk!.prompt({ sessionId: conversation, prompt: [{ type: "text", text: whole }] });
        if (state === "sent") state = "working";
      } catch (error) {
        ended.reject(error);
      }
    }

    async function sendLater(id: number, text: string) {
      clearTimeout(timer);
      state = "sent";
      open = false;
      run.on({ type: "background", only: false });
      await run.before(id);
      if (stopped) return ended.resolve();
      await send(text, () => run.on({ type: "steered", id }));
    }

    function update(update: SessionUpdate, from: string) {
      if (conversation && from !== conversation) return; // what a subagent does shows as the result of its step
      if (update.sessionUpdate === "config_option_update")
        return offers.set(update.configOptions as SessionConfigOption[]);
      if (update.sessionUpdate === "available_commands_update")
        return run.on({ type: "commands", commands: update.availableCommands as SlashCommand[] });
      if (state === "starting") return; // about what was before this message
      if (update.sessionUpdate === "state_update") return onState(update as State);
      const reacts = /^(agent_|tool_call)/.test(update.sessionUpdate);
      if (reacts) {
        taken?.();
        taken = undefined;
        if (state === "sent") state = "working";
        if (state === "replied" && !hadBackground) speaksAgain();
      }
      read(update);
    }

    function onState({ state: now, stopReason, background, error }: State) {
      if (background?.length) hadBackground = true;
      if (now === "running") {
        clearTimeout(timer);
        if (state === "replied") {
          nextReply();
          run.on({ type: "background", only: false });
        }
        state = "working";
        open = false;
      }
      if (now !== "idle" || state === "sent") return; // or it is about what was before the message
      taken?.();
      taken = undefined;
      clearTimeout(timer);
      if (stopped) return ended.resolve();
      if (stopReason === "error") return ended.reject(new Error(error?.message ?? "The agent stopped"));
      const early = stopReason && stoppedEarly[stopReason];
      if (early && state === "working") run.on({ type: "note", text: early, error: true });
      state = "replied";
      const next = run.outdated() ? undefined : waiting.shift();
      if (next) return void sendLater(next.id, next.text).catch(ended.reject);
      if (!background) return stayOpen();
      if (background.length > 0) return run.on({ type: "background", only: true });
      if (!hadBackground) return ended.resolve();
      timer = setTimeout(ended.resolve, lastWords);
    }

    /** It may still have something running. Nobody can tell, so it stays until it has been quiet for long. */
    function stayOpen() {
      open = true;
      run.on({ type: "open" });
      clearTimeout(timer);
      timer = setTimeout(ended.resolve, Math.min(run.quiet * 60_000, 2 ** 31 - 1)); // the longest a timer can be
    }

    /** It goes on by itself after its reply, and an agent that cannot say what runs does not say when it is done. */
    function speaksAgain() {
      if (open) {
        nextReply();
        run.on({ type: "background", only: false });
      }
      open = false;
      clearTimeout(timer);
      timer = setTimeout(stayOpen, lastWords);
    }

    async function ask(request: RequestPermissionRequest) {
      const optionFor = (answer: "allow" | "reject") =>
        request.options.find(({ kind }) => kind === `${answer}_once`) ??
        request.options.find(({ kind }) => kind === `${answer}_always`);
      const forGood =
        optionFor("allow")?.kind === "allow_always" &&
        "Once you allow this, the agent does not ask about it again.";
      const reason = [request.description, forGood].filter(Boolean).join("\n");
      const option = optionFor((await run.ask({ ...deedOf(request), reason })) ? "allow" : "reject");
      return {
        outcome: option
          ? { outcome: "selected" as const, optionId: option.optionId }
          : { outcome: "cancelled" as const },
      };
    }

    /** When it only waited, nothing is lost. */
    const onEnd = (error: Error) => (open ? ended.resolve() : ended.reject(error));

    const done = (async () => {
      try {
        const listener = { update, ask, ended: onEnd };
        talk = await startTalk(run, await commandOf(run.account, run.box, run), listener);
        const opened = await Promise.race([openConversation(talk, run, offers), ended.promise]);
        if (!opened || stopped) return;
        conversation = opened;
        run.on({ type: "started", agentId: conversation });
        void send(run.prompt ?? interrupted, () => run.on({ type: "accepted" }));
        await ended.promise;
      } catch (error) {
        if (run.box.closed) throw new ConnectionLost();
        const problem = inWords(error);
        if ((error as RequestError).code === notSignedIn) throw new NotSignedIn(problem.message);
        throw problem;
      } finally {
        clearTimeout(timer);
        talk?.close();
        // With what it still runs. Waited for, or it could stop the session's next agent instead.
        await stopAgent(run.box, run.sessionId).catch(() => {});
      }
    })();

    return {
      done,
      stop() {
        stopped = true;
        if (state === "sent" || state === "working") void talk!.cancel(conversation);
        else ended.resolve();
      },
      steer(id, text) {
        if (state === "replied") return void sendLater(id, text).catch(ended.reject);
        if (!talk?.steers) return void waiting.push({ id, text });
        // Not in the protocol yet, but several agents have it. Too late means that the message starts new work.
        talk
          .request("_session/steering", {
            sessionId: conversation,
            prompt: [{ type: "text", text }],
            _meta: { steering: { idleBehavior: "promptRequired" } },
          })
          .then((reply) => (reply as { outcome: string }).outcome === "injected")
          .catch(() => false)
          .then((arrived) => {
            if (arrived) run.on({ type: "steered", id });
            else if (state === "replied") return sendLater(id, text);
            else waiting.push({ id, text });
          })
          .catch(ended.reject);
      },
    } satisfies Agent;
  },
};

type State = {
  state: string;
  stopReason?: string | null;
  background?: unknown[] | null;
  error?: { message: string } | null;
};

const stoppedEarly: Record<string, string> = {
  max_tokens: "The agent stopped: its reply reached the model's length limit.",
  max_turn_requests: "The agent stopped: it reached its own limit of steps.",
  refusal: "The model declined to go on.",
};

/** What an agent lets the user choose. It can still be loading its models when it answers, and sends a new list later. */
function offered() {
  let options: SessionConfigOption[] = [];
  let change = Promise.withResolvers<void>();
  const find = (category: string, value: string) => {
    const option = options.find((option) => option.category === category);
    // With a key, the service itself said which models it has. An agent can put the name of the service before each.
    const choice = valuesOf(option).find(
      (known) => known.value === value || known.value.endsWith(`/${value}`),
    );
    return choice && { configId: option!.configId, value: choice.value };
  };
  return {
    set(now: SessionConfigOption[] | null | undefined) {
      options = now ?? [];
      change.resolve();
      change = Promise.withResolvers();
    },
    /** Waits for it if it is not there yet. */
    async find(category: string, value: string) {
      const end = Date.now() + 30_000;
      while (!find(category, value) && Date.now() < end)
        await Promise.race([change.promise, sleep(end - Date.now(), undefined, { ref: false })]);
      return find(category, value);
    },
  };
}

async function openConversation(talk: Talk, run: Run, offers: ReturnType<typeof offered>): Promise<string> {
  const { agentId, folder, instructions, account } = run;
  const { ask_mode, auto_mode } = commandsOf(account);
  const place = {
    cwd: folder,
    mcpServers: toolsFor(run),
    ...(talk.takesInstructions && {
      systemPrompt: { mode: "append", content: [{ type: "text" as const, text: instructions }] },
    }),
  };
  const { sessionId, configOptions, availableCommands } = agentId
    ? await talk.resume({ sessionId: agentId, ...place }).catch((error) => {
        if (unknownConversation.includes(error.code)) throw new ConversationGone();
        throw error;
      })
    : await talk.open(place);
  offers.set(configOptions);
  if (availableCommands) run.on({ type: "commands", commands: availableCommands });
  const ownMode = run.mode === "auto" ? auto_mode : ask_mode;
  for (const [category, value] of [
    ["model", run.model],
    ["mode", ownMode || run.agentMode],
  ] as const) {
    if (!value || value === ownChoice) continue;
    const choice = await offers.find(category, value);
    if (!choice)
      throw new Error(
        category === "mode" && ownMode
          ? `${account.name} has no ${run.mode === "auto" ? "Auto" : "Ask"} in this box. Choose the other one beside the model.`
          : `${account.name} does not offer the ${category} ${value} here. Choose another.`,
      );
    const choose = () => talk.choose(sessionId, choice.configId, choice.value);
    await choose().catch(() => sleep(2000).then(choose)); // it can be loading its models anew just then
  }
  return sessionId;
}

/** Not found, or an id the agent does not know. Anything else, such as "busy", is a problem to show. */
const unknownConversation = [-32002, -32602];

/** What stands in the list of models for an agent that does not say which it has. */
const ownChoice = "its own choice";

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
    };
    talk = await startTalk(place, await commandOf(account, box), listener);
    if (!talk.canResume) throw new Error(`${account.name} cannot go on with a chat after it was closed`);
    if (!talk.canUseTools) throw new Error(`${account.name} cannot use the tools of Cortex`);
    const { sessionId, configOptions } = await talk.open({
      cwd: folder,
      mcpServers: toolsFor({ box, token: "" }), // as in a session, because its settings can be about them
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
async function commandOf(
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
function valuesOf(option: SessionConfigOption | undefined) {
  if (option?.type !== "select") return [];
  const entries = option.options as (
    | { value: string; name: string }
    | { options: { value: string; name: string }[] }
  )[];
  return entries
    .flatMap((entry) => ("options" in entry ? entry.options : [entry]))
    .map(({ value, name }) => ({ value, name }));
}
