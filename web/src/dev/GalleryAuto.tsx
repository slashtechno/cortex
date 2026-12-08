// Gallery entries for Auto mode and connections: the real settings sections and setup steps over a seeded, offline query cache.
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ConnectionSummary, ModelChoices, ProjectSummary, ProviderModels, ProviderSummary, Rule, SecretSummary, SetupState, TaskView, ToolItem } from "@cortex/shared";
import { Providers } from "../routes/settings/Providers.tsx";
import { Models } from "../routes/settings/Models.tsx";
import { Connections } from "../routes/settings/Connections.tsx";
import { Secrets } from "../routes/settings/Secrets.tsx";
import { Rules } from "../routes/settings/Rules.tsx";
import { Account } from "../routes/settings/Account.tsx";
import { Setup } from "../routes/Setup.tsx";
import { Log } from "../routes/Task.tsx";
import { ToolLine } from "../components/ToolLine.tsx";
import { StagedItem } from "../components/StagedItem.tsx";
import { ApprovalItem } from "../components/Slip.tsx";
import { ModeSwitch } from "../components/ModeSwitch.tsx";
import { ProviderForm } from "../components/ProviderForm.tsx";
import { ProjectPicker } from "../components/ProjectPicker.tsx";
import { Button, Dialog, Field, Select, Switch, TextInput } from "../components/Form.tsx";
import { ModelPicker } from "../components/ModelPicker.tsx";

