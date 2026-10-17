import { artifactKind, artifactTitle, type Artifact } from "../../lib/artifacts.ts";
import { PanelList } from "../PanelList.tsx";
import { PanelRow } from "../PanelRow.tsx";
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
        const { icon, label } = artifactKind(a);
        return (
          <PanelRow icon={icon} name={artifactTitle(a)} hint={label} badge={a.supersededBy && <ReplacedBadge />} onOpen={() => onOpen(a.id)}>
            <ArtifactMenu sessionId={sessionId} artifact={a} />
          </PanelRow>
        );
      }}
    />
  );
}
