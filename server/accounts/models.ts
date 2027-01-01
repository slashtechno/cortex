import type { LiveBox } from "../boxes/live.ts";
import { askAgent } from "../engines/agent.ts";
import { inAccount, programs } from "../engines/install.ts";
import type { Kind } from "./kinds.ts";
import type { Account } from "./store.ts";

/** What an account lets the user choose. modes are an agent's own, which only an agent the user added has. */
export type Offer = {
  models: string[];
  modes: { value: string; name: string }[];
  usualMode: string | null;
};

/** What an account offers. What is signed in to in a box is asked there. */
export async function listModels(account: Account, box: () => Promise<LiveBox>): Promise<Offer> {
  if (account.kind === "agent") return askAgent(account, await box());
  return { models: await modelsOf(account, account.kind, box), modes: [], usualMode: null };
}

async function modelsOf(account: Account, kind: Exclude<Kind, "agent">, box: () => Promise<LiveBox>) {
  switch (kind) {
    case "claude":
      return ["opus", "sonnet", "haiku"]; // Claude Code's own names for the newest of each
    case "chatgpt": {
      const { code, out } = await (await box()).run(
        `${inAccount(account, "fx")} FX_PROVIDER=codex ${programs.fx.path} models ls --json`,
      );
      if (code !== 0) throw new Error("Sign in to this account in the box to see its models");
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
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw new Error(`Cortex cannot reach ${new URL(url).host}`);
  });
  if (response.status === 401 || response.status === 403) throw new Error("That key was not accepted");
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  const { data } = (await response.json()) as { data: { id: string }[] };
  return data.map(({ id }) => id).sort();
}
