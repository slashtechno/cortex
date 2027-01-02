// Runs any agent that speaks the Agent Client Protocol.
import { setTimeout as sleep } from "node:timers/promises";
import type {
  CreateElicitationRequest,
  CreateElicitationResponse,
  RequestError,
  RequestPermissionRequest,
  SessionConfigOption,
  SessionUpdate,
} from "@agentclientprotocol/sdk/experimental/v2";
import { commandsOf } from "../accounts/kinds.ts";
import { cortexServer, inWords, notSignedIn, startTalk, type Talk } from "./acp.ts";
import {
  type Agent,
  ConnectionLost,
  ConversationGone,
  type Engine,
  interrupted,
  NotSignedIn,
  type Run,
} from "./engine.ts";
import { formIn } from "./form.ts";
import { commandOf, ownChoice, valuesOf } from "./offer.ts";
import { stopAgent } from "./process.ts";
import { reader } from "./reader.ts";
import { reportReader } from "./reports.ts";

/** After something in the background ends, the agent may still want to say something about it. */
const lastWords = 10_000;

export const agent: Engine = {
  start(run) {
    const { read, deedOf, nextReply } = reader(run.on);
    const reportIn = reportReader();
    const offers = offered(run.on);
    const ended = Promise.withResolvers<void>();
    ended.promise.catch(() => {}); // it can end before anything waits for that
    const waiting: { id: number; text: string }[] = []; // messages for after the reply
    let talk: Talk | undefined;
    let conversation = "";
    // starting: it opens its conversation. sent: it got a message, and has not reacted. working: it has.
    // replied: it is done with that. It ends then, or goes on while something runs, or is "open": nobody can tell.
    // A message takes it from "replied" back to "sent", and words of its own to "working".
    let phase: "starting" | "sent" | "working" | "replied" = "starting";
    let taken: (() => void) | undefined; // runs once the agent shows that it has the message
    let stopped = false;
    let hadBackground = false;
    let open = false; // it has replied, and nothing is known to run
    let timer: NodeJS.Timeout | undefined;

    async function send(text: string, onTaken: () => void) {
      clearTimeout(timer);
      nextReply();
      phase = "sent";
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
        if (phase === "sent") phase = "working";
      } catch (error) {
        ended.reject(error);
      }
    }

    async function sendLater(id: number, text: string) {
      clearTimeout(timer);
      phase = "sent";
      open = false;
      run.on({ type: "state", state: "working" });
      await run.before(id);
      if (stopped) return ended.resolve();
      await send(text, () => run.on({ type: "steered", id }));
    }

    function update(update: SessionUpdate, from: string) {
      if (conversation && from !== conversation) return; // what a subagent does shows as the result of its step
      if (update.sessionUpdate === "config_option_update")
        return offers.set(update.configOptions as SessionConfigOption[]);
      const report = reportIn(update);
      if (report) return run.on({ type: "report", report });
      if (phase === "starting") return; // about what was before this message
      if (update.sessionUpdate === "state_update") return onState(update as State);
      const reacts = /^(agent_|tool_call)/.test(update.sessionUpdate);
      if (reacts) {
        taken?.();
        taken = undefined;
        if (phase === "sent") phase = "working";
        if (phase === "replied" && !hadBackground) speaksAgain();
      }
      read(update);
    }

    function onState({ state: now, stopReason, background, error }: State) {
      if (background?.length) hadBackground = true;
      if (now === "running") {
        clearTimeout(timer);
        if (phase === "replied") {
          nextReply();
          run.on({ type: "state", state: "working" });
        }
        phase = "working";
        open = false;
      }
      if (now !== "idle" || phase === "sent") return; // or it is about what was before the message
      taken?.();
      taken = undefined;
      clearTimeout(timer);
      if (stopped) return ended.resolve();
      if (stopReason === "error") return ended.reject(new Error(error?.message ?? "The agent stopped"));
      const early = stopReason && stoppedEarly[stopReason];
      if (early && phase === "working") run.on({ type: "note", text: early, error: true });
      phase = "replied";
      const next = run.outdated() ? undefined : waiting.shift();
      if (next) return void sendLater(next.id, next.text).catch(ended.reject);
      if (!background) return stayOpen();
      if (background.length > 0) return run.on({ type: "state", state: "background" });
      if (!hadBackground) return ended.resolve();
      timer = setTimeout(ended.resolve, lastWords);
    }

    /** It may still have something running. Nobody can tell, so it stays until it has been quiet for long. */
    function stayOpen() {
      open = true;
      run.on({ type: "state", state: "open" });
      clearTimeout(timer);
      timer = setTimeout(ended.resolve, Math.min(run.quiet * 60_000, 2 ** 31 - 1)); // the longest a timer can be
    }

    /** It goes on by itself after its reply, and an agent that cannot say what runs does not say when it is done. */
    function speaksAgain() {
      if (open) {
        nextReply();
        run.on({ type: "state", state: "working" });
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

    async function question(
      request: CreateElicitationRequest,
      signal: AbortSignal,
    ): Promise<CreateElicitationResponse> {
      if (request.mode !== "form") return { action: "cancel" };
      const form = formIn(request);
      // Without anything to fill in, it is about being allowed something.
      if (form.fields.length === 0)
        return (await run.ask({ kind: "tool", title: form.text }))
          ? { action: "accept" }
          : { action: "decline" };
      const values = await run.question(form, signal);
      return values ? { action: "accept", content: values } : { action: "decline" };
    }

    /** When it only waited, nothing is lost. */
    const onEnd = (error: Error) => (open ? ended.resolve() : ended.reject(error));

    const done = (async () => {
      try {
        const listener = { update, ask, question, ended: onEnd };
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
        if (phase === "sent" || phase === "working") void talk!.cancel(conversation);
        else ended.resolve();
      },
      steer(id, text) {
        if (phase === "replied") return void sendLater(id, text).catch(ended.reject);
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
            else if (phase === "replied") return sendLater(id, text);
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
function offered(on: Run["on"]) {
  let options: SessionConfigOption[] = [];
  let modelChosen = false;
  let change = Promise.withResolvers<void>();
  const find = (category: string, value: string) => {
    const option = options.find((option) => option.category === category);
    // With a key, the service itself said which models it has. An agent can put the name of the service before each.
    const choice = valuesOf(option).find(
      (known) => known.value === value || known.value.endsWith(`/${value}`),
    );
    return choice && { configId: option!.configId, value: choice.value };
  };
  const reportEfforts = () => {
    if (!modelChosen) return; // they are those of another model
    const effort = options.find(({ category }) => category === "thought_level");
    const now = effort?.type === "select" ? String(effort.currentValue) : null;
    on({ type: "report", report: { efforts: { now, choices: valuesOf(effort) } } });
  };
  return {
    set(now: SessionConfigOption[] | null | undefined) {
      options = now ?? [];
      reportEfforts();
      change.resolve();
      change = Promise.withResolvers();
    },
    ready() {
      modelChosen = true;
      reportEfforts();
    },
    has: find,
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
    mcpServers: cortexServer(run),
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
  if (availableCommands) run.on({ type: "report", report: { commands: availableCommands } });
  const ownMode = run.mode === "auto" ? auto_mode : ask_mode;
  for (const [category, word, value] of [
    ["model", "model", run.model],
    ["thought_level", "effort", run.effort], // after the model, which decides what there is
    ["mode", "mode", ownMode || run.agentMode],
  ] as const) {
    if (!value || value === ownChoice) continue;
    if (category === "thought_level" && !offers.has(category, value)) continue; // see keepReport in runs.ts
    const choice = await offers.find(category, value);
    if (!choice)
      throw new Error(
        category === "mode" && ownMode
          ? `${account.name} has no ${run.mode === "auto" ? "Auto" : "Ask"} in this box. Choose the other one beside the model.`
          : `${account.name} does not offer the ${word} ${value} here. Choose another.`,
      );
    const choose = () => talk.choose(sessionId, choice.configId, choice.value);
    offers.set(await choose().catch(() => sleep(2000).then(choose))); // it can be loading its models anew just then
  }
  offers.ready();
  return sessionId;
}

/** Not found, or an id the agent does not know. Anything else, such as "busy", is a problem to show. */
const unknownConversation = [-32002, -32602];
