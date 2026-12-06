// Every component in every state, for review and screenshot comparison. Development builds only.
import { useState, type ReactNode } from "react";
import type { TaskView, ToolItem } from "@cortex/shared";
import { Entry } from "../components/Entry.tsx";
import { StatusGlyph, type State } from "../components/Status.tsx";
import { Composer } from "../components/Composer.tsx";
import { ToolLine } from "../components/ToolLine.tsx";
import { Steps } from "../components/Steps.tsx";
import { ApprovalItem } from "../components/Slip.tsx";
import { UserEntry } from "../components/UserEntry.tsx";
import { TaskMenu } from "../components/TaskMenu.tsx";
import { useToast } from "../components/Toaster.tsx";
import { LoginForm } from "./Login.tsx";
import { AppRow } from "../components/AppRow.tsx";
import { UpdateBar } from "../components/UpdateBanner.tsx";
import { TaskRow } from "../components/ProjectTree.tsx";
import { Log } from "./Task.tsx";
import { JobRow, PortRow, RunRow } from "./Activity.tsx";
import { NumberField } from "./settings/Limits.tsx";
import { TrashRow } from "./Trash.tsx";
import { InlineName } from "../components/InlineName.tsx";
import { Empty, Tabs } from "../components/Page.tsx";
import { BottomBar } from "../components/Shell.tsx";
import { DeleteConfirm, impactText } from "../components/DeleteConfirm.tsx";
import { RECOMMENDED_LIMITS, type JobSummary, type ProjectSummary, type TaskSummary } from "@cortex/shared";
import { PreviewBody } from "../components/files/FilePreview.tsx";
import { TreeRow } from "../components/files/FileTree.tsx";
import { TaskGone } from "./Task.tsx";
import { ProjectSection } from "../components/ProjectTree.tsx";
import type { Row } from "../lib/files.ts";
import { AutoGallery } from "./GalleryAuto.tsx";
import { UpdatesGallery } from "./GalleryUpdates.tsx";

const STATES: State[] = ["running", "waiting", "failed", "done", "staged", "idle"];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const T = 1_700_000_000_000;

const tool = (o: Partial<ToolItem> & Pick<ToolItem, "callId" | "tool" | "args" | "state">): ToolItem => ({ kind: "tool", seq: 2, ...o });

const TOOLS: ToolItem[] = [
  tool({ callId: "t1", tool: "bash", args: { command: "npm test" }, state: "queued" }),
  tool({ callId: "t2", tool: "bash", args: { command: "bun install && bun run build" }, state: "running", startedAt: T }),
  tool({
    callId: "t3",
    tool: "read",
    args: { path: "src/index.ts" },
    state: "ok",
    output: "export const x = 1;",
    startedAt: T,
    finishedAt: T + 40,
    gate: { verdict: "run", by: "mode", reason: "Reads run without asking." },
  }),
  tool({ callId: "t4", tool: "bash", args: { command: "cat missing.txt" }, state: "error", output: "cat: missing.txt: No such file or directory\n[Exit code 1]", startedAt: T, finishedAt: T + 1200 }),
  tool({
    callId: "t5",
    tool: "bash",
    args: { command: "git push origin main" },
    state: "error",
    maybeRan: true,
    decision: "approved",
    output: "Cortex restarted while this was running.",
    startedAt: T,
  }),
  tool({ callId: "t6", tool: "bash", args: { command: "rm -rf build" }, state: "error", decision: "denied", actionId: "a6", output: "The user denied this call." }),
  tool({ callId: "t7", tool: "write", args: { path: "notes/plan.md", content: "# Plan" }, state: "error", decision: "expired", actionId: "a7", output: "Not run: a new message arrived first." }),
];

