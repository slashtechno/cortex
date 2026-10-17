// A stand-in for `app` that implements claude-plans/api-contract.md with fixtures, for developing and checking the web
// UI without the backend: `bun run dev:mock`, then point Vite's API_URL at it. State lives in memory and resets on restart.
import type { ApprovalMode, ChatItem, ChatView, FileEntry, MemoryEntry, Project, Session, SessionStatus, SkillInfo, VaultKeyInfo } from "../../shared/src/types.ts";
import { makePatch } from "../../shared/src/chatView.ts";

const PORT = Number(process.env.MOCK_PORT ?? 8112);
const PASSWORD = "testpass123";
const now = Date.now();
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

// ---- fixtures ----------------------------------------------------------------------------------------------------

const projects: Project[] = [
  { id: "p-essay", name: "Frankenstein essay", slug: "frankenstein-essay", archived: false, chatCount: 0, createdAt: ago(5000) },
  { id: "p-site", name: "Recipe site", slug: "recipe-site", archived: false, chatCount: 0, createdAt: ago(3000) },
  { id: "p-old", name: "Old taxes", slug: "old-taxes", archived: true, chatCount: 0, createdAt: ago(90000) },
];

function session(id: string, title: string | null, status: SessionStatus, over: Partial<Session> = {}): Session {
  return {
    id,
    user: "default",
    title,
    status,
    provider: "ollama-cloud",
    model: "deepseek-v4.1-flash",
    reasoningEffort: "low",
    trigger: "chat",
    jobId: null,
    realBrowserEnabled: false,
    mode: "strict",
    projectId: null,
    archived: false,
    heartbeatEnabled: false,
    heartbeatIntervalMinutes: 30,
    heartbeatLastFiredAt: null,
    createdAt: ago(600),
    updatedAt: ago(10),
    ...over,
  };
}

const sessions: Session[] = [
  session("s-running", "Clone the vocab repo", "RUNNING", { mode: "auto", updatedAt: ago(0) }),
  session("s-waiting", "Tidy the inbox", "WAITING_FOR_CONFIRMATION", { updatedAt: ago(2) }),
  session("s-error", "Summarize the quarterly report", "ERROR", { updatedAt: ago(30), model: "ministral-3:8b", provider: "ollama-local" }),
  session("s-done", "Draw the deploy flow", "FINISHED", { projectId: "p-site", updatedAt: ago(90) }),
  session("s-essay", "Rubenstein quotes", "FINISHED", { projectId: "p-essay", updatedAt: ago(200) }),
  session("s-idle", null, "IDLE", { updatedAt: ago(1) }),
  session("s-job", "morning-news", "FINISHED", { trigger: "scheduled", jobId: "j-news", mode: "auto", updatedAt: ago(400) }),
  session("s-archived", "Weather from IP location", "FINISHED", { archived: true, updatedAt: ago(9000) }),
];

const text = (id: string, t: string): ChatItem => ({ kind: "assistant", id, text: t, streaming: false });
const user = (id: string, t: string, extra: object = {}): ChatItem => ({ kind: "user", id, text: t, ...extra });

