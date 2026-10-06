// workspace_* tools act on the session's own workspace folder, mounted at /workspace in its sandbox,
// plus `shared/`, the one folder every session sees (an ordinary private folder when cross-session access is off). Invisible to the user. Read/list/write/delete run in `app`, confined
// to that directory; workspace_exec runs in the sandbox container. User-visible per-session files
// are session_files_* (sessionFiles.ts); render_artifact (artifacts.ts) writes no file.
import { z } from "zod";
import { mkdir, readFile, writeFile, readdir, stat, rm } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { dirname, join } from "node:path";
import type { ToolDef } from "../run/toolDef.ts";
import { runInExec } from "../execRpc/client.ts";
import { currentAbortSignal, currentSessionId } from "../run/context.ts";
import { resolveExecEnv } from "../vault/execEnv.ts";
import { resolveInWorkspace } from "../sessionData/workspacePaths.ts";

const readSchema = z.object({
  path: z.string(),
  // 1-based first line and line count; how a spilled tool output is read back in slices.
  offset: z.number().int().min(1).optional(),
  limit: z.number().int().min(1).optional(),
});
const listSchema = z.object({ path: z.string().default("") });
const writeSchema = z.object({ path: z.string(), content: z.string() });
const deleteSchema = z.object({ path: z.string() });
// Keeps the start and end of a command's output and drops the middle, so a runaway command can't exhaust memory.
const KEEP_HEAD_CHARS = 250_000;
const KEEP_TAIL_CHARS = 750_000;

export class BoundedText {
  private head = "";
  private tail = "";
  private dropped = 0;

  push(chunk: string): void {
    if (this.head.length < KEEP_HEAD_CHARS) {
      const room = KEEP_HEAD_CHARS - this.head.length;
      this.head += chunk.slice(0, room);
      chunk = chunk.slice(room);
    }
    this.tail += chunk;
    if (this.tail.length > KEEP_TAIL_CHARS) {
      this.dropped += this.tail.length - KEEP_TAIL_CHARS;
      this.tail = this.tail.slice(-KEEP_TAIL_CHARS);
    }
  }

  toString(): string {
    return this.dropped ? `${this.head}\n[…${this.dropped} characters omitted…]\n${this.tail}` : this.head + this.tail;
  }
}

const execSchema = z.object({ command: z.string(), timeout: z.number().optional() });

export const workspaceTools: ToolDef[] = [
  {
    name: "workspace_read",
    description:
      "Read a text file from the code execution sandbox (scratch space for workspace_exec — not visible to " +
      "the user; use session_files_read for persistent files). Args: path (string, relative to the workspace " +
      "root; shared/... is shared with other chats when cross-session access is on), offset (number, optional, 1-based first line), limit (number, optional, max lines). Large files " +
      "are cut to head+tail when read whole — pass offset/limit to read a specific slice.",
    inputSchema: readSchema,
    trust: "sandboxed",
    execute: async (args: unknown) => {
      const { path, offset, limit } = readSchema.parse(args);
      const full = await resolveInWorkspace(currentSessionId(), path);
      const content = await readFile(full, "utf-8");
      if (offset === undefined && limit === undefined) return { path, content };
      const lines = content.split("\n");
      const start = (offset ?? 1) - 1;
      const slice = lines.slice(start, limit === undefined ? undefined : start + limit);
      return { path, content: slice.join("\n"), offset: start + 1, lines: slice.length, totalLines: lines.length };
    },
  },
  {
    name: "workspace_list",
    description:
      "List files and directories in the code execution sandbox (use session_files_list for user-visible " +
      "session files instead). Args: path (string, relative to the workspace root; \"\" for the root).",
    inputSchema: listSchema,
    trust: "sandboxed",
    execute: async (args: unknown) => {
      const { path } = listSchema.parse(args);
      const full = await resolveInWorkspace(currentSessionId(), path);
      await mkdir(full, { recursive: true });
      const entries = await readdir(full, { withFileTypes: true });
      const items = await Promise.all(
        entries.map(async (e: Dirent) => ({
          name: e.name,
          type: e.isDirectory() ? "dir" : "file",
          size: e.isFile() ? (await stat(join(full, e.name))).size : 0,
        }))
      );
      return { path, items };
    },
  },
  {
    name: "workspace_write",
    description:
      "Write (creating or overwriting) a text file in the code execution sandbox — scratch space for " +
      "workspace_exec, not how you save something for the user (use session_files_write for that). The " +
      "workspace is private to this chat; with cross-session access on, a file under shared/ is handed to other chats (any chat can " +
      "read and overwrite shared/); with it off, shared/ is private too. Args: path (string), content (string).",
    inputSchema: writeSchema,
    trust: "sandboxed",
    execute: async (args: unknown) => {
      const { path, content } = writeSchema.parse(args);
      const full = await resolveInWorkspace(currentSessionId(), path);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, content, "utf-8");
      return { status: "ok", path };
    },
  },
  {
    name: "workspace_delete",
    description:
      "Delete a file or directory (recursively) in the code execution sandbox (use session_files_delete for " +
      "session files instead). Anything under shared/ may be visible to other chats, so only delete paths there that " +
      "you created or were told to remove. Args: path (string).",
    inputSchema: deleteSchema,
    trust: "sandboxed",
    execute: async (args: unknown) => {
      const { path } = deleteSchema.parse(args);
      const full = await resolveInWorkspace(currentSessionId(), path);
      await rm(full, { recursive: true, force: true });
      return { status: "deleted", path };
    },
  },
  {
    name: "workspace_exec",
    description:
      "Run a shell command in an isolated container. cwd is the same directory workspace_read/write/list " +
      "see (NOT session files), with shared/ inside it — write output there directly, not to /tmp, or workspace_read won't find it. " +
      "node is available; check with `which` before assuming any other tool is. Has network access. Any exec " +
      "env vars configured in Vault are set for this command — use list_exec_env to see names (never run " +
      "`env`/`printenv` to check, since that prints values into this session's log). To operate on an " +
      "uploaded/session file, session_files_export it in here first. " +
      "Args: command (string), timeout (number, seconds, optional, default 60).",
    inputSchema: execSchema,
    trust: "sandboxed",
    execute: async (args: unknown) => {
      const { command, timeout } = execSchema.parse(args);
      const ms = (timeout ?? 60) * 1000;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), ms);
      // Stop must cancel an in-flight command, not just the call's own timeout.
      const runSignal = currentAbortSignal();
      const onRunAbort = () => controller.abort();
      runSignal?.addEventListener("abort", onRunAbort);
      const stdout = new BoundedText();
      const stderr = new BoundedText();
      try {
        let exitCode = 0;
        for await (const chunk of runInExec(currentSessionId(), ["/bin/sh", "-c", command], {
          cwd: "/workspace",
          signal: controller.signal,
          env: await resolveExecEnv(),
        })) {
          if ("exitCode" in chunk) exitCode = chunk.exitCode;
          else if (chunk.stream === "stdout") stdout.push(chunk.chunk);
          else stderr.push(chunk.chunk);
        }
        return { stdout: stdout.toString(), stderr: stderr.toString(), exitCode };
      } catch (err) {
        if (runSignal?.aborted) throw err;
        if (controller.signal.aborted) {
          stderr.push(`\nCommand timed out after ${ms / 1000}s`);
          return { stdout: stdout.toString(), stderr: stderr.toString(), exitCode: -1 };
        }
        throw err;
      } finally {
        clearTimeout(timer);
        runSignal?.removeEventListener("abort", onRunAbort);
      }
    },
  },
];
