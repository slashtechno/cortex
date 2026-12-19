// Uploads under way: a mono line each with its progress, and the choice to make when the name is taken.
import { cn } from "../../lib/cn.ts";
import { iconClass } from "../Form.tsx";
import { X } from "lucide-react";
import type { Uploads } from "../../lib/uploads.ts";
import { MiddleTruncate } from "../MiddleTruncate.tsx";

const act = "press h-7 pointer-coarse:h-8 rounded-1 px-2 text-2 text-ink";

export function UploadList({ uploads }: { uploads: Uploads }) {
  if (!uploads.list.length) return null;
  return (
    <ul aria-label="Uploads" className="border-b border-rule px-3 py-1.5">
      {uploads.list.map((u) => (
        <li key={u.id} className="flex min-h-8 flex-wrap items-center gap-x-2 font-mono text-1">
          <MiddleTruncate text={u.name} className="flex-1 basis-40 text-ink-2" />
          {u.state === "sending" && <span className="text-ink-3 tabular-nums">{Math.round(u.fraction * 100)}%</span>}
          {u.state === "exists" && (
            <>
              <span className="text-signal-ink">already there</span>
              <button type="button" onClick={() => void uploads.replace(u)} className={act}>
                Replace
              </button>
              <button type="button" onClick={() => void uploads.keepBoth(u)} className={act}>
                Keep both
              </button>
            </>
          )}
          {u.state === "failed" && (
            <span role="alert" className="min-w-0 basis-full font-sans text-2 break-words text-fail sm:basis-auto">
              {u.error}
            </span>
          )}
          {u.state !== "sending" && (
            <button type="button" aria-label={`Dismiss ${u.name}`} onClick={() => uploads.dismiss(u)} className={cn(iconClass("sm"), "text-ink-3")}>
              <X size={14} strokeWidth={1.75} aria-hidden />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