const OWNED: ToolItem[] = [
  tool({
    callId: "o1",
    tool: "bash",
    args: { command: "npm run dev -- --port 5173", background: true },
    state: "ok",
    output: "Started job j_4k2m9x1a.",
    startedAt: T,
    finishedAt: T + 30,
    job: { id: "j_4k2m9x1a", state: "running" },
  }),
  tool({
    callId: "o2",
    tool: "bash",
    args: { command: "sleep 20; echo done", background: true },
    state: "ok",
    output: "Started job j_7p0q2r3s.",
    startedAt: T,
    finishedAt: T + 20,
    job: { id: "j_7p0q2r3s", state: "done", exitCode: 0, ms: 20_140 },
  }),
  tool({
    callId: "o3",
    tool: "bash",
    args: { command: "make release" },
    state: "ok",
    output: "Still running after 120 s; continues as background job j_9z8y7x6w.",
    startedAt: T,
    finishedAt: T + 120_000,
    job: { id: "j_9z8y7x6w", state: "failed", exitCode: 2, ms: 184_000 },
  }),
  tool({
    callId: "o4",
    tool: "bash",
    args: { command: "python -m http.server", background: true },
    state: "ok",
    output: "Started job j_stop0001.",
    job: { id: "j_stop0001", state: "stopped", exitCode: 143, ms: 61_000 },
  }),
  tool({ callId: "o5", tool: "agent", args: { title: "Compare three laptops", prompt: "..." }, state: "ok", output: "Started child task.", child: { id: "t_child", state: "running" } }),
  tool({
    callId: "o6",
    tool: "bash",
    args: { command: "curl -sL https://example.com -o page.html && wc -c page.html" },
    state: "ok",
    output: "1256 page.html",
    startedAt: T,
    finishedAt: T + 900,
    filesChanged: ["projects/home/t_1/page.html"],
  }),
  tool({
    callId: "o7",
    tool: "bash",
    args: { command: "unzip data.zip" },
    state: "ok",
    output: "inflating...",
    startedAt: T,
    finishedAt: T + 2100,
    filesChanged: ["projects/home/t_1/data/a.csv", "projects/home/t_1/data/b.csv", "projects/home/t_1/data/c.csv", "projects/home/t_1/data/d.csv", "projects/home/t_1/data/e.csv"],
  }),
];

const NOTICES: TaskView = {
  seq: 3,
  epoch: 0,
  status: "idle",
  run: null,
  usage: { input: 0, cached: 0, output: 0 },
  asks: [],
  context: null,
  earlier: 0,
  live: null,
  items: [
    { kind: "notice", seq: 1, source: "job", ref: "j_7p0q2r3s", text: "Job j_7p0q2r3s finished with exit code 0 after 20 s.\ndone\n" },
    { kind: "notice", seq: 2, source: "child", ref: "t_child", text: 'Child task "Compare three laptops" finished.\n**Pick:** the 14-inch model, for battery and weight.' },
    { kind: "notice", seq: 3, source: "system", text: "Moved to project Research. The task's files are now in projects/research/t_1/." },
  ],
};

const JOB = (o: Partial<JobSummary>): JobSummary => ({
  id: "j_4k2m9x1a",
  projectId: "p_home",
  taskId: "t_1",
  taskTitle: "Build the landing page",
  command: "npm run dev -- --port 5173",
  state: "running",
  exitCode: null,
  startedAt: Date.now() - 95_000,
  finishedAt: null,
  logBytes: 2048,
  uiCursor: 0,
  name: null,
  port: null,
  ...o,
});
const G_PROJECTS: ProjectSummary[] = [
  { id: "p_home", slug: "home", name: "Home", isHome: true, mode: "strict", model: null },
  { id: "p_r", slug: "research", name: "Research", isHome: false, mode: "auto", model: null },
];
const G_TASKS: TaskSummary[] = [
  { id: "t_g1", projectId: "p_r", kind: "chat", parentId: null, title: "Research laptops", status: "done", updatedAt: 0, mode: "auto", providerId: "m_1", model: "gemma4:e2b" },
  { id: "t_g2", projectId: "p_r", kind: "child", parentId: "t_g1", title: "Compare three laptops", status: "running", updatedAt: 0, mode: "auto", providerId: "m_1", model: "gemma4:e2b" },
];
const ROWS: { row: Row; open: boolean; empty?: boolean; selected?: boolean }[] = [
  { row: { path: "projects/research", name: "research", label: "Research", depth: 0, type: "dir", size: null, kind: "project" }, open: true },
  { row: { path: "projects/research/shared", name: "shared", label: "shared", depth: 1, type: "dir", size: null, kind: "shared" }, open: true, empty: true },
  { row: { path: "projects/research/t_g1", name: "t_g1", label: "Research laptops", depth: 1, type: "dir", size: null, kind: "task", taskId: "t_g1" }, open: true },
  { row: { path: "projects/research/t_g1/notes.md", name: "notes.md", label: "notes.md", depth: 2, type: "file", size: 2310, kind: "entry" }, open: false, selected: true },
  { row: { path: "projects/research/t_g1/chart.png", name: "chart.png", label: "chart.png", depth: 2, type: "file", size: 48_210, kind: "entry" }, open: false },
  { row: { path: "projects/research/t_g1/data", name: "data", label: "data", depth: 2, type: "dir", size: null, kind: "entry" }, open: false },
];
const PREVIEW = (text: string, o: { truncated?: boolean; binary?: boolean } = {}) => ({ path: "x", text, size: text.length, truncated: !!o.truncated, binary: !!o.binary });

