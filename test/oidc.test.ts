// Signing in through a login server, which a small stand-in plays here.
import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
let username = "";
const server = createServer((request, response) => {
  const now = Math.floor(Date.now() / 1000);
  const said = `${encode({ alg: "RS256" })}.${encode({ iss: issuer, aud: "cortex", sub: "1", iat: now, exp: now + 60, preferred_username: username })}`;
  const answer = request.url!.startsWith("/.well-known")
    ? { issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token` }
    : {
        access_token: "a",
        token_type: "Bearer",
        id_token: `${said}.${createSign("RSA-SHA256").update(said).sign(privateKey, "base64url")}`,
      };
  response.setHeader("content-type", "application/json").end(JSON.stringify(answer));
}).listen(0, "127.0.0.1");
await once(server, "listening");
after(() => server.close());
const issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

Object.assign(process.env, {
  CORTEX_OIDC_ISSUER: issuer,
  CORTEX_OIDC_CLIENT_ID: "cortex",
  CORTEX_OIDC_CLIENT_SECRET: "secret",
  CORTEX_ADMIN: "robin",
});
const { api } = await import("../server/api.ts");
const { checkAdmin } = await import("../server/auth/oidc.ts");
const { addUser, getUser, setPassword } = await import("../server/auth/users.ts");

const post = (path: string, json: object, cookie = "") =>
  api.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost", cookie },
    body: JSON.stringify(json),
  });
const cookieOf = (answer: Response) => answer.headers.getSetCookie().at(-1)!.split(";")[0]!;

/** Goes to the login server and back as somebody, and gives Cortex's answer. */
async function signIn(name: string, state?: string) {
  username = name;
  const start = await post("/oidc/start", {});
  const { url } = (await start.json()) as { url: string };
  const search = `?code=c&state=${state ?? new URL(url).searchParams.get("state")}`;
  return post("/oidc/finish", { search }, cookieOf(start));
}

const first = addUser("admin", true);

test("the only person here becomes the admin of the settings, and nobody is renamed once there are more", () => {
  checkAdmin();
  assert.equal(getUser(first.id)!.name, "robin");
  const sam = addUser("sam");
  checkAdmin();
  assert.equal(getUser(sam.id)!.name, "sam");
});

test("the login server signs in who has exactly that name here, and nobody else", async () => {
  const answer = await signIn("robin");
  assert.equal(answer.status, 200, await answer.clone().text());
  const me = await api.request("/me", { headers: { cookie: cookieOf(answer) } });
  assert.equal(((await me.json()) as { id: string }).id, first.id);

  for (const name of ["Robin", "stranger"]) assert.equal((await signIn(name)).status, 403, name);
  assert.notEqual((await signIn("robin", "of-another-sign-in")).status, 200);
  assert.notEqual((await post("/oidc/finish", { search: "?code=c&state=s" })).status, 200);
});

test("a password is no way around the login server", async () => {
  await setPassword(first.id, "a long password");
  assert.equal((await post("/login", { name: "robin", password: "a long password" })).status, 403);
});
