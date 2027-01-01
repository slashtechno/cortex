import type { LiveBox } from "../boxes/live.ts";
import { inAccount, installed, programs } from "../engines/install.ts";
import { prepare } from "../engines/opencode.ts";
import type { Account } from "./store.ts";

/** The models an account offers. A plan is asked in a box, where it is signed in. */
export async function listModels(
  account: Account,
  box: () => Promise<LiveBox>,
  setUp = false,
): Promise<string[]> {
  switch (account.kind) {
    case "claude":
      return ["opus", "sonnet", "haiku"]; // Claude Code's own names for the newest of each
    case "chatgpt": {
      const { code, out } = await (await box()).run(
        `${inAccount(account)} FX_PROVIDER=codex ${programs.fx.path} models ls --json`,
      );
      if (code !== 0) throw new Error("Sign in to this account in the box to see its models");
      return JSON.parse(out).ids;
    }
    case "opencode": {
      const opened = await box();
      // Only when asked: it is large, and looking at a list must not put it in every box.
      if (setUp) await installed(opened, "opencode");
      if ((await opened.run(`test -x ${programs.opencode.path}`)).code !== 0)
        throw new Error("OpenCode is not in this box yet");
      await prepare(opened, account);
      const { out } = await opened.run(`${inAccount(account)} ${programs.opencode.path} models --standalone`);
      return out.split("\n").filter((line) => /^\S+\/\S+$/.test(line));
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
