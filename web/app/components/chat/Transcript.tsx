import { useState } from "react";
import { Bot, Check, ChevronRight, Clock, FileText, Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import type { ChatItem } from "@cortex/shared";
import { Dot } from "../Dot.tsx";
import { cn } from "../../lib/cn.ts";
import { describeSteps, groupSteps, type Step } from "../../lib/groupSteps.ts";
import { fileUrl } from "../../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { Callout } from "../Callout.tsx";
import { Markdown } from "../Markdown.tsx";
import { Pill } from "../Pill.tsx";
import { lastTurnStart, openByDefault } from "../../lib/artifacts.ts";
import { ArtifactCard } from "./ArtifactCard.tsx";
import { UserMessageEditor, UserMessageTools } from "./UserMessageTools.tsx";

type Item<K extends ChatItem["kind"]> = Extract<ChatItem, { kind: K }>;

const TOOL_DOT = { running: "bg-running", done: "bg-success", error: "bg-destructive", blocked: "bg-warning", interrupted: "bg-muted-foreground" } as const;

const TOOL_LABEL = { running: "Running", done: "Done", error: "Failed", blocked: "Not run, needed approval", interrupted: "Interrupted" } as const;

/** The command a call stands for, as one line. */
export function summarizeArgs(name: string, args: unknown): string {
  const a = (args ?? {}) as Record<string, unknown>;
  if (name === "bash" && typeof a.command === "string") return a.command.split("\n")[0]!;
  const first = Object.values(a).find((v) => typeof v === "string") as string | undefined;
  return first?.split("\n")[0] ?? (Object.keys(a).length ? JSON.stringify(a) : "");
}

/** One line naming the tool and what it was asked to do; a shell command stands alone. */
export const callLabel = (name: string, args: unknown) => (name === "bash" ? summarizeArgs(name, args) || name : [name, summarizeArgs(name, args)].filter(Boolean).join(" "));

/** What goes in the mono block: the whole command for a shell call, the arguments for anything else. */
export function describeCall(name: string, args: unknown): string {
  const a = (args ?? {}) as Record<string, unknown>;
  if (name === "bash" && typeof a.command === "string") return a.command;
  return JSON.stringify(args ?? {}, null, 2);
}

// The near-black "stage" surface for anything a terminal would show.
function Stage({ children, className }: { children: string; className?: string }) {
  return (
    <pre
      className={cn(
        "max-h-72 overflow-auto rounded-lg bg-stage p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-stage-foreground",
        className
      )}
    >
      {children}
    </pre>
  );
}

function SecretPills({ names }: { names?: string[] }) {
  if (!names?.length) return null;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {names.map((n) => (
        <Pill key={n} className="font-mono" title="Secret passed to this command">
          {n}
        </Pill>
      ))}
    </span>
  );
}

function UserItem({ item, sessionId, rewindable, lastTurn }: { item: Item<"user">; sessionId: string; rewindable: boolean; lastTurn: boolean }) {
  const [editing, setEditing] = useState(false);
  if (item.source) {
    const Icon = item.source === "system" ? Info : Clock;
    return (
      <div className="flex items-start justify-center gap-2 px-4 text-center text-xs text-muted-foreground">
        <Icon className="mt-0.5 size-3.5 shrink-0" />
        <span className="line-clamp-2 max-w-prose">
          {item.source === "heartbeat" ? "Heartbeat: " : item.source === "scheduled" ? "Scheduled: " : ""}
          {item.text}
        </span>
      </div>
    );
  }
  return (
    <div className="group flex flex-col items-end gap-1.5">
      {item.attachments && item.attachments.length > 0 && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {item.attachments.map((a) =>
            a.kind === "image" ? (
              <a key={a.relPath} href={fileUrl(sessionId, "chat", a.relPath)} target="_blank" rel="noreferrer">
                <img src={fileUrl(sessionId, "chat", a.relPath)} alt={a.filename} className="max-h-40 rounded-lg border object-cover" />
              </a>
            ) : (
              <a
                key={a.relPath}
                href={fileUrl(sessionId, "chat", a.relPath, true)}
                className="focus-ring inline-flex max-w-full items-center gap-1.5 rounded-lg border bg-card px-2 py-1 text-xs hover:bg-muted"
              >
                <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{a.filename}</span>
              </a>
            )
          )}
        </div>
      )}
      {editing ? (
        <UserMessageEditor sessionId={sessionId} itemId={item.id} initial={item.text} hasAttachments={Boolean(item.attachments?.length)} onDone={() => setEditing(false)} />
      ) : (
        <>
          {item.text && <div className="max-w-[85%] rounded-2xl rounded-br-md bg-secondary px-3.5 py-2 text-sm break-words whitespace-pre-wrap">{item.text}</div>}
          {rewindable && <UserMessageTools sessionId={sessionId} itemId={item.id} lastTurn={lastTurn} onEdit={() => setEditing(true)} />}
        </>
      )}
    </div>
  );
}

