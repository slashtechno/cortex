import { useState } from "react";
import { ChevronLeft, ChevronRight, Maximize2 } from "lucide-react";
import { artifactKind, artifactTitle, type Artifact } from "../../lib/artifacts.ts";
import { cn } from "../../lib/cn.ts";
import { Button } from "../ui/button.tsx";
import { ArtifactBody } from "./ArtifactBody.tsx";
import { ArtifactMenu } from "./ArtifactMenu.tsx";

/** A run of artifacts as one card: one shows at a time, and a collapsed card draws nothing. */
export function ArtifactCard({ sessionId, artifacts, defaultOpen, onOpen }: { sessionId: string; artifacts: Artifact[]; defaultOpen: boolean; onOpen: (id: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [manual, setManual] = useState<boolean | null>(null);
  const open = manual ?? defaultOpen;
  const found = artifacts.findIndex((a) => a.id === picked);
  const index = found >= 0 ? found : artifacts.length - 1;
  const current = artifacts[index]!;
  const { icon: Icon } = artifactKind(current);
  const step = (by: number) => setPicked(artifacts[index + by]!.id);

  return (
    <figure className="animate-appear max-w-full shrink-0 overflow-hidden rounded-xl border bg-card">
      <figcaption className={cn("flex items-center gap-1 px-2 py-1", open && "border-b")}>
        <button
          type="button"
          onClick={() => setManual(!open)}
          aria-expanded={open}
          className="focus-ring flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-1 text-left text-xs font-medium text-muted-foreground select-none hover:text-foreground"
        >
          <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
          <Icon className="size-3.5 shrink-0" />
          <span className="truncate">{artifactTitle(current)}</span>
          {current.supersededBy && <span title="Replaced by a newer version" className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal">Replaced</span>}
        </button>
        {artifacts.length > 1 && (
          <div className="flex shrink-0 items-center text-xs text-muted-foreground">
            <Button variant="ghost" size="sm" className="size-7 px-0" aria-label="Previous artifact" disabled={index === 0} onClick={() => step(-1)}>
              <ChevronLeft className="size-3.5" />
            </Button>
            <span className="tabular-nums">
              {index + 1} of {artifacts.length}
            </span>
            <Button variant="ghost" size="sm" className="size-7 px-0" aria-label="Next artifact" disabled={index === artifacts.length - 1} onClick={() => step(1)}>
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        )}
        <Button variant="ghost" size="sm" className="size-7 shrink-0 px-0 text-muted-foreground" aria-label="Open artifact" title="Open artifact" onClick={() => onOpen(current.id)}>
          <Maximize2 className="size-3.5" />
        </Button>
        <ArtifactMenu sessionId={sessionId} artifact={current} />
      </figcaption>
      {open && <ArtifactBody key={current.id} artifact={current} />}
    </figure>
  );
}
