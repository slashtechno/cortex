// What a program in a box can reach of Cortex: its session's tools, its session's models, and
// signatures for git.
// A request comes over the box's own connection and must carry a token: that of a working session, or of the box for signatures.
import { getRequestListener } from "@hono/node-server";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { proxy } from "hono/proxy";
import { kinds } from "../accounts/kinds.ts";
import { keyHeaders } from "../accounts/models.ts";
import { findAccount, offHere } from "../accounts/store.ts";
import { signingApi } from "../boxes/gpg.ts";
import { boxServer } from "../boxes/live.ts";
import { choicesOf } from "../boxes/store.ts";
import { sessionForToken } from "../sessions/runs.ts";
import type { Session } from "../sessions/store.ts";
import { terminalApi } from "../sessions/terminal.ts";
import { answerMcp } from "./mcp.ts";

type InSession = { Variables: { session: Session } };
const gateway = new Hono<InSession>();

gateway.use("/box/*", bodyLimit({ maxSize: 1_000_000 }));
gateway.route("/box", signingApi);
gateway.route("/box", terminalApi);

gateway.use(async (c, next) => {
  const token = (c.req.header("authorization") ?? "").replace(/^Bearer /, "");
  const session = sessionForToken(token);
  if (!session) return c.json({ error: "Not a working session" }, 401);
  c.set("session", session);
  await next();
});

gateway.all("/mcp", (c) => answerMcp(c.get("session"), c.req.raw));

/** Passes a request on to the account's own address with its key, which the box never sees. */
function askModel(c: Context<InSession>) {
  const { user_id, account_id, box } = c.get("session");
  const account = findAccount(user_id, account_id);
  if (!account || kinds[account.kind].inBox) return c.json({ error: "This account has no key" }, 403);
  if (choicesOf(user_id, box).without.includes(account.id)) return c.json({ error: offHere(account) }, 403);
  return proxy(`${account.url}${c.req.path.slice("/models".length)}${new URL(c.req.url).search}`, {
    ...c.req,
    redirect: "manual", // or an address could lead Cortex to another one
    headers: { ...c.req.header(), host: undefined, authorization: undefined, ...keyHeaders(account) },
  });
}

// Only what a conversation needs, so that code in a box cannot use the key for anything else.
gateway.post("/models/chat/completions", askModel);
gateway.post("/models/responses", askModel);
gateway.post("/models/v1/messages", askModel);
gateway.post("/models/v1/messages/count_tokens", askModel);
gateway.get("/models/models/user", askModel); // OpenCode asks OpenRouter for its newest models

// Mostly a model server that is off, or an agent that stopped listening. An agent can read the reason.
gateway.onError((error, c) => c.json({ error: error.message }, 502));

export const answerBoxes = () => boxServer.on("request", getRequestListener(gateway.fetch));