function AssistantItem({ item }: { item: Item<"assistant"> }) {
  return (
    <div className="flex gap-3">
      <Bot className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <Markdown className="min-w-0 flex-1 text-sm">{item.text}</Markdown>
    </div>
  );
}

function ReasoningItem({ item }: { item: Item<"reasoning"> }) {
  return (
    <details className="group text-sm text-muted-foreground" open={item.streaming && undefined}>
      <summary className="focus-ring flex w-fit cursor-pointer list-none items-center gap-1.5 rounded text-xs select-none hover:text-foreground">
        <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
        {item.streaming ? "Thinking…" : "Thought"}
        {item.streaming && <LoaderCircle className="size-3 animate-spin" />}
      </summary>
      <div className="mt-1.5 ml-5 border-l pl-3 text-xs leading-relaxed break-words whitespace-pre-wrap">{item.text}</div>
    </details>
  );
}

function ToolItem({ item }: { item: Item<"tool"> }) {
  const [open, setOpen] = useState(false);
  const summary = summarizeArgs(item.name, item.args);
  const lastLine = item.status === "running" ? item.output?.trimEnd().split("\n").at(-1) : undefined;
  return (
    <div className="rounded-xl border bg-card text-sm">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="focus-ring flex w-full min-w-0 items-center gap-2 rounded-xl px-3 py-2 text-left hover:bg-muted/50"
      >
        <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <Dot color={TOOL_DOT[item.status]} pulse={item.status === "running"} label={TOOL_LABEL[item.status]} />
        <span className="shrink-0 font-medium">{item.name}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{summary}</span>
        {item.durationMs !== undefined && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{formatDuration(item.durationMs)}</span>}
      </button>
      {(item.secrets?.length || lastLine) && !open && (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-2 pl-9">
          <SecretPills names={item.secrets} />
          {lastLine && <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{lastLine}</span>}
        </div>
      )}
      {open && (
        <div className="stack gap-2 border-t p-3">
          <SecretPills names={item.secrets} />
          <Stage>{describeCall(item.name, item.args)}</Stage>
          {item.output ? (
            <Stage>{item.output}</Stage>
          ) : (
            <p className="text-xs text-muted-foreground">{item.status === "running" ? "No output yet." : "No output."}</p>
          )}
        </div>
      )}
    </div>
  );
}