const T = 1_700_000_000_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const PROVIDERS: ProviderSummary[] = [
  { id: "m_local", kind: "ollama", name: "Ollama", url: "http://localhost:11434", hasKey: false, options: { numCtx: 32768, keepAlive: "15m" } },
  { id: "m_cloud", kind: "ollama-cloud", name: "Ollama Cloud", url: "https://ollama.com", hasKey: true, options: {} },
  { id: "m_lan", kind: "ollama", name: "Desktop", url: "http://192.0.2.20:11434", hasKey: false, options: { numCtx: 16384, keepAlive: "-1" } },
];
const LISTS: ProviderModels[] = [
  { providerId: "m_local", providerName: "Ollama", kind: "ollama", models: [{ id: "gemma4:e2b" }, { id: "tev1:latest" }, { id: "qwen3.5:4b" }] },
  { providerId: "m_cloud", providerName: "Ollama Cloud", kind: "ollama-cloud", models: [{ id: "gpt-oss:120b" }, { id: "kimi-k2:1t" }] },
  { providerId: "m_lan", providerName: "Desktop", kind: "ollama", models: [], error: "No answer from http://192.0.2.20:11434 in 6 s." },
];
const caps = (...more: string[]) => ["completion", "tools", ...more];
const MANY: ProviderModels[] = [
  {
    providerId: "m_local",
    providerName: "Ollama",
    kind: "ollama",
    models: [
      { id: "gemma4:e2b", capabilities: caps("thinking") },
      { id: "qwen3.5:4b", capabilities: caps("vision", "thinking") },
      { id: "llama4:3b", capabilities: caps() },
    ],
  },
  {
    providerId: "m_cloud",
    providerName: "Ollama Cloud",
    kind: "ollama-cloud",
    models: ["gpt-oss:120b", "kimi-k2:1t", "deepseek-v4:671b", "glm-5", "minimax-m3", "qwen4-coder:480b", "gemma4:27b", "mistral-large-3", "devstral-2:123b"].map((id, i) => ({
      id,
      capabilities: caps(...(i % 2 ? ["vision"] : []), ...(i % 3 ? ["thinking"] : []), ...(i === 4 ? ["audio"] : [])),
    })),
  },
];
const MANY_PROJECTS: ProjectSummary[] = ["Home", "Research", "Inbox", "Notion", "Taxes 2026", "Apartment hunt", "Reading list", "Garden", "Side project", "Travel"].map((name, i) => ({
  id: `p_${i}`,
  slug: name.toLowerCase(),
  name,
  isHome: i === 0,
  mode: i % 2 ? "auto" : "strict",
  model: null,
}));
const CHOICES: ModelChoices = { default: { providerId: "m_local", model: "gemma4:e2b" }, background: null, reviewer: { providerId: "m_local", model: "tev1:latest" }, search: null };
const PROJECTS: ProjectSummary[] = [
  { id: "p_home", slug: "home", name: "Home", isHome: true, mode: "strict", model: null },
  { id: "p_r", slug: "research", name: "Research", isHome: false, mode: "auto", model: null },
];
const CONNECTIONS: ConnectionSummary[] = [
  {
    id: "c_1",
    name: "notes",
    kind: "mcp",
    mailboxes: null,
    addresses: null,
    clientId: null,
    device: null,
    url: "https://mcp.notes.example/mcp",
    auth: "oauth",
    allowHost: null,
    header: null,
    hasCredentials: true,
    status: "ready",
    error: null,
    listedAt: T,
    projectIds: ["p_home", "p_r"],
    tools: [
      { name: "search", toolName: "mcp__notes__search", description: "Search pages by title and text.", readOnly: true, destructive: false, openWorld: false, policy: null, gate: "run" },
      { name: "update_page", toolName: "mcp__notes__update_page", description: "Replace a page's content.", readOnly: false, destructive: true, openWorld: true, policy: null, gate: "ask" },
      { name: "sort_list", toolName: "mcp__notes__sort_list", description: "Sort a list block.", readOnly: false, destructive: false, openWorld: false, policy: "allow", gate: "review" },
      { name: "delete_page", toolName: "mcp__notes__delete_page", description: "Delete a page.", readOnly: false, destructive: true, openWorld: true, policy: "deny", gate: "ask" },
    ],
  },
  {
    id: "c_2",
    name: "calendar",
    kind: "mcp",
    mailboxes: null,
    addresses: null,
    clientId: null,
    device: null,
    url: "https://mcp.calendar.example/mcp",
    auth: "oauth",
    allowHost: null,
    header: null,
    hasCredentials: false,
    status: "needs_auth",
    error: null,
    listedAt: null,
    projectIds: ["p_home"],
    tools: [],
  },
  {
    id: "c_3",
    name: "tickets",
    kind: "mcp",
    mailboxes: null,
    addresses: null,
    clientId: null,
    device: null,
    url: "https://tickets.example/mcp",
    auth: "token",
    allowHost: null,
    header: "Authorization",
    hasCredentials: true,
    status: "error",
    error: "tickets.example is a private, local or unresolvable address.",
    listedAt: null,
    projectIds: [],
    tools: [],
  },
];
const SECRETS: SecretSummary[] = [
  { id: "s_1", name: "GITHUB_TOKEN", createdAt: T, updatedAt: T, lastUsedAt: Date.now() - 3_600_000, uses: 4 },
  { id: "s_2", name: "OPENWEATHER_KEY", createdAt: T, updatedAt: T, lastUsedAt: null, uses: 0 },
  { id: "s_3", name: "BANK_EXPORT_PASSWORD", createdAt: T, updatedAt: T, lastUsedAt: null, uses: 0 },
];
const RULES: Rule[] = [
  { id: "r_1", tool: "bash", pattern: "bun test*", verdict: "allow", createdAt: T },
  { id: "r_2", tool: "bash", pattern: "git push*", verdict: "ask", createdAt: T },
  { id: "r_3", tool: "mcp__notes__*", pattern: null, verdict: "ask", createdAt: T },
  { id: "r_4", tool: "bash", pattern: "rm -rf /*", verdict: "deny", createdAt: T },
];

