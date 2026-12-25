// Uploads under way: each file with its progress, and the choice to make when the name is taken.
import { X } from "lucide-react";
import { STORED, useStored } from "../../lib/stored.ts";
import { dismissUpload, sendUpload } from "../../lib/uploads.ts";
import { Button, IconButton } from "../Form.tsx";
import { MiddleTruncate } from "../MiddleTruncate.tsx";

export function UploadList() {
  const [uploads] = useStored(STORED.uploads);
  if (!uploads.length) return null;
  return (
    <ul aria-label="Uploads" className="max-h-60 shrink-0 overflow-y-auto border-b border-rule px-[var(--gutter)] py-1.5">
      {uploads.map((u) => (
        <li key={u.id} className="py-0.5">
          <div className="flex min-h-7 items-center gap-2 font-mono text-1">
            <MiddleTruncate text={u.name} className="flex-1 text-ink-2" />
            {u.state === "sending" ? (
              <span className="text-ink-3 tabular-nums">{Math.round(u.fraction * 100)}%</span>
            ) : (
              <IconButton icon={X} label={`Dismiss ${u.name}`} size="sm" onClick={() => dismissUpload(u.id)} className="-mr-1.5 text-ink-3" />
            )}
          </div>
          {u.state === "exists" && (
            <div className="flex items-center gap-1">
              <span className="min-w-0 flex-1 text-2 text-signal-ink">Already there</span>
              <Button variant="quiet" size="sm" onClick={() => void sendUpload(u, { overwrite: true })}>
                Replace
              </Button>
              <Button variant="quiet" size="sm" onClick={() => void sendUpload(u, { keepBoth: true })} className="-mr-2.5">
                Keep both
              </Button>
            </div>
          )}
          {u.state === "failed" && (
            <p role="alert" className="pb-1 text-2 wrap-anywhere text-fail">
              {u.error}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
