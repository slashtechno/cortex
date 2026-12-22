// A file beside the tree (in place of it on narrow screens): its header and actions over the preview its kind gets.
import type { ReactNode } from "react";
import { ChevronLeft, Download, X } from "lucide-react";
import type { ProjectSummary, TaskSummary } from "@cortex/shared";
import { api, ApiError } from "../../lib/api.ts";
import { bytes } from "../../lib/format.ts";
import { cn } from "../../lib/cn.ts";
import { baseName, filePath, parent } from "../../lib/files.ts";
import { buttonClass, IconButton } from "../Form.tsx";
import { Empty } from "../Page.tsx";
import { Preview, usePreviewText } from "./Preview.tsx";
import { FileMenu } from "./FileActions.tsx";
import { MiddleTruncate } from "../MiddleTruncate.tsx";

/** `onMoved`: the file was renamed or moved (its new path), or trashed (null). */
export function FilePreview({
  path,
  projects,
  tasks,
  onClose,
  onBack,
  onMoved,
  closeAlways,
  origin,
  line,
}: {
  /** A line to show, from a link such as app.py:12. */
  line?: number;
  /** Back to the folder view that holds the file, as the task's panel offers. */
  onBack?: () => void;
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
  const preview = usePreviewText(path, true);
  const gone = preview.error instanceof ApiError && preview.error.status === 404;
  return (
    <section aria-label={`Preview of ${name}`} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-14 shrink-0 items-center gap-2 border-b border-rule px-[var(--gutter)] py-2">
        {(onBack || !closeAlways) && (
          <IconButton icon={ChevronLeft} label={onBack ? "Back to folder" : "Back to files"} size="lg" onClick={onBack ?? onClose} className={cn("-ml-2", !onBack && "lg:hidden")} />
        )}
        <div className="min-w-0 flex-1">
          <MiddleTruncate text={name} className="text-3 font-medium" />
          <MiddleTruncate text={filePath(parent(path), projects, tasks)} className="font-mono text-1 text-ink-3" />
        </div>
        {preview.data && !gone && <span className="shrink-0 font-mono text-1 text-ink-3 tabular-nums max-sm:hidden">{bytes(preview.data.size)}</span>}
        {!gone && (
          <>
            <a href={api.rawUrl(path, true)} download aria-label="Download" title="Download" className={buttonClass("quiet", "sm")}>
              <Download size={14} strokeWidth={1.75} aria-hidden /> <span className="max-sm:hidden">Download</span>
            </a>
            <FileMenu path={path} isDir={false} projects={projects} tasks={tasks} onMoved={onMoved} />
          </>
        )}
        {closeAlways && <IconButton icon={X} label="Close" size="lg" onClick={onClose} className="-mr-2" />}
      </div>
      {origin && <div className="shrink-0 border-b border-rule px-[var(--gutter)] py-1.5 text-2 text-ink-3">{origin}</div>}
      <div className="min-h-0 flex-1 overflow-auto px-[var(--gutter)] py-4">
        {gone ? <Empty title="File not found" detail="It may have been moved or deleted." /> : <Preview path={path} line={line} />}
      </div>
    </section>
  );
}
