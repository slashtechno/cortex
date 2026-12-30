// What reached a task from elsewhere: another task's message, a child's reply, a job's end, a schedule, and a compaction.
import { useId, useState, type ReactNode } from "react";
import { count, parseTaskMessage, startsTurn, type TaskItem } from "@cortex/shared";
import { Entry } from "../Entry.tsx";
import { Disclosure, FoldButton } from "../Fold.tsx";
import { Markdown } from "../Markdown.tsx";
import { TaskLink } from "../TaskLink.tsx";
import { Block } from "./CodeBlock.tsx";

export type Notice = Extract<TaskItem, { kind: "notice" }>;

export function CompactEntry({ summary, auto }: { summary: string; auto?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <Entry>
      <FoldButton open={open} onToggle={() => setOpen(!open)} controls={id}>
        {auto ? "Context was nearly full: compacted into a summary" : "Context compacted into a summary"}
      </FoldButton>
      <Disclosure open={open} id={id}>
        <div className="pt-2 text-3 text-ink-2">
          <Markdown text={summary} />
        </div>
      </Disclosure>
    </Entry>
  );
}

export function NoticeEntry({ item }: { item: Notice }) {
  if (item.nudge)
    return (
      <Entry label="system">
        <p className="text-2 text-ink-3">Asked the model to reply.</p>
      </Entry>
    );
  const message = item.source === "task" ? parseTaskMessage(item.text) : null;
  if (message)
    return (
      <Entry label="message" time={item.at}>
        <p className="text-2 text-ink-3">
          From <TaskLink path={`/t/${item.ref ?? message.taskId}`}>{message.title}</TaskLink>
        </p>
        <div className="pt-1 text-3 text-ink-2">
          <Markdown text={message.text} />
        </div>
      </Entry>
    );
  return (
    <Entry label={item.source} time={startsTurn(item) ? item.at : undefined}>
      <NoticeBody item={item} />
    </Entry>
  );
}

/** Several child tasks that ended together, as one entry with a line for each. */
export function ChildNotices({ items }: { items: Notice[] }) {
  return (
    <Entry label="child" time={items[0]!.at}>
      <p className="text-2 text-ink-3">{count(items.length, "child task")} ended</p>
      <ul className="mt-1 grid gap-1.5">
        {items.map((n) => (
          <li key={n.seq}>
            <NoticeBody item={n} />
          </li>
        ))}
      </ul>
    </Entry>
  );
}

/** The first line, with the quoted title of the child it names as the link to it. */
function firstLine(item: Notice, line: string): ReactNode {
  const from = line.indexOf('"');
  const to = line.lastIndexOf('"');
  if (item.source !== "child" || !item.ref || to <= from) return line;
  return (
    <>
      {line.slice(0, from)}
      <TaskLink path={`/t/${item.ref}`}>{line.slice(from + 1, to)}</TaskLink>
      {line.slice(to + 1)}
    </>
  );
}

const REST: Partial<Record<Notice["source"], string>> = { child: "Reply", schedule: "Instructions" };

/** A notice's first line; the rest opens below it. A schedule's list of what it found is its result, so it is open. */
function NoticeBody({ item }: { item: Notice }) {
  const [open, setOpen] = useState(!!item.found);
  const id = useId();
  const [first, ...rest] = item.text.split("\n");
  const more = rest.join("\n").trim();
  return (
    <>
      <p className="text-2 wrap-anywhere text-ink-2">{firstLine(item, first!.replace(/:$/, ""))}</p>
      {more && (
        <>
          <FoldButton open={open} onToggle={() => setOpen(!open)} controls={id} className="mt-1">
            {item.found ? "Found" : (REST[item.source] ?? "Output")}
          </FoldButton>
          <Disclosure open={open} id={id}>
            {REST[item.source] ? (
              <div className="pt-1 text-3 text-ink-2">
                <Markdown text={more} />
              </div>
            ) : (
              <Block label="output">{more}</Block>
            )}
          </Disclosure>
        </>
      )}
    </>
  );
}