/** A query cache that never fetches, seeded with `data`. */
function Seeded({ data, children }: { data: Record<string, unknown>; children: ReactNode }) {
  const [qc] = useState(() => {
    const c = new QueryClient({ defaultOptions: { queries: { enabled: false, staleTime: Infinity, retry: false } } });
    for (const [k, v] of Object.entries(data)) c.setQueryData(k.split("/"), v);
    return c;
  });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

const ALL = { providers: PROVIDERS, models: LISTS, choices: CHOICES, projects: PROJECTS, connections: CONNECTIONS, secrets: SECRETS, rules: RULES, search: { hasKey: false } };
const EMPTY = { providers: [], models: [], choices: { default: null, background: null, reviewer: null }, projects: PROJECTS, connections: [], secrets: [], rules: [], search: { hasKey: false } };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="mb-4 font-mono text-1 text-ink-3">{title}</h2>
      {children}
    </section>
  );
}

const Panel = ({ children }: { children: ReactNode }) => <div className="rounded-2 border border-rule p-4">{children}</div>;

const tool = (o: Partial<ToolItem> & Pick<ToolItem, "callId" | "tool" | "args" | "state">): ToolItem => ({ kind: "tool", seq: 2, ...o });

const GATED: ToolItem[] = [
  tool({
    callId: "g1",
    tool: "bash",
    args: { command: "ls -la src" },
    state: "ok",
    output: "total 8",
    startedAt: T,
    finishedAt: T + 30,
    gate: { verdict: "run", by: "parser", reason: "A read-only command." },
  }),
  tool({
    callId: "g2",
    tool: "bash",
    args: { command: "bun test core" },
    state: "ok",
    output: "131 pass",
    startedAt: T,
    finishedAt: T + 4200,
    gate: { verdict: "run", by: "rule", reason: 'Allowed by the rule allow bash "bun test*".' },
  }),
  tool({
    callId: "g3",
    tool: "bash",
    args: { command: "npm install left-pad" },
    state: "ok",
    output: "added 1 package",
    startedAt: T,
    finishedAt: T + 2100,
    gate: { verdict: "run", by: "reviewer", reason: "Sent for review. The reviewer found nothing to ask about." },
  }),
  tool({
    callId: "g4",
    tool: "mcp__notes__search",
    args: { q: "trip plan" },
    state: "ok",
    output: "3 pages",
    startedAt: T,
    finishedAt: T + 640,
    gate: { verdict: "run", by: "connection", reason: "The tool declares that it only reads." },
  }),
  tool({
    callId: "g5",
    tool: "bash",
    args: { command: "shutdown now" },
    state: "error",
    output: "NOT RUN: bash (shutdown now) did not run.",
    gate: { verdict: "deny", by: "rule", reason: 'Denied by the rule deny bash "shutdown*".' },
  }),
  tool({
    callId: "g6",
    tool: "web_fetch",
    args: { url: "https://bun.sh/docs" },
    state: "ok",
    output: "https://bun.sh/docs · 200 · text/html\n\nBun docs",
    startedAt: T,
    finishedAt: T + 800,
    gate: { verdict: "run", by: "mode", reason: "Reads run without asking." },
  }),
];

const STAGED: ToolItem[] = [
  tool({
    callId: "st1",
    tool: "bash",
    args: { command: "gh pr merge 42 --squash", secrets: ["GITHUB_TOKEN"] },
    state: "staged",
    actionId: "a_st1",
    gate: { verdict: "stage", by: "reviewer", reason: "Sent for review. The reviewer judged this may make a change in an outside service that is hard to undo (88%)." },
  }),
  tool({
    callId: "st2",
    tool: "mcp__notes__update_page",
    args: { id: "p_17", text: "Weekly summary" },
    state: "staged",
    actionId: "a_st2",
    gate: { verdict: "stage", by: "connection", reason: "Connection tools that send, publish or delete always ask." },
  }),
  tool({
    callId: "st3",
    tool: "bash",
    args: { command: "rm -rf old-builds" },
    state: "staged",
    decision: "denied",
    actionId: "a_st3",
    finishedAt: T,
    gate: { verdict: "stage", by: "reviewer", reason: "Sent for review." },
  }),
  tool({
    callId: "st4",
    tool: "bash",
    args: { command: "curl -X POST https://hooks.example/deploy" },
    state: "staged",
    decision: "expired",
    actionId: "a_st4",
    finishedAt: T,
    gate: { verdict: "stage", by: "reviewer", reason: "Sent for review." },
  }),
  tool({
    callId: "st5",
    tool: "bash",
    args: { command: "touch report.md" },
    state: "ok",
    decision: "approved",
    actionId: "a_st5",
    output: "",
    startedAt: T,
    finishedAt: T + 40,
    gate: { verdict: "stage", by: "mode", reason: "Strict asks before every command." },
  }),
];

