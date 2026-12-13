// The files a finished turn wrote, as one card at its end, each opening in the side panel.
import { FileText } from "lucide-react";
import { Entry } from "./Entry.tsx";
import { FileLink } from "./FileLink.tsx";
import { chipClass } from "./Form.tsx";

export function Outputs({ files }: { files: string[] }) {
  return (
    <Entry label="outputs">
      <ul aria-label="Files this turn wrote" className="flex flex-wrap gap-1.5 pt-0.5">
        {files.map((f) => (
          <li key={f} className="min-w-0">
            <FileLink path={f} title={f} className={chipClass}>
              <FileText size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
              <span className="truncate">{f.split("/").at(-1)}</span>
            </FileLink>
          </li>
        ))}
      </ul>
    </Entry>
  );
}
