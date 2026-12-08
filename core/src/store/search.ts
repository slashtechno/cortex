// Chat search: user messages and final replies (chat_docs, kept by triggers in step with the log), by stemmed words, trigrams and titles, and their vectors.
import type { Database } from "bun:sqlite";
import { MARK, type ChatRole } from "@cortex/shared";

/** Where to look: one project's chats or all, never the asking chat. */
export type ChatScope = { projectId?: string | null; excludeTaskId?: string | null };

/** A chat's best match in one list: the document (null for a title match), and a snippet whose matches sit between `MARK`s. */
export type ChatMatch = { taskId: string; title: string; projectId: string; projectName: string; seq: number | null; role: ChatRole | null; at: number; snippet: string };

/** One message or final reply of a chat. */
export type ChatDoc = { seq: number; role: ChatRole; at: number; text: string };

/** A document's unit vector and its chat, for ranking by meaning. */
export type ChatVector = { docId: number; taskId: string; vec: Float32Array };

// FTS5 reads more than a few words as a long OR; past this a query is a paragraph, not a search.
const MAX_WORDS = 12;
// Snippet windows in tokens: about a sentence of stemmed words, and snippet()'s largest window for trigrams, one per character.
const WORD_TOKENS = 16;
const TRIGRAM_TOKENS = 64;

