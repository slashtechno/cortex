import { Maximize2 } from "lucide-react";
import { artifactKind, artifactTitle, type Artifact } from "../../lib/artifacts.ts";
import { PanelList } from "../PanelList.tsx";

/** Every artifact in the chat, newest first. */
export function ArtifactsPanel({ artifacts, onOpen }: { artifacts: Artifact[]; onOpen: (id: string) => void }) {
  return (
    <PanelList
      items={[...artifacts].reverse()}
      empty="Nothing has been shown in this chat yet."
      getKey={(a) => a.id}
      renderItem={(a) => {
        const { icon: Icon, label } = artifactKind(a);
        return (
          <button
            type="button"
            onClick={() => onOpen(a.id)}
            className="focus-ring flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
          >
            <Icon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{artifactTitle(a)}</span>
            <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{label}</span>
            <Maximize2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        );
      }}
    />
  );
}
