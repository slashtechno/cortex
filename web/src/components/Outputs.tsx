// The files a finished turn wrote, as chips at its end, each opening in the side panel.
import { useMemo } from "react";
import { fileIcon } from "../lib/fileKind.ts";
import { Entry } from "./Entry.tsx";
import { FileLink } from "./FileLink.tsx";
import { chipClass } from "../lib/control.ts";
import { shortNames } from "../lib/files.ts";
import { useFileLinks } from "../lib/panel.ts";
import { MiddleTruncate } from "./MiddleTruncate.tsx";

const FileIcon = ({ name }: { name: string }) => {
  const Icon = fileIcon(name);
  return <Icon size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />;
};

export function Outputs({ files }: { files: string[] }) {
  const folder = useFileLinks()?.folder;
  const names = useMemo(() => shortNames(files, folder), [files, folder]);
  return (
    <Entry label="">
      <ul aria-label="Files this turn wrote" className="flex flex-wrap gap-1.5 pt-0.5">
        {[...files]
          .sort((a, b) => a.localeCompare(b))
          .map((f) => (
            <li key={f} className="max-w-full min-w-0">
              <FileLink path={f} title={f} className={chipClass}>
                <FileIcon name={f} />
                <MiddleTruncate text={names.get(f) ?? f} />
              </FileLink>
            </li>
          ))}
      </ul>
    </Entry>
  );
}