function FilesGallery() {
  return (
    <>
      <Section title="file tree rows">
        <div role="tree" aria-label="Files" className="relative max-w-md" style={{ height: ROWS.length * 36 }}>
          {ROWS.map((r, i) => (
            <TreeRow
              key={r.row.path}
              row={r.row}
              open={r.open}
              selected={!!r.selected}
              empty={!!r.empty}
              style={{ top: i * 36, height: 36 }}
              onActivate={() => {}}
              projects={G_PROJECTS}
              tasks={G_TASKS}
            />
          ))}
        </div>
      </Section>
      <Section title="previews: markdown, text, truncated, binary, loading, error">
        <div className="space-y-6">
          <PreviewBody name="notes.md" src="" data={PREVIEW("# Notes\n\n- battery **14 h**\n- weight `1.2 kg`")} />
          <PreviewBody name="run.log" src="" data={PREVIEW("ready on 5173\nGET / 200 4ms")} />
          <PreviewBody name="big.csv" src="" data={PREVIEW("a,b,c\n1,2,3", { truncated: true })} />
          <PreviewBody name="archive.zip" src="" data={PREVIEW("", { binary: true })} />
          <PreviewBody name="slow.txt" src="" />
          <PreviewBody name="gone.txt" src="" error={new Error("No such file: projects/home/shared/gone.txt")} />
        </div>
      </Section>
      <Section title="project with menu, child task">
        <div className="max-w-64">
          <ProjectSection project={G_PROJECTS[1]!} projects={G_PROJECTS} tasks={G_TASKS} />
          <ProjectSection project={{ ...G_PROJECTS[1]!, id: "p_e", name: "Empty project" }} projects={G_PROJECTS} tasks={[]} />
        </div>
      </Section>
      <Section title="deleted task">
        <div className="relative h-48 overflow-hidden rounded-2 border border-rule [&>div]:h-full!">
          <TaskGone />
        </div>
      </Section>
    </>
  );
}

