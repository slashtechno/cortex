// Cross-session tools are read-only by design — writing into a session the current
// conversation didn't create is a much sharper edge than reading from one.
//
// The two tools that take an explicit target sessionId are trust: "egress", not "sandboxed" —
// "sandboxed" specifically means effects stay inside THIS session's own sandbox, and reading
// another session's data by id crosses exactly the boundary that definition excludes. This isn't
// literal network egress, but it's the same shape (an action reaching outside this session's own
// scope) and reuses the same "classify before crossing a boundary" mechanism — restores the same
// per-call scrutiny the old capability-bucket model gave this ("session_data_cross", gated in
// ask/dangerous mode) rather than silently dropping it under the new tier names. search_chats
// stays "sandboxed": it has no target sessionId to cross to, it only searches the caller's own
// aggregate history.
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { getSession } from "../db/sessions.ts";
import { readSessionFile, listSessionFiles } from "../sessionData/store.ts";
import { searchChats } from "../db/chatSearch.ts";

const readOtherSchema = z.object({ sessionId: z.string(), path: z.string() });
const listOtherSchema = z.object({ sessionId: z.string() });
const searchSchema = z.object({ query: z.string().min(1), limit: z.number().int().positive().max(50).default(20) });

// Checked before the id reaches resolveInSessionDir — a nonexistent id must not be usable
// to probe or create a directory on disk just by being a syntactically valid path segment.
function requireSession(sessionId: string) {
  if (!getSession(sessionId)) throw new Error(`No such session: ${sessionId}`);
}

export const crossSessionTools: ToolDef[] = [
  {
    name: "session_files_list_other_session",
    description:
      "List the files in ANOTHER session's data directory (read-only) — check what it has before reading a " +
      "specific file from it. Args: sessionId (string).",
    inputSchema: listOtherSchema,
    trust: "egress",
    execute: async (args: unknown) => {
      const { sessionId } = listOtherSchema.parse(args);
      requireSession(sessionId);
      return { files: await listSessionFiles(sessionId) };
    },
  },
  {
    name: "session_files_read_other_session",
    description:
      "Read a text file from ANOTHER session's data directory (read-only) — for reusing something the user " +
      "created or uploaded in a different chat. Args: sessionId (string), path (string).",
    inputSchema: readOtherSchema,
    trust: "egress",
    execute: async (args: unknown) => {
      const { sessionId, path } = readOtherSchema.parse(args);
      requireSession(sessionId);
      return { sessionId, path, content: await readSessionFile(sessionId, path) };
    },
  },
  {
    name: "search_chats",
    description:
      "Full-text search across every session's chat history — finds past conversations by meaning-adjacent " +
      "word matches (stemmed, ranked), not just exact substrings. Use this before asking the user something " +
      "they may have already told you in a different chat. Args: query (string), limit (number, optional, " +
      "default 20, max 50).",
    inputSchema: searchSchema,
    trust: "sandboxed",
    execute: async (args: unknown) => {
      const { query, limit } = searchSchema.parse(args);
      return { results: searchChats(query, limit) };
    },
  },
];
