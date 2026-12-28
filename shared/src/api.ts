// Request and response shapes shared by core's routes and the web client.
import type { Delta, TaskEvent } from "./events.ts";
import type { TaskItem, TaskView } from "./view.ts";
import type { FileEntry } from "./box.ts";

export type TaskKind = "chat" | "child" | "scheduled";

export type Mode = "strict" | "auto";

export type TaskSummary = {
  id: string;
  projectId: string;
  kind: TaskKind;
  parentId: string | null;
  /** The schedule a scheduled run came from, while that schedule exists. */
  scheduleId: string | null;
  title: string;
  status: string;
  updatedAt: number;
  mode: Mode;
  /** The user's own browser it works in, by its connection; null is the isolated one. It counts only while its project offers it. */
  browser: string | null;
  providerId: string | null;
  model: string;
  /** Whether the user has written in it; a scheduled run they never answered is listed only on Home and under its schedule's runs. */
  userWrote: boolean;
  /** A running child task's latest call, which its parent's line shows. */
  step?: { tool: string; subject: string };
  /** A compaction the user asked for is under way. */
  compacting?: true;
};

/** Uncategorized, the project of tasks started without choosing one; every task loads its memories. */
export const UNCATEGORIZED = "p_home";

/** `mode` and `model` are the defaults for new tasks in the project; no model means the default model. */
export type ProjectSummary = { id: string; slug: string; name: string; mode: Mode; model: ModelRef | null; createdAt: number };

export type CompactResult = { compacted: true } | { compacted: false; reason: string };

/** GET /api/auth: whether this browser is signed in, and whether anyone has signed in yet. Never carries the password. */
export type AuthState = { signedIn: boolean; firstLogin: boolean };

/** Projects and tasks named by id, for one action on all of them. */
export type Owned = { projects?: string[]; tasks?: string[] };

/** What a delete removes, for the confirmation. `apps`: the names of apps the projects and tasks have, which stay; `runningJobs`: background commands. `memories`: active memories the named tasks' calls saved. `schedules`: those that go too, a task's follow-ups and a project's own, unless already done. */
export type Impact = { tasks: number; apps: string[]; runningJobs: number; files: number; bytes: number; memories: number; schedules: number };

/** How an action on several things went: each goes on alone, so one failure leaves the rest done. */
export type BulkResult = { count: number; failed: { name: string; error: string }[] };

/** A background command running now; an app is an AppSummary. */
export type JobSummary = { id: string; taskId: string | null; command: string; startedAt: number };

export type FileListing = { path: string; entries: FileEntry[] };

export type FilePreview = { path: string; text: string; size: number; mtime: number; truncated: boolean; binary: boolean };

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

/** Each limit's recommended value. A new install starts with it from the column's DEFAULT, so a change here needs a migration too; `ownershipApi.test.ts` checks that they agree. */
export const RECOMMENDED_LIMITS = {
  maxSteps: 0,
  // Room for ten answers each way; every message is a whole run.
  taskMessages: 20,
  commandSeconds: 120,
  reviewerSeconds: 20,
  compactAt: 80,
  resultShare: 25,
  hostedWindow: 128_000,
  memoryTokens: 1500,
  trashDays: 30,
  // A month of a daily schedule's unanswered runs, like Trash.
  runDays: 30,
  backupsKept: 7,
  volumeWarnPct: 80,
  sessionDays: 30,
  // ChatGPT takes 512 MB a file and Claude 500 MB; a self-hosted disk can take more.
  uploadMb: 2048,
  // Codex allows a tool 5 minutes; a dead server otherwise holds the task.
  connectionMinutes: 5,
  // Closing a browser drops its sign-ins; AWS AgentCore keeps one 15 minutes, Playwright MCP an hour.
  browserIdleMinutes: 30,
  // An item of about 800 tokens on a laptop CPU, plus waiting behind a running task.
  noticeSeconds: 120,
  // About 26k tokens read at 70 to 100 a second on a laptop CPU is 7 to 12 minutes.
  compactMinutes: 20,
} satisfies Record<string, number>;
export type Settings = Record<keyof typeof RECOMMENDED_LIMITS, number>;