function Ownership() {
  const [tab, setTab] = useState<"files" | "trash">("files");
  const [naming, setNaming] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const now = Date.now();
  return (
    <>
      <Section title="tool lines: jobs, child tasks, files changed">
        {OWNED.map((t) => (
          <ToolLine key={t.callId} item={t} />
        ))}
      </Section>
      <Section title="notices">
        <Log view={NOTICES} />
      </Section>
      <Section title="task list: child task, waiting">
        <nav aria-label="Tasks" className="flex max-w-64 flex-col">
          <TaskRow task={{ id: "gallery-parent", title: "Research laptops", status: "done" }} />
          <TaskRow child task={{ id: "gallery-child", title: "Compare three laptops", status: "running" }} />
        </nav>
      </Section>
      <Section title="project name, in place">
        <div className="max-w-64">
          {naming ? (
            <InlineName
              label="New project name"
              placeholder="Project name"
              onSave={async () => (await sleep(300), Promise.reject(new Error("Keep the name under 60 characters.")))}
              onDone={() => setNaming(false)}
            />
          ) : (
            <button type="button" className="press h-8 rounded-1 px-2.5 text-2 text-ink-2" onClick={() => setNaming(true)}>
              Show again
            </button>
          )}
        </div>
      </Section>
      <Section title="delete project">
        <p className="text-2 text-ink-2">{impactText("project", { tasks: 4, jobs: 2, runningJobs: 1, files: 37, bytes: 12_400_000 })}</p>
        <button type="button" className="press mt-2 h-8 rounded-1 border border-rule-strong px-2.5 text-2 text-fail" onClick={() => setDeleting(true)}>
          Delete project
        </button>
        <DeleteConfirm
          kind="project"
          id="p_g"
          path="cortex / Research"
          open={deleting}
          onOpenChange={setDeleting}
          impact={{ tasks: 4, jobs: 2, runningJobs: 1, files: 37, bytes: 12_400_000 }}
          onConfirm={async () => (await sleep(400), Promise.reject(new Error("The task is running. Stop it or wait, then move it.")))}
        />
      </Section>
      <Section title="update banner">
        <UpdateBar notice={{ version: "0.7.0", url: "https://github.com/example/cortex/releases/tag/v0.7.0", command: "docker compose pull && docker compose up -d --wait" }} onDismiss={() => {}} />
      </Section>
      <Section title="apps">
        <ul>
          {(["running", "restarting", "stopped", "expired"] as const).map((state, i) => (
            <AppRow
              key={state}
              now={now}
              path={`cortex / Build the landing page / j_app${i}`}
              app={{
                id: `j_app${i}`,
                name: ["notes", "dash", "api", "old-demo"][i]!,
                port: 8000 + i,
                projectId: "p_home",
                taskId: "t_1",
                taskTitle: "Build the landing page",
                command: "python3 -m http.server 8000 --bind 0.0.0.0",
                state,
                startedAt: now - 3 * 3_600_000,
                restarts: i === 1 ? 3 : 0,
                expiresAt: i === 0 ? now + 7 * 86_400_000 : now + 5 * 3_600_000,
                url: i === 3 ? null : `http://p${8000 + i}.localhost:8792`,
                listening: i === 1 ? false : null,
              }}
            />
          ))}
        </ul>
      </Section>
      <Section title="activity rows">
        <ul>
          <JobRow job={JOB({})} now={now} limits={RECOMMENDED_LIMITS} path="cortex / Build the landing page / j_4k2m9x1a" />
          <JobRow
            job={JOB({ id: "j_long", command: "python train.py --epochs 400", startedAt: now - 47 * 60_000, logBytes: 61_000_000 })}
            now={now}
            limits={RECOMMENDED_LIMITS}
            path="cortex / Research / Train a model / j_long"
          />
          <JobRow
            job={JOB({ id: "j_done", command: "sleep 20; echo done", state: "done", exitCode: 0, startedAt: now - 30_000, finishedAt: now - 10_000 })}
            now={now}
            limits={RECOMMENDED_LIMITS}
            path="cortex / Build the landing page / j_done"
          />
          <JobRow
            job={JOB({ id: "j_fail", command: "make release", state: "failed", exitCode: 2, startedAt: now - 300_000, finishedAt: now - 120_000 })}
            now={now}
            limits={RECOMMENDED_LIMITS}
            path="cortex / Build the landing page / j_fail"
          />
          <JobRow
            job={JOB({ id: "j_lost", command: "node server.js", state: "lost", exitCode: null, startedAt: now - 900_000, finishedAt: now - 600_000 })}
            now={now}
            limits={RECOMMENDED_LIMITS}
            path="cortex / Build the landing page / j_lost"
          />
        </ul>
        <ul className="mt-4">
          <PortRow
            l={{ port: 5173, address: "0.0.0.0", pid: 41, taskId: "t_1", jobId: "j_4k2m9x1a", url: "http://p5173.localhost:8792" }}
            jobs={[JOB({})]}
            apps={[]}
            path="cortex / Build the landing page / j_4k2m9x1a"
          />
          <PortRow
            l={{ port: 8000, address: "0.0.0.0", pid: 52, taskId: "t_1", jobId: "j_app0", url: "http://p8000.localhost:8792" }}
            jobs={[JOB({ id: "j_app0", name: "notes", port: 8000 })]}
            apps={[
              {
                id: "j_app0",
                name: "notes",
                port: 8000,
                projectId: "p_home",
                taskId: "t_1",
                taskTitle: "Build the landing page",
                command: "python3 -m http.server 8000 --bind 0.0.0.0",
                state: "running",
                startedAt: now - 3_600_000,
                restarts: 0,
                expiresAt: now + 7 * 86_400_000,
                url: "https://cortex-apps.tail1234.ts.net:10001",
                listening: { address: "0.0.0.0" },
              },
            ]}
            path="cortex / Build the landing page / j_app0"
          />
        </ul>
        <ul className="mt-4">
          <RunRow
            run={{
              id: "r1",
              taskId: "t_1",
              taskTitle: "Build the landing page",
              projectId: "p_home",
              trigger: "job",
              status: "running",
              createdAt: now - 12_000,
              finishedAt: null,
              tokensIn: 1200,
              tokensOut: 80,
            }}
            now={now}
            path="cortex / Build the landing page"
          />
          <RunRow
            run={{
              id: "r2",
              taskId: "t_2",
              taskTitle: "Summarize the newest emails",
              projectId: "p_home",
              trigger: "message",
              status: "done",
              createdAt: now - 3_600_000,
              finishedAt: now - 3_590_000,
              tokensIn: 5400,
              tokensOut: 610,
            }}
            now={now}
            path="cortex / Summarize the newest emails"
          />
          <RunRow
            run={{
              id: "r3",
              taskId: "t_3",
              taskTitle: "Compare three laptops",
              projectId: "p_r",
              trigger: "child",
              status: "error",
              createdAt: now - 86_400_000,
              finishedAt: now - 86_000_000,
              tokensIn: 300,
              tokensOut: 0,
            }}
            now={now}
            path="cortex / Research / Research laptops / Compare three laptops"
          />
        </ul>
        <Empty className="py-6" title="Nothing is running" detail="Runs and background jobs show here while they work." />
      </Section>
      <Section title="files and trash">
        <Tabs
          value={tab}
          onChange={setTab}
          options={[
            { value: "files", label: "Files" },
            { value: "trash", label: "Trash" },
          ]}
        />
        <ul className="mt-3">
          <TrashRow e={{ id: "x1", path: "projects/research", name: "research", type: "dir", size: 12_400_000, trashedAt: now - 7_200_000 }} path="cortex / Research" />
          <TrashRow e={{ id: "x2", path: "projects/home/shared/notes.md", name: "notes.md", type: "file", size: 2_310, trashedAt: now - 86_400_000 * 3 }} path="cortex / shared/notes.md" />
        </ul>
        <Empty className="py-6" title="Trash is empty" detail="Deleted files, tasks and projects land here." />
      </Section>
      <Section title="settings field, above recommended">
        <NumberField
          f={{ key: "jobsPerTask", label: "Background jobs per task", unit: "jobs", detail: "Starting more still works, with a warning in the tool result." }}
          value="25"
          recommended={10}
          onChange={() => {}}
        />
        <NumberField f={{ key: "trashDays", label: "Keep Trash for", unit: "days", detail: "Older items are removed for good." }} value="30" recommended={30} onChange={() => {}} />
      </Section>
      <Section title="bottom bar (narrow screens)">
        <div className="relative h-20 max-w-[390px] overflow-hidden rounded-2 border border-rule">
          <BottomBar preview />
        </div>
      </Section>
    </>
  );
}

