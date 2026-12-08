// Chat search by meaning: vectors from the search model for every chat document, filled in while no run is live, and a query's nearest chats.
import { CHARS_PER_TOKEN, type SearchIndex, type SearchResult } from "@cortex/shared";
import type { ChatMatch, ChatScope, Store } from "../store/index.ts";

/** An embedding model: `key` names provider and model, so vectors from another are never compared with its own. */
export type Embedder = { key: string; embed(input: string[], signal: AbortSignal): Promise<number[][]>; window(): Promise<number> };

export type Meaning = ReturnType<typeof createMeaning>;

type Rows = Pick<Store, "unembedded" | "putVectors" | "vectors" | "chatDocHits" | "vectorCounts" | "dropOtherVectors" | "changed">;

const unit = (v: number[]) => {
  const n = Math.hypot(...v) || 1;
  return Float32Array.from(v, (x) => x / n);
};
const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
};

/**
 * `idle`: no run is live, so indexing never competes with one for the model server. `waitMs`: how long a query's vector may take
 * before the search goes on with words alone. `retryMs`: how soon a failed batch is tried again, and how long one may take.
 */
export function createMeaning(o: { store: Rows; embedder: () => Embedder | null; idle: () => boolean; waitMs: number; retryMs: number }) {
  const { store } = o;
  let failed: { key: string; error: string; at: number } | null = null;
  let running = false;
  // A batch is one window of text: one call costs about one full prompt, so a run that starts waits at most that long.
  const batchChars = async (e: Embedder) => (await e.window()) * CHARS_PER_TOKEN;
  let lastChars = 0;

  const embed = async (e: Embedder, texts: string[]) => {
    const vecs = await e.embed(texts, AbortSignal.timeout(o.retryMs));
    if (vecs.length !== texts.length) throw new Error(`The search model returned ${vecs.length} vectors for ${texts.length} texts.`);
    return vecs.map(unit);
  };
  // When a batch fails, each document is tried alone; one the model refuses while it embeds a word gets an empty vector, so it never blocks the rest.
  const embedBatch = async (e: Embedder, batch: { id: number; text: string }[]) => {
    try {
      return (
        await embed(
          e,
          batch.map((b) => b.text),
        )
      ).map((vec, i) => ({ docId: batch[i]!.id, vec }));
    } catch (err) {
      const one: (Float32Array | null)[] = [];
      for (const b of batch)
        one.push(
          await embed(e, [b.text]).then(
            ([vec]) => vec!,
            () => null,
          ),
        );
      // Every document refused: the model itself fails unless it embeds a word.
      if (one.every((v) => v === null)) await embed(e, ["search"]).catch(() => Promise.reject(err));
      return batch.map((b, i) => ({ docId: b.id, vec: one[i] ?? new Float32Array() }));
    }
  };

  return {
    /** Each chat's closest document to the query, closest first; none when the model does not answer in time. A vector pointing away is no match. */
    async hits(query: string, scope: ChatScope, limit: number): Promise<ChatMatch[]> {
      const e = o.embedder();
      if (!e) return [];
      const q = await e.embed([query], AbortSignal.timeout(o.waitMs)).then(
        ([v]) => (v ? unit(v) : null),
        () => null,
      );
      const vectors = q ? store.vectors(e.key, scope).filter((v) => v.vec.length === q.length) : [];
      if (!q || !vectors.length) return [];
      const best = new Map<string, { docId: number; sim: number }>();
      for (const v of vectors) {
        const sim = dot(q, v.vec);
        if (sim > 0 && sim > (best.get(v.taskId)?.sim ?? 0)) best.set(v.taskId, { docId: v.docId, sim });
      }
      const top = [...best.values()].sort((a, b) => b.sim - a.sim).slice(0, limit);
      return store.chatDocHits(top.map((t) => t.docId));
    },

    /** "indexing" while more than one batch is still without a vector. */
    state(): SearchResult["semantic"] {
      const e = o.embedder();
      if (!e) return "off";
      const c = store.vectorCounts(e.key);
      const left = c.total - c.done;
      return left > (lastChars ? store.unembedded(e.key, lastChars).length : 0) ? "indexing" : "on";
    },

    status(): SearchIndex {
      const e = o.embedder();
      if (!e) return { done: 0, total: 0, error: null };
      return { ...store.vectorCounts(e.key), error: failed?.key === e.key ? failed.error : null };
    },

    /** Embeds the newest documents a batch at a time until none is left or a run starts; after a failure, waits `retryMs`. */
    async index() {
      const e = o.embedder();
      if (!e || running || (failed?.key === e.key && Date.now() - failed.at < o.retryMs)) return;
      running = true;
      try {
        store.dropOtherVectors(e.key);
        const chars = await batchChars(e);
        lastChars = chars;
        while (o.idle()) {
          const batch = store.unembedded(e.key, chars);
          if (!batch.length) break;
          store.putVectors(e.key, await embedBatch(e, batch));
          failed = null;
          store.changed("index", e.key);
        }
      } catch (err) {
        failed = { key: e.key, error: err instanceof Error ? err.message : String(err), at: Date.now() };
        store.changed("index", e.key);
      } finally {
        running = false;
      }
    },
  };
}
