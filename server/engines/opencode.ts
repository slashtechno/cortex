// Runs OpenCode in a box: https://opencode.ai/docs/cli/acp. Its free models answer no other agent.
import { accountFolder } from "../accounts/kinds.ts";
import type { Account } from "../accounts/store.ts";
import type { LiveBox } from "../boxes/live.ts";
import { quote } from "../boxes/shell.ts";
import type { Deed } from "../sessions/items.ts";
import { type Call, describeOther, overAcp, textPrompt, toolsFor } from "./acp.ts";
import { interrupted, type Setup } from "./engine.ts";
import { inAccount, programs } from "./install.ts";

const { path } = programs.opencode;

export const opencode = overAcp({
  command: async (setup) => ({ env: await setupFor(setup), command: [path, "acp"] }),
  async inTerminal(setup) {
    const [{ url, headers }] = toolsFor(setup); // over the protocol they are sent
    const token = Object.fromEntries(headers.map(({ name, value }) => [name, value]));
    const mcp = { servers: { cortex: { type: "remote", url, headers: token } } };
    return {
      env: await setupFor(setup, { mcp }),
      command: [path, "--standalone", "--session", setup.agentId!],
    };
  },
  carryOn: textPrompt(interrupted),
  async steer(agent, sessionId, text) {
    const reply = await agent.request("_session/steering", { sessionId, ...textPrompt(text) });
    return (reply as { outcome: string }).outcome === "injected";
  },
  describe,
});

/** Has it create its database, which fails when several that start at once do it together. */
export async function prepare(box: LiveBox, account: Account) {
  const folder = accountFolder(account.id);
  const done = `${folder}/ready-${path.split("/").at(-3)}`; // a new version changes the database
  const once = `test -e ${done} || { ${inAccount(account)} ${path} models --standalone && touch ${done}; }`;
  const { code, err } = await box.run(`mkdir -p ${folder}; flock ${folder}/lock sh -c ${quote(once)}`);
  if (code !== 0) throw new Error(err.trim().slice(-300) || "OpenCode did not start");
}

/** Everything OpenCode is started with, over its protocol and in a terminal alike. */
async function setupFor({ account, box, mode, model, sessionId, instructions }: Setup, more = {}) {
  const home = accountFolder(account.id);
  await prepare(box, account);
  const file = `${home}/instructions-${sessionId}.md`; // it takes them only as a file
  await box.run(`cat > ${quote(file)}`, instructions);
  const rule = (action: string, effect: "ask" | "deny") => ({ action, resource: "*", effect });
  const config = {
    model,
    update: "disable",
    share: "disabled",
    instructions: [file],
    // It allows what no rule is about. In Auto that is everything in the box: it has no reviewer.
    permissions: [
      rule("question", "deny"), // waits for its own terminal
      rule("execute", "deny"), // scripts that call several tools at once, which would hide what they did
      ...(mode === "strict" ? [rule("shell", "ask"), rule("edit", "ask")] : []),
    ],
    ...more,
  };
  return { ...programs.opencode.env(home), OPENCODE_CONFIG_CONTENT: JSON.stringify(config) };
}

function describe(call: Call): Deed {
  const { input, path } = call;
  switch (call.name) {
    case "shell":
      return { kind: "command", title: input("command"), input: input("command") };
    case "write":
    case "edit":
    case "patch":
      return { kind: "edit", title: path };
    case "read":
      return { kind: "read", title: path };
    case "webfetch":
      return { kind: "read", title: input("url") };
    case "websearch":
      return { kind: "search", title: input("query") };
    case "subagent":
      return { kind: "subagent", title: input("description") || call.title, input: input("prompt") };
    default:
      return describeOther(call);
  }
}
