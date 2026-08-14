// Cross-session tools — reading another session's files or searching across
// every session's chat history. Both are read-only by design (see the
// design discussion this was approved from): writing into a session the
// current conversation didn't create is a much sharper edge than reading
// from one, and nothing in the approved use cases needs it. Gated by the
// same generic capability-approval pipeline every other bucket uses
// (permissions/modes.ts) — basic mode excludes these tools entirely, ask
// mode pauses once per session, dangerous mode auto-allows.
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { getSession } from "../db/sessions.ts";
import { readSessionFile, listSessionFiles } from "../sessionData/store.ts";
import { searchChats } from "../db/chatSearch.ts";

const CAPABILITY = "session_data_cross";

const readOtherSchema = z.object({ sessionId: z.string(), path: z.string() });
const listOtherSchema = z.object({ sessionId: z.string() });
const searchSchema = z.object({ query: z.string().min(1), limit: z.number().int().positive().max(50).default(20) });

// getSession(id) is checked BEFORE the target id ever reaches
// resolveInSessionDir — a well-formed but nonexistent session id must not
// be usable to probe or create a directory on disk just by being a
// syntactically valid path segment.
function requireSession(sessionId: string) {
  if (!getSession(sessionId)) throw new Error(`No such session: ${sessionId}`);
}

export const crossSessionTools: ToolDef[] = [
  {
    name: "session_files_list_other_session",
    description:
      "List the files in ANOTHER session's data directory (read-only) — use to check what a different " +
      "conversation has before asking to read a specific file from it. Args: sessionId (string).",
    inputSchema: listOtherSchema,
    capability: CAPABILITY,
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
    capability: CAPABILITY,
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
    capability: CAPABILITY,
    execute: async (args: unknown) => {
      const { query, limit } = searchSchema.parse(args);
      return { results: searchChats(query, limit) };
    },
  },
];