/** How Settings, Limits and docs/reference.md show each limit, in the page's order. One whose lowest value is 0 is off at 0. */
export const LIMITS: Record<keyof Settings, { group: string; label: string; unit: string; detail?: string }> = {
  maxSteps: { group: "Runs", label: "Model steps per run", unit: "steps", detail: "A run repeating itself still stops." },
  taskMessages: { group: "Runs", label: "Messages between tasks, each answering the last", unit: "messages", detail: "Then they wait for you to write in one." },
  commandSeconds: { group: "Runs", label: "Foreground command time", unit: "s", detail: "Then it keeps running as a background job." },
  reviewerSeconds: { group: "Runs", label: "Reviewer time", unit: "s", detail: "Past it, Auto asks." },
  compactAt: { group: "Context", label: "Compact the context past", unit: "%", detail: "Of the model's window." },
  resultShare: { group: "Context", label: "One tool result, at most", unit: "%", detail: "Of the window. The rest is saved to a file." },
  hostedWindow: { group: "Context", label: "Window when unknown", unit: "tokens", detail: "Used when the provider does not report a model's window." },
  compactMinutes: { group: "Context", label: "Compaction time", unit: "min", detail: "For the background model. A laptop CPU needs about 10." },
  memoryTokens: { group: "Memories", label: "Memories loaded into a new task", unit: "tokens", detail: "Estimated at four characters a token." },
  noticeSeconds: { group: "Schedules", label: "Judging one new item", unit: "s", detail: "For a schedule with Only when. Past it, the run fails." },
  runDays: { group: "Schedules", label: "Keep unanswered runs for", unit: "days", detail: "A run you never wrote in is then deleted." },
  uploadMb: { group: "Files and browser", label: "One file, at most", unit: "MB", detail: "Uploads, and files the browser moves." },
  connectionMinutes: { group: "Files and browser", label: "One connection tool call", unit: "min", detail: "Past it, the call fails." },
  browserIdleMinutes: { group: "Files and browser", label: "Keep an unused browser open", unit: "min", detail: "Then the built-in one signs out, and yours gets its tabs back." },
  trashDays: { group: "Storage", label: "Keep Trash for", unit: "days", detail: "Older items are removed for good." },
  backupsKept: { group: "Storage", label: "Nightly backups kept", unit: "backups" },
  volumeWarnPct: { group: "Storage", label: "Warn when the disk is past", unit: "% full" },
  sessionDays: { group: "Sign-in", label: "Stay signed in for", unit: "days", detail: "From the next sign-in. Notifications on that device stop with it." },
};

/** `bounds`: the lowest and highest value each limit accepts. */
export type SettingsState = { values: Settings; bounds: Record<keyof Settings, { min: number; max: number }> };

export type Resource =
  | "task"
  | "job"
  | "project"
  | "file"
  | "variable"
  | "rule"
  | "provider"
  | "connection"
  | "models"
  | "action"
  | "schedule"
  | "memory"
  | "skill"
  | "zone"
  | "backup"
  | "access"
  | "index";

/** `ollama`: a server the user runs (on this machine or the network). The others manage loading themselves. */
export type ProviderKind = "ollama" | "ollama-cloud" | "openai-compatible";

/** Read only by the adapter for this kind; `numCtx` and `keepAlive` only for `ollama`. */
export type ProviderOptions = { numCtx?: number; keepAlive?: string };

export type ProviderSummary = { id: string; kind: ProviderKind; name: string; url: string; hasKey: boolean; options: ProviderOptions };

/** `apiKey`: omitted keeps the stored key, null removes it. */
export type ProviderInput = { kind: ProviderKind; name: string; url: string; apiKey?: string | null; options?: ProviderOptions };

export type ModelRef = { providerId: string; model: string };

export type ProviderModels = { providerId: string; providerName: string; kind: ProviderKind; models: { id: string; capabilities?: string[] }[]; error?: string };

/** A model Ollama lists as a decision model, the only kind the reviewer takes; an OpenAI-compatible server has no decision endpoint. */
export const decisionModel = (kind: ProviderKind, capabilities: readonly string[] | undefined) => kind !== "openai-compatible" && !!capabilities?.includes("decision");

/** The default model for new tasks, the model for background work (compaction, titles), the Auto-mode reviewer, and the embedding model task search uses. */
export type ModelChoices = { default: ModelRef | null; background: ModelRef | null; reviewer: ModelRef | null; search: ModelRef | null };

/** GET /api/setup: what the first-run path still needs. `ollama`: a local Ollama that answered; `ollamaUrl`: the address a new Ollama provider starts with, null when core knows none. */
export type SetupState = { providers: number; defaultModel: ModelRef | null; done: boolean; ollama: string | null; ollamaUrl: string | null };

