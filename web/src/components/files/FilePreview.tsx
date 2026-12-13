// A file beside the tree (in place of it on narrow screens): an image, rendered markdown, text, or a note when there is no preview.
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, Download, X } from "lucide-react";
import type { FilePreview as PreviewData, ProjectSummary, TaskSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { bytes } from "../../lib/format.ts";
import { cn } from "../../lib/cn.ts";
import { baseName, filePath, isImage, isMarkdown } from "../../lib/files.ts";
import { Markdown } from "../Markdown.tsx";
import { Empty } from "../Page.tsx";
import { FormError } from "../Form.tsx";
import { FileMenu } from "./FileActions.tsx";

function PreviewBody({ name, src, data, error }: { name: string; src: string; data?: PreviewData; error?: Error | null }) {
  if (isImage(name)) return <img src={src} alt={name} className="max-w-full rounded-1 border border-rule" />;
  if (error) return <FormError error={error} />;
  if (!data) return <p className="text-2 text-ink-3">Loading</p>;
  if (data.binary) return <Empty title="No preview for this file" detail="Download it to open it." />;
  return (
    <>
      {isMarkdown(name) ? (
        <div className="max-w-[var(--measure)] text-3">
          <Markdown text={data.text} />
        </div>
      ) : (
        <pre className="font-mono text-1 leading-relaxed whitespace-pre-wrap break-words text-ink-2">{data.text}</pre>
      )}
      {data.truncated && <p className="mt-3 font-mono text-1 text-ink-3">Showing the first {bytes(data.text.length)}. Download the file for all of it.</p>}
    </>
  );
}

/** `onMoved`: the file was renamed or moved (its new path), or trashed (null). */
export function FilePreview({
  path,
  projects,
  tasks,
  onClose,
  onMoved,
  closeAlways,
  origin,
}: {
  path: string;
  /** Where the file came from, such as the step of a task that wrote it. */
  origin?: ReactNode;
  projects: ProjectSummary[];
  tasks: TaskSummary[];
  onClose: () => void;
  onMoved: (to: string | null) => void;
  /** Show the close button at every width, as the task's panel does. */
  closeAlways?: boolean;
}) {
  const name = baseName(path);
  const preview = useQuery({ queryKey: ["preview", path], queryFn: () => api.preview(path), enabled: !isImage(name), retry: false });
  return (
    <section aria-label={`Preview of ${name}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-14 items-center gap-2 border-b border-rule px-[var(--gutter)] py-2">
        <button
          type="button"
          onClick={onClose}
          aria-label={closeAlways ? "Close" : "Back to files"}
          className={cn("press -ml-2 inline-flex size-9 shrink-0 items-center justify-center rounded-1 text-ink-2", !closeAlways && "lg:hidden")}
        >
          <ChevronLeft size={18} strokeWidth={1.75} aria-hidden className={cn(closeAlways && "xl:hidden")} />
          {closeAlways && <X size={18} strokeWidth={1.75} aria-hidden className="max-xl:hidden" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-3 font-medium">{name}</p>
          <p className="truncate font-mono text-1 text-ink-3" title={filePath(path, projects, tasks)}>
            {filePath(path, projects, tasks)}
          </p>
        </div>
        {preview.data && <span className="shrink-0 font-mono text-1 text-ink-3 tabular-nums max-sm:hidden">{bytes(preview.data.size)}</span>}
        <a href={api.rawUrl(path, true)} download aria-label="Download" className="press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-1 px-2.5 text-2 text-ink-2">
          <Download size={14} strokeWidth={1.75} aria-hidden /> <span className="max-sm:hidden">Download</span>
        </a>
        <FileMenu path={path} isDir={false} projects={projects} tasks={tasks} onMoved={onMoved} />
      </div>
      {origin && <div className="border-b border-rule px-[var(--gutter)] py-1.5 text-2 text-ink-3">{origin}</div>}
      <div className="min-h-0 flex-1 overflow-auto px-[var(--gutter)] py-4">
        <PreviewBody name={name} src={api.rawUrl(path)} data={preview.data} error={preview.error} />
      </div>
    </section>
  );
}
