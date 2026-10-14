import type { ReactNode } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { TransformComponent, TransformWrapper, useControls } from "react-zoom-pan-pinch";
import { Button } from "./ui/button.tsx";

function Controls() {
  const { zoomIn, zoomOut, resetTransform } = useControls();
  const buttons = [
    { label: "Zoom in", icon: ZoomIn, run: () => zoomIn() },
    { label: "Zoom out", icon: ZoomOut, run: () => zoomOut() },
    { label: "Reset zoom", icon: RotateCcw, run: () => resetTransform() },
  ];
  return (
    <div className="absolute right-2 top-2 z-10 flex gap-0.5 rounded-lg border bg-card/90 p-0.5 shadow-sm backdrop-blur">
      {buttons.map(({ label, icon: Icon, run }) => (
        <Button key={label} variant="ghost" size="sm" className="size-8 px-0" aria-label={label} title={label} onClick={run}>
          <Icon className="size-4" />
        </Button>
      ))}
    </div>
  );
}

/** Drag to pan, wheel or pinch to zoom, with buttons for the same. Fills its container. */
export function ZoomPan({ children }: { children: ReactNode }) {
  return (
    <div className="relative h-full min-h-60 overflow-hidden">
      <TransformWrapper minScale={0.25} maxScale={8} centerOnInit>
        <Controls />
        <TransformComponent wrapperClass="!h-full !w-full" contentClass="!h-full !w-full !items-center !justify-center">
          {children}
        </TransformComponent>
      </TransformWrapper>
    </div>
  );
}