/** An environment variable of commands: its name and where it is available, never its value. */
export type VariableSummary = { id: string; name: string; updatedAt: number; projectIds: string[] };

export type RuleVerdict = "allow" | "ask" | "deny";

/** `tool` may use * as a wildcard; `pattern` (bash only) matches the command, also with *. */
export type Rule = { id: string; tool: string; pattern: string | null; verdict: RuleVerdict; createdAt: number };

/** What a connection reaches, told by its address: an MCP server, a mail account over IMAP, or a calendar link. */
export type ConnectionKind = "mcp" | "mail" | "calendar" | "browser";
/** `all`: holds every message (Gmail's All Mail), so choosing it is choosing everything. */
export type MailboxInfo = { path: string; all: boolean };
/** The allowlist entry that stands for every folder. */
export const EVERY_MAILBOX = "*";

/** `needs_auth`: an MCP server refused; `error` says what it wants when that is more than a sign-in. */
export type ConnectionStatus = "new" | "ready" | "needs_auth" | "error";

/** What Auto does with a connection's tool the user has not set: run it, ask, or let the reviewer decide. */
export type InAuto = "run" | "review" | "ask";

export type ConnectionToolSummary = {
  name: string;
  toolName: string;
  description: string;
  readOnly: boolean;
  policy: RuleVerdict | null;
  inAuto: InAuto;
};

export type ConnectionSummary = {
  id: string;
  /** Its part of its tools' names, mcp__<slug>__<tool>, which stays when `name` changes. */
  slug: string;
  name: string;
  kind: ConnectionKind;
  /** A calendar link shows only its host; the full address is a credential. */
  url: string;
  /** Mail only: the folders it may read and change. */
  mailboxes: string[] | null;
  /** Mail only: patterns for recipients whose mail it may read and change in any folder. */
  addresses: string[] | null;
  /** OAuth only: the client ID the user entered, when the server does not register apps itself. */
  clientId: string | null;
  /** OAuth only: a sign-in is saved. */
  signedIn: boolean;
  device: DeviceSignIn | null;
  /** MCP only: the names of the headers sent with every request. */
  headers: string[];
  status: ConnectionStatus;
  error: string | null;
  tools: ConnectionToolSummary[];
  projectIds: string[];
  /** The user's own browser only. */
  link: LinkState | null;
};

/** `sites`: what the user allows there, as it last said; null until it has. `outdated`: the extension is older than this Cortex. */
export type LinkState = { online: boolean; sites: { always: string[]; now: string[] } | null; outdated: boolean };

export const MAX_CONNECTION_NAME = 40;

/** Mail: `url` is `imaps://user@host:993`, `token` the app password. Calendar: `url` is the link, as `webcal://` or `webcals://`. */
export type ConnectionInput = { name: string; url: string; headers?: Record<string, string>; token?: string | null; mailboxes?: string[]; addresses?: string[] };

/**
 * A change to how an MCP connection signs in. `headers` replaces them all; an empty value keeps the saved one.
 * `clientId` is for a server that does not register apps itself; an empty one goes back to registering. A secret left out keeps the saved one.
 */
export type ConnectionEdit = { headers?: Record<string, string>; clientId?: string; clientSecret?: string };

/** A device sign-in: the user types `userCode` at `verificationUri`. `waiting` is false once Cortex stopped asking (a restart, or the code expired). */
export type DeviceSignIn = { userCode: string; verificationUri: string; verificationUriComplete: string | null; waiting: boolean };

/** A task with calls waiting for the user's decision: `count` of them, the oldest from `since`. */
export type WaitingTask = { taskId: string; title: string; count: number; since: number };

export type FailedRun = { runId: string; taskId: string; taskTitle: string; error: string; at: number };

/** An enabled schedule whose last run failed, kept in Needs you until one succeeds or it is paused. */
export type FailedSchedule = { id: string; title: string; error: string; at: number };

/** What tasks suggested that the user has not kept or started. */
export type Suggested = { memories: number; skills: number; schedules: number };

/** What waits on the user, on Home and in the nav's count. */
export type NeedsYou = { tasks: WaitingTask[]; failed: FailedRun[]; schedules: FailedSchedule[]; suggested: Suggested };

