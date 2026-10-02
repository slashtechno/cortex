import { RotateCcw } from "lucide-react";
import { HoverAction } from "../IconButton.tsx";

export function RetryButton({ targetSeq, onRetry }: { targetSeq: number; onRetry: (seq: number) => void }) {
  return (
    <HoverAction label="Retry from here" onClick={() => onRetry(targetSeq)}>
      <RotateCcw className="size-3.5" />
    </HoverAction>
  );
}
