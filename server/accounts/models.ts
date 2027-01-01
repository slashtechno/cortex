import type { LiveBox } from "../boxes/live.ts";
import { askAgent } from "../engines/agent.ts";
import { askClaude } from "../engines/claude.ts";
import { inAccount, installed, programs } from "../engines/install.ts";
import { accountFolder, kinds } from "./kinds.ts";
import type { Account } from "./store.ts";

/** What an account lets the user choose. modes are an agent's own, which only an agent the user added has. */
export type Offer = {
  models: string[];
  modes: { value: string; name: string }[];
  usualMode: string | null;
};

/** What an account that is signed in to in a box offers there. */
export async function askInBox(account: Account, box: LiveBox): Promise<Offer> {
  const { engine } = kinds[account.kind];
  if (engine === "agent") return askAgent(account, box);
  const { code } = await box.run(`test -d ${accountFolder(account.id)}`);
  if (code !== 0) throw new Error("Not set up in this box yet");
  await installed(box, engine); // an update of Cortex can have brought another version
  const models = engine === "claude" ? await askClaude(account, box) : await askChatGpt(account, box);
  return { models, modes: [], usualMode: null };
}

async function askChatGpt(account: Account, box: LiveBox): Promise<string[]> {
  const { code, out, err } = await box.run(
    `${inAccount(account, "fx")} FX_PROVIDER=codex ${programs.fx.path} models ls --json`,
  );
  if (code !== 0) throw new Error((err || out).trim());
  return JSON.parse(out).ids;
}

type Address = Pick<Account, "kind" | "url" | "key">;

/** What an account with a key or an address offers. Fails if one of them is wrong. */
export async function askAddress(account: Address): Promise<Offer> {
  const { kind, url } = account;
  const models =
    kind === "anthropic"
      ? await fetchModels(`${url}/v1/models?limit=100`, {
          ...keyHeaders(account),
          "anthropic-version": "2023-06-01",
        })
      : await fetchModels(`${url}/models`, keyHeaders(account));
  return { models, modes: [], usualMode: null };
}

export function keyHeaders({ kind, key }: Pick<Account, "kind" | "key">): Record<string, string> {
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