/** A scheduled run as Home lists it: what it last said, and the schedule it came from while that exists. */
export type Update = { taskId: string; title: string; scheduleId: string | null; at: number; text: string };

/** A page of updates, newest first; `earlier` is the cursor for the next page, or null at the end. */
export type Updates = { updates: Update[]; earlier: string | null };

/** `cron` uses the saved time zone; `every` repeats after its minutes; `once` runs at a time. */
export type Timing = { kind: "cron"; expr: string } | { kind: "every"; minutes: number } | { kind: "once"; at: number };

/** A stored read call: `web_fetch`, `web_search` or a connection tool that only reads. */
export type ScheduleSource = { tool: string; args: Record<string, unknown> };

export type ScheduleSummary = {
  id: string;
  projectId: string;
  createdBy: "user" | "agent";
  originTaskId: string | null;
  originTaskTitle: string | null;
  title: string;
  instruction: string;
  filter: string;
  timing: Timing;
  /** "Every day at 08:00", "In 2 hours". */
  timingText: string;
  nextAt: number | null;
  source: ScheduleSource | null;
  targetTaskId: string | null;
  targetTaskTitle: string | null;
  notify: boolean;
  enabled: boolean;
  /** The approval mode its runs work in. */
  mode: Mode;
  /** The browser its runs use, as for a task. */
  browser: string | null;
  lastAt: number | null;
  lastStatus: "surfaced" | "quiet" | "ran" | "failed" | null;
  lastResult: string | null;
  /** The task the latest fire started; null for a follow-up, which runs in its own, and once deleted. */
  lastTaskId: string | null;
};

/** Where a schedule stands: one a task suggested that has not started, due again, a one-off that has run (and so stopped), or paused. */
export type ScheduleState = "suggested" | "active" | "done" | "paused";
// A task's schedule starts paused until the user starts it, so one that never ran nor started is still a suggestion.
export const scheduleState = (w: Pick<ScheduleSummary, "enabled" | "nextAt" | "lastAt" | "timing" | "createdBy">): ScheduleState =>
  w.timing.kind === "once" && w.lastAt !== null && !w.nextAt ? "done" : w.enabled ? "active" : w.createdBy === "agent" && w.lastAt === null ? "suggested" : "paused";

export type ScheduleBulkAction = "pause" | "resume" | "delete";

export type ScheduleInput = {
  title: string;
  instruction: string;
  filter?: string;
  timing: Timing;
  source?: ScheduleSource | null;
  /** The task a follow-up runs in, which also sets its project; without one, each run gets its own task. */
  targetTaskId?: string | null;
  projectId?: string;
  notify?: boolean;
  /** The user's choices in the form; a task's schedule takes the task's. */
  mode?: Mode;
  browser?: string | null;
};

/** The next run times of a schedule, for the form. */
export type TimingPreview = { text: string; next: number[] } | { error: string };

export type MemoryKind = "instruction" | "fact";

/** A memory's length in characters, at most: short enough that many fit in a small window's budget. */
export const MEMORY_CHARS = 300;

export type MemorySummary = {
  id: string;
  projectId: string;
  kind: MemoryKind;
  text: string;
  origin: "user" | "agent";
  sourceTaskId: string | null;
  sourceTaskTitle: string | null;
  sourceSeq: number | null;
  /** Null for a suggestion the user has not kept. */
  keptAt: number | null;
  createdAt: number;
  /** Estimated, at four characters a token. */
  tokens: number;
};

/** An action on picked memories: keep suggestions, or delete. */
export type MemoryBulkAction = "keep" | "delete";

/** A project's kept memories, every project's suggestions that no task loads yet, and the share of the budget every task's prefix loads; token counts are estimates. */
export type MemoryState = { projectId: string; memories: MemorySummary[]; suggested: MemorySummary[]; loaded: { tokens: number; budget: number; memories: number; more: number } };

/** `subscribed`: this browser gets pushes. `publicKey` is the server's VAPID key to subscribe with. */
export type PushState = { publicKey: string; subscribed: boolean };

/** GET /api/settings/timezone. `zone` is the one in use: `saved` in Settings, else the server's (TZ or its machine), else UTC (`default`). */
export type TimeZoneState = { zone: string; source: "saved" | "server" | "default" };

export type PushSubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } };

/** A page of items before the window a snapshot held. */
export type ItemsPage = { items: TaskItem[]; earlier: number };

