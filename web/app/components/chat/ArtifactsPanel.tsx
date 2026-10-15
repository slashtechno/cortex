import { artifactKind, artifactTitle, type Artifact } from "../../lib/artifacts.ts";
import { PanelList } from "../PanelList.tsx";
import { ArtifactMenu } from "./ArtifactMenu.tsx";
import { ReplacedBadge } from "./ReplacedBadge.tsx";

/** Every artifact in the chat, newest first. */
export function ArtifactsPanel({ sessionId, artifacts, onOpen }: { sessionId: string; artifacts: Artifact[]; onOpen: (id: string) => void }) {
  return (
    <PanelList
      items={[...artifacts].reverse()}
      empty="Nothing has been shown in this chat yet."
      getKey={(a) => a.id}
      renderItem={(a) => {
        const { icon: Icon, label } = artifactKind(a);
        return (
          <div className="flex items-center gap-1 rounded-md hover:bg-muted">
            <button type="button" onClick={() => onOpen(a.id)} className="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm">
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{artifactTitle(a)}</span>
              <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{label}</span>
              {a.supersededBy && <ReplacedBadge />}
            </button>
            <ArtifactMenu sessionId={sessionId} artifact={a} />
          </div>
        );
      }}
    />
  );
}
