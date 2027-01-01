// What a program in a box can reach of Cortex: its session's tools, its session's models, and
// signatures for git.
// A request comes over the box's own connection and must carry a token: that of a working session, or of the box for signatures.
import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { proxy } from "hono/proxy";
import { keyHeaders } from "../accounts/models.ts";
import { findAccount } from "../accounts/store.ts";
import { signingApi } from "../boxes/gpg.ts";
import { boxServer } from "../boxes/live.ts";
import { sessionForToken } from "../sessions/runs.ts";
import type { Session } from "../sessions/store.ts";
import { answerMcp } from "./mcp.ts";

const gateway = new Hono<{ Variables: { session: Session } }>();

gateway.use("/box/*", bodyLimit({ maxSize: 1_000_000 }));
gateway.route("/box", signingApi);

gateway.use(async (c, next) => {
  const token = (c.req.header("authorization") ?? "").replace(/^Bearer /, "");
  const session = sessionForToken(token);
  if (!session) return c.json({ error: "Not a working session" }, 401);
  c.set("session", session);
  await next();
});

gateway.all("/mcp", (c) => answerMcp(c.get("session"), c.req.raw));

// Only what a conversation needs, so that code in a box cannot use the key for anything else.
const modelPaths = ["/chat/completions", "/v1/messages", "/v1/messages/count_tokens"];

/** Passes a request on to the account's own address with its key, which the box never sees. */
gateway.post("/models/*", (c) => {
  const { user_id, account_id } = c.get("session");
  const account = findAccount(user_id, account_id);
  const path = c.req.path.slice("/models".length);
  if (!account || !modelPaths.includes(path)) return c.json({ error: "Not allowed" }, 403);
  const { search } = new URL(c.req.url);
  return proxy(`${account.url}${path}${search}`, {
    ...c.req,
    redirect: "manual", // or an address could lead Cortex to another one
    headers: { ...c.req.header(), host: undefined, authorization: undefined, ...keyHeaders(account) },
  });
});

// Mostly a model server that is off, or an agent that stopped listening. An agent can read the reason.
gateway.onError((error, c) => c.json({ error: error.message }, 502));

export const answerBoxes = () => boxServer.on("request", getRequestListener(gateway.fetch));
