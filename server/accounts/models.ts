import type { LiveBox } from "../boxes/live.ts";
import { askAgent } from "../engines/agent.ts";
import { askClaude } from "../engines/claude.ts";
import { inAccount, installed, programs } from "../engines/install.ts";
import { accountFolder, type Kind, kinds } from "./kinds.ts";
import type { Account } from "./store.ts";

/** What an account lets the user choose. modes are an agent's own, which only an agent the user added has. */
export type Offer = {
  models: string[];
  modes: { value: string; name: string }[];
  usualMode: string | null;
};

/** What an account offers. What is signed in to in a box is asked there. */
export async function listModels(account: Account, box: () => Promise<LiveBox>): Promise<Offer> {
  const { engine, inBox } = kinds[account.kind];
  if (inBox && engine !== "agent") {
    const there = await box();
    const { code } = await there.run(`test -d ${accountFolder(account.id)}`);
    if (code !== 0) throw new Error("Not set up in this box yet");
    await installed(there, engine); // an update of Cortex can have brought another version
  }
  if (account.kind === "agent") return askAgent(account, await box());
  return { models: await modelsOf(account, account.kind, box), modes: [], usualMode: null };
}

async function modelsOf(account: Account, kind: Exclude<Kind, "agent">, box: () => Promise<LiveBox>) {
  switch (kind) {
    case "claude":
      return askClaude(account, await box());
    case "chatgpt": {
      const { code, out, err } = await (await box()).run(
        `${inAccount(account, "fx")} FX_PROVIDER=codex ${programs.fx.path} models ls --json`,
      );
      if (code !== 0) throw new Error((err || out).trim());
      return JSON.parse(out).ids;
    }
    case "anthropic":
      return fetchModels(`${account.url}/v1/models?limit=100`, {
        ...keyHeaders(account),
        "anthropic-version": "2023-06-01",
      });
    case "openai":
      return fetchModels(`${account.url}/models`, keyHeaders(account));
  }
}

export function keyHeaders({ kind, key }: Account): Record<string, string> {
  if (!key) return {};
  return kind === "anthropic" ? { "x-api-key": key } : { authorization: `Bearer ${key}` };
}

async function fetchModels(url: string, headers: Record<string, string>) {
  const response = await fetch(url, {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
  }).catch(() => {
    throw new Error(`Cortex cannot reach ${new URL(url).host}, or it took more than a minute`);
  });
  if (response.status === 401 || response.status === 403) throw new Error("That key was not accepted");
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  const { data } = (await response.json()) as { data: { id: string }[] };
  return data.map(({ id }) => id).sort();
}