function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`;
}

function SettledApproval({ item }: { item: Item<"approval"> }) {
  const approved = item.state === "approved";
  return (
    <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
      {approved ? <Check className="size-3.5 text-success" /> : <X className="size-3.5 text-destructive" />}
      <span className="min-w-0 truncate">
        {approved ? "Approved" : "Declined"}: <span className="font-mono">{callLabel(item.tool, item.args)}</span>
      </span>
    </div>
  );
}

function ApprovalCard({
  item,
  busy,
  onDecide,
}: {
  item: Item<"approval">;
  busy: boolean;
  onDecide: (approvalId: string, answer: "approve" | "reject") => void;
}) {
  const takeover = item.tool === "browser_request_takeover";
  return (
    <Callout
      tone="warn"
      title={takeover ? "The agent needs you in the browser" : "Approval needed"}
      actions={
        <>
          <Button size="sm" disabled={busy} onClick={() => onDecide(item.approvalId, "approve")}>
            {takeover ? "I'm done" : "Approve"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onDecide(item.approvalId, "reject")}>
            Decline
          </Button>
        </>
      }
    >
      <p className="text-muted-foreground">{item.reason}</p>
      {!takeover && <Stage className="mt-2 max-h-48">{item.tool === "bash" ? describeCall(item.tool, item.args) : `${item.tool}\n${describeCall(item.tool, item.args)}`}</Stage>}
      <SecretPills names={item.secrets} />
    </Callout>
  );
}

function SummaryItem({ item }: { item: Item<"summary"> }) {
  return (
    <details className="group rounded-xl border border-dashed px-3 py-2 text-sm text-muted-foreground">
      <summary className="focus-ring flex cursor-pointer list-none items-center gap-1.5 rounded text-xs select-none hover:text-foreground">
        <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
        Earlier messages were summarized
      </summary>
      <div className="mt-2 text-xs leading-relaxed whitespace-pre-wrap">{item.text}</div>
    </details>
  );
}

// Thinking and tool calls between two messages, folded to one line. It stays open while it is the latest thing and the agent is working, so it does not flicker between steps.
function StepsGroup({ steps, live }: { steps: Step[]; live: boolean }) {
  const [manual, setManual] = useState<boolean | null>(null);
  const open = manual ?? live;
  return (
    <div className="stack gap-2">
      <button
        type="button"
        onClick={() => setManual(!open)}
        aria-expanded={open}
        className="focus-ring flex w-fit items-center gap-1.5 rounded text-xs text-muted-foreground select-none hover:text-foreground"
      >
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        {live ? "Working…" : describeSteps(steps)}
        {live && <LoaderCircle className="size-3 animate-spin" />}
      </button>
      {open && (
        <div className="stack gap-2 border-l pl-3">
          {steps.map((step) =>
            step.kind === "reasoning" ? (
              <ReasoningItem key={step.id} item={step} />
            ) : step.kind === "tool" ? (
              <ToolItem key={step.id} item={step} />
            ) : (
              <SettledApproval key={step.id} item={step} />
            )
          )}
        </div>
      )}
    </div>
  );
}

const isPending = (item: ChatItem): item is Item<"approval"> => item.kind === "approval" && item.state === "pending";

/** Calls waiting on the user, docked by the composer so they are in view whatever the transcript has moved on to. */
export function PendingApprovals({
  items,
  busy,
  onDecide,
}: {
  items: ChatItem[];
  busy: boolean;
  onDecide: (approvalId: string, answer: "approve" | "reject") => void;
}) {
  const pending = items.filter(isPending);
  if (pending.length === 0) return null;
  return (
    <div className="mx-auto grid max-h-[45vh] w-full max-w-3xl gap-2 overflow-y-auto px-4 pb-3">
      {pending.map((item) => (
        <ApprovalCard key={item.id} item={item} busy={busy} onDecide={onDecide} />
      ))}
    </div>
  );
}

export function Transcript({
  sessionId,
  items,
  running,
  rewindable,
  onResume,
  onOpenArtifact,
}: {
  sessionId: string;
  items: ChatItem[];
  running: boolean;
  /** Whether the chat is between runs, so its messages can be edited or retried. */
  rewindable: boolean;
  onResume: () => void;
  onOpenArtifact: (id: string) => void;
}) {
  // Calls waiting on the user are shown by PendingApprovals.
  const visible = items.filter((i) => !isPending(i));
  const blocks = groupSteps(visible);
  const lastUser = visible.findLastIndex((i) => i.kind === "user" && !i.source);
  const turnStart = lastTurnStart(visible);
  // A compaction summary stands in for the turns before it, so those cannot be rewound.
  const lastSummary = visible.findLastIndex((i) => i.kind === "summary");
  return (
    <div className="mx-auto stack w-full max-w-3xl gap-4 px-4 py-6">
      {blocks.map((block, n) => {
        if (block.kind === "steps") return <StepsGroup key={block.id} steps={block.steps} live={running && blocks.slice(n + 1).every((b) => b.kind === "artifacts")} />;
        if (block.kind === "artifacts")
          return <ArtifactCard key={block.id} sessionId={sessionId} artifacts={block.artifacts} defaultOpen={openByDefault(block.index, turnStart)} onOpen={onOpenArtifact} />;
        const { item, index: i } = block;
        switch (item.kind) {
          case "user":
            return <UserItem key={item.id} item={item} sessionId={sessionId} rewindable={rewindable && i > lastSummary} lastTurn={i === lastUser} />;
          case "assistant":
            return <AssistantItem key={item.id} item={item} />;
          case "note":
            return (
              <p
                key={item.id}
                className={cn("flex items-center justify-center gap-1.5 text-xs", item.tone === "warn" ? "text-warning" : "text-muted-foreground")}
              >
                {item.tone === "warn" ? <TriangleAlert className="size-3.5" /> : <Info className="size-3.5" />}
                {item.text}
              </p>
            );
          case "error":
            return (
              <Callout
                key={item.id}
                tone="error"
                title="The run stopped with an error"
                actions={
                  i === visible.length - 1 ? (
                    <Button size="sm" variant="outline" onClick={onResume}>
                      Resume
                    </Button>
                  ) : undefined
                }
              >
                {item.message}
              </Callout>
            );
          case "summary":
            return <SummaryItem key={item.id} item={item} />;
        }
      })}
    </div>
  );
}