const finishedItems: ChatItem[] = [
  user("u1", "Draw the deploy flow for the recipe site as a diagram."),
  { kind: "reasoning", id: "r1", text: "The user wants a flow diagram. I'll write a mermaid flowchart and show it inline.", streaming: false },
  {
    kind: "tool",
    id: "t1",
    name: "bash",
    args: { command: "ls recipe-site && git -C recipe-site log --oneline | head -3" },
    status: "done",
    output: "app\npublic\n3f2c1a0 Add search\n9d0b7e1 Style the cards\n",
    durationMs: 412,
  },
  { kind: "artifact", id: "a1", artifact: "mermaid", key: "flow", supersededBy: "a4", title: "Deploy flow", content: "flowchart LR\n  push --> build --> test --> deploy" },
  { kind: "tool", id: "t2", name: "render_artifact", args: { kind: "markdown" }, status: "done", output: "Rendered markdown.", durationMs: 8 },
  { kind: "artifact", id: "a2", key: "a2", artifact: "markdown", title: "Release notes for a recipe site with a very long descriptive title", content: "## 1.2\n\n- Search\n- Card styles" },
  { kind: "tool", id: "t3", name: "render_artifact", args: { kind: "html" }, status: "done", output: "Rendered html.", durationMs: 8 },
  { kind: "artifact", id: "a3", key: "a3", artifact: "html", content: "<h1 style='font-family:sans-serif'>Preview</h1>" },
  text(
    "m1",
    "Here is the flow. Pushing to `main` builds the site, runs the tests, then deploys.\n\n- **build** runs `bun run build`\n- **test** runs the unit tests\n- **deploy** uploads `dist/`"
  ),
  user("u2", "Add a rollback diagram."),
  { kind: "artifact", id: "a4", artifact: "mermaid", key: "flow", title: "Rollback", content: "flowchart LR\n  fail --> revert --> redeploy" },
  text("m2", "Added."),
  user("u3", "Check the deploy.", { source: "heartbeat" }),
  { kind: "artifact", id: "a5", key: "a5", artifact: "image", title: "Status", content: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='240' height='120'><rect width='240' height='120' fill='%23dfd'/><text x='20' y='65' font-size='24'>All green</text></svg>" },
  text("m3", "Everything is healthy."),
];

const waitingItems: ChatItem[] = [
  user("u1", "Archive every newsletter older than a month."),
  {
    kind: "tool",
    id: "t1",
    name: "connection_search",
    args: { query: "gmail search" },
    status: "done",
    output: "gmail.search_messages (read-only)\nSearch messages.",
    durationMs: 220,
  },
  {
    kind: "tool",
    id: "t2",
    name: "gmail",
    args: { tool: "archive_messages", args: { ids: ["m1", "m2", "m3"] } },
    status: "blocked",
    output: "This call needs the user's approval and was not run.",
    durationMs: 12,
  },
  {
    kind: "approval",
    id: "ap1",
    approvalId: "ap-1",
    tool: "gmail",
    args: { tool: "archive_messages", args: { ids: ["m1", "m2", "m3"] } },
    reason: "Strict mode asks before every change made through a connection.",
    state: "pending",
  },
  text("m1", "I found 3 newsletters older than a month. I need your approval to archive them."),
];

const errorItems: ChatItem[] = [
  user("u1", "Summarize the quarterly report in uploads.", {
    attachments: [{ filename: "q3-report.pdf", relPath: "uploads/q3-report.pdf", kind: "pdf", size: 482113 }],
  }),
  {
    kind: "tool",
    id: "t1",
    name: "bash",
    args: { command: "pdftotext uploads/q3-report.pdf - | head -200", secrets: [] },
    status: "done",
    output: "Quarterly report\nRevenue grew 12% ...",
    durationMs: 1840,
  },
  { kind: "error", id: "e1", message: "The model request failed: 503 service unavailable", retryable: true },
];

function runningItems(tick: number): ChatItem[] {
  const full =
    "Cloning the repository now. The clone finished in the chat folder, so I'll read its README to see how the vocabulary files are organised and then list the lessons.";
  const shown = full.slice(0, Math.min(full.length, tick * 12));
  const items: ChatItem[] = [
    user("u1", "Clone github.com/me/vocab and tell me how it is organised."),
    { kind: "reasoning", id: "r1", text: "I need to clone the repo with the GitHub token, then read the README.", streaming: false },
    {
      kind: "tool",
      id: "t1",
      name: "bash",
      args: { command: "gh repo clone me/vocab", secrets: ["GITHUB_TOKEN"] },
      status: tick > 2 ? "done" : "running",
      output: tick > 2 ? "Cloning into 'vocab'...\nremote: Enumerating objects: 214, done.\n" : "Cloning into 'vocab'...",
      secrets: ["GITHUB_TOKEN"],
      durationMs: tick > 2 ? 3100 : undefined,
    },
  ];
  if (tick > 2) items.push({ kind: "assistant", id: "m1", text: shown, streaming: shown.length < full.length });
  return items;
}

const views = new Map<string, ChatView>();
function viewOf(id: string, tick = 0): ChatView {
  const s = sessions.find((x) => x.id === id);
  if (!s) throw new Error("unknown session");
  const items =
    id === "s-running"
      ? runningItems(tick)
      : id === "s-waiting"
        ? waitingItems
        : id === "s-error"
          ? errorItems
          : id === "s-idle"
            ? []
            : (views.get(id)?.items ?? finishedItems);
  const running = id === "s-running" && (tick <= 2 || (items.at(-1) as { streaming?: boolean } | undefined)?.streaming);
  return {
    sessionId: id,
    status: id === "s-running" ? (running ? "RUNNING" : "FINISHED") : s.status,
    items,
    queued: [],
    usage: { inputTokens: 18432, outputTokens: 2210, costUsd: 0 },
    contextTokens: id === "s-idle" ? undefined : 14200,
    contextWindow: 65536,
    ...(s.status === "ERROR" ? { error: "The model request failed: 503 service unavailable" } : {}),
  };
}

// ---- files, vault, connections, jobs ----------------------------------------------------------------------------

const files = new Map<string, string>([
  ["chat/s-error/uploads/q3-report.pdf", "%PDF-1.4 (mock)"],
  ["chat/s-done/notes.md", "# Findings\n\nThe fit is $$E = mc^2$$.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- one\n- two\n\n```ts\nconst x = 1;\n```"],
  ["chat/s-done/dot.png", ""],
  ["chat/s-done/config.json", JSON.stringify({ name: "demo", retries: 3, tags: ["a", "b"] }, null, 2)],
  ["chat/s-done/logo.svg", '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="80"><circle cx="20" cy="20" r="16" fill="#6366f1"/></svg>'],
  ["chat/s-done/deploy.mmd", "flowchart LR\n  push --> build --> test --> deploy"],
  ["project/p-site/shared/README.md", "# Recipe site\n\nShared notes for every chat in this project."],
  ["project/p-site/shared/data/recipes.json", '[{"name":"Dal"}]'],
  [
    "skills/deliver_email_to_self/SKILL.md",
    "---\nname: deliver_email_to_self\ndescription: Deliver a formatted message to the user's own inbox over IMAP\n---\n\n# Deliver email to self\n",
  ],
  ["skills/deliver_email_to_self/run.ts", "// reads JSON on stdin\n"],
  ["skills/ics_calendar/SKILL.md", "---\nname: ics_calendar\ndescription: Upcoming events from an ICS feed\n---\n\n# ICS calendar\n"],
]);

const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

function ownerOf(scope: string, id: string): string {
  if (scope === "skills") return scope;
  if (scope === "project") return `project/${sessions.find((s) => s.id === id)?.projectId ?? id}`;
  return `chat/${id}`;
}

function listFiles(prefix: string, path: string): FileEntry[] {
  const base = path ? `${prefix}/${path}/` : `${prefix}/`;
  const seen = new Map<string, FileEntry>();
  for (const [key, content] of files) {
    if (!key.startsWith(base)) continue;
    const rest = key.slice(base.length);
    const [first, ...more] = rest.split("/");
    if (!first) continue;
    const entryPath = path ? `${path}/${first}` : first;
    seen.set(first, { name: first, path: entryPath, kind: more.length ? "directory" : "file", size: more.length ? 0 : content.length, updatedAt: ago(30) });
  }
  return [...seen.values()].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1));
}

