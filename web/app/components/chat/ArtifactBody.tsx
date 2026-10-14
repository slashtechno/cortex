import { useEffect, useRef, useState } from "react";
import { errorMessage, fileUrl } from "../../lib/api.ts";
import type { Artifact } from "../../lib/artifacts.ts";
import { cn } from "../../lib/cn.ts";
import { Markdown } from "../Markdown.tsx";
import { Skeleton } from "../ui/skeleton.tsx";
import { ZoomPan } from "../ZoomPan.tsx";

let mermaidSeq = 0;

// Loaded on first use: the library and its diagram chunks are about 3 MB, and most chats never draw one.
let mermaidLoad: Promise<typeof import("mermaid").default> | undefined;
function loadMermaid() {
  mermaidLoad ??= import("mermaid").then(({ default: mermaid }) => {
    // SVG text labels: HTML in a foreignObject does not render reliably in an image.
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", htmlLabels: false, flowchart: { htmlLabels: false } });
    return mermaid;
  });
  return mermaidLoad;
}

// Mermaid source is model-generated and can carry its own CSS (`themeCSS`), so the SVG is shown as an image: inert, and it cannot style or script the page.
// Mermaid sizes its SVG with width="100%", which an image cannot resolve, so the viewBox gives it a size.
function mermaidImage(svg: string): string {
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  if (root.nodeName !== "svg") throw new Error("The diagram could not be drawn");
  const [, , w, h] = (root.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);
  if (w && h) {
    root.setAttribute("width", String(w));
    root.setAttribute("height", String(h));
    root.removeAttribute("style");
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
}

function MermaidDiagram({ source, title, zoomable }: { source: string; title?: string; zoomable?: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadMermaid()
      .then((mermaid) => mermaid.render(`artifact-mermaid-${mermaidSeq++}`, source))
      .then(({ svg }) => !cancelled && setSrc(mermaidImage(svg)))
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [source]);
  if (error) return <pre className="overflow-auto p-3 text-xs text-destructive">{error}</pre>;
  if (!src) return <Skeleton className="m-3 h-40" />;
  // The default theme is dark-on-light, so the diagram sits on white.
  return <ArtifactImage src={src} title={title ?? "Diagram"} zoomable={zoomable} className={zoomable ? "bg-white p-4" : "bg-white p-3"} />;
}

// Reports the document's height to the page; the page accepts it only from its own frame.
const HEIGHT_REPORTER = `<script>new ResizeObserver(()=>parent.postMessage({artifactHeight:document.documentElement.getBoundingClientRect().height},"*")).observe(document.documentElement)</script>`;
const FRAME_MIN = 64;
const FRAME_MAX = 480;

// `allow-scripts` without `allow-same-origin` gives the frame an opaque origin: its scripts cannot reach this
// page's cookies, storage or DOM, or fetch same-origin. SVG goes through the same frame.
function SandboxedFrame({ content, title, fill }: { content: string; title?: string; fill?: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(FRAME_MAX / 2);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const h = e.source === frame.current?.contentWindow ? (e.data as { artifactHeight?: unknown } | null)?.artifactHeight : undefined;
      if (typeof h === "number") setHeight(Math.min(FRAME_MAX, Math.max(FRAME_MIN, Math.ceil(h))));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  return (
    <iframe
      ref={frame}
      title={title ?? "Preview"}
      srcDoc={content + HEIGHT_REPORTER}
      sandbox="allow-scripts"
      style={fill ? undefined : { height }}
      className={cn("w-full border-0 bg-white", fill && "h-full min-h-80")}
    />
  );
}

function ArtifactImage({ src, title, zoomable, className }: { src: string; title?: string; zoomable?: boolean; className?: string }) {
  const img = <img src={src} alt={title ?? "Image"} className={cn("mx-auto block", zoomable ? "size-full object-contain" : "h-auto max-w-full", className)} />;
  return zoomable ? <ZoomPan>{img}</ZoomPan> : img;
}

/** The drawn artifact, without a frame around it. `fill` stretches it to its container and lets diagrams and images zoom and pan. */
export function ArtifactBody({ sessionId, artifact, fill }: { sessionId: string; artifact: Artifact; fill?: boolean }) {
  const { artifact: kind, content, path, title } = artifact;
  const [fetched, setFetched] = useState<string | null>(content ?? null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (content !== undefined || !path) return;
    fetch(fileUrl(sessionId, "chat", path), { credentials: "include" })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`${r.status}`))))
      .then(setFetched)
      .catch((err) => setError(errorMessage(err)));
  }, [content, path, sessionId]);

  if (error) return <p className="p-3 text-xs text-destructive">This preview could not be loaded: {error}</p>;
  if (fetched === null)
    return (
      <div className="grid gap-2 p-3">
        <Skeleton className="h-3 w-4/5" />
        <Skeleton className="h-3 w-3/5" />
      </div>
    );
  if (kind === "mermaid") return <MermaidDiagram source={fetched} title={title} zoomable={fill} />;
  if (kind === "image") return <ArtifactImage src={fetched} title={title} zoomable={fill} className={fill ? undefined : "p-3"} />;
  if (kind === "markdown") return <Markdown className="p-3 text-sm">{fetched}</Markdown>;
  return <SandboxedFrame content={kind === "svg" ? `<body style="margin:0">${fetched}</body>` : fetched} title={title} fill={fill} />;
}