const STEPS: ToolItem[] = [
  tool({ callId: "s1", tool: "read", args: { path: "package.json" }, state: "ok", output: "{}", startedAt: T, finishedAt: T + 30 }),
  tool({ callId: "s2", tool: "bash", args: { command: "ls -la" }, state: "ok", output: "total 8", startedAt: T + 40, finishedAt: T + 300 }),
  tool({ callId: "s3", tool: "bash", args: { command: "bun test" }, state: "error", output: "1 fail", startedAt: T + 310, finishedAt: T + 4200 }),
];

const WAITING = (t: Partial<ToolItem>): ToolItem =>
  tool({ callId: "w", tool: "bash", args: { command: "curl -s https://example.com | head -20 > page.html" }, state: "waiting", actionId: "a1", ...t });

const VIEW: TaskView = {
  seq: 9,
  epoch: 0,
  status: "running",
  run: { id: "r", trigger: "message", model: "gemma4:e2b" },
  usage: { input: 120, cached: 900, output: 340 },
  asks: ["a_1"],
  context: null,
  earlier: 0,
  live: { runId: "r", text: "Streaming text with a **bold** word and a price of $5 and $6, then math $x^2$", thinking: "" },
  items: [
    { kind: "user", seq: 1, text: "Summarize the three newest emails and draft replies." },
    ...STEPS.slice(0, 2),
    {
      kind: "assistant",
      seq: 4,
      text: "## Summary\n\n- Invoice from the landlord, due **Friday**\n- A meeting moved to `14:00`\n\n```ts\nconst total = 5 + 6;\n```\n\n$$\\int_0^1 x\\,dx = \\tfrac12$$",
    },
    { kind: "compact", seq: 5, summary: "- Read the three newest emails\n- Drafted two replies" },
    { kind: "notice", seq: 6, source: "system", text: "Stopped." },
    { kind: "error", seq: 7, text: "Ollama 500: model failed to load" },
  ],
};

