// A call's arguments as a preview for its kind (a command, a file, a change, a message, a schedule), and as sent on demand.
import { Fragment, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { connectionTool, continuesHere, describeTiming, isBrowserTool, mailCall, type MailCall, type ToolItem } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { count } from "../../lib/format.ts";
import { messageChange, nameOf, type MessageNames } from "../../lib/messages.ts";
import { useZone } from "../../lib/time.ts";
import { Code } from "../code/Code.tsx";
import { Words } from "../CopyButton.tsx";
import { Disclosure, FoldButton } from "../Fold.tsx";
import { Block, CodeBlock, codeBox, Pre } from "./CodeBlock.tsx";

/** `names`: what the user knows mail messages by, where the task's searches are at hand. */
export function ToolArgs({ item, names }: { item: ToolItem; names?: MessageNames }) {
  const a = item.args;
  if (item.tool === "bash")
    return (
      <CodeBlock label="command" copy={String(a.command ?? "")}>
        <Pre>
          <Words>{String(a.command ?? "")}</Words>
        </Pre>
      </CodeBlock>
    );
  const mail = mailCall(item);
  if (mail) return <MailArgs mail={mail} nameOf={(id) => nameOf(connectionTool(item.tool)?.connection, id, names)} />;
  const messages = messageChange(item);
  if (messages)
    return (
      <ul className="mt-2 max-h-72 overflow-y-auto">
        {messages.ids.map((id) => (
          <li key={id} className="py-0.5 text-2 break-words text-ink">
            {nameOf(messages.connection, id, names)}
          </li>
        ))}
      </ul>
    );
  if (item.tool === "write")
    return (
      <CodeBlock label={`content · ${String(a.path ?? "")}`} copy={String(a.content ?? "")}>
        <Code name={String(a.path ?? "")} text={String(a.content ?? "")} />
      </CodeBlock>
    );
  if (item.tool === "schedule") return <ScheduleArgs a={a} />;
  if (item.tool === "schedule_edit") return <ScheduleEditArgs a={a} waiting={item.state === "waiting" || item.state === "staged"} />;
  if (item.tool === "edit")
    return (
      <CodeBlock label={`change · ${String(a.path ?? "")}`} copy={String(a.new_text ?? "")}>
        {/* A fragment, not the file: its line numbers would mislead, and each side ends a line so no end-of-file note shows. */}
        <Code name={String(a.path ?? "")} before={`${String(a.old_text ?? "")}\n`} text={`${String(a.new_text ?? "")}\n`} numbers={false} />
      </CodeBlock>
    );
  // A read names its file in the line; its output is the file, shown below.
  if (item.tool === "read") return null;
  // A click names its element in the line, as the page does; what a step types or sends stays in view.
  if (isBrowserTool(item.tool) && item.target?.element && Object.keys(a).every((k) => k === "action" || k === "target")) return null;
  return <Block label="arguments">{JSON.stringify(a, null, 2)}</Block>;
}

/** The arguments each card shows in full, in its title or its preview; a call with only these needs no raw view. Schedules and mail are reformatted, so they always offer one. */
const SHOWN: Record<string, string[]> = { bash: ["command", "name", "port", "background"], write: ["path", "content"], edit: ["path", "old_text", "new_text"] };

/** The arguments as sent, behind a toggle, for a call whose preview reformats them or leaves some out. */
export function RawArgs({ item }: { item: ToolItem }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const shown = SHOWN[item.tool];
  const reformatted = item.tool.startsWith("schedule") || !!mailCall(item) || messageChange(item)?.whole === false;
  if (shown ? Object.keys(item.args).every((k) => shown.includes(k)) : !reformatted) return null;
  return (
    <div className="mt-2">
      {/* The box around it has no margin for the chevron to hang in. */}
      <FoldButton open={open} onToggle={() => setOpen(!open)} controls={id} className="ml-0">
        Arguments as sent
      </FoldButton>
      <Disclosure open={open} id={id}>
        <div className={`${codeBox} max-h-72`}>
          <Pre>{JSON.stringify(item.args, null, 2)}</Pre>
        </div>
      </Disclosure>
    </div>
  );
}

/** A message as it will go out: every recipient, the subject, the files and the whole body. */
function MailArgs({ mail, nameOf }: { mail: MailCall; nameOf: (id: string) => string }) {
  const rows: [string, string | undefined][] = [
    ["to", mail.verb === "deliver_to_self" ? "your Inbox" : mail.to],
    ["cc", mail.cc],
    ["bcc", mail.bcc],
    ["subject", mail.subject],
    ["replies to", mail.replyTo && nameOf(mail.replyTo)],
    ["forwards", mail.forward && `${nameOf(mail.forward)}, with its text and attachments`],
    ["attached", mail.attach?.join(", ")],
  ];
  return (
    <>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1">
        {rows.map(([k, v]) =>
          v ? (
            <Fragment key={k}>
              <dt className="font-mono text-1 text-ink-3">{k}</dt>
              <dd className="min-w-0 text-3 break-words text-ink">{v}</dd>
            </Fragment>
          ) : null,
        )}
      </dl>
      <Block label="body">{mail.body}</Block>
    </>
  );
}

/** When a schedule call runs, in the words its row will use: "Every Monday at 09:00", "In 30 minutes". */
function scheduleWhen(a: Record<string, unknown>, zone: string): string {
  // A repeat wins over a start time given with it, as the tool reads it.
  if (a.every_minutes != null) return describeTiming({ kind: "every", minutes: Number(a.every_minutes) }, zone);
  if (a.cron != null) return describeTiming({ kind: "cron", expr: String(a.cron) }, zone);
  if (a.in_minutes != null) return `In ${count(Number(a.in_minutes), "minute")}`;
  const at = Date.parse(String(a.at));
  return Number.isFinite(at) ? describeTiming({ kind: "once", at }, zone) : String(a.at ?? "");
}

/** A schedule call: when it runs, then what it does; the title is the card's own. */
function ScheduleArgs({ a }: { a: Record<string, unknown> }) {
  const zone = useZone();
  return (
    <Block label={`${scheduleWhen(a, zone)} · ${continuesHere(a) ? "Continues this task" : "Runs as its own task"}`}>
      {[a.instruction, a.filter && `Filter: ${a.filter}`].filter(Boolean).map(String).join("\n\n") || "(no instruction)"}
    </Block>
  );
}

/** A change to a schedule: only what will differ; for any other action that waits, what the schedule does. Its title is the card's own. */
function ScheduleEditArgs({ a, waiting }: { a: Record<string, unknown>; waiting: boolean }) {
  const zone = useZone();
  const schedules = useQuery({ queryKey: ["schedules"], queryFn: api.schedules, enabled: waiting && a.action !== "change" });
  if (a.action !== "change") {
    const w = waiting && schedules.data?.find((x) => x.id === a.id);
    return w ? <Block label={w.timingText}>{[w.instruction, w.filter && `Filter: ${w.filter}`, w.source && `Source: ${JSON.stringify(w.source)}`].filter(Boolean).join("\n\n")}</Block> : null;
  }
  const timed = [a.every_minutes, a.cron, a.in_minutes, a.at].some((v) => v != null);
  const changes = [
    ["New title", a.new_title],
    ["When", timed ? scheduleWhen(a, zone) : undefined],
    ["Instruction", a.instruction],
    ["Filter", a.filter],
    ["Source", a.source && JSON.stringify(a.source)],
  ].filter(([, v]) => v !== undefined);
  if (!changes.length) return null;
  return <Block label="changes to">{changes.map(([k, v]) => `${k}: ${v || "(none)"}`).join("\n\n")}</Block>;
}
