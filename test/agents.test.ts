// What happens around an agent: a made-up one plays both versions of the protocol, without a box or a model.
import assert from "node:assert/strict";
import { Duplex, PassThrough } from "node:stream";
import { mock, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

type Turn = { text: string; tell(update: object, sessionId?: string): void; end(): void };
type Played = { version: 1 | 2; turn(turn: Turn): unknown };
let played: Played;
let copying = 0; // how long the copy of the files takes
const asked: { mode: string; text: string; whole: string }[] = [];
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
  const configOptions = [choice("model", "m"), choice("mode", "ask", "auto")];
  const greeting = {
    1: { agentCapabilities: { mcpCapabilities: { http: true }, sessionCapabilities: { resume: {} } } },
    2: {
      info: { name: "played", version: "1" },
      capabilities: { session: { mcp: { http: {} }, systemPrompt: {} } },
    },
  }[version];
  const idle = { sessionUpdate: "state_update", state: "idle", stopReason: "end_turn", background: [] };
  return ({ id, method, params }: { id?: string; method: string; params: Record<string, never> }) => {
    const reply = (result: object) => say({ id, result });
    if (method === "initialize") reply({ protocolVersion: version, ...greeting });
    else if (method === "session/new" || method === "session/resume")
      reply({ sessionId: "main", configOptions });
    else if (method === "session/set_config_option") {
      if (params.configId === "mode") mode = params.value!;
      reply({ configOptions });
    } else if (method === "session/cancel") tell(idle);
    else if (method === "session/prompt") {
      const { text } = (params.prompt as unknown as { text: string }[])[0]!;
      asked.push({ mode, text: text.split("\n").at(-1)!, whole: text });
      if (version === 2) {
        reply({ messageId: "message" });
        tell({ sessionUpdate: "state_update", state: "running", background: [] });
      }
      turn({ text, tell, end: () => (version === 2 ? tell(idle) : reply({ stopReason: "end_turn" })) });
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
const { addSession, getSession, listItems, updateSession } = await import("../server/sessions/store.ts");
const { sendMessage, stopForUser, stopSession } = await import("../server/sessions/runs.ts");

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