const PARKED: TaskView = {
  ...VIEW,
  status: "waiting",
  live: null,
  items: [{ kind: "user", seq: 1, text: "Fetch the page and save it." }, WAITING({})],
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="font-mono text-1 text-ink-3">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** A slip whose item settles the way the server's events would after a decision. */
function GallerySlip({ item }: { item: ToolItem }) {
  const [current, setCurrent] = useState(item);
  return (
    <ApprovalItem
      item={current}
      onDecide={async (_id, d) => {
        await sleep(300);
        const decision = d === "approve" ? "approved" : "denied";
        setTimeout(
          () =>
            setCurrent(
              d === "approve"
                ? { ...current, state: "ok", decision, output: "done", startedAt: T, finishedAt: T + 800 }
                : { ...current, state: "error", decision, output: "The user denied this call." },
            ),
          200,
        );
        return decision;
      }}
    />
  );
}

function Slips() {
  const [round, setRound] = useState(0);
  return (
    <div key={round}>
      <GallerySlip item={WAITING({ callId: "g1" })} />
      <GallerySlip item={WAITING({ callId: "g2", tool: "write", args: { path: "notes/reply.md", content: "Hi,\n\nThanks for the invoice. Paid today.\n" } })} />
      <GallerySlip item={WAITING({ callId: "g3", tool: "edit", args: { path: "src/config.ts", old_text: "const port = 3000;", new_text: "const port = 8080;" } })} />
      <ApprovalItem
        item={WAITING({ callId: "g4", args: { command: "echo fails" } })}
        onDecide={async () => {
          await sleep(300);
          throw new Error("Cortex is unreachable. Check the connection and try again.");
        }}
      />
      <button type="button" onClick={() => setRound(round + 1)} className="press mt-2 h-8 rounded-1 px-2.5 text-2 text-ink-2">
        Reset slips
      </button>
    </div>
  );
}

function Toasts() {
  const toast = useToast();
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        className="press h-8 rounded-1 border border-rule-strong px-2.5 text-2"
        onClick={() => toast.add({ title: "Context compacted", description: "Earlier turns are now one summary." })}
      >
        Show a toast
      </button>
      <button
        type="button"
        className="press h-8 rounded-1 border border-rule-strong px-2.5 text-2"
        onClick={() => toast.add({ title: "Compaction failed", description: "Ollama 500: model failed to load", type: "error" })}
      >
        Show an error toast
      </button>
    </div>
  );
}