const SECRET_SLIP = tool({
  callId: "sl1",
  tool: "bash",
  args: { command: "gh repo clone me/vocab", secrets: ["GITHUB_TOKEN"] },
  state: "waiting",
  actionId: "a_sl1",
  gate: { verdict: "ask", by: "reviewer", reason: "Sent for review. The reviewer judged this may send private data to a third party (71%)." },
});

const REASONING: TaskView = {
  seq: 9,
  epoch: 0,
  status: "idle",
  run: null,
  live: null,
  usage: { input: 0, cached: 0, output: 0 },
  asks: [],
  context: null,
  earlier: 0,
  items: [
    { kind: "user", seq: 1, at: Date.now(), text: "Which of these is faster?" },
    {
      kind: "assistant",
      seq: 2,
      at: Date.now(),
      text: "The second one, by about a third.",
      thinking: "Compare the two loops: the second avoids an allocation per iteration, so it should win by roughly 30%.",
    },
    { kind: "user", seq: 3, at: Date.now(), text: "Why?" },
    { kind: "assistant", seq: 4, at: Date.now(), text: "", thinking: "The user asks why. I should explain the allocation." },
    { kind: "notice", seq: 5, at: Date.now(), source: "system", text: "The last reply had reasoning but no text. Reply to the user with text now.", nudge: true },
    { kind: "assistant", seq: 6, at: Date.now(), text: "", thinking: "Still thinking about how to phrase the allocation point." },
  ],
};

function Primitives() {
  const [sw, setSw] = useState(true);
  const [sel, setSel] = useState("ask");
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"strict" | "auto">("auto");
  const [project, setProject] = useState("p_0");
  const [model, setModel] = useState(CHOICES.default);
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-4">
        <ModeSwitch value={mode} onChange={async (m) => (await sleep(200), setMode(m))} />
        <ModeSwitch value="strict" onChange={async () => (await sleep(300), Promise.reject(new Error("No such task")))} label="Failing mode switch" />
        <Switch label="On" checked={sw} onChange={setSw} />
        <Switch label="Off" checked={false} onChange={() => {}} />
        <Switch label="Disabled" checked disabled onChange={() => {}} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Select">
          {(id) => (
            <Select
              id={id}
              value={sel}
              onChange={setSel}
              groups={[
                {
                  label: "",
                  options: [
                    { value: "allow", label: "Allow" },
                    { value: "ask", label: "Ask" },
                    { value: "deny", label: "Deny" },
                  ],
                },
              ]}
            />
          )}
        </Field>
        <Field label="Models by provider">{(id) => <ModelPicker id={id} value={model} onChange={setModel} lists={LISTS} />}</Field>
        <Field label="Many models: search and capability chips">{(id) => <ModelPicker id={id} value={model} onChange={setModel} lists={MANY} />}</Field>
        <Field label="Many projects: search">
          {(id) => <ProjectPicker id={id} value={project} onChange={setProject} projects={MANY_PROJECTS} detail={(p) => (p.mode === "auto" ? "Auto" : "Strict")} />}
        </Field>
        <Field label="Text" hint="A quiet hint.">
          {(id, d) => <TextInput id={id} aria-describedby={d} defaultValue="value" />}
        </Field>
        <Field label="With an error" error="Enter an http or https address, such as http://localhost:11434.">
          {(id, d) => <TextInput id={id} aria-describedby={d} invalid defaultValue="localhost" />}
        </Field>
        <Field label="No models">{(id) => <ModelPicker id={id} value={null} onChange={() => {}} lists={[]} />}</Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary">Primary</Button>
        <Button>Outline</Button>
        <Button variant="quiet">Quiet</Button>
        <Button variant="danger">Danger</Button>
        <Button variant="primary" disabled>
          Disabled
        </Button>
        <Button onClick={() => setOpen(true)}>Open dialog</Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen} title="Add a provider">
        <ProviderForm onCancel={() => setOpen(false)} onSaved={() => setOpen(false)} />
      </Dialog>
    </div>
  );
}

