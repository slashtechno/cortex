// How each tool reads in the log: its icon, its verb, what it acted on, the file it names, and a short measure such as "+3 −1".
import { diffLines } from "diff";
import {
  AppWindow,
  BookmarkMinus,
  BookmarkPlus,
  BookOpen,
  CalendarClock,
  Cog,
  FilePen,
  FilePlus,
  FileSearch,
  Globe,
  ListFilter,
  Mail,
  MessagesSquare,
  Plug,
  Search,
  Send,
  Split,
  SquareTerminal,
  Wand,
  type LucideIcon,
} from "lucide-react";
import { connectionTool, continuesHere, count, mailCall, toolSubject, type ConnectionSummary, type ToolItem } from "@cortex/shared";
import { workspacePath } from "./panel.ts";

/** `verb`: before it ran and after; `noun`: what a summary counts; `sum`: the summary's words for n calls, when "<verb> n <nouns>" reads wrong. */
type Spec = { icon: LucideIcon; verb: [string, string]; noun: string; sum?: (n: number) => string };

const times = (what: string) => (n: number) => (n === 1 ? what : `${what} ${n} times`);

const TOOLS: Record<string, Spec> = {
  read: { icon: FileSearch, verb: ["Read", "Read"], noun: "file" },
  write: { icon: FilePlus, verb: ["Write", "Wrote"], noun: "file" },
  edit: { icon: FilePen, verb: ["Edit", "Edited"], noun: "file" },
  bash: { icon: SquareTerminal, verb: ["Run", "Ran"], noun: "command" },
  web_search: { icon: Search, verb: ["Search", "Searched"], noun: "search", sum: times("searched the web") },
  web_fetch: { icon: Globe, verb: ["Fetch", "Fetched"], noun: "page" },
  user_browser: { icon: Globe, verb: ["Your browser", "Your browser"], noun: "step in your browser", sum: (n) => `${count(n, "step")} in your browser` },
  browser: { icon: AppWindow, verb: ["Isolated browser", "Isolated browser"], noun: "browser step", sum: (n) => count(n, "browser step") },
  agent: { icon: Split, verb: ["Start", "Started"], noun: "child task" },
  remember: { icon: BookmarkPlus, verb: ["Suggest memory", "Suggested memory"], noun: "memory", sum: (n) => `suggested ${count(n, "memory")}` },
  forget: { icon: BookmarkMinus, verb: ["Forget", "Forgot"], noun: "memory" },
  search_memories: { icon: BookOpen, verb: ["Search memories", "Searched memories"], noun: "memory search", sum: times("searched memories") },
  schedule: { icon: CalendarClock, verb: ["Suggest schedule", "Suggested schedule"], noun: "schedule", sum: (n) => `suggested ${count(n, "schedule")}` },
  message_task: { icon: Send, verb: ["Message", "Messaged"], noun: "message" },
  search_tasks: { icon: ListFilter, verb: ["Search tasks", "Searched tasks"], noun: "task search", sum: times("searched tasks") },
  read_task: { icon: MessagesSquare, verb: ["Read", "Read"], noun: "task" },
  skill_write: { icon: Wand, verb: ["Suggest skill", "Suggested skill"], noun: "skill", sum: (n) => `suggested ${count(n, "skill")}` },
  job: { icon: Cog, verb: ["Job", "Job"], noun: "job step", sum: (n) => count(n, "job step") },
};

/** A one-off follow-up in its own task starts at once; every other schedule waits for the user. */
const FOLLOW_UP: Spec = { icon: CalendarClock, verb: ["Schedule", "Scheduled"], noun: "follow-up" };
const SCHEDULE_EDIT: Record<string, [string, string]> = {
  list: ["List", "Listed"],
  change: ["Change", "Changed"],
  pause: ["Pause", "Paused"],
  resume: ["Resume", "Resumed"],
  run: ["Run", "Ran"],
  delete: ["Delete", "Deleted"],
};
const scheduleEditSpec = (action: unknown): Spec => {
  const [now, done] = SCHEDULE_EDIT[String(action)] ?? SCHEDULE_EDIT.list!;
  const all = done === "Listed";
  return {
    icon: CalendarClock,
    verb: all ? ["List schedules", "Listed schedules"] : [`${now} schedule`, `${done} schedule`],
    noun: `${now} schedule`,
    sum: (n) => (all ? "listed schedules" : `${done.toLowerCase()} ${count(n, "schedule")}`),
  };
};
const MAIL: Spec = { icon: Mail, verb: ["Send", "Sent"], noun: "message" };

