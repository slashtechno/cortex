// Providers and their models: add, change and remove model servers, list their models, and resolve which model a task or the reviewer uses.
import { decisionModel, noAnswer, timedOut, type ModelChoices, type ModelRef, type ProviderInput, type ProviderModels, type ProviderSummary, type SetupState } from "@cortex/shared";
import type { Provider, Store, Task } from "../store/index.ts";
import type { ModelFactory, ModelInfo, ModelProvider, ObjectRequest, ProviderConfig } from "../ports/model.ts";
import type { Reviewer, ReviewerFactory } from "../ports/reviewer.ts";
import type { Vault } from "../vault/index.ts";

export type Models = ReturnType<typeof createModels>;

export class Invalid extends Error {}
export class NoModel extends Error {}

const OLLAMA_CLOUD_URL = "https://ollama.com";
/** How long a model server is given to answer a request someone is waiting on, so a dead server shows as an error, not a spinner. */
export const LIST_MS = 6000;
// Setup probes each likely Ollama address in turn; a local server answers well within this.
const PROBE_MS = 1500;
// How long a provider's listed windows are trusted, and how soon a failed listing is tried again.
const WINDOWS_MS = 60 * 60_000;
export const RETRY_MS = 60_000;
/** Ollama's own default window under 24 GiB of VRAM is 4k; 32k fits small models on a 16 GB laptop. */
const OLLAMA_DEFAULTS = { numCtx: 32768, keepAlive: "15m" };

type Choice = keyof ModelChoices;
const COLUMNS: Record<Choice, { provider: `${Choice}ProviderId`; model: `${Choice}Model` }> = {
  default: { provider: "defaultProviderId", model: "defaultModel" },
  background: { provider: "backgroundProviderId", model: "backgroundModel" },
  reviewer: { provider: "reviewerProviderId", model: "reviewerModel" },
  search: { provider: "searchProviderId", model: "searchModel" },
};

const trimUrl = (u: string) => u.trim().replace(/\/+$/, "");

function cleanInput(i: ProviderInput): { name: string; url: string; options: Provider["options"] } {
  const name = i.name.replace(/\s+/g, " ").trim();
  if (!name) throw new Invalid("Give the provider a name.");
  // Ollama's own client adds /api, so an address pasted with it would ask for /api/api.
  const url = i.kind === "ollama-cloud" ? OLLAMA_CLOUD_URL : i.kind === "ollama" ? trimUrl(i.url).replace(/\/api$/, "") : trimUrl(i.url);
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) throw new Invalid("Enter an http or https address, such as http://localhost:11434.");
  // Loading options exist only for a server the user runs; hosted servers manage loading themselves.
  const options = i.kind === "ollama" ? { numCtx: i.options?.numCtx ?? OLLAMA_DEFAULTS.numCtx, keepAlive: i.options?.keepAlive?.trim() || OLLAMA_DEFAULTS.keepAlive } : {};
  if (options.numCtx !== undefined && (!Number.isInteger(options.numCtx) || options.numCtx < 2048 || options.numCtx > 1_048_576))
    throw new Invalid("The context window must be a whole number of tokens from 2048 to 1048576.");
  if (options.keepAlive !== undefined && !/^(-1|0|\d+(\.\d+)?(ms|s|m|h))$/.test(options.keepAlive)) throw new Invalid("Keep loaded takes a duration such as 15m, 2h or -1 for always.");
  return { name, url, options };
}

/**
 * `ollamaCandidates`: where a local Ollama may answer, most likely first. `hostedWindow`: the window assumed when a provider
 * does not report one (Settings, Limits). `listMs`: how long a provider is given to list its models.
 */
