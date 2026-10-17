// A runtime wired to a scripted model and the real box daemon (in this process) working in a scratch folder.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { MODEL_PROFILES, type ProfileName, type SessionStatus } from "@cortex/shared";
import { HttpBox } from "../../src/box/http.ts";
import type { Policy, PolicyCall, Verdict } from "../../src/policy/types.ts";
import type { Secrets } from "../../src/secrets/types.ts";
import { SecretError } from "../../src/secrets/types.ts";
import type { ToolSpec } from "../../src/runtime/toolSpec.ts";
import type { AgentRuntime, RuntimeDeps, RuntimeHost } from "../../src/runtime/port.ts";
import { createPiDurableRuntime } from "../../src/runtime/piDurable/adapter.ts";
import { openBunSqliteStorage } from "../../src/runtime/piDurable/bunSqlite.ts";

process.env.EXEC_TOKEN = "t";
const { default: daemon, setToken } = await import("../../../exec/src/index.ts");
setToken(() => "t");

export { fauxAssistantMessage, fauxToolCall };
export const say = (text: string) => fauxAssistantMessage(text);
export const callBash = (command: string, extra: Record<string, unknown> = {}) =>
  fauxAssistantMessage(fauxToolCall("bash", { command, ...extra }), { stopReason: "toolUse" });

export const MODEL = { provider: "faux", model: "faux-1" };

export interface Rig {
  runtime: AgentRuntime;
  dir: string;
  statuses: SessionStatus[];
  titles: string[];
  notices: { kind: string; message: string }[];
  policyCalls: PolicyCall[];
  setVerdict(v: (c: PolicyCall) => Verdict): void;
  setAttended(a: boolean): void;
  secretsAvailable: Record<string, string>;
  secretUses: string[];
  /** Closes the runtime and opens a new one on the same run store, as after an app restart. */
  restart(responses: FauxResponseStep[]): Promise<void>;
  close(): Promise<void>;
}

export async function makeRig(responses: FauxResponseStep[], opts: { dir?: string; tools?: ToolSpec[] | (() => ToolSpec[]); profile?: ProfileName | "unreadable" } = {}): Promise<Rig> {
  const dir = opts.dir ?? mkdtempSync(join(tmpdir(), "rt-"));
  const server = Bun.serve({ port: 0, fetch: daemon.fetch, idleTimeout: 0 });
  const box = new HttpBox({ url: `http://localhost:${server.port}`, token: () => "t" });
  const dbPath = join(dir, "runs.db");

  const rig = {
    dir,
    statuses: [] as SessionStatus[],
    titles: [] as string[],
    notices: [] as { kind: string; message: string }[],
    policyCalls: [] as PolicyCall[],
    secretsAvailable: {} as Record<string, string>,
    secretUses: [] as string[],
  } as Rig;
  let verdict: (c: PolicyCall) => Verdict = () => ({ run: true });
  let attended = true;
  rig.setVerdict = (v) => (verdict = v);
  rig.setAttended = (a) => (attended = a);

  const policy: Policy = {
    check: async (c) => {
      rig.policyCalls.push(c);
      return verdict(c);
    },
  };
  const secrets: Secrets = {
    resolveShell: async (names) => {
      const out: Record<string, string> = {};
      for (const n of names) {
        if (!(n in rig.secretsAvailable)) throw new SecretError(`Secret ${n} is not available for shell use`);
        out[n] = rig.secretsAvailable[n]!;
      }
      return out;
    },
    recordUse: (u) => void rig.secretUses.push(`${u.name}:${u.callId}`),
  };
  const host: RuntimeHost = {
    cwd: async () => dir,
    profile: async () => {
      if (opts.profile === "unreadable") throw new Error("no model profile");
      return MODEL_PROFILES[opts.profile ?? "default"];
    },
    attended: () => attended,
    setTitle: (_s, t) => void rig.titles.push(t),
    notify: (_s, kind, message) => void rig.notices.push({ kind, message }),
    onStatus: (_s, status) => void rig.statuses.push(status),
  };
  const deps: RuntimeDeps = { box, policy, secrets, host, tools: async () => (typeof opts.tools === "function" ? opts.tools() : (opts.tools ?? [])), systemPrompt: async () => "You are a test agent." };

  async function open(steps: FauxResponseStep[]) {
    const faux = fauxProvider();
    faux.setResponses(steps);
    const models = createModels();
    models.setProvider(faux.provider);
    const storage = await openBunSqliteStorage(dbPath);
    rig.runtime = await createPiDurableRuntime(deps, { storage, models, ensureModel: async () => ({ contextWindow: 32768 }) });
    await rig.runtime.start();
  }

  await open(responses);
  rig.restart = async (steps) => {
    await rig.runtime.close();
    await open(steps);
  };
  rig.close = async () => {
    await rig.runtime.close();
    server.stop(true);
  };
  return rig;
}

export async function until<T>(read: () => Promise<T> | T, ok: (v: T) => boolean, ms = 8000, what = "condition"): Promise<T> {
  const end = Date.now() + ms;
  let last: T;
  while (true) {
    last = await read();
    if (ok(last)) return last;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(last).slice(0, 600)}`);
    await Bun.sleep(40);
  }
}
