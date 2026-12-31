import type { LiveBox } from "../boxes/live.ts";
import { quote } from "../boxes/shell.ts";
import { programs } from "../engines/install.ts";
import { accountFolder } from "./kinds.ts";
import type { Account } from "./store.ts";

/** The models an account offers. A plan is asked in a box, where it is signed in. */
export async function listModels(account: Account, box: () => Promise<LiveBox>): Promise<string[]> {
  switch (account.kind) {
    case "claude":
      return ["opus", "sonnet", "haiku"]; // Claude Code's own names for the newest of each
    case "chatgpt": {
      const command = `FX_HOME=${quote(accountFolder(account.id))} FX_PROVIDER=codex ${programs.fx.path} models ls --json`;
      const { code, out } = await (await box()).run(command);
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
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) }).catch(() => {
    throw new Error(`Cortex cannot reach ${new URL(url).host}`);
  });
  if (response.status === 401 || response.status === 403) throw new Error("That key was not accepted");
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  const { data } = (await response.json()) as { data: { id: string }[] };
  return data.map(({ id }) => id).sort();
}
