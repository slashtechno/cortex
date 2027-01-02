import type { LiveBox } from "../boxes/live.ts";
import { askClaude } from "../engines/claude.ts";
import { installed } from "../engines/install.ts";
import { askAgent } from "../engines/offer.ts";
import { accountFolder, kinds } from "./kinds.ts";
import type { Account } from "./store.ts";

/** What an account lets the user choose. modes are an agent's own, if Cortex's Ask and Auto are not among them. */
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
  await installed(account, box); // an update of Cortex can have brought another version
  return { models: await askClaude(account, box), modes: [], usualMode: null };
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
