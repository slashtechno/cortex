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
import { TaskRow } from "../components/Shell.tsx";
import { Log } from "./Task.tsx";

const STATES: State[] = ["running", "waiting", "failed", "done", "staged", "idle"];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const T = 1_700_000_000_000;

const tool = (o: Partial<ToolItem> & Pick<ToolItem, "callId" | "tool" | "args" | "state">): ToolItem => ({ kind: "tool", seq: 2, ...o });

const TOOLS: ToolItem[] = [
  tool({ callId: "t1", tool: "bash", args: { command: "npm test" }, state: "queued" }),
  tool({ callId: "t2", tool: "bash", args: { command: "bun install && bun run build" }, state: "running", startedAt: T }),
  tool({ callId: "t3", tool: "read", args: { path: "src/index.ts" }, state: "ok", output: "export const x = 1;", startedAt: T, finishedAt: T + 40, gate: { verdict: "run", by: "mode", reason: "Reads run without asking." } }),
  tool({ callId: "t4", tool: "bash", args: { command: "cat missing.txt" }, state: "error", output: "cat: missing.txt: No such file or directory\n[Exit code 1]", startedAt: T, finishedAt: T + 1200 }),
  tool({ callId: "t5", tool: "bash", args: { command: "git push origin main" }, state: "error", maybeRan: true, decision: "approved", output: "Cortex restarted while this was running.", startedAt: T }),
  tool({ callId: "t6", tool: "bash", args: { command: "rm -rf build" }, state: "error", decision: "denied", actionId: "a6", output: "The user denied this call." }),
  tool({ callId: "t7", tool: "write", args: { path: "notes/plan.md", content: "# Plan" }, state: "error", decision: "expired", actionId: "a7", output: "Not run: a new message arrived first." }),
];

const STEPS: ToolItem[] = [
  tool({ callId: "s1", tool: "read", args: { path: "package.json" }, state: "ok", output: "{}", startedAt: T, finishedAt: T + 30 }),
  tool({ callId: "s2", tool: "bash", args: { command: "ls -la" }, state: "ok", output: "total 8", startedAt: T + 40, finishedAt: T + 300 }),
  tool({ callId: "s3", tool: "bash", args: { command: "bun test" }, state: "error", output: "1 fail", startedAt: T + 310, finishedAt: T + 4200 }),
];

const WAITING = (t: Partial<ToolItem>): ToolItem => tool({ callId: "w", tool: "bash", args: { command: "curl -s https://example.com | head -20 > page.html" }, state: "waiting", actionId: "a1", ...t });

const VIEW: TaskView = {
  seq: 9,
  epoch: 0,
  status: "running",
  run: { id: "r", trigger: "message", model: "gemma4:e2b" },
  usage: { input: 120, cached: 900, output: 340 },
  live: { runId: "r", text: "Streaming text with a **bold** word and a price of $5 and $6, then math $x^2$", thinking: "" },
  items: [
    { kind: "user", seq: 1, text: "Summarize the three newest emails and draft replies." },
    ...STEPS.slice(0, 2),
    { kind: "assistant", seq: 4, text: "## Summary\n\n- Invoice from the landlord, due **Friday**\n- A meeting moved to `14:00`\n\n```ts\nconst total = 5 + 6;\n```\n\n$$\\int_0^1 x\\,dx = \\tfrac12$$" },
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
        setTimeout(() => setCurrent(d === "approve" ? { ...current, state: "ok", decision, output: "done", startedAt: T, finishedAt: T + 800 } : { ...current, state: "error", decision, output: "The user denied this call." }), 200);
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
      <button type="button" className="press h-8 rounded-1 border border-rule-strong px-2.5 text-2" onClick={() => toast.add({ title: "Context compacted", description: "Earlier turns are now one summary." })}>
        Show a toast
      </button>
      <button type="button" className="press h-8 rounded-1 border border-rule-strong px-2.5 text-2" onClick={() => toast.add({ title: "Compaction failed", description: "Ollama 500: model failed to load", type: "error" })}>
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
        <TaskMenu path="home / Gallery" live onStop={async () => {}} onCompact={async () => (await sleep(500), { compacted: false, reason: "Nothing to compact: only the latest turn is in context." })} onDelete={async () => {}} />
      </div>
      <Section title="states">
        <div className="flex flex-wrap gap-x-6 gap-y-2">{STATES.map((s) => <StatusGlyph key={s} state={s} withWord />)}</div>
        <div className="mt-6">
          {STATES.map((s) => (
            <Entry key={s} label={s} state={s}>
              <p className="text-3">An entry in the {s} state.</p>
            </Entry>
          ))}
        </div>
      </Section>
      <Section title="tool lines">
        {TOOLS.map((t) => <ToolLine key={t.callId} item={t} live={t.state === "running" ? "resolving dependencies\ninstalled 214 packages\nbuilding" : undefined} />)}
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
      <Section title="user entry, retry fails">
        <UserEntry text="Draft a reply to the landlord." onRetry={async () => (await sleep(300), Promise.reject(new Error("That message is no longer in the task.")))} />
      </Section>
      <Section title="composer">
        <div className="space-y-3">
          <Composer placeholder="Reply" onSend={async () => {}} />
          <Composer placeholder="Fails" running onStop={() => {}} onSend={async () => { throw new Error("Cortex is unreachable. Check the connection and try again."); }} />
        </div>
      </Section>
      <Section title="toasts">
        <Toasts />
      </Section>
      <Section title="login">
        <div className="flex flex-wrap gap-10 rounded-2 border border-rule p-6">
          <LoginForm firstLogin onLogin={async () => (await sleep(300), Promise.reject(new Error("That password is not right.")))} />
        </div>
      </Section>
    </div>
  );
}