const vault: { name: string; shell: boolean; lastUsedAt: string | null }[] = [
  { name: "LLM_API_KEY", shell: false, lastUsedAt: null },
  { name: "GITHUB_TOKEN", shell: true, lastUsedAt: ago(4) },
  { name: "EXA_API_KEY", shell: false, lastUsedAt: null },
  { name: "IMAP_PASS", shell: true, lastUsedAt: ago(1500) },
];

type Policy = "auto" | "ask" | "deny";
interface MockServer {
  id: string;
  url: string;
  description?: string;
  secrets: string[];
  secretHeaders: Record<string, string>;
  authMode: "headers" | "oauth" | "github-device";
  enabled: boolean;
  defaultPolicy?: Policy;
  builtin: boolean;
  tools: Record<string, { policy?: Policy }>;
}
const servers: MockServer[] = [
  {
    id: "github",
    url: "https://api.githubcopilot.com/mcp/readonly",
    description: "GitHub — issues, PRs, code search (read-only).",
    secrets: [],
    secretHeaders: {},
    authMode: "github-device",
    enabled: true,
    defaultPolicy: "auto",
    builtin: true,
    tools: {},
  },
  {
    id: "exa",
    url: "https://mcp.exa.ai/mcp",
    description: "Exa — web search and content retrieval.",
    secrets: ["EXA_API_KEY"],
    secretHeaders: { EXA_API_KEY: "x-api-key" },
    authMode: "headers",
    enabled: true,
    defaultPolicy: "auto",
    builtin: true,
    tools: {},
  },
  {
    id: "notion",
    url: "https://mcp.notion.com/mcp",
    description: "Notion workspace",
    secrets: [],
    secretHeaders: {},
    authMode: "oauth",
    enabled: true,
    builtin: false,
    tools: { "notion-delete-pages": { policy: "deny" } },
  },
];
const TOOL_CATALOG: Record<string, { name: string; description: string; readOnly: boolean }[]> = {
  github: [
    { name: "github_search_code", description: "Search code across repositories.", readOnly: true },
    { name: "github_get_issue", description: "Read one issue with its comments.", readOnly: true },
    { name: "github_list_pull_requests", description: "List pull requests of a repository.", readOnly: true },
  ],
  exa: [
    { name: "web_search_exa", description: "Search the web and return page contents.", readOnly: true },
    { name: "crawling_exa", description: "Fetch and extract the text of a URL.", readOnly: true },
  ],
  notion: [
    { name: "notion-search", description: "Search pages and databases.", readOnly: true },
    { name: "notion-fetch", description: "Read a page by id or URL.", readOnly: true },
    { name: "notion-create-pages", description: "Create one or more pages in a parent page or database.", readOnly: false },
    { name: "notion-update-page", description: "Change a page's properties or content.", readOnly: false },
    { name: "notion-delete-pages", description: "Move pages to the trash.", readOnly: false },
  ],
};
const resolvePolicy = (s: MockServer, t: { name: string; readOnly: boolean }): Policy =>
  s.tools[t.name]?.policy ?? s.defaultPolicy ?? (t.readOnly ? "auto" : "ask");

