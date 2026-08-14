// session_files_* — CRUD on THIS session's own app-only data dir (sessionData/store.ts),
// plus two bridge tools into the exec-shared workspace. Deliberately not named workspace_*:
// persistent user-visible files here vs. an ephemeral code-execution sandbox there are
// different things, and confusing them either leaks an upload into exec unintentionally or
// expects a file written here to be runnable without an explicit export/import.
//
// render_artifact (artifacts.ts) is the third surface: a one-off inline preview that never
// touches this directory. session_files_write's display:true is the file-backed equivalent.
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
import { WORKSPACE_PATH } from "./workspace.ts";

// Only these extensions have a rich inline render — display:true on any other file still
// writes it, it just gets no chat card since there's no renderer for e.g. a .csv or .zip.
const DISPLAYABLE_KIND: Record<string, ArtifactKind> = {
  ".svg": "svg",
  ".html": "html",
  ".htm": "html",
  ".md": "markdown",
  ".mmd": "mermaid",
};

const readSchema = z.object({ path: z.string() });
const writeSchema = z.object({ path: z.string(), content: z.string(), display: z.boolean().default(false) });
const deleteSchema = z.object({ path: z.string() });
const listSchema = z.object({});
const bridgeSchema = z.object({ path: z.string(), workspacePath: z.string().optional() });

export const sessionFilesTools: ToolDef[] = [
  {
    name: "session_files_read",
    description:
      "Read a text file from THIS session's own persistent, user-visible data directory (uploads or files " +
      "you've written here — use workspace_read for the code execution sandbox instead). Args: path (string, " +
      "relative to the session's data dir).",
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
      "List every file in THIS session's own data directory — uploads and files you've written here (use " +
      "workspace_list for the code execution sandbox instead).",
    inputSchema: listSchema,
    capability: null,
    execute: async () => ({ files: await listSessionFiles(currentSessionId()) }),
  },
  {
    name: "session_files_write",
    description:
      "Write a file in THIS session's own persistent files panel — for something the user should be able to " +
      "find again later. Use workspace_write for scratch files, render_artifact for a disposable preview. " +
      "Args: path (string), content (string), display (boolean, default false — also show it as a chat card now).",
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
      "Delete a file in THIS session's own persistent files area (use workspace_delete for the code " +
      "execution sandbox instead). Args: path (string).",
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
      "Copy a file from THIS session's data directory into the code execution sandbox, so workspace_exec can " +
      "run against it (e.g. an uploaded spreadsheet). Session copy stays in place. Args: path (string, in the " +
      "session's data dir), workspacePath (string, optional, defaults to the same relative path).",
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
      "Copy a file from the code execution sandbox into THIS session's own data directory, so it shows up in " +
      "the files panel and survives if the workspace is later cleared (e.g. a result a workspace_exec script " +
      "produced). Args: path (string, destination in the session's data dir), workspacePath (string, " +
      "optional, source in the workspace, defaults to the same relative path).",
    inputSchema: bridgeSchema,
    capability: "session_files_write",
    execute: async (args: unknown) => {
      const { path, workspacePath } = bridgeSchema.parse(args);
      const src = workspacePath ?? path;
      return importFromWorkspace(currentSessionId(), WORKSPACE_PATH, src, path);
    },
  },
];
