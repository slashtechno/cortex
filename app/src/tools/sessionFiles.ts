// session_files_* — CRUD on THIS session's own app-only data dir
// (data/session-data/<sessionId>/, see sessionData/store.ts), plus the two
// bridge tools into the exec-shared workspace. This is deliberately NOT
// named workspace_* and its descriptions cross-reference workspace.ts's
// tools explicitly: the two directories serve different purposes
// (persistent, user-visible files here vs. an ephemeral code-execution
// sandbox there) and a model that confuses them either leaks an upload into
// the exec sandbox unintentionally or expects a file it wrote here to be
// runnable, neither of which is true without an explicit export/import.
//
// Third surface, not this file: render_artifact (artifacts.ts) is for
// content that doesn't need to be a file at all — it never touches this
// directory or the files panel, it's a one-off inline preview in the chat.
// session_files_write's own display:true is the file-backed equivalent —
// same chat-card rendering, but the file also persists and shows up in the
// files panel, which render_artifact's content never does.
import { z } from "zod";
import { extname, basename } from "node:path";
import type { ToolDef } from "../run/loop.ts";
import { currentSessionId } from "../run/context.ts";
import { appendEvent } from "../db/events.ts";
import type { ArtifactKind } from "@cortex/shared";
import {
  readSessionFile,
  writeSessionFile,
  deleteSessionFile,
  listSessionFiles,
  exportToWorkspace,
  importFromWorkspace,
} from "../sessionData/store.ts";

// Only these extensions have a rich inline render (see render_artifact and
// the web UI's artifact card) — display:true on any other file still writes
// it (it always shows up in the files panel regardless), it just doesn't
// get a chat card, since there's no renderer for e.g. a .csv or a .zip.
const DISPLAYABLE_KIND: Record<string, ArtifactKind> = {
  ".svg": "svg",
  ".html": "html",
  ".htm": "html",
  ".md": "markdown",
  ".mmd": "mermaid",
};

const WORKSPACE_PATH = process.env.CORTEX_WORKSPACE_PATH ?? "data/workspace";

const readSchema = z.object({ path: z.string() });
const writeSchema = z.object({ path: z.string(), content: z.string(), display: z.boolean().default(false) });
const deleteSchema = z.object({ path: z.string() });
const listSchema = z.object({});
const bridgeSchema = z.object({ path: z.string(), workspacePath: z.string().optional() });

export const sessionFilesTools: ToolDef[] = [
  {
    name: "session_files_read",
    description:
      "Read a text file from THIS session's own data directory — the persistent, user-visible files area " +
      "(uploads the user attached, or files you've previously written here). This is NOT the code execution " +
      "sandbox (see workspace_read/workspace_exec for that). Args: path (string, relative to the session's data dir).",
    inputSchema: readSchema,
    capability: null,
    execute: async (args: unknown) => {
      const { path } = readSchema.parse(args);
      return { path, content: await readSessionFile(currentSessionId(), path) };
    },
  },
  {
    name: "session_files_list",
    description:
      "List every file in THIS session's own data directory — uploads and files you've written here. " +
      "This is NOT a listing of the code execution sandbox (see workspace_list for that).",
    inputSchema: listSchema,
    capability: null,
    execute: async () => ({ files: await listSessionFiles(currentSessionId()) }),
  },
  {
    name: "session_files_write",
    description:
      "Write (creating or overwriting) a text file in THIS session's own data directory — the persistent, " +
      "user-visible files area shown in the session's files panel. Use this for something the user should be " +
      "able to find again later (an SVG, a script, a document). NOT for scratch files needed only to compute " +
      "something (use workspace_write + workspace_exec for that), and NOT for a disposable preview that " +
      "doesn't need to persist (use render_artifact for that instead). Args: path (string), content (string), " +
      "display (boolean, default false — set true to also show this file as a card in the chat right now, in " +
      "addition to it appearing in the files panel either way).",
    inputSchema: writeSchema,
    capability: "session_files_write",
    execute: async (args: unknown) => {
      const { path, content, display } = writeSchema.parse(args);
      const sessionId = currentSessionId();
      const meta = await writeSessionFile(sessionId, path, content);
      if (!display) return meta;
      const kind = DISPLAYABLE_KIND[extname(path).toLowerCase()];
      if (!kind) return { ...meta, displayed: false, reason: `No inline renderer for "${extname(path)}" files` };
      appendEvent(sessionId, { type: "artifact", kind, path, title: basename(path) });
      return { ...meta, displayed: true };
    },
  },
  {
    name: "session_files_delete",
    description:
      "Delete a file in THIS session's own data directory — the persistent, user-visible files area (NOT the " +
      "code execution sandbox; see workspace_delete for that). Args: path (string).",
    inputSchema: deleteSchema,
    capability: "session_files_write",
    execute: async (args: unknown) => {
      const { path } = deleteSchema.parse(args);
      await deleteSessionFile(currentSessionId(), path);
      return { status: "deleted", path };
    },
  },
  {
    name: "session_files_export",
    description:
      "Copy a file from THIS session's data directory INTO the code execution sandbox (workspace), so " +
      "workspace_exec can run a script against it — e.g. an uploaded spreadsheet you need to process. The " +
      "session copy is left in place; a matching copy lands in the workspace at workspacePath (default: the " +
      "same relative path). Args: path (string, in the session's data dir), workspacePath (string, optional).",
    inputSchema: bridgeSchema,
    capability: "workspace_exec",
    execute: async (args: unknown) => {
      const { path, workspacePath } = bridgeSchema.parse(args);
      const dest = workspacePath ?? path;
      await exportToWorkspace(currentSessionId(), path, WORKSPACE_PATH, dest);
      return { status: "exported", path, workspacePath: dest };
    },
  },
  {
    name: "session_files_import",
    description:
      "Copy a file FROM the code execution sandbox (workspace) INTO THIS session's own data directory, so it " +
      "shows up in the files panel and survives even if the workspace is later cleared — e.g. a result file a " +
      "workspace_exec script produced. Args: path (string, in the session's data dir — the destination), " +
      "workspacePath (string, optional, defaults to the same relative path in the workspace — the source).",
    inputSchema: bridgeSchema,
    capability: "session_files_write",
    execute: async (args: unknown) => {
      const { path, workspacePath } = bridgeSchema.parse(args);
      const src = workspacePath ?? path;
      return importFromWorkspace(currentSessionId(), WORKSPACE_PATH, src, path);
    },
  },
];