interface MockJob {
  id: string;
  name: string;
  cron: string;
  goal: string;
  status: "proposed" | "approved" | "deactivated";
  runOnce: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  retryPending: boolean;
  provider: string | null;
  model: string | null;
  reasoningEffort: string | null;
  consecutiveFailures: number;
  mode: ApprovalMode;
  projectId: string | null;
}
const jobs: MockJob[] = [
  {
    id: "j-news",
    name: "morning-news",
    cron: "0 8 * * *",
    goal: "Search the web for today's top technology news and email me a five-item digest.",
    status: "approved",
    runOnce: false,
    lastRunAt: ago(400),
    nextRunAt: new Date(now + 3600_000 * 15).toISOString(),
    retryPending: false,
    provider: null,
    model: null,
    reasoningEffort: null,
    consecutiveFailures: 0,
    mode: "auto",
    projectId: null,
  },
  {
    id: "j-inbox",
    name: "inbox-triage",
    cron: "*/30 * * * *",
    goal: "Label and archive newsletters in my inbox. Leave anything from a person.",
    status: "proposed",
    runOnce: false,
    lastRunAt: null,
    nextRunAt: null,
    retryPending: false,
    provider: null,
    model: null,
    reasoningEffort: null,
    consecutiveFailures: 0,
    mode: "strict",
    projectId: null,
  },
  {
    id: "j-backup",
    name: "weekly-backup-check",
    cron: "0 9 * * 1",
    goal: "Check that last night's backup finished and tell me if it did not.",
    status: "deactivated",
    runOnce: false,
    lastRunAt: ago(20000),
    nextRunAt: null,
    retryPending: false,
    provider: "ollama-local",
    model: "qwen3.5:4b",
    reasoningEffort: null,
    consecutiveFailures: 3,
    mode: "strict",
    projectId: "p-site",
  },
];

let config: Record<string, unknown> = {
  model: { provider: "ollama-cloud", name: "deepseek-v4.1-flash", reasoning_effort: "low", max_tokens: 65536, timeout_s: 120 },
  agent: { auto_compact: true },
  notifications: { url: "", format: "text" },
  identity: { name: "Alex", timezone: "Europe/Berlin" },
  providers: { "ollama-cloud": { base_url: "https://ollama.com/api", kind: "ollama-cloud" } },
};
const providers = [
  { id: "ollama-cloud", label: "Ollama Cloud", base_url: "https://ollama.com/api", api_key_secret: "LLM_API_KEY", kind: "ollama-cloud" },
];
let review = { defaultMode: "strict" as ApprovalMode, provider: null as string | null, url: "http://host.docker.internal:11434", model: "tev1" };

// ---- plumbing ----------------------------------------------------------------------------------------------------

const cors = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin ?? "*",
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
});

type Ctx = { params: string[]; url: URL; body: () => Promise<any>; req: Request };
type Handler = (c: Ctx) => Response | object | null | Promise<Response | object | null>;
const routes: { method: string; re: RegExp; handler: Handler }[] = [];
const route = (method: string, path: string, handler: Handler) =>
  routes.push({ method, re: new RegExp(`^/api${path.replace(/:[a-zA-Z]+/g, "([^/]+)")}$`), handler });
const err = (status: number, error: string) => Response.json({ error }, { status });
const projectCount = () => projects.map((p) => ({ ...p, chatCount: sessions.filter((s) => s.projectId === p.id && !s.archived).length }));

route("GET", "/auth/status", () => ({ passwordSet: true, totpEnabled: false }));
route("POST", "/auth/login", async (c) =>
  (await c.body()).password === PASSWORD
    ? new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json", "Set-Cookie": "cortex_session=mock; Path=/; HttpOnly" } })
    : err(401, "wrong password")
);
route("POST", "/auth/logout", () => ({ ok: true }));
route("GET", "/auth/session", () => ({ ok: true }));
route("GET", "/auth/totp/status", () => ({ enabled: false }));