export type ChatRole = "user" | "assistant";

/** Control characters around a match in a snippet; a message's own `[` and `]` stay text. */
export const MARK = { open: "\u0002", close: "\u0003" } as const;

/** How a hit was found: stemmed words, trigrams (substring or near spelling), or embeddings. */
export type SearchVia = "keyword" | "fuzzy" | "meaning";

/** Found by embeddings alone: the nearest tasks, which may share no word with the query. */
export const byMeaningOnly = (h: { via: readonly SearchVia[] }) => h.via.length === 1 && h.via[0] === "meaning";

/**
 * A task that matches, with its best message or reply (`seq` and `role` null when only the title matched).
 * `snippet` marks matches with `MARK`; `at` is when that message was written, or the task's last change.
 */
export type TaskHit = {
  taskId: string;
  taskTitle: string;
  /** A child task's parent, whose title reads before its own. */
  parentTitle?: string;
  projectId: string;
  projectName: string;
  seq: number | null;
  role: ChatRole | null;
  at: number;
  snippet: string;
  via: SearchVia[];
};

/** Characters of one message to a task, from the user or another task. */
export const MAX_MESSAGE = 100_000;
/** Characters of a task's or a schedule's title: one line in a list. */
export const MAX_TITLE = 80;
/** Characters of a project's name. */
export const MAX_PROJECT_NAME = 60;
/** Characters of a passkey's name. */
export const MAX_PASSKEY_NAME = 100;
/** A schedule's instruction is a message it sends when it runs. */
export const MAX_INSTRUCTION = MAX_MESSAGE;
/** Characters of a schedule's filter, as a person would write one. */
export const MAX_FILTER = 1000;
/** Minutes between a repeating schedule's runs at most: a year. */
export const MAX_EVERY = 525_600;
/** One-time codes two-factor sign-in hands out. */
export const RECOVERY_CODES = 8;
/** Where a provider sends the browser back after signing in to a connection. */
export const oauthCallback = (origin: string, connection: string) => `${origin.replace(/\/+$/, "")}/api/connections/${connection}/oauth/callback`;