/** A connection's tool reads as its connection and action, "Notion · update page". */
function connectionSpec(tool: string, connections?: ConnectionSummary[]): Spec {
  const c = connectionTool(tool, connections);
  const words = c ? `${c.name} · ${c.tool.replace(/_/g, " ")}` : tool;
  return { icon: Plug, verb: [words, words], noun: "connection call", sum: (n) => count(n, "connection call") };
}

const spec = (t: Pick<ToolItem, "tool" | "args">, connections?: ConnectionSummary[]): Spec =>
  (t.tool === "schedule" && continuesHere(t.args) ? FOLLOW_UP : t.tool === "schedule_edit" ? scheduleEditSpec(t.args.action) : undefined) ??
  TOOLS[t.tool] ??
  (mailCall(t) ? MAIL : connectionSpec(t.tool, connections));

/** Lines added and removed by an edit, by line diff. */
function editStat(a: Record<string, unknown>): Stat | undefined {
  if (typeof a.old_text !== "string" || typeof a.new_text !== "string") return undefined;
  let add = 0;
  let del = 0;
  for (const p of diffLines(a.old_text, a.new_text)) {
    if (p.added) add += p.count ?? 0;
    else if (p.removed) del += p.count ?? 0;
  }
  return { added: add, removed: del };
}

/** A short measure beside the line: lines an edit added and removed, or words such as "12 lines". */
export type Stat = { added: number; removed: number } | string;

function stat(t: Pick<ToolItem, "tool" | "args">): Stat | undefined {
  const a = t.args;
  if (t.tool === "edit") return editStat(a);
  if (t.tool === "write" && typeof a.content === "string") return count(a.content.split("\n").length, "line");
  if (t.tool === "read" && typeof a.offset === "number") return `from line ${a.offset}`;
  return undefined;
}

type ToolView = { icon: LucideIcon; verb: string; subject: string; path: string | null; stat?: Stat };

/** `folder`: the task's folder, which a call's relative path is read against to link the file. `connections`: for what the user calls the one a call goes through. */
export function toolView(t: Pick<ToolItem, "tool" | "args" | "state" | "job" | "child" | "target">, o: { folder?: string; connections?: ConnectionSummary[] } = {}): ToolView {
  const s = spec(t, o.connections);
  const raw = typeof t.args.path === "string" ? t.args.path : null;
  const path = raw && o.folder ? workspacePath(raw, o.folder) : null;
  const running = t.job?.state === "running" || t.child?.state === "running";
  return { icon: s.icon, verb: t.target?.browser ?? s.verb[t.state === "ok" && !running ? 1 : 0], subject: toolSubject(t), path, stat: stat(t) };
}

/** A folded run of calls in words: "Edited 2 files, read 3 files and ran 1 command"; writes lead, and past three kinds all but the first two are counted together. */
export function summarize(calls: Pick<ToolItem, "tool" | "args" | "state">[]): string {
  const groups = new Map<string, { spec: Spec; n: number; seen: Set<string> }>();
  for (const c of calls) {
    const s = spec(c);
    const key = s.sum ? s.noun : `${s.verb[1]}|${s.noun}`;
    const g = groups.get(key) ?? { spec: s, n: 0, seen: new Set<string>() };
    // The same file read twice counts once.
    const id = typeof c.args.path === "string" ? c.args.path : `#${g.n}`;
    if (!g.seen.has(id)) g.seen.add(id), g.n++;
    groups.set(key, g);
  }
  const order = (g: { spec: Spec }) => (g.spec === TOOLS.edit || g.spec === TOOLS.write ? 0 : 1);
  const list = [...groups.values()].sort((a, b) => order(a) - order(b) || b.n - a.n);
  const named = list.length > 3 ? 2 : list.length;
  const shown = list.slice(0, named).map((g) => g.spec.sum?.(g.n) ?? `${g.spec.verb[1].toLowerCase()} ${count(g.n, g.spec.noun)}`);
  const rest = list.slice(named).reduce((n, g) => n + g.n, 0);
  const parts = rest ? [...shown, `${count(rest, "other step")}`] : shown;
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