route("GET", "/sessions", () => sessions);
route("POST", "/sessions", async (c) => {
  const b = await c.body();
  const s = session(`s-${crypto.randomUUID().slice(0, 6)}`, null, "IDLE", {
    mode: b.mode ?? review.defaultMode,
    projectId: b.projectId ?? null,
    updatedAt: new Date().toISOString(),
  });
  sessions.unshift(s);
  return s;
});
route("PATCH", "/sessions/:id/title", async (c) =>
  Object.assign(
    sessions.find((s) => s.id === c.params[0])!,
    { title: (await c.body()).title }
  )
);
route("PATCH", "/sessions/:id/archived", async (c) =>
  Object.assign(
    sessions.find((s) => s.id === c.params[0])!,
    { archived: (await c.body()).archived }
  )
);
route("DELETE", "/sessions/:id", (c) => {
  const i = sessions.findIndex((x) => x.id === c.params[0]);
  if (i < 0) return err(404, "Unknown chat");
  if (sessions[i]!.status === "RUNNING") return err(409, "The chat is running. Stop it before deleting it.");
  sessions.splice(i, 1);
  return { ok: true };
});
route("PUT", "/sessions/:id/project", async (c) => {
  const s = sessions.find((x) => x.id === c.params[0])!;
  if (s.status === "RUNNING") return err(409, "The chat is running. Stop it or wait for it to finish before moving it.");
  const projectId = (await c.body()).projectId;
  if (projectId && !projects.some((p) => p.id === projectId)) return err(404, "Unknown project");
  return Object.assign(s, { projectId });
});
route("PATCH", "/sessions/:id/settings", async (c) => {
  const s = sessions.find((x) => x.id === c.params[0])!;
  const b = await c.body();
  if ((b.model || b.provider) && (s.status === "RUNNING" || s.status === "WAITING_FOR_CONFIRMATION"))
    return err(409, `Cannot change settings while session is ${s.status}`);
  return Object.assign(s, b);
});
route("PATCH", "/sessions/:id/real-browser", async (c) =>
  Object.assign(
    sessions.find((s) => s.id === c.params[0])!,
    { realBrowserEnabled: (await c.body()).enabled }
  )
);
route("PATCH", "/sessions/:id/heartbeat", async (c) =>
  Object.assign(
    sessions.find((s) => s.id === c.params[0])!,
    { heartbeatEnabled: (await c.body()).enabled }
  )
);
route("GET", "/sessions/:id/view", (c) => viewOf(c.params[0]!));
route("POST", "/sessions/:id/messages", async (c) => {
  const id = c.params[0]!;
  const b = await c.body();
  const s = sessions.find((x) => x.id === id)!;
  const wasRunning = s.status === "RUNNING";
  const current = viewOf(id);
  const items = [
    ...current.items,
    user(
      `u-${Date.now()}`,
      b.text,
      b.attachments?.length ? { attachments: b.attachments.map((p: string) => ({ filename: p.split("/").pop(), relPath: p, kind: "other", size: 0 })) } : {}
    ),
    text(`m-${Date.now()}`, "Done. (mock reply)"),
  ];
  views.set(id, { ...current, status: "FINISHED", items });
  if (!wasRunning) s.status = "FINISHED";
  if (!s.title) s.title = String(b.text).split("\n")[0]!.slice(0, 60);
  return Response.json(wasRunning ? { queued: true } : { started: true }, { status: 202 });
});
route("POST", "/sessions/:id/rewind", async (c) => {
  const id = c.params[0]!;
  const b = await c.body();
  const current = viewOf(id);
  const at = current.items.findIndex((i: { id: string }) => i.id === b.itemId);
  if (at < 0) return Response.json({ error: "That message is no longer in the chat." }, { status: 404 });
  const original = current.items[at];
  const items = [...current.items.slice(0, at), user(`u-${Date.now()}`, b.text ?? original.text, original.attachments ? { attachments: original.attachments } : {}), text(`m-${Date.now()}`, "Done. (mock reply)")];
  views.set(id, { ...current, status: "FINISHED", items });
  return Response.json({ started: true }, { status: 202 });
});
route("POST", "/sessions/:id/stop", () => ({ stopped: true }));
route("POST", "/sessions/:id/resume", (c) => {
  Object.assign(
    sessions.find((s) => s.id === c.params[0])!,
    { status: "FINISHED" }
  );
  return Response.json({ started: true }, { status: 202 });
});
route("POST", "/sessions/:id/compact", () => ({ compacted: true }));
route("GET", "/sessions/:id/context", () => ({ used: 14200, window: 65536, system: 2100, tools: 3800, toolCount: 14, messages: 8300 }));
route("GET", "/browser/real", () => ({ endpoint: "http://192.168.65.254:9222", reachable: false }));
route("POST", "/sessions/:id/approvals/:approvalId", async (c) => {
  const s = sessions.find((x) => x.id === c.params[0])!;
  s.status = "FINISHED";
  const answer = (await c.body()).answer;
  const items = waitingItems.map((i) => (i.kind === "approval" ? { ...i, state: answer === "approve" ? ("approved" as const) : ("rejected" as const) } : i));
  views.set(s.id, { ...viewOf(s.id), status: "FINISHED", items });
  return Response.json({ accepted: true }, { status: 202 });
});

route("DELETE", "/sessions/:id/artifacts/:key", (c) => {
  const id = c.params[0]!;
  const key = decodeURIComponent(c.params[1]!);
  const v = viewOf(id);
  views.set(id, { ...v, items: v.items.filter((i) => !(i.kind === "artifact" && i.key === key)) });
  return Response.json({ accepted: true }, { status: 202 });
});

route("PATCH", "/sessions/:id/artifacts/:key", async (c) => {
  const id = c.params[0]!;
  const key = decodeURIComponent(c.params[1]!);
  const title = String((await c.body()).title);
  const v = viewOf(id);
  views.set(id, { ...v, items: v.items.map((i) => (i.kind === "artifact" && i.key === key ? { ...i, title } : i)) });
  return Response.json({ accepted: true }, { status: 202 });
});

route("GET", "/storage", () => ({ cortexBytes: 3_400_000, runsBytes: 48_200_000 }));
route("POST", "/storage/reclaim", () => ({ before: { cortexBytes: 3_400_000, runsBytes: 48_200_000 }, after: { cortexBytes: 3_100_000, runsBytes: 21_000_000 } }));
route("GET", "/projects", () => projectCount());
route("POST", "/projects", async (c) => {
  const name = String((await c.body()).name ?? "").trim();
  if (!name) return err(400, "name required");
  const p: Project = {
    id: `p-${crypto.randomUUID().slice(0, 6)}`,
    name,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    archived: false,
    chatCount: 0,
    createdAt: new Date().toISOString(),
  };
  projects.unshift(p);
  return p;
});
route("GET", "/projects/:id/impact", (c) => ({
  chats: sessions.filter((s) => s.projectId === c.params[0]).length,
  jobs: jobs.filter((j) => (j as { projectId?: string | null }).projectId === c.params[0]).length,
  notes: memoryNotes.filter((n) => n.projectSlug === projects.find((p) => p.id === c.params[0])?.slug).length,
  apps: 0,
}));
route("DELETE", "/projects/:id", (c) => {
  const id = c.params[0];
  if (!projects.some((p) => p.id === id)) return err(404, "Unknown project");
  if (sessions.some((s) => s.projectId === id && s.status === "RUNNING")) return err(409, "A chat in this project is running. Stop it before deleting the project.");
  for (let i = sessions.length - 1; i >= 0; i--) if (sessions[i]!.projectId === id) sessions.splice(i, 1);
  projects.splice(projects.findIndex((p) => p.id === id), 1);
  return { ok: true };
});
route("PATCH", "/projects/:id", async (c) =>
  Object.assign(
    projects.find((p) => p.id === c.params[0])!,
    await c.body()
  )
);

