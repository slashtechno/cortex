// Runs fx in a box: https://fx.sh/docs/using-fx/acp
import { methods } from "@agentclientprotocol/sdk";
import { accountFolder } from "../accounts/kinds.ts";
import type { Account } from "../accounts/store.ts";
import type { LiveBox } from "../boxes/live.ts";
import { quote, writeTo } from "../boxes/shell.ts";
import type { Deed, Step } from "../sessions/items.ts";
import { modelsInUse } from "../sessions/store.ts";
import { type Call, overAcp, textPrompt, toolsFor } from "./acp.ts";
import type { Setup } from "./engine.ts";
import { inAccount, programs } from "./install.ts";

export const fx = overAcp({
  async command(setup) {
    const { env, flags } = await setupFor(setup);
    return { env, command: [programs.fx.path, "acp", ...flags] };
  },
  async inTerminal(setup, message) {
    const { env, flags } = await setupFor(setup);
    const [{ name, type, url }] = toolsFor(setup); // over the protocol they are sent
    const server = { type, url, bearer_token_env: "CORTEX_TOKEN" };
    await writeJson(setup.box, `${accountFolder(setup.account.id)}/mcp.json`, {
      mcpServers: { [name]: server },
    });
    return {
      env,
      command: [programs.fx.path, "--resume", setup.agentId!, ...(message ? [message] : []), ...flags],
    };
  },
  newConversation: ({ instructions }) => ({
    _meta: { fx: { systemPrompt: [{ type: "text", text: instructions }] } },
  }),
  async steer(agent, sessionId, text, repeated) {
    const _meta = { fx: { steer: true } };
    // It answers after the whole turn, when nobody listens any more.
    agent.request(methods.agent.session.prompt, { sessionId, ...textPrompt(text), _meta }).catch(() => {});
    await repeated;
    return true;
  },
  describe,
  output: unwrapped,
  // It passes on 200 bytes, or up to 3 less so as not to split a letter. It says so for most commands, and for nothing else.
  isCut(text, kind) {
    if (kind === "command") return text.endsWith("... output truncated ...");
    const bytes = Buffer.byteLength(text);
    return bytes >= 197 && bytes <= 200;
  },
});

/** The models of a ChatGPT plan. */
export async function askFx(account: Account, box: LiveBox): Promise<string[]> {
  const { code, out, err } = await box.run(
    `${inAccount(account, "fx")} FX_PROVIDER=codex ${programs.fx.path} models ls --json`,
  );
  if (code !== 0) throw new Error((err || out).trim());
  return JSON.parse(out).ids;
}

/** Everything fx is started with, over its protocol and in a terminal alike. */
async function setupFor({ account, box, mode, model, token }: Setup) {
  const home = accountFolder(account.id);
  await box.run(`mkdir -p ${quote(home)}`);
  await writeJson(box, `${home}/settings.json`, {
    auto_upgrade: false,
    permission: { "mcp_cortex_*": "allow" }, // Cortex asks about its own tools itself
    providers: {
      // Cortex passes these requests on to the account's own address with the key added.
      cortex: {
        protocol: "openai-chat-completions",
        base_url: `http://127.0.0.1:${box.port}/models`,
        auth: { type: "bearer", env: "CORTEX_TOKEN" },
        title_model: model,
        // Or fx keeps pictures back. It goes on without them if a model turns out not to take any. It has to be said for
        // each model by name, and of all sessions, which share this file.
        model_metadata: Object.fromEntries(
          modelsInUse(account.id).map((name) => [name, { supports_vision: true }]),
        ),
        // Left out, it is the session's own. This file is shared with the account's other sessions.
        ...(account.reviewer && { reviewer_model: account.reviewer }),
      },
    },
  });
  const provider = account.kind === "chatgpt" ? "codex" : "cortex";
  return {
    env: { ...programs.fx.env(home), CORTEX_TOKEN: token },
    flags: [mode === "auto" ? "--auto" : "--ask", "--provider", provider, "--model", model],
  };
}

const writeJson = (box: LiveBox, path: string, value: object) =>
  box.run(writeTo(path), JSON.stringify(value, null, 2));

/** fx puts what a subagent or a tool said inside JSON of its own. The user wants only what it said. */
function unwrapped(output: string, kind: Step["kind"]): string {
  if (kind !== "subagent" && kind !== "tool") return output;
  try {
    const reply = JSON.parse(output.slice(output.indexOf("{")));
    const said = reply.result?.content?.map(({ text = "" }) => text).join("\n");
    return said ?? reply.output ?? reply.result ?? output;
  } catch {
    return output;
  }
}

/** It sends no changes to files, only what its tools were given. */
function describe({ name, title, path, input }: Call): Deed | undefined {
  if (name === "write_file")
    return { kind: "edit", title: path, diffs: [{ path, before: "", after: input("content") }] };
  if (name === "edit_file")
    return {
      kind: "edit",
      title: path,
      diffs: [{ path, before: input("old_string"), after: input("new_string") }],
    };
  if (name === "subagent")
    return { kind: "subagent", title: title || input("agent"), input: input("message") };
}
