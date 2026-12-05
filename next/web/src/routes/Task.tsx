// A task's log: entries down one column, state on the rail, the composer pinned below.
import { Link, useNavigate, useParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useStickToBottom } from "use-stick-to-bottom";
import { ArrowDown, ChevronLeft, Trash2 } from "lucide-react";
import type { TaskItem, TaskView } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useLiveView } from "../components/Shell.tsx";
import { Composer } from "../components/Composer.tsx";
import { Entry, Measure } from "../components/Entry.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { StatusGlyph } from "../components/Status.tsx";
import { Confirm } from "../components/Confirm.tsx";

export function LogItem({ item }: { item: TaskItem }) {
  switch (item.kind) {
    case "user":
      return <Entry label="you"><p className="whitespace-pre-wrap text-4 md:text-3 font-medium">{item.text}</p></Entry>;
    case "assistant":
      return <Entry state="done"><Markdown text={item.text} /></Entry>;
    case "tool":
      return (
        <Entry label="tool" state={item.state === "running" ? "running" : item.state === "error" ? "failed" : "done"}>
          <p className="font-mono text-2 text-ink-2">{item.tool} {item.output && <span className="text-ink-3">· {item.output}</span>}</p>
        </Entry>
      );
    case "notice":
      return <Entry label={item.source}><p className="text-2 text-ink-2">{item.text}</p></Entry>;
    case "error":
      return (
        <Entry label="error" state="failed">
          <p className="flex items-start gap-2 text-3 text-fail"><StatusGlyph state="failed" />{item.text}</p>
        </Entry>
      );
  }
}

export function Log({ view }: { view: TaskView }) {
  return (
    <>
      {view.items.map((item, i) => <LogItem key={`${item.seq}:${i}`} item={item} />)}
      {view.run && (
        <Entry label={<span className="text-ink-2">run</span>} state="running">
          {view.live?.text ? (
            <Markdown text={view.live.text} streaming />
          ) : (
            <p className="text-2 text-ink-2">{view.live?.thinking ? "Thinking" : "Running"} <Measure>{view.run.model}</Measure></p>
          )}
        </Entry>
      )}
    </>
  );
}

export function Task() {
  const { taskId = "" } = useParams();
  const { view } = useLiveView();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { scrollRef, contentRef, isAtBottom, scrollToBottom } = useStickToBottom({ initial: "instant", resize: "instant" });

  async function remove() {
    await api.deleteTask(taskId);
    await qc.invalidateQueries({ queryKey: ["tasks"] });
    navigate("/");
  }

  return (
    <div className="relative flex h-dvh flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-rule px-[var(--gutter)]">
        <Link to="/" aria-label="Tasks" className="press -ml-2 inline-flex size-9 items-center justify-center rounded-1 text-ink-2 md:hidden">
          <ChevronLeft size={18} strokeWidth={1.75} aria-hidden />
        </Link>
        <p className="min-w-0 flex-1 truncate font-mono text-1 text-ink-3">home / {taskId.slice(-8)}</p>
        {view && <Measure>{view.usage.input + view.usage.cached} in · {view.usage.output} out</Measure>}
        <Confirm
          title="Delete task"
          path={`home / ${taskId.slice(-8)}`}
          detail="Deletes the task, its log and its runs. This cannot be undone."
          action="Delete"
          onConfirm={remove}
          trigger={
            <button aria-label="Delete task" className="press inline-flex size-9 items-center justify-center rounded-1 text-ink-2">
              <Trash2 size={16} strokeWidth={1.75} aria-hidden />
            </button>
          }
        />
      </header>
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto">
        <div ref={contentRef} className="mx-auto w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pt-6 pb-4">
          {view ? <Log view={view} /> : <p className="py-10 text-center text-2 text-ink-3">Loading</p>}
        </div>
      </div>
      {!isAtBottom && (
        <button onClick={() => scrollToBottom()} className="press absolute bottom-28 left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-2 border border-rule-strong bg-raised px-3 py-1.5 text-2 shadow-float">
          <ArrowDown size={14} strokeWidth={1.75} aria-hidden /> Jump to latest
        </button>
      )}
      <div className="mx-auto grid w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pb-[max(1rem,env(safe-area-inset-bottom))] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]">
        <div className="max-md:hidden" />
        <Composer
          placeholder="Reply"
          running={!!view?.run}
          onSend={(text) => api.send(taskId, text, crypto.randomUUID())}
          onStop={() => void api.stop(taskId)}
        />
      </div>
    </div>
  );
}