/** The query's words, without the double quotes FTS5 would read as syntax. */
const queryWords = (raw: string) =>
  raw
    .split(/\s+/)
    .map((w) => w.replace(/"/g, "").trim())
    .filter(Boolean)
    .slice(0, MAX_WORDS);

/** FTS5 reads *, ", -, AND, OR and NOT as operators, so a query becomes an OR of quoted words. */
export function matchQuery(raw: string): string | null {
  const words = queryWords(raw);
  return words.length ? words.map((w) => `"${w}"`).join(" OR ") : null;
}

/** An OR of the words' trigrams, so a substring or a near spelling still matches and more shared trigrams rank higher. */
export function trigramQuery(raw: string): string | null {
  const grams = new Set<string>();
  for (const w of queryWords(raw)) {
    const chars = Array.from(w.toLowerCase());
    for (let i = 0; i + 3 <= chars.length; i++) grams.add(chars.slice(i, i + 3).join(""));
  }
  return grams.size ? [...grams].map((g) => `"${g}"`).join(" OR ") : null;
}

type Row = { task_id: string; title: string; project_id: string; project_name: string; seq: number | null; role: ChatRole | null; at: number; snippet: string };
const toMatch = (r: Row): ChatMatch => ({
  taskId: r.task_id,
  title: r.title,
  projectId: r.project_id,
  projectName: r.project_name,
  seq: r.seq,
  role: r.role,
  at: r.at,
  snippet: r.snippet,
});

const MARKED = new RegExp(`${MARK.open}([^${MARK.close}]*)${MARK.close}`, "g");

const IN_SCOPE = "t.kind != 'home' AND ($project IS NULL OR t.project_id = $project) AND ($exclude IS NULL OR t.id != $exclude)";
// The store opens SQLite in strict mode, so named parameters are bound without their $.
const scopeParams = (s: ChatScope) => ({ project: s.projectId ?? null, exclude: s.excludeTaskId ?? null });

export function createSearchRows(db: Database) {
  /** Each chat's best document in one FTS5 index, best chats first. Ranking happens before the snippet, which is made only for the chats kept. */
  const fts = (index: "chat_fts" | "chat_tri", tokens: number, match: string | null, scope: ChatScope, limit: number): ChatMatch[] => {
    if (!match) return [];
    return db
      .query<Row, Record<string, string | number | null>>(
        `WITH ranked AS (
           SELECT d.id, d.task_id, bm25(${index}) AS rank FROM ${index} JOIN chat_docs d ON d.id = ${index}.rowid JOIN tasks t ON t.id = d.task_id
           WHERE ${index} MATCH $match AND ${IN_SCOPE}
         ), best AS (SELECT id, rank, row_number() OVER (PARTITION BY task_id ORDER BY rank) AS n FROM ranked),
         top AS (SELECT id, rank FROM best WHERE n = 1 ORDER BY rank LIMIT $limit)
         SELECT d.task_id, t.title, t.project_id, p.name AS project_name, d.seq, d.role, e.at,
           snippet(${index}, 0, $open, $close, '…', ${tokens}) AS snippet
         FROM ${index} JOIN top ON top.id = ${index}.rowid JOIN chat_docs d ON d.id = top.id JOIN tasks t ON t.id = d.task_id
           JOIN projects p ON p.id = t.project_id JOIN events e ON e.task_id = d.task_id AND e.seq = d.seq
         WHERE ${index} MATCH $match ORDER BY top.rank`,
      )
      .all({ match, limit, open: MARK.open, close: MARK.close, ...scopeParams(scope) })
      .map(toMatch);
  };

  return {
    /** Stemmed whole words: "deploying" finds "deployed". */
    chatWordHits: (query: string, scope: ChatScope, limit: number) => fts("chat_fts", WORD_TOKENS, matchQuery(query), scope, limit),

    /** Substrings and near spellings: "kubernets" finds "kubernetes". */
    chatTrigramHits(query: string, scope: ChatScope, limit: number): ChatMatch[] {
      // One shared trigram ("ing") is chance; a near spelling shares two in a row, unless a word is only three letters.
      const run = Math.min(
        4,
        ...queryWords(query)
          .map((w) => Array.from(w).length)
          .filter((n) => n >= 3),
      );
      const longest = (snippet: string) => Math.max(0, ...[...snippet.matchAll(MARKED)].map((m) => Array.from(m[1]!).length));
      return fts("chat_tri", TRIGRAM_TOKENS, trigramQuery(query), scope, limit).filter((m) => longest(m.snippet) >= run);
    },

    /** Chats whose title holds the query's words, most words first, then the latest. */
    chatTitleHits(query: string, scope: ChatScope, limit: number): ChatMatch[] {
      const words = queryWords(query).map((w) => w.toLowerCase());
      if (!words.length) return [];
      const params = Object.fromEntries(words.map((w, i) => [`w${i}`, w]));
      const score = words.map((_, i) => `(instr(lower(t.title), $w${i}) > 0)`).join(" + ");
      return db
        .query<Row, Record<string, string | number | null>>(
          `SELECT t.id AS task_id, t.title, t.project_id, p.name AS project_name, NULL AS seq, NULL AS role, t.updated_at AS at, '' AS snippet, ${score} AS score
           FROM tasks t JOIN projects p ON p.id = t.project_id
           WHERE ${IN_SCOPE} AND ${score} > 0 ORDER BY score DESC, t.updated_at DESC LIMIT $limit`,
        )
        .all({ ...params, limit, ...scopeParams(scope) })
        .map(toMatch);
    },

    /** The newest documents without a vector from `model`, each cut to `chars`, as many as fit in `chars` together (at least one). */
    unembedded(model: string, chars: number): { id: number; text: string }[] {
      return db
        .query<{ id: number; text: string }, Record<string, string | number | null>>(
          `WITH todo AS (
             SELECT d.id, substr(d.text, 1, $chars) AS text FROM chat_docs d JOIN tasks t ON t.id = d.task_id
             LEFT JOIN chat_vectors v ON v.doc_id = d.id AND v.model = $model WHERE v.doc_id IS NULL AND d.text != '' AND ${IN_SCOPE}
           ), run AS (SELECT id, text, SUM(length(text)) OVER (ORDER BY id DESC) AS total, row_number() OVER (ORDER BY id DESC) AS n FROM todo)
           SELECT id, text FROM run WHERE total <= $chars OR n = 1 ORDER BY id DESC`,
        )
        .all({ model, chars, ...scopeParams({}) });
    },

    /** Stores unit vectors from `model`; a document deleted meanwhile is skipped. */
    putVectors(model: string, rows: { docId: number; vec: Float32Array }[]) {
      const put = db.query("INSERT OR REPLACE INTO chat_vectors (doc_id, model, vec) SELECT id, ?, ? FROM chat_docs WHERE id = ?");
      db.transaction(() => {
        for (const r of rows) put.run(model, new Uint8Array(r.vec.buffer, r.vec.byteOffset, r.vec.byteLength), r.docId);
      })();
    },

    /** Every vector from `model` in scope. */
    vectors(model: string, scope: ChatScope): ChatVector[] {
      return db
        .query<{ doc_id: number; task_id: string; vec: Uint8Array }, Record<string, string | null>>(
          `SELECT v.doc_id, d.task_id, v.vec FROM chat_vectors v JOIN chat_docs d ON d.id = v.doc_id JOIN tasks t ON t.id = d.task_id WHERE v.model = $model AND ${IN_SCOPE}`,
        )
        .all({ model, ...scopeParams(scope) })
        .map((r) => ({ docId: r.doc_id, taskId: r.task_id, vec: new Float32Array(r.vec.slice().buffer) }));
    },

    /** Documents as hits, in the order given; the snippet is the text's start, as long as a trigram snippet. */
    chatDocHits(docIds: number[]): ChatMatch[] {
      if (!docIds.length) return [];
      const rows = db
        .query<Row & { id: number }, (number | string)[]>(
          `SELECT d.id, d.task_id, t.title, t.project_id, p.name AS project_name, d.seq, d.role, e.at, substr(d.text, 1, ${TRIGRAM_TOKENS}) AS snippet
           FROM chat_docs d JOIN tasks t ON t.id = d.task_id JOIN projects p ON p.id = t.project_id JOIN events e ON e.task_id = d.task_id AND e.seq = d.seq
           WHERE d.id IN (${docIds.map(() => "?").join(",")})`,
        )
        .all(...docIds);
      const byId = new Map(rows.map((r) => [r.id, r]));
      return docIds.flatMap((id) => {
        const r = byId.get(id);
        return r ? [toMatch(r)] : [];
      });
    },

    /** Documents with text that have a vector from `model`, of all. */
    vectorCounts(model: string): { done: number; total: number } {
      return db
        .query<{ done: number; total: number }, Record<string, string | null>>(
          `SELECT count(v.doc_id) AS done, count(*) AS total FROM chat_docs d JOIN tasks t ON t.id = d.task_id
           LEFT JOIN chat_vectors v ON v.doc_id = d.id AND v.model = $model WHERE d.text != '' AND ${IN_SCOPE}`,
        )
        .get({ model, ...scopeParams({}) })!;
    },

    /** Drops vectors from any model but `model`, or all of them. */
    dropOtherVectors(model: string | null) {
      db.query("DELETE FROM chat_vectors WHERE $model IS NULL OR model != $model").run({ model });
    },

    /** A chat's messages and final replies in order, from `fromSeq` on. */
    chatDocs(taskId: string, fromSeq = 0): ChatDoc[] {
      return db
        .query<ChatDoc, [string, number]>(
          "SELECT d.seq, d.role, e.at, d.text FROM chat_docs d JOIN events e ON e.task_id = d.task_id AND e.seq = d.seq WHERE d.task_id = ? AND d.seq >= ? ORDER BY d.seq",
        )
        .all(taskId, fromSeq);
    },
  };
}
