// Pinch or double-tap to zoom a picture or a document, and drag it once zoomed; unzoomed, a drag scrolls the page as usual.
import { useState, type ReactNode } from "react";
import { TransformComponent, TransformWrapper } from "react-zoom-pan-pinch";

export function Zoom({ children }: { children: ReactNode }) {
  const [zoomed, setZoomed] = useState(false);
  return (
    <TransformWrapper maxScale={6} wheel={{ disabled: true }} doubleClick={{ mode: "toggle" }} panning={{ disabled: !zoomed }} onTransform={(_, { scale }) => setZoomed(scale > 1.01)}>
      <TransformComponent wrapperStyle={{ width: "100%", touchAction: zoomed ? "none" : undefined }} contentStyle={{ width: "100%", display: "block" }}>
        {children}
      </TransformComponent>
    </TransformWrapper>
  );
}
