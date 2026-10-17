import { ArrowLeft, Download } from "lucide-react";
import type { FileEntry } from "@cortex/shared";
import { FilePreview } from "./FilePreview.tsx";

/** One file at full width of the panel, with a way back to the list. */
export function FilePreviewPane({ entry, url, downloadUrl, onBack }: { entry: FileEntry; url: string; downloadUrl: string; onBack: () => void }) {
  return (
    <div className="grid gap-2">
      <div className="flex min-w-0 items-center gap-1">
        <button type="button" aria-label="Back to files" onClick={onBack} className="focus-ring rounded p-1 text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" />
        </button>
        <p className="min-w-0 flex-1 truncate text-sm font-medium">{entry.name}</p>
        <a href={downloadUrl} aria-label={`Download ${entry.name}`} className="focus-ring rounded p-1 text-muted-foreground hover:text-foreground">
          <Download className="size-4" />
        </a>
      </div>
      <FilePreview key={url} name={entry.name} url={url} size={entry.size} version={`${entry.updatedAt}:${entry.size}`} />
    </div>
  );
}