export function Gallery() {
  return (
    <div className="mx-auto max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] py-10">
      <div className="flex items-center justify-between">
        <h1 className="text-5 font-semibold">Gallery</h1>
        <TaskMenu
          taskId="gallery"
          path="cortex / Research / Gallery"
          live
          impact={{ tasks: 2, jobs: 3, runningJobs: 1, files: 14, bytes: 482_113 }}
          move={{
            projects: [
              { id: "p_home", slug: "home", name: "Home", isHome: true, mode: "strict", model: null },
              { id: "p_r", slug: "research", name: "Research", isHome: false, mode: "auto", model: null },
            ],
            current: "p_r",
            onMove: async () => {
              await sleep(300);
            },
          }}
          onStop={async () => {}}
          onCompact={async () => (await sleep(500), { compacted: false, reason: "Nothing to compact: only the latest turn is in context." })}
          onDelete={async () => {}}
        />
      </div>
      <Section title="states">
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {STATES.map((s) => (
            <StatusGlyph key={s} state={s} withWord />
          ))}
        </div>
        <div className="mt-6">
          {STATES.map((s) => (
            <Entry key={s} label={s} state={s}>
              <p className="text-3">An entry in the {s} state.</p>
            </Entry>
          ))}
        </div>
      </Section>
      <Section title="tool lines">
        {TOOLS.map((t) => (
          <ToolLine key={t.callId} item={t} live={t.state === "running" ? "resolving dependencies\ninstalled 214 packages\nbuilding" : undefined} />
        ))}
      </Section>
      <Section title="steps, folded">
        <Steps items={STEPS} />
      </Section>
      <Section title="approval slips">
        <Slips />
      </Section>
      <Section title="waiting for you">
        <nav aria-label="Tasks" className="mb-4 flex max-w-64 flex-col">
          <TaskRow task={{ id: "gallery-waiting", title: "Fetch the page and save it", status: "parked" }} />
          <TaskRow task={{ id: "gallery-done", title: "Summarize the newest emails", status: "done" }} />
        </nav>
        <Log view={PARKED} />
      </Section>
      <Section title="log">
        <Log view={VIEW} onRetry={async () => void (await sleep(400))} />
      </Section>
      <Section title="user entry: code, a long word and attached files">
        <UserEntry
          text={
            "What does this do?\n\n```ts\nconst total = items.reduce((sum, i) => sum + i.price, 0);\n```\n\nhttps://example.com/a/very/long/address/that/has/no/spaces/and/must/wrap/inside/the/block/on/a/phone\n\nAttached in the working folder: invoice-2026-11.pdf, notes (2).md"
          }
          folder="projects/home/t_g"
          onRetry={async () => void (await sleep(400))}
        />
      </Section>
      <Section title="user entry, retry fails">
        <UserEntry text="Draft a reply to the landlord." onRetry={async () => (await sleep(300), Promise.reject(new Error("That message is no longer in the task.")))} />
      </Section>
      <Section title="composer">
        <div className="space-y-3">
          <Composer placeholder="Reply" attach onSend={async () => {}} />
          <Composer
            placeholder="Fails"
            running
            onStop={() => {}}
            onSend={async () => {
              throw new Error("Cortex is unreachable. Check the connection and try again.");
            }}
          />
        </div>
      </Section>
      <Ownership />
      <FilesGallery />
      <AutoGallery />
      <UpdatesGallery />
      <Section title="toasts">
        <Toasts />
      </Section>
      <Section title="login">
        <div className="flex flex-wrap gap-10 rounded-2 border border-rule p-6">
          <LoginForm firstLogin onLogin={async () => (await sleep(300), Promise.reject(new Error("That password is not right.")))} />
          <LoginForm firstLogin={false} askCode onLogin={async () => (await sleep(300), Promise.reject(new Error("That code is not right. Codes change every 30 seconds.")))} />
        </div>
      </Section>
    </div>
  );
}
