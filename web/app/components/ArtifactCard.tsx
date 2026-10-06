import { useEffect, useState } from "react";
import DOMPurify from "dompurify";
import { errorMessage, sessionFileUrl } from "../lib/api.ts";
import type { ArtifactData } from "../lib/chatReducer/bubbles.ts";
import { Markdown } from "./Markdown.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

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

// Mermaid source is model-generated, so the rendered SVG is sanitized again on top of
// securityLevel "strict" before it reaches dangerouslySetInnerHTML.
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
  return <div className="overflow-auto p-3 [&_svg]:mx-auto" dangerouslySetInnerHTML={{ __html: svg }} />;
}

// `allow-scripts` without `allow-same-origin` gives the frame an opaque origin: its scripts
// cannot reach this page's cookies, storage or DOM, or fetch same-origin.
function SandboxedFrame({ content, title }: { content: string; title?: string }) {
  return (
    <iframe
      title={title ?? "artifact preview"}
      srcDoc={content}
      sandbox="allow-scripts"
      className="h-80 w-full rounded-b-lg border-0 bg-background"
    />
  );
}

export function ArtifactCard({ kind, title, content, path, sessionId }: ArtifactData & { sessionId: string }) {
  const [fetched, setFetched] = useState<string | null>(content ?? null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (content !== undefined || !path) return;
    fetch(sessionFileUrl(sessionId, path), { credentials: "include" })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`${r.status}`))))
      .then(setFetched)
      .catch((err) => setError(errorMessage(err)));
  }, [content, path, sessionId]);

  // shrink-0: an overflow-hidden flex item otherwise collapses to 0 height.
  // The "saved to files" badge tells the reader whether the content can be found again.
  return (
    <div className="max-w-[80%] shrink-0 self-start overflow-hidden rounded-lg border border-border bg-muted/30 shadow-sm">
      {(title || path) && (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/60 px-3 py-1.5 text-xs font-medium text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{title ?? path}</span>
          <span className="shrink-0 rounded bg-background/60 px-1.5 py-0.5 font-normal">
            {path ? "saved to files" : "not saved"}
          </span>
        </div>
      )}
      {error ? (
        <p className="p-3 text-xs text-destructive">Couldn't load this artifact: {error}</p>
      ) : fetched === null ? (
        <div className="flex flex-col gap-2 p-3">
          <Skeleton className="h-3 w-4/5" />
          <Skeleton className="h-3 w-3/5" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ) : kind === "mermaid" ? (
        <MermaidDiagram source={fetched} />
      ) : kind === "markdown" ? (
        <Markdown className="p-3 text-sm">{fetched}</Markdown>
      ) : (
        <SandboxedFrame content={fetched} title={title} />
      )}
    </div>
  );
}
