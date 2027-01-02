// Two people on one Cortex, through the web API they would use.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { addAccount } from "../server/accounts/store.ts";
import { api } from "../server/api.ts";
import { addUser, issueToken, setPassword } from "../server/auth/users.ts";
import { addItem, addSession, getSession, updateSession } from "../server/sessions/store.ts";

/** Accepts an invitation and returns a way to make requests as that person. */
async function join(name: string, admin = false) {
  const user = addUser(name, admin);
  const answer = await api.request(`/invite/${issueToken(user.id, "invite")}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost" },
    body: JSON.stringify({ name, password: "a long password" }),
  });
  assert.equal(answer.status, 200, await answer.text());
  const cookie = answer.headers.get("set-cookie")!.split(";")[0]!;
  const ask = (path: string, method = "GET", json?: unknown) =>
    api.request(path, {
      method,
      headers: { cookie, origin: "http://localhost", "content-type": "application/json" },
      body: json === undefined ? undefined : JSON.stringify(json),
    });
  return { user, ask };
}

let robin: Awaited<ReturnType<typeof join>>;
let sam: typeof robin;
before(async () => {
  robin = await join("robin", true);
  sam = await join("sam");
});

test("nobody reaches a session or account of somebody else, not even an admin", async () => {
  const account = addAccount(sam.user.id, {
    name: "Mine",
    service: "Another server",
    url: "http://localhost:1",
    key: "k",
  });
  const { id } = addSession({
    user_id: sam.user.id,
    title: "Private",
    box: "box",
    folder: "/home/dev/work",
    account_id: account.id,
    model: "m",
    mode: "auto",
  });
  addItem(id, { type: "text", data: { text: "secret" } });

  assert.equal((await sam.ask(`/sessions/${id}/items`)).status, 200);
  for (const [path, method, json] of [
    [`/sessions/${id}/items`, "GET"],
    [`/sessions/${id}/export?format=json`, "GET"],
    [`/sessions/${id}/messages`, "POST", { text: "hello", key: "1" }],
    [`/sessions/${id}`, "PATCH", { title: "Taken" }],
    [`/sessions/${id}`, "DELETE"],
    [`/accounts/${account.id}/models`, "GET"],
  ] as [string, string, unknown?][])
    assert.equal((await robin.ask(path, method, json)).status, 404, `${method} ${path}`);
  assert.deepEqual(await (await robin.ask("/sessions")).json(), []);
  assert.deepEqual(await (await robin.ask("/accounts")).json(), []);

  // Somebody else's account cannot be used for a session of one's own either.
  const borrowed = {
    text: "hi",
    key: "2",
    box: "box",
    folder: "/home/dev/work",
    account_id: account.id,
    model: "m",
    mode: "auto",
  };
  assert.equal((await robin.ask("/sessions", "POST", borrowed)).status, 404);
  const own = addAccount(robin.user.id, {
    name: "Own",
    service: "Another server",
    url: "http://localhost:1",
    key: "k",
  });
  const { id: ownId } = addSession({
    ...borrowed,
    account_id: own.id,
    user_id: robin.user.id,
    title: "",
  } as never);
  assert.equal((await robin.ask(`/sessions/${ownId}`, "PATCH", { account_id: account.id })).status, 404);
  // The page is told that there is a key, never the key.
  assert.doesNotMatch(await (await sam.ask("/accounts")).text(), /"key"/);
});

test("only an admin manages people, and only somebody signed in gets anything", async () => {
  assert.equal((await sam.ask("/users")).status, 403);
  assert.equal((await robin.ask("/users")).status, 200);
  for (const path of ["/sessions", "/accounts", "/boxes", "/git", "/users", "/events", "/me"])
    assert.equal((await api.request(path)).status, 401, path);
});

test("many guesses at once get no further than one after the other", async () => {
  await setPassword(addUser("guessed").id, "the right password");
  const guess = (password: string) =>
    api.request("/login", {
      method: "POST",
      headers: { origin: "http://localhost", "content-type": "application/json" },
      body: JSON.stringify({ name: "guessed", password }),
    });
  const wrong = Array.from({ length: 20 }, (_, index) => guess(`wrong ${index}`));
  const answers = await Promise.all([...wrong, guess("the right password")]);
  assert.equal(answers.filter(({ status }) => status === 403).length, 5);
  assert.equal(answers.at(-1)!.status, 429);
});

test("after an error, another account can be chosen and the session still be tried again", async () => {
  const [old, other] = ["Old", "Other"].map((name) =>
    addAccount(robin.user.id, { name, service: "Another server", url: "http://localhost:1", key: "k" }),
  );
  const session = addSession({
    user_id: robin.user.id,
    title: "",
    box: "b",
    folder: "/f",
    model: "m",
    mode: "auto",
    account_id: old!.id,
  });
  updateSession(session.id, { agent_id: "conversation", agent_account: old!.id });
  addItem(session.id, { type: "note", data: { text: "Usage limit reached", error: true } });
  const answer = await robin.ask(`/sessions/${session.id}`, "PATCH", { account_id: other!.id, model: "m" });
  assert.equal(answer.status, 200);
  const { failed, account_id } = getSession(session.id);
  assert.deepEqual({ failed, account_id }, { failed: 1, account_id: other!.id });
});