function SetupStep({ state, lists = LISTS }: { state: SetupState; lists?: ProviderModels[] }) {
  return (
    <div className="relative h-[34rem] overflow-y-auto rounded-2 border border-rule [&>div]:min-h-full!">
      <Seeded data={{ setup: state, models: lists, providers: PROVIDERS, choices: CHOICES }}>
        <Setup />
      </Seeded>
    </div>
  );
}

export function AutoGallery() {
  return (
    <>
      <Section title="form primitives, mode switch">
        <Primitives />
      </Section>
      <Section title="gate decisions (open a line for who decided and why)">
        {GATED.map((t) => (
          <ToolLine key={t.callId} item={t} />
        ))}
      </Section>
      <Section title="staged: pending, discarded, expired, applied">
        {STAGED.map((t) => (t.state === "staged" ? <StagedItem key={t.callId} item={t} onDecide={async () => (await sleep(400), { state: "approved" })} /> : <ApprovalItem key={t.callId} item={t} />))}
        <StagedItem item={{ ...STAGED[0]!, callId: "st6" }} onDecide={async () => (await sleep(300), Promise.reject(new Error("Cortex is unreachable. Check the connection and try again.")))} />
      </Section>
      <Section title="approval slip with secrets">
        <ApprovalItem item={SECRET_SLIP} onDecide={async () => (await sleep(400), "approved")} />
      </Section>
      <Section title="reasoning, nudge, no reply text">
        <Log view={REASONING} onRetry={async () => void (await sleep(400))} />
      </Section>
      <Section title="first run: Ollama found">
        <SetupStep state={{ providers: 0, defaultModel: null, done: false, ollama: "http://localhost:11434", ollamaUrl: "http://localhost:11434" }} />
      </Section>
      <Section title="first run: no Ollama found">
        <SetupStep state={{ providers: 0, defaultModel: null, done: false, ollama: null, ollamaUrl: "http://host.docker.internal:11434" }} />
      </Section>
      <Section title="first run: pick a model, empty list">
        <SetupStep
          state={{ providers: 1, defaultModel: null, done: false, ollama: null, ollamaUrl: "http://host.docker.internal:11434" }}
          lists={[{ providerId: "m_local", providerName: "Ollama", kind: "ollama", models: [] }]}
        />
      </Section>
      <Section title="first run: pick a model">
        <SetupStep state={{ providers: 3, defaultModel: null, done: false, ollama: null, ollamaUrl: "http://host.docker.internal:11434" }} />
      </Section>
      <Section title="first run: first task">
        <SetupStep state={{ providers: 1, defaultModel: CHOICES.default, done: true, ollama: null, ollamaUrl: "http://host.docker.internal:11434" }} />
      </Section>
      {(["filled", "empty"] as const).map((k) => (
        <Seeded key={k} data={k === "filled" ? ALL : EMPTY}>
          <Section title={`settings: providers (${k})`}>
            <Panel>
              <Providers />
            </Panel>
          </Section>
          <Section title={`settings: models (${k})`}>
            <Panel>
              <Models />
            </Panel>
          </Section>
          <Section title={`settings: connections (${k})`}>
            <Panel>
              <Connections />
            </Panel>
          </Section>
          <Section title={`settings: secrets (${k})`}>
            <Panel>
              <Secrets />
            </Panel>
          </Section>
          <Section title={`settings: rules (${k})`}>
            <Panel>
              <Rules />
            </Panel>
          </Section>
        </Seeded>
      ))}
      <Section title="settings: account">
        <Panel>
          <Account />
        </Panel>
      </Section>
    </>
  );
}
