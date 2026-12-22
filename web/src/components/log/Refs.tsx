// What a call left behind, under its line: the job or child task it started, the task it read, the files it changed.
import { useId, useMemo, useState } from "react";
import { Link } from "react-router";
import { taskRef, taskSeq, type ToolItem } from "@cortex/shared";
import { shortNames } from "../../lib/files.ts";
import { count } from "../../lib/format.ts";
import { taskTitle, useTasks } from "../../lib/ownership.ts";
import { useFileLinks } from "../../lib/panel.ts";
import { toolView } from "../../lib/toolView.ts";
import { FileLink } from "../FileLink.tsx";
import { Disclosure, FoldButton } from "../Fold.tsx";
import { JobLogTail, StopButton } from "../JobLog.tsx";

// Names shown on the line before "N more", which lists the rest.
const MAX_FILES = 3;

/** The job a call started: its output on demand, and Stop while it runs. */
function JobRef({ job }: { job: NonNullable<ToolItem["job"]> }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const running = job.state === "running";
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3">
        <FoldButton open={open} onToggle={() => setOpen(!open)} controls={id}>
          Log
        </FoldButton>
        {running && <StopButton ids={[job.id]} job />}
      </div>
      <Disclosure open={open} id={id}>
        {open && <JobLogTail id={job.id} running={running} />}
      </Disclosure>
    </div>
  );
}

/** The task a call sent to or read, and where a read started. */
function taskLink(item: ToolItem): { id: string; seq: number | null; verb: string } | null {
  const ref = String(item.args.task ?? "");
  if (item.tool === "message_task") return { id: taskRef(ref), seq: null, verb: "Sent to" };
  if (item.tool === "read_task") return { id: taskRef(ref), seq: typeof item.args.from === "number" ? item.args.from || null : taskSeq(ref), verb: "Read" };
  return null;
}

export function Refs({ item }: { item: ToolItem }) {
  const links = useFileLinks();
  // The file a write or edit names is already the line's link; only others it changed are listed.
  const own = toolView(item, links?.folder).path;
  const files = useMemo(() => (item.filesChanged ?? []).filter((f) => f !== own), [item.filesChanged, own]);
  const [allFiles, setAllFiles] = useState(false);
  const names = useMemo(() => shortNames(files), [files]);
  const tasks = useTasks();
  const child = item.child && tasks.data?.find((t) => t.id === item.child!.id);
  const watch = links && item.tool === "browser" && item.state === "running";
  const other = item.state === "ok" ? taskLink(item) : null;
  const otherTitle = other && taskTitle(tasks.data?.find((t) => t.id === other.id));
  if (!item.job && !item.child && !files.length && !watch && !other) return null;
  return (
    <div className="flex flex-col gap-0.5 pb-1 pl-5.5 font-mono text-1 text-ink-3">
      {watch && (
        <button type="button" onClick={links.browser} className="w-fit underline-offset-2 hover:underline">
          Live view
        </button>
      )}
      {item.job && <JobRef job={item.job} />}
      {item.child && (
        <div className="flex min-w-0 items-center gap-x-3">
          <Link to={`/t/${item.child.id}`} className="min-w-0 truncate underline-offset-2 hover:underline">
            {child && child.title !== item.args.title ? `Child task · ${taskTitle(child)}` : "Open child task"}
          </Link>
          {item.child.state === "running" && <StopButton ids={[item.child.id]} />}
        </div>
      )}
      {item.child?.state === "running" && child?.step && (
        // What the child is doing now, from the task list that every task event refreshes.
        <span className="min-w-0 truncate text-ink-3">
          {toolView({ tool: child.step.tool, args: {}, state: "running" }).verb} {child.step.subject}
        </span>
      )}
      {other && (
        <Link to={`/t/${other.id}${other.seq === null ? "" : `#${other.seq}`}`} className="w-fit max-w-full min-w-0 truncate underline-offset-2 hover:underline">
          {other.verb} "{otherTitle}"{other.seq === null ? "" : ` from #${other.seq}`}
        </Link>
      )}
      {files.length > 0 && (
        // The toggle sits outside the truncated names, so a narrow screen never hides it.
        <div className="flex min-w-0 items-baseline gap-1.5">
          <p className={allFiles ? "min-w-0 break-words" : "min-w-0 truncate"}>
            {count(files.length, "file")} changed ·{" "}
            {(allFiles ? files : files.slice(0, MAX_FILES)).map((f, i) => (
              <span key={f}>
                {i > 0 && ", "}
                <FileLink path={f} className="underline-offset-2 hover:underline">
                  {names.get(f)}
                </FileLink>
              </span>
            ))}
          </p>
          {files.length > MAX_FILES && (
            <button type="button" aria-expanded={allFiles} onClick={() => setAllFiles(!allFiles)} className="shrink-0 underline-offset-2 hover:underline">
              {allFiles ? "Fewer" : `${files.length - MAX_FILES} more`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
