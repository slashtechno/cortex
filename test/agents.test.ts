// What happens around an agent: a made-up one plays both versions of the protocol, without a box or a model.
import assert from "node:assert/strict";
import { Duplex, PassThrough } from "node:stream";
import { mock, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { QuestionItem } from "../server/sessions/items.ts";

type Turn = {
  text: string;
  tell(update: object, sessionId?: string): void;
  /** Asks the user a question, and gives back the answer. */
  question(requestedSchema: object): Promise<object>;
  end(): void;
};
type Played = { version: 1 | 2; turn(turn: Turn): unknown };
let played: Played;
let copying = 0; // how long the copy of the files takes

const asked: { mode: string; effort: string; text: string; whole: string }[] = [];
const running = new Map<string, () => void>();

/** A box in which every command works, and every agent is the one played. */
const box = {
  name: "box",
  port: 1,
  closed: false,
  env: () => ({}),
  async run(command: string) {
    const unit = /systemctl --user stop (cortex-\w+)/.exec(command)?.[1];
    if (unit) await sleep(50);
    if (unit) running.get(unit)?.();
    return { code: 0, out: "", err: "" };
  },
  async start(command: string) {
    let unread = "";
    const channel = Object.assign(
      new Duplex({
        read() {},
        write(bytes, _encoding, done) {
          const lines = (unread + bytes).split("\n");
          unread = lines.pop()!;
          for (const line of lines.filter(Boolean)) answer(JSON.parse(line));
          done();
        },
      }),
      { stderr: new PassThrough() },
    );
    const say = (message: object) =>
      channel.destroyed || channel.push(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    const answer = agent(played, say);
    running.set(/--unit=(cortex-\w+)/.exec(command)![1]!, () => channel.destroy());
    return channel;
  },
};

function agent({ version, turn }: Played, say: (message: object) => void) {
  let mode = "";
  let effort = "";
  let onAnswer: (answer: object) => void;
  const tell = (update: object, sessionId = "main") =>
    say({ method: "session/update", params: { sessionId, update } });
  const choice = (name: string, ...values: string[]) => ({
    [version === 2 ? "configId" : "id"]: name,
    name,
    category: name,
    type: "select",
    currentValue: values[0],
    options: values.map((value) => ({ value, name: value })),
  });
  const efforts = choice("thought_level", "low", "high");
  let configOptions = [choice("model", "m"), choice("mode", "ask", "auto")];
  const greeting = {
    1: { agentCapabilities: { mcpCapabilities: { http: true }, sessionCapabilities: { resume: {} } } },
    2: {
      info: { name: "played", version: "1" },
      capabilities: { session: { mcp: { http: {} }, systemPrompt: {} } },
    },
  }[version];
  const idle = { sessionUpdate: "state_update", state: "idle", stopReason: "end_turn", background: [] };
  const question = (requestedSchema: object) => {
    const params = { mode: "form", sessionId: "main", message: "Which one?", requestedSchema };
    say({ id: "question", method: "elicitation/create", params });
    return new Promise<object>((resolve) => {
      onAnswer = resolve;
    });
  };
  type Message = { id?: string; method: string; params: Record<string, never>; result: object };
  return ({ id, method, params, result }: Message) => {
    if (id === "question") return onAnswer(result);
    const reply = (result: object) => say({ id, result });
    if (method === "initialize") reply({ protocolVersion: version, ...greeting });
    else if (method === "session/new" || method === "session/resume")
      reply({ sessionId: "main", configOptions });
    else if (method === "session/set_config_option") {
      if (params.configId === "mode") mode = params.value!;
      if (params.configId === "thought_level") effort = params.value!;
      if (params.configId === "model") configOptions = [...configOptions, efforts]; // they depend on the model
      reply({ configOptions });
    } else if (method === "session/cancel") tell(idle);
    else if (method === "session/prompt") {
      const { text } = (params.prompt as unknown as { text: string }[])[0]!;
      asked.push({ mode, effort, text: text.split("\n").at(-1)!, whole: text });
      if (version === 2) {
        reply({ messageId: "message" });
        tell({ sessionUpdate: "state_update", state: "running", background: [] });
      }
      turn({
        text,
        tell,
        question,
        end: () => (version === 2 ? tell(idle) : reply({ stopReason: "end_turn" })),
      });
    }
  };
}

mock.module("../server/boxes/live.ts", {
  exports: { ...(await import("../server/boxes/live.ts")), openBox: async () => box },
});
mock.module("../server/sessions/snapshots.ts", {
  exports: {
    ...(await import("../server/sessions/snapshots.ts")),
    takeSnapshot: () => sleep(copying, "copy"),
  },
});
const { addAccount } = await import("../server/accounts/store.ts");
const { addUser } = await import("../server/auth/users.ts");
const { addItem, addSession, getSession, listItems, reportsOf, updateSession } = await import(
  "../server/sessions/store.ts"
);
const { editMessage, sendMessage, stopForUser, stopSession } = await import("../server/sessions/runs.ts");

const { answerAgent, answerQuestion } = await import("../server/sessions/asking.ts");

const user_id = addUser("user", false).id;
const modes = { ask_mode: "ask", auto_mode: "auto" };
const account = { name: "Played", service: "Another agent", url: "", key: "", command: "played", ...modes };
const account_id = addAccount(user_id, account).id;
const other = addAccount(user_id, { ...account, name: "Other" }).id;

function start(play: Played) {
  played = play;
  asked.length = 0;
  const { id } = addSession({
    user_id,
    account_id,
    title: "",
    box: "box",
    folder: "/",
    model: "m",
    mode: "auto",
  });
  sendMessage(id, "one");
  return id;
}

async function until(true_: () => unknown) {
  for (let tries = 0; !true_(); tries++) {
    assert.ok(tries < 300, `Waited too long for ${true_}`);
    await sleep(10);
  }
}

const words = (text: string) => ({
  sessionUpdate: "agent_message_chunk",
  messageId: "reply",
  content: { type: "text", text },
});
const textOf = (id: string) =>
  listItems(id)
    .map((item) => (item.type === "text" ? item.data.text : ""))
    .join("");

/** It cannot say what it still runs, so it stays open. */
const first: Played = {
  version: 1,
  async turn({ tell, end }) {
    await sleep(100);
    tell(words("Done."));
    end();
  },
};

test("the end of a subagent is not the end of the reply", async () => {
  const id = start({
    version: 2,
    async turn({ tell, end }) {
      tell(words("Asked a helper. "));
      tell(
        { sessionUpdate: "state_update", state: "idle", stopReason: "end_turn", background: [] },
        "helper",
      );
      await sleep(200);
      tell(words("The helper is done."));
      end();
    },
  });
  await until(() => getSession(id).state === "idle");
  assert.equal(textOf(id), "Asked a helper. The helper is done.");
});

test("a change to Ask while the agent works holds for the next message", async () => {
  const id = start(first);
  await until(() => asked.length === 1);
  updateSession(id, { mode: "ask" });
  await until(() => getSession(id).state === "open");
  sendMessage(id, "two");
  await until(() => asked.length === 2);
  assert.equal(asked.at(-1)!.mode, "ask");
  assert.equal(asked.at(-1)!.text, "two");
  assert.equal(getSession(id).state, "working");
  await stopForUser(id);
});

test("a message that waits for another mode is sent, also after a change back", async () => {
  const id = start(first);
  await until(() => asked.length === 1);
  updateSession(id, { mode: "ask" });
  sendMessage(id, "two");
  sendMessage(id, "three");
  updateSession(id, { mode: "auto" });
  await until(() => asked.length === 3);
  assert.deepEqual(
    asked.slice(1).map(({ text }) => text),
    ["two", "three"],
  );
  await stopForUser(id);
});

test("another account gets the chat as text, and one that was only looked at changes nothing", async () => {
  const id = start(first);
  await until(() => getSession(id).state === "open");
  updateSession(id, { account_id: other });
  updateSession(id, { account_id });
  sendMessage(id, "two");
  await until(() => getSession(id).state === "open" && asked.length === 2);
  assert.doesNotMatch(asked[1]!.whole, /Done\./);
  updateSession(id, { account_id: other });
  sendMessage(id, "three");
  assert.equal(getSession(id).state, "working");
  await until(() => getSession(id).state === "open" && asked.length === 3);
  assert.match(asked[2]!.whole, /one.*Done\..*two.*three/s);
  await stopForUser(id);
});

test("another account also gets what was done after the message for it", async () => {
  const id = start(first);
  await until(() => asked.length === 1);
  updateSession(id, { account_id: other });
  sendMessage(id, "two");
  await until(() => asked.length === 2);
  assert.match(asked[1]!.whole, /one.*Done\..*two/s);
  await stopForUser(id);
});

test("a change to Ask before the agent has started holds already", async () => {
  copying = 100;
  const id = start(first);
  await sleep(30);
  updateSession(id, { mode: "ask" });
  await until(() => asked.length === 1);
  copying = 0;
  assert.equal(asked[0]!.mode, "ask");
  await stopForUser(id);
});

test("a message that comes while the files are copied is sent", async () => {
  copying = 100;
  const id = start(first);
  await sleep(30);
  sendMessage(id, "two");
  await until(() => asked.length === 2);
  copying = 0;
  await stopForUser(id);
});

test("a message sent while it stops is worked on after that", async () => {
  const id = start(first);
  await until(() => asked.length === 1);
  const stopped = stopForUser(id);
  sendMessage(id, "two");
  await stopped;
  await until(() => asked.length === 2);
  assert.equal(asked[1]!.text, "two");
  sendMessage(id, "three");
  await stopSession(id);
  assert.equal(getSession(id).state, "idle");
});

test("stop pressed again also counts for a message sent in between", async () => {
  const id = start(first);
  await until(() => asked.length === 1);
  const stopped = stopForUser(id);
  sendMessage(id, "two");
  await Promise.all([stopped, stopForUser(id)]);
  assert.equal(getSession(id).state, "idle");
  assert.equal(asked.length, 1);
});

test("stop can be pressed twice", async () => {
  const id = start({ version: 2, turn: ({ tell }) => tell(words("Working")) });
  await until(() => textOf(id));
  await Promise.all([stopForUser(id), sleep(20).then(() => stopForUser(id))]);
  assert.equal(getSession(id).state, "idle");
  assert.equal(listItems(id).filter(({ type }) => type === "note").length, 1);
});

for (const version of [1, 2] as const) {
  test(`an agent asks a question, and hears the answer (version ${version})`, async () => {
    let answer: object | undefined;
    const pet = { type: "string", title: "A pet", oneOf: [{ const: "cat", title: "Cat" }] };
    const id = start({
      version,
      async turn({ question, end }) {
        answer = await question({ type: "object", properties: { pet }, required: ["pet"] });
        end();
      },
    });
    await until(() => getSession(id).waiting);
    const item = listItems(id).at(-1)!;
    assert.ok(item.type === "question");
    assert.equal(item.data.fields[0]!.kind, "one");
    answerQuestion(id, item.id, { pet: "cat" });
    await until(() => answer);
    assert.deepEqual(answer, { action: "accept", content: { pet: "cat" } });
    const answered = listItems(id).find(({ type }) => type === "question") as QuestionItem;
    assert.deepEqual(answered.data.given, [{ label: "A pet", text: "Cat" }]);
    await stopSession(id);
  });
}

test("a question with nothing to fill in is an approval", async () => {
  let answer: { action?: string } = {};
  const id = start({
    version: 2,
    async turn({ question, end }) {
      answer = await question({ type: "object", properties: {} });
      end();
    },
  });
  await until(() => getSession(id).waiting);
  const item = listItems(id).at(-1)!;
  assert.ok(item.type === "approval");
  answerAgent(item, false);
  await until(() => answer.action);
  assert.equal(answer.action, "decline");
});

test("a question that nobody answered ends with the agent", async () => {
  const id = start({
    version: 2,
    turn: ({ question }) => question({ type: "object", properties: { name: { type: "string" } } }),
  });
  await until(() => getSession(id).waiting);
  await stopSession(id);
  assert.equal(getSession(id).waiting, 0);
});

test("what an agent says about itself is kept, and it gets the effort that was chosen", async () => {
  const id = start({
    version: 1,
    turn({ tell, end }) {
      tell({ sessionUpdate: "usage_update", used: 50, size: 200 });
      end();
    },
  });
  await until(() => getSession(id).state === "open");
  const { context, efforts } = reportsOf(id);
  assert.deepEqual([context?.used, context?.size], [50, 200]);
  assert.deepEqual(efforts, [
    { value: "low", name: "low" },
    { value: "high", name: "high" },
  ]);
  updateSession(id, { effort: "high" });
  sendMessage(id, "two");
  await until(() => asked.length === 2);
  assert.equal(asked[1]!.effort, "high");
  await until(() => getSession(id).state === "open");
  updateSession(id, { effort: "gone" }); // such as after an update of the agent
  sendMessage(id, "three");
  await until(() => asked.length === 3);
  assert.equal(getSession(id).effort, null);
  await stopSession(id);
});

test("an edit sent twice is done once, and the agent keeps a message that got no reply in words", async () => {
  const id = start({ version: 2, turn: ({ end }) => end() });
  await until(() => getSession(id).state === "idle");
  addItem(id, { type: "text", data: { text: "Done.", point: "p1" } });
  for (const text of ["second", "third"]) {
    sendMessage(id, text);
    await until(() => asked.at(-1)?.text === text && getSession(id).state === "idle");
  }
  const third = listItems(id).findLast(({ type }) => type === "user")!;
  const edit = () => editMessage(id, third.id, { text: "edited", key: "k", undoFiles: false });
  const results = await Promise.allSettled([edit(), edit()]);
  assert.ok(results.some(({ status }) => status === "fulfilled"));
  await until(() => asked.at(-1)?.text.includes("edited") && getSession(id).state === "idle");
  await sleep(100);
  const sent = asked.filter(({ whole }) => whole.includes("edited"));
  assert.equal(sent.length, 1);
  assert.match(sent[0]!.whole, /second/);
});