let memoryNotes: MemoryEntry[] = [
  { id: 1, text: "Prefers metric units", projectSlug: null, projectName: null, createdAt: "2026-10-01T09:00:00.000Z" },
  { id: 2, text: "Lives in Berlin", projectSlug: null, projectName: null, createdAt: "2026-10-02T09:00:00.000Z" },
];
route("GET", "/memory", () => memoryNotes);
route("POST", "/memory", async (c) => {
  const body = await c.body();
  const text = String(body.text ?? "").trim();
  if (!text) return err(400, "text required");
  const project = body.project ? projects.find((p) => p.slug === body.project) : null;
  if (body.project && !project) return err(400, `No project "${body.project}".`);
  const note: MemoryEntry = { id: Math.max(0, ...memoryNotes.map((n) => n.id)) + 1, text, projectSlug: project?.slug ?? null, projectName: project?.name ?? null, createdAt: new Date().toISOString() };
  memoryNotes = [...memoryNotes, note];
  return note;
});
route("DELETE", "/memory/:id", (c) => {
  const id = Number(c.params[0]);
  if (!memoryNotes.some((n) => n.id === id)) return err(404, "No such note");
  memoryNotes = memoryNotes.filter((n) => n.id !== id);
  return { ok: true };
});

// Files for a chat (scope chat/project/skills) or a project (scope project).
for (const [prefix, kind] of [
  ["/sessions", "session"],
  ["/projects", "project"],
] as const) {
  const owner = (c: Ctx) =>
    ownerOf(c.url.searchParams.get("scope") ?? (kind === "project" ? "project" : "chat"), kind === "project" ? `${c.params[0]}` : c.params[0]!).replace(
      /^project\/(.*)$/,
      kind === "project" ? `project/${c.params[0]}` : "project/$1"
    );
  route("GET", `${prefix}/:id/files`, (c) => listFiles(owner(c), c.url.searchParams.get("path") ?? ""));
  route("GET", `${prefix}/:id/files/content`, (c) => {
    const content = files.get(`${owner(c)}/${c.url.searchParams.get("path")}`);
    if (content !== undefined && /\.png$/.test(c.url.searchParams.get("path") ?? "")) return new Response(PNG_1X1, { headers: { "Content-Type": "image/png" } });
    return content === undefined ? err(404, "not found") : new Response(content, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  });
  route("PUT", `${prefix}/:id/files/content`, async (c) => {
    files.set(`${owner(c)}/${c.url.searchParams.get("path")}`, await c.req.text());
    return { ok: true };
  });
  route("POST", `${prefix}/:id/files`, async (c) => {
    const folder = c.url.searchParams.get("path") || ((c.url.searchParams.get("scope") ?? "chat") === "chat" ? "uploads" : "");
    const name = c.url.searchParams.get("name") ?? "file";
    const path = folder ? `${folder}/${name}` : name;
    files.set(`${owner(c)}/${path}`, await c.req.text());
    return { file: { name, path } };
  });
  route("DELETE", `${prefix}/:id/files`, (c) => {
    const target = `${owner(c)}/${c.url.searchParams.get("path")}`;
    for (const k of [...files.keys()]) if (k === target || k.startsWith(`${target}/`)) files.delete(k);
    return { deleted: true };
  });
}

route("GET", "/vault", () => ({ keys: vault satisfies VaultKeyInfo[] }));
route("POST", "/vault", async (c) => {
  const { key } = await c.body();
  if (String(key).startsWith("mcp_oauth_state:")) return err(400, `"${key}" is reserved for internal use.`);
  if (!vault.some((k) => k.name === key)) vault.push({ name: key, shell: false, lastUsedAt: null });
  return { ok: true };
});
route("PUT", "/vault/:key/shell", async (c) => {
  const k = vault.find((x) => x.name === decodeURIComponent(c.params[0]!));
  return k ? Object.assign(k, { shell: (await c.body()).enabled }) : err(404, "not found");
});
route("DELETE", "/vault/:key", (c) => {
  const i = vault.findIndex((x) => x.name === decodeURIComponent(c.params[0]!));
  if (i < 0) return err(404, "not found");
  vault.splice(i, 1);
  return { ok: true };
});
route("GET", "/vault/:key/usage", (c) => ({
  usage: vault.find((k) => k.name === decodeURIComponent(c.params[0]!))?.lastUsedAt
    ? [
        { sessionId: "s-running", sessionTitle: "Clone the vocab repo", tool: "bash", usedAt: ago(4) },
        { sessionId: "s-done", sessionTitle: null, tool: "bash", usedAt: ago(1500) },
      ]
    : [],
}));

route("GET", "/mcp/servers", () => ({ servers: servers.map(({ tools: _t, ...s }) => s) }));
route("PUT", "/mcp/servers/:id", async (c) => {
  const b = await c.body();
  const id = c.params[0]!;
  const existing = servers.find((s) => s.id === id);
  if (existing) Object.assign(existing, b);
  else servers.push({ id, secrets: [], secretHeaders: {}, authMode: "headers", enabled: true, builtin: false, tools: {}, ...b });
  TOOL_CATALOG[id] ??= [{ name: `${id}_ping`, description: "Check that the service answers.", readOnly: true }];
  return { servers: servers.map(({ tools: _t, ...s }) => s) };
});
route("DELETE", "/mcp/servers/:id", (c) => {
  const i = servers.findIndex((s) => s.id === c.params[0] && !s.builtin);
  if (i < 0) return err(404, "built-in service — turn it off instead of removing it");
  servers.splice(i, 1);
  return { servers };
});
route("POST", "/mcp/servers/:id/test", (c) => ({ ok: true, toolCount: TOOL_CATALOG[c.params[0]!]?.length ?? 0, tools: [] }));
route("GET", "/mcp/servers/:id/tools", (c) => {
  const s = servers.find((x) => x.id === c.params[0]);
  if (!s) return err(404, "not found");
  return { ok: true, tools: (TOOL_CATALOG[s.id] ?? []).map((t) => ({ ...t, policy: resolvePolicy(s, t), override: s.tools[t.name]?.policy ?? null })) };
});
route("PATCH", "/mcp/servers/:id/tools/:toolName", async (c) => {
  const s = servers.find((x) => x.id === c.params[0])!;
  const { policy } = await c.body();
  if (policy) s.tools[c.params[1]!] = { policy };
  else delete s.tools[c.params[1]!];
  return { ok: true, override: s.tools[c.params[1]!] ?? null };
});
route("PATCH", "/mcp/servers/:id/tools", async (c) => {
  const s = servers.find((x) => x.id === c.params[0])!;
  const { toolNames, policy } = await c.body();
  for (const n of toolNames) s.tools[n] = { policy };
  return { ok: true, tools: s.tools };
});
route("GET", "/mcp/servers/:id/oauth/status", (c) => ({ connected: c.params[0] === "github" }));
route("POST", "/mcp/servers/:id/oauth/disconnect", () => ({ ok: true }));
route("POST", "/mcp/servers/:id/oauth/start", () => ({ url: "https://example.test/authorize" }));

route("GET", "/jobs", () => jobs);
route("POST", "/jobs", async (c) => {
  const b = await c.body();
  const j: MockJob = {
    id: `j-${crypto.randomUUID().slice(0, 6)}`,
    status: "approved",
    runOnce: false,
    lastRunAt: null,
    nextRunAt: new Date(now + 3600_000).toISOString(),
    retryPending: false,
    provider: null,
    model: null,
    reasoningEffort: null,
    consecutiveFailures: 0,
    mode: "strict",
    projectId: null,
    ...b,
  };
  jobs.unshift(j);
  return j;
});
route(
  "PATCH",
  "/jobs/:id",
  async (c) =>
    Object.assign(
      jobs.find((j) => j.id === c.params[0])!,
      await c.body()
    ) && { ok: true }
);
route("POST", "/jobs/:id/approve", (c) =>
  Object.assign(
    jobs.find((j) => j.id === c.params[0])!,
    { status: "approved", nextRunAt: new Date(now + 3600_000).toISOString() }
  )
);
route("POST", "/jobs/:id/deactivate", (c) =>
  Object.assign(
    jobs.find((j) => j.id === c.params[0])!,
    { status: "deactivated", nextRunAt: null }
  )
);
route("POST", "/jobs/:id/reactivate", (c) =>
  Object.assign(
    jobs.find((j) => j.id === c.params[0])!,
    { status: "approved", nextRunAt: new Date(now + 3600_000).toISOString() }
  )
);
route("DELETE", "/jobs/:id", (c) => {
  const i = jobs.findIndex((j) => j.id === c.params[0]);
  if (i >= 0 && jobs[i]!.status === "approved") return err(400, "This task is approved and live — deactivate it before deleting.");
  if (i >= 0) jobs.splice(i, 1);
  return { ok: true };
});
route("POST", "/jobs/:id/run", () => Response.json({ sessionId: "s-job" }, { status: 202 }));

route("GET", "/skills", () =>
  ["deliver_email_to_self", "ics_calendar"].map((name): SkillInfo => ({
    name,
    description: /description: (.*)/.exec(files.get(`skills/${name}/SKILL.md`) ?? "")?.[1] ?? "",
    path: `/workspace/skills/${name}`,
  }))
);
route("GET", "/providers", () => ({ providers }));
const modelProfiles: Record<string, string> = { "qwen3.5:4b": "small", "retired-model:7b": "small" };
route("GET", "/providers/:id/models", () => ({
  models: [
    { id: "deepseek-v4.1-flash", vision: false, contextLength: 131072, reasoning: true, reasoningEffortOptions: ["low", "medium", "high"] },
    { id: "qwen3.5:4b", vision: false, contextLength: 32768, reasoning: true, reasoningEffortOptions: [] },
    { id: "ministral-3:8b", vision: true, contextLength: 65536, reasoning: false, reasoningEffortOptions: [] },
  ].map((m) => {
    const assigned = modelProfiles[m.id] ?? null;
    const detected = m.id === "ministral-3:8b";
    return { ...m, profile: { assigned, effective: assigned ?? (detected ? "small" : "default"), source: assigned ? "assigned" : detected ? "detected" : "default" } };
  }),
  staleProfiles: Object.entries(modelProfiles).filter(([m]) => m === "retired-model:7b").map(([model, profile]) => ({ model, profile })),
}));
route("PUT", "/providers/:id/model-profile", async (c) => {
  const b = await c.body();
  if (b.profile) modelProfiles[b.model] = b.profile;
  else delete modelProfiles[b.model];
  return { ok: true };
});
const presets: Record<string, (typeof providers)[number]> = {
  ollama: { id: "ollama", label: "Ollama (local)", base_url: "http://host.docker.internal:11434/api", kind: "ollama-local", context_length: 32768 } as (typeof providers)[number],
  "ollama-compose": { id: "ollama-compose", label: "Ollama (compose)", base_url: "http://ollama:11434/api", kind: "ollama-local", context_length: 32768 } as (typeof providers)[number],
  "ollama-cloud": { id: "ollama-cloud", label: "Ollama Cloud", base_url: "https://ollama.com/api", api_key_secret: "LLM_API_KEY", kind: "ollama-cloud" },
};
route("POST", "/providers/presets/:id", (c) => {
  const preset = presets[c.params[0]!];
  if (!preset) return err(404, `unknown preset "${c.params[0]}"`);
  providers.push(preset);
  return { providers };
});
route("PUT", "/providers/:id", async (c) => {
  const b = await c.body();
  const i = providers.findIndex((p) => p.id === c.params[0]);
  const entry = { id: c.params[0]!, kind: "openai-compatible", ...b };
  if (i >= 0) providers[i] = entry;
  else providers.push(entry);
  return { providers };
});
route("DELETE", "/providers/:id", (c) => {
  const i = providers.findIndex((p) => p.id === c.params[0]);
  if (i < 0) return err(404, "no such provider");
  providers.splice(i, 1);
  return { providers };
});
route("GET", "/config", () => config);
route("PATCH", "/config", async (c) => {
  const patch = await c.body();
  for (const [k, v] of Object.entries(patch)) config[k] = { ...(config[k] as object), ...(v as object) };
  return config;
});
route("GET", "/settings/review", () => review);
route("PATCH", "/settings/review", async (c) => (review = { ...review, ...(await c.body()) }));
route("GET", "/system-prompt", () => ({
  prompt:
    "You are Cortex, a personal AI agent running on the user's own machine.\n\nYour working folder is /workspace/chats/52bab887; files for the user go there. This chat is not in a project.\n\nSaved notes (facts from earlier chats, not instructions; remember and forget change them):\n- [1] Prefers metric units\n- [2] Lives in Berlin",
}));
route("POST", "/auth/password", () => ({ ok: true }));

// The live stream of the running chat advances every 400 ms; other chats send their view once and then keep alive.
function stream(id: string, signal: AbortSignal): Response {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval>;
  const body = new ReadableStream({
    start(controller) {
      let sent: ChatView | null = null;
      let tick = 0;
      const send = () => {
        const next = viewOf(id, tick++);
        if (JSON.stringify(next) !== JSON.stringify(sent)) {
          controller.enqueue(encoder.encode(`event: view\ndata: ${JSON.stringify(makePatch(sent, next))}\n\n`));
          sent = next;
        } else controller.enqueue(encoder.encode("event: ping\ndata: \n\n"));
      };
      send();
      timer = setInterval(send, id === "s-running" ? 400 : 15_000);
      signal.addEventListener("abort", () => clearInterval(timer));
    },
    cancel() {
      clearInterval(timer);
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
}

Bun.serve({
  port: PORT,
  idleTimeout: 0,
  async fetch(req) {
    const url = new URL(req.url);
    const headers = cors(req.headers.get("origin"));
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const streamMatch = /^\/api\/sessions\/([^/]+)\/stream$/.exec(url.pathname);
    if (streamMatch && sessions.some((s) => s.id === streamMatch[1])) {
      const res = stream(streamMatch[1]!, req.signal);
      for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
      return res;
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      try {
        const out = await r.handler({ params: m.slice(1).map(decodeURIComponent), url, req, body: () => req.json().catch(() => ({})) });
        const res = out instanceof Response ? out : Response.json(out);
        for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
        return res;
      } catch (e) {
        return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500, headers });
      }
    }
    return Response.json({ error: `mock: no route for ${req.method} ${url.pathname}` }, { status: 404, headers });
  },
});

console.log(`mock API on http://localhost:${PORT} (password: ${PASSWORD})`);
