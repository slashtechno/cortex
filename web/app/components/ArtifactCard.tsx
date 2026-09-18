import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import mermaid from "mermaid";
import DOMPurify from "dompurify";
import { cn } from "../lib/cn.ts";
import { Skeleton } from "./ui/skeleton.tsx";

const API_URL = import.meta.env.VITE_API_URL ?? "";

mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
let mermaidSeq = 0;

export interface ArtifactData {
  kind: "html" | "svg" | "markdown" | "mermaid";
  title?: string;
  content?: string;
  path?: string;
}

// Renders a mermaid diagram from source text via the real `mermaid` package
// (not a hand-rolled parser). mermaid's own securityLevel "strict" already
// sanitizes node-label HTML, but the diagram source is still ultimately
// model-generated text, so the rendered SVG is run through DOMPurify before
// it ever reaches dangerouslySetInnerHTML — defense in depth, not trust in
// mermaid alone.
function MermaidDiagram({ source }: { source: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    mermaid
      .render(`artifact-mermaid-${mermaidSeq++}`, source)
      .then(({ svg }) => !cancelled && setSvg(DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } })))
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      cancelled = true;
    };
  }, [source]);
  if (error) return <pre className="overflow-auto p-3 text-xs text-destructive">{error}</pre>;
  if (!svg) return <Skeleton className="m-3 h-40" />;
  return <div className="overflow-auto p-3 [&_svg]:mx-auto" dangerouslySetInnerHTML={{ __html: svg }} />;
}

// HTML/SVG render inside a sandboxed, null-origin iframe — `sandbox="allow-scripts"`
// WITHOUT `allow-same-origin` means any script in the content runs with no
// access to this page's cookies, storage, or DOM, and the frame gets an
// opaque origin so it can't fetch same-origin either. This is a different
// containment from the attachments-serving route's "always inert Content-Type"
// rule (routes/chat.ts) — that rule stops a raw file URL from executing as
// this origin; this sandbox stops in-app-rendered content from doing anything
// even though it DOES execute.
function SandboxedFrame({ content, title }: { content: string; title?: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  return (
    <iframe
      ref={ref}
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
    // credentials: "include" — see CLAUDE.md's dev-cross-origin-cookie gotcha (FilesPanel.tsx
    // has the same comment; both fetch under /api/sessions/:id/files).
    fetch(`${API_URL}/api/sessions/${sessionId}/files/${path}`, { credentials: "include" })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`${r.status}`))))
      .then(setFetched)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [content, path, sessionId]);

  // path means this came from session_files_write's display:true — a real
  // file, also listed in the files panel. No path (content-only) means
  // render_artifact: this card is the only place this content exists; it
  // isn't saved anywhere and won't be in the files panel. Surfacing that
  // distinction here, not just in the tool descriptions, is deliberate —
  // the user should be able to tell "can I find this again later?" at a
  // glance, not just infer it from which tool the agent happened to use.
  // shrink-0 is load-bearing, not decorative: overflow-hidden on a flex item
  // drops its content-based automatic min-height (spec'd as min-height:0
  // instead of min-height:auto), so without shrink-0 the flex column above
  // is free to compress this card to ~0px whenever it judges space tight —
  // no error, no console warning, just a silently empty card. Any other
  // flex item that pairs overflow-hidden with real content needs the same
  // shrink-0 escape hatch.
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
        <div className={cn("markdown p-3 text-sm")}>
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{fetched}</ReactMarkdown>
        </div>
      ) : (
        <SandboxedFrame content={fetched} title={title} />
      )}
    </div>
  );
}
