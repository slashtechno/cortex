import { useEffect, useState } from "react";
import DOMPurify from "dompurify";
import { errorMessage, fileUrl } from "../../lib/api.ts";
import { Markdown } from "../Markdown.tsx";
import { Skeleton } from "../ui/skeleton.tsx";

let mermaidSeq = 0;

// Loaded on first use: the library and its diagram chunks are about 3 MB, and most chats never draw one.
let mermaidLoad: Promise<typeof import("mermaid").default> | undefined;
function loadMermaid() {
  mermaidLoad ??= import("mermaid").then(({ default: mermaid }) => {
    // SVG text labels, not HTML in a foreignObject: the sanitizer below strips foreignObject, which left every label blank.
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", htmlLabels: false, flowchart: { htmlLabels: false } });
    return mermaid;
  });
  return mermaidLoad;
}

// Mermaid source is model-generated, so the rendered SVG is sanitized again on top of securityLevel "strict".
function MermaidDiagram({ source }: { source: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadMermaid()
      .then((mermaid) => mermaid.render(`artifact-mermaid-${mermaidSeq++}`, source))
      .then(({ svg }) => !cancelled && setSvg(DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } })))
      .catch((err) => !cancelled && setError(errorMessage(err)));
    return () => {
      cancelled = true;
    };
  }, [source]);
  if (error) return <pre className="overflow-auto p-3 text-xs text-destructive">{error}</pre>;
  if (!svg) return <Skeleton className="m-3 h-40" />;
  return <div className="overflow-auto bg-background p-3 [&_svg]:mx-auto" dangerouslySetInnerHTML={{ __html: svg }} />;
}

// `allow-scripts` without `allow-same-origin` gives the frame an opaque origin: its scripts cannot reach this
// page's cookies, storage or DOM, or fetch same-origin. SVG goes through the same frame.
function SandboxedFrame({ content, title }: { content: string; title?: string }) {
  return <iframe title={title ?? "Preview"} srcDoc={content} sandbox="allow-scripts" className="h-80 w-full border-0 bg-white" />;
}

export function ArtifactItem({
  sessionId,
  artifact,
  title,
  content,
  path,
}: {
  sessionId: string;
  artifact: "mermaid" | "html" | "svg" | "markdown";
  title?: string;
  content?: string;
  path?: string;
}) {
  const [fetched, setFetched] = useState<string | null>(content ?? null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (content !== undefined || !path) return;
    fetch(fileUrl(sessionId, "chat", path), { credentials: "include" })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`${r.status}`))))
      .then(setFetched)
      .catch((err) => setError(errorMessage(err)));
  }, [content, path, sessionId]);

  return (
    <figure className="animate-appear max-w-full shrink-0 overflow-hidden rounded-xl border bg-card">
      {(title || path) && <figcaption className="truncate border-b px-3 py-1.5 text-xs font-medium text-muted-foreground">{title ?? path}</figcaption>}
      {error ? (
        <p className="p-3 text-xs text-destructive">This preview could not be loaded: {error}</p>
      ) : fetched === null ? (
        <div className="grid gap-2 p-3">
          <Skeleton className="h-3 w-4/5" />
          <Skeleton className="h-3 w-3/5" />
        </div>
      ) : artifact === "mermaid" ? (
        <MermaidDiagram source={fetched} />
      ) : artifact === "markdown" ? (
        <Markdown className="p-3 text-sm">{fetched}</Markdown>
      ) : (
        <SandboxedFrame content={artifact === "svg" ? `<body style="margin:0">${fetched}</body>` : fetched} title={title} />
      )}
    </figure>
  );
}
