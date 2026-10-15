import { useRef } from "react";
import { Maximize, Minimize } from "lucide-react";
import { artifactTitle, type Artifact } from "../../lib/artifacts.ts";
import { useFullscreen } from "../../lib/useFullscreen.ts";
import { Button } from "../ui/button.tsx";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "../ui/sheet.tsx";
import { ArtifactBody } from "./ArtifactBody.tsx";
import { ArtifactMenu } from "./ArtifactMenu.tsx";

/** One artifact at full size, from the transcript card or the Artifacts panel. */
export function ArtifactViewer({ sessionId, artifact, onClose }: { sessionId: string; artifact: Artifact | null; onClose: () => void }) {
  const content = useRef<HTMLDivElement>(null);
  const fullscreen = useFullscreen(content);
  const label = fullscreen.active ? "Exit full screen" : "Full screen";
  return (
    <Sheet open={!!artifact} onOpenChange={(o) => !o && onClose()}>
      <SheetContent ref={content} className="w-full max-w-none gap-0 sm:w-[min(48rem,90vw)]" aria-describedby={undefined}>
        {artifact && (
          <>
            <SheetHeader className="h-14 flex-row items-center gap-1 border-b py-0 pr-12">
              <SheetTitle className="min-w-0 flex-1 truncate text-sm">{artifactTitle(artifact)}</SheetTitle>
              {artifact.supersededBy && <span title="Replaced by a newer version" className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Replaced</span>}
              <ArtifactMenu sessionId={sessionId} artifact={artifact} onDeleted={onClose} />
              {fullscreen.supported && (
                <Button variant="ghost" size="sm" className="size-8 shrink-0 px-0 text-muted-foreground" aria-label={label} title={label} onClick={fullscreen.toggle}>
                  {fullscreen.active ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
                </Button>
              )}
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-auto">
              <ArtifactBody artifact={artifact} fill />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