export function createModels(o: { store: Store; vault: Vault; make: ModelFactory; makeReviewer: ReviewerFactory; ollamaCandidates: string[]; hostedWindow: () => number; listMs: number }) {
  const { store, vault } = o;
  const { listMs } = o;

  const config = (p: Provider): ProviderConfig => ({ id: p.id, kind: p.kind, url: p.url, options: p.options, ...(p.apiKey ? { apiKey: vault.open(p.apiKey) } : {}) });
  const summary = (p: Provider): ProviderSummary => ({ id: p.id, kind: p.kind, name: p.name, url: p.url, hasKey: !!p.apiKey, options: p.options });
  const client = (id: string): ModelProvider => {
    const p = store.provider(id);
    if (!p) throw new NoModel("That provider was removed. Choose another model.");
    return o.make(config(p));
  };

  // Each provider's listed context lengths and capabilities by model, from its last listing.
  const windows = new Map<string, { at: number; ttl: number; lengths: Map<string, number>; own: Map<string, number>; capabilities: Map<string, string[]> }>();
  const remember = (id: string, list: ModelInfo[] | null) =>
    windows.set(id, {
      at: Date.now(),
      ttl: list ? WINDOWS_MS : RETRY_MS,
      lengths: new Map((list ?? []).flatMap((m) => (m.contextLength ? [[m.id, m.contextLength] as const] : []))),
      own: new Map((list ?? []).flatMap((m) => (m.ownWindow ? [[m.id, m.ownWindow] as const] : []))),
      capabilities: new Map((list ?? []).flatMap((m) => (m.capabilities ? [[m.id, m.capabilities] as const] : []))),
    });
  // The provider and its listing for a task's model, listed again when an hour old.
  const listing = async (task: Pick<Task, "providerId" | "model">) => {
    const r = task.providerId && store.provider(task.providerId) ? { providerId: task.providerId, model: task.model } : ref("default");
    const p = r ? store.provider(r.providerId) : null;
    if (!r || !p) return null;
    const w = windows.get(p.id);
    if (!w || Date.now() - w.at > w.ttl) await models.listOne(p.id);
    return { p, model: r.model, listed: windows.get(p.id) };
  };

  const ref = (c: Choice): ModelRef | null => {
    const h = store.home();
    const providerId = h[COLUMNS[c].provider];
    const model = h[COLUMNS[c].model];
    return providerId && model ? { providerId, model } : null;
  };

  const models = {
    providers: (): ProviderSummary[] => store.providers().map(summary),

    /** Saves the provider; a key is sealed. The caller tests it with `list`. */
    add(i: ProviderInput): ProviderSummary {
      const c = cleanInput(i);
      if (i.kind === "ollama-cloud" && !i.apiKey) throw new Invalid("Ollama Cloud needs an API key from ollama.com/settings/keys.");
      return summary(store.createProvider({ kind: i.kind, ...c, apiKey: i.apiKey ? vault.seal(i.apiKey) : null }));
    },

    update(id: string, i: ProviderInput): ProviderSummary {
      const p = store.provider(id);
      if (!p) throw new Invalid("No such provider.");
      const c = cleanInput({ ...i, kind: p.kind });
      store.updateProvider(id, { ...c, ...(i.apiKey === undefined ? {} : { apiKey: i.apiKey ? vault.seal(i.apiKey) : null }) });
      windows.delete(id);
      return summary(store.provider(id)!);
    },

    /** Tasks on it follow the default model afterwards; a choice naming it is cleared. */
    remove: (id: string) => (windows.delete(id), store.deleteProvider(id)),

    /** The models one provider offers, or what went wrong asking it. */
    async listOne(id: string): Promise<ProviderModels> {
      const p = store.provider(id);
      if (!p) throw new Invalid("No such provider.");
      const signal = AbortSignal.timeout(listMs);
      try {
        const list = await o.make(config(p)).list(signal);
        remember(p.id, list);
        return {
          providerId: p.id,
          providerName: p.name,
          kind: p.kind,
          models: list.map((m) => ({ id: m.id, ...(m.capabilities ? { capabilities: m.capabilities } : {}), ...(m.ownWindow ? { ownWindow: m.ownWindow } : {}) })),
        };
      } catch (e) {
        remember(p.id, null);
        const why = timedOut(signal) ? noAnswer(p.url, listMs) : e instanceof Error ? e.message : String(e);
        return { providerId: p.id, providerName: p.name, kind: p.kind, models: [], error: why };
      }
    },

    lists: (): Promise<ProviderModels[]> => Promise.all(store.providers().map((p) => models.listOne(p.id))),

    choices: (): ModelChoices => ({ default: ref("default"), background: ref("background"), reviewer: ref("reviewer"), search: ref("search") }),

    setChoice(c: Choice, r: ModelRef | null) {
      if (r) {
        const p = store.provider(r.providerId);
        if (!p) throw new Invalid("No such provider.");
      }
      store.setHome({ [COLUMNS[c].provider]: r?.providerId ?? null, [COLUMNS[c].model]: r?.model ?? null });
      store.changed("models", c);
    },

    /** A task's own model, or the default when its provider was removed. */
    forTask(task: Pick<Task, "providerId" | "model">): { provider: ModelProvider; model: string } {
      if (task.providerId && store.provider(task.providerId)) return { provider: client(task.providerId), model: task.model };
      const d = ref("default");
      if (!d) throw new NoModel("No model is set up. Add a provider in Settings.");
      return { provider: client(d.providerId), model: d.model };
    },

    /** Compaction and other background work: the background model when set, else the task's. */
    forBackground(task: Pick<Task, "providerId" | "model">) {
      const b = ref("background");
      return b && store.provider(b.providerId) ? { provider: client(b.providerId), model: b.model } : models.forTask(task);
    },

    /** The window of the model background work runs on: the background model when set, else the task's. */
    backgroundWindow(task: Pick<Task, "providerId" | "model">): Promise<number> {
      const b = ref("background");
      return models.contextWindow(b && store.provider(b.providerId) ? b : task);
    },

    /** A structured answer from the background model, for work done on a task's behalf (titles, the noticing pass). */
    object<T>(task: Pick<Task, "providerId" | "model">, r: Omit<ObjectRequest<T>, "model">): Promise<T> {
      const { provider, model } = models.forBackground(task);
      return provider.object({ ...r, model });
    },

    /** The search model as chat search uses it: a key naming provider and model, its embedder and its window; null when unset. */
    embedder() {
      const r = ref("search");
      if (!r || !store.provider(r.providerId)) return null;
      return {
        key: `${r.providerId}/${r.model}`,
        embed: (input: string[], signal: AbortSignal) => client(r.providerId).embed({ model: r.model, input, signal }),
        window: () => models.contextWindow(r),
      };
    },

    /**
     * The window a task's model has: the length its provider lists (on an Ollama server, at most num_ctx, which is what is
     * sent), else num_ctx, else the window set for when none is known. A provider is listed at most hourly.
     */
    async contextWindow(task: Pick<Task, "providerId" | "model">): Promise<number> {
      const l = await listing(task);
      if (!l) return o.hostedWindow();
      const { p } = l;
      const listed = l.listed?.lengths.get(l.model);
      if (p.kind === "ollama") {
        const numCtx = p.options.numCtx ?? OLLAMA_DEFAULTS.numCtx;
        return listed ? Math.min(listed, numCtx) : numCtx;
      }
      return listed ?? o.hostedWindow();
    },

    /** True when the task's model is listed with vision; a server that reports no capabilities gets no images. */
    async vision(task: Pick<Task, "providerId" | "model">): Promise<boolean> {
      const l = await listing(task);
      return !!l?.listed?.capabilities.get(l.model)?.includes("vision");
    },

    /**
     * Null until a reviewer is chosen; Auto then asks for every reviewed call. A model an Ollama server lists as a decision
     * model goes to the decision endpoint with its own window; any other answers through structured output with the task window.
     */
    reviewer(): Reviewer | null {
      const r = ref("reviewer");
      const p = r && store.provider(r.providerId);
      if (!r || !p) return null;
      return {
        review: async (call, signal) => {
          const l = await listing(r);
          const decision = decisionModel(p.kind, l?.listed?.capabilities.get(r.model));
          const window = decision ? (l?.listed?.own.get(r.model) ?? null) : await models.contextWindow(r);
          return o.makeReviewer(config(p), r.model, { decision, window }).review(call, signal);
        },
      };
    },

    async setup(): Promise<SetupState> {
      const providers = store.providers().length;
      const defaultModel = ref("default");
      let ollama: string | null = null;
      if (!providers)
        for (const url of o.ollamaCandidates) {
          const ok = await o
            .make({ id: "probe", kind: "ollama", url, options: {} })
            .list(AbortSignal.timeout(PROBE_MS))
            .then(
              () => true,
              () => false,
            );
          if (ok) {
            ollama = url;
            break;
          }
        }
      return { providers, defaultModel, done: providers > 0 && !!defaultModel, ollama, ollamaUrl: ollama ?? o.ollamaCandidates[0] ?? null };
    },
  };
  return models;
}