/** A task id from an id or a /t/<id> link, with or without the site, a #seq or Markdown around it. */
export const taskRef = (ref: string) => ref.match(/\/t\/([\w-]+)/)?.[1] ?? ref.trim();
/** The #seq of a /t/<id>#<seq> link; null without one. */
export const taskSeq = (ref: string) => {
  const m = ref.match(/\/t\/[\w-]+#(\d+)/);
  return m ? Number(m[1]) : null;
};

const FROM_TASK = /^From "([^\n]*)" \(\/t\/([\w-]+)\):\n/;
/** A message from another task as the receiver's notice holds it: the sender's title and link, then the text. */
export const taskMessage = (title: string, taskId: string, text: string) => `From "${title || "Untitled"}" (/t/${taskId}):\n${text}`;
/** The sender and text of a `taskMessage`; null when the text is not one. */
export function parseTaskMessage(notice: string): { title: string; taskId: string; text: string } | null {
  const m = notice.match(FROM_TASK);
  return m ? { title: m[1]!, taskId: m[2]!, text: notice.slice(m[0].length) } : null;
}

/** GET /api/search. `semantic`: "indexing" while embeddings are more than one batch behind, "off" without a search model. */
export type SearchResult = { hits: TaskHit[]; semantic: "on" | "off" | "indexing" };

/** GET /api/search/index: documents with a vector from the search model, of all; `error` is the last batch's failure. */
export type SearchIndex = { done: number; total: number; error: string | null };

/** Frames on GET /api/stream?task=<id>. A reconnect or an epoch change starts again from a snapshot. */
export type StreamFrame =
  | { type: "snapshot"; view: TaskView }
  /** The task was deleted, or never was; sent in place of a snapshot or once it happens. */
  | { type: "gone" }
  | { type: "event"; epoch: number; event: TaskEvent }
  | { type: "delta"; delta: Delta | null }
  | { type: "changed"; resource: Resource; id: string };

/** A DNS service that resolves `<ip-dashed>.<domain>`, and any name under it, to that address. */
export const IP_DNS = "sslip.io";

/** An app: a kept job with a name and a port, which restarts when it exits. Its port opens like any other a task has open. */
export type AppState = "running" | "restarting" | "stopped";

export type AppSummary = {
  id: string;
  name: string;
  port: number;
  projectId: string;
  /** Null once its task is deleted. */
  taskId: string | null;
  taskTitle: string;
  /** Its own folder, from the workspace root. */
  folder: string;
  command: string;
  state: AppState;
  /** When the current process started. */
  startedAt: number;
  restarts: number;
  /** Where its port opens from the address this browser uses; null when it is a domain name and no pattern is set. */
  url: string | null;
  /** Whether something the user can reach listens on the port; null when the box cannot tell. */
  listening: boolean | null;
};

/** How the browser reaches Cortex: `loopback` (this device), `ip` (LAN, tailnet or VPS by address) or `name` (a domain). */
export type CortexAddress = { url: string; proto: "http" | "https"; host: string; port: string; kind: "loopback" | "ip" | "name" };

export type TailscaleMode = "off" | "serve" | "funnel";

/**
 * The sidecar as core sees it. `missing`: the profile is not running. `needs-key`: it waits for an auth key or a sign-in.
 * `key-refused`: the auth key was refused, the reason in `error`.
 */
export type TailscaleState = {
  mode: TailscaleMode;
  status: "missing" | "needs-key" | "key-refused" | "starting" | "running" | "error";
  url: string | null;
  authUrl: string | null;
  error: string | null;
};

export type AccessState = {
  cortex: CortexAddress;
  /** Plain HTTP away from this device: no push and no secure context. */
  reduced: boolean;
  /** Where a port opens from this address, with `<port>` for its number; null when no name fits. */
  portUrl: string | null;
  tailscale: TailscaleState;
  totp: boolean;
};

export type TotpState = { enabled: boolean; recoveryLeft: number };

export type TotpSetup = { secret: string; uri: string };

/** A passkey in Settings, Account; `rpId` is the address it works on. */
export type PasskeySummary = { id: string; name: string; rpId: string; createdAt: number; lastUsedAt: number | null };

/** A WebAuthn ceremony: the browser's options, and the id to send back with its answer. */
export type PasskeyChallenge = { id: string; options: unknown };

export type BackupKind = "nightly" | "manual" | "pre-restore";

export type BackupSummary = { name: string; kind: BackupKind; bytes: number; createdAt: number };

export type ProjectUsage = { projectId: string; name: string; bytes: number; files: number };

export type StorageState = {
  projects: ProjectUsage[];
  trash: { bytes: number; items: number; days: number };
  /** Everything in the workspace: projects, apps and Trash. */
  workspace: { bytes: number; files: number };
  /** The disk the workspace is on, which other things may share. */
  volume: { total: number; used: number; free: number } | null;
  volumeError?: string;
  warnPct: number;
  backups: BackupSummary[];
  lastBackupAt: number | null;
  backupError: string | null;
  /** Whether the secrets key is in the data folder (and so in backups) rather than in CORTEX_SECRETS_KEY. */
  secretsKeyInData: boolean;
  backingUp: boolean;
};

export type Check = { name: string; ok: boolean; detail: string };

export type AboutState = {
  version: string;
  checks: Check[];
  databases: { name: string; bytes: number }[];
  lastBackupAt: number | null;
};

/** A skill's folder name: also its `name` in SKILL.md. */
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const SKILL_NAME_RULE = "Lowercase letters, digits and -, at most 48";

/** A skill in Settings: its SKILL.md fields and its folder's size. */
export type SkillSummary = { name: string; description: string; files: number; bytes: number; updatedAt: number };

/** A file in a skill's folder; a `node_modules` folder is one entry with its file count. */
export type SkillFile = { path: string; bytes: number; files?: number };

export type SkillDetail = SkillSummary & { text: string; others: SkillFile[]; more: number };

/** A skill that comes with Cortex. `replaced`: tasks list the user's own skill of that name instead. */
export type BuiltinSkill = { name: string; description: string; text: string; enabled: boolean; replaced: boolean };

/** A skill a task suggested: its whole SKILL.md, and whether keeping it replaces a skill of that name. `files`: other files beside SKILL.md, by path inside the skill's folder. */
export type SkillSuggestion = { name: string; description: string; text: string; files: Record<string, string>; replaces: boolean; updatedAt: number };

/** `use`: "exa", "none" or the id of one of `providers`, the Ollama Cloud ones that have a key. `hasKey`: an Exa key is saved. */
export type WebSearchSettings = { use: string; hasKey: boolean; providers: { id: string; name: string }[] };
