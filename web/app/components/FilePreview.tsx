import type { ArtifactContent } from "../lib/artifacts.ts";
import { FETCH_MAX, fileKind } from "../lib/fileKind.ts";
import { useFileText } from "../lib/useFileText.ts";
import { ArtifactBody } from "./ArtifactBody.tsx";
import { CodeBlock } from "./CodeBlock.tsx";

const withVersion = (url: string, version: string) => `${url}${url.includes("?") ? "&" : "?"}v=${encodeURIComponent(version)}`;

/** One file, drawn like an artifact. `version` changes when the file does, which re-reads it. Key it by `url`. */
export function FilePreview({ name, url, size, version }: { name: string; url: string; size: number; version: string }) {
  const kind = fileKind(name);
  const { file, error } = useFileText(url, version, kind !== "image" && kind !== "none" && size <= FETCH_MAX);
  if (kind === "none") return <p className="text-xs text-muted-foreground">This file type has no preview. Download it to open it.</p>;
  if (kind !== "image" && size > FETCH_MAX) return <p className="text-xs text-muted-foreground">This file is too large to preview. Download it to open it.</p>;
  if (kind !== "image" && !file) return error ? <p className="text-sm text-destructive">Could not read {name}: {error}</p> : <p className="text-sm text-muted-foreground">Loading…</p>;

  // A cut-off diagram or document would draw wrongly, so a long file of any kind shows as source.
  let artifact: ArtifactContent | null = null;
  if (kind === "image") artifact = { artifact: "image", content: withVersion(url, version), title: name };
  else if (file && !file.truncated && (kind === "markdown" || kind === "svg")) artifact = { artifact: kind, content: file.text, title: name };
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      {artifact ? (
        <ArtifactBody artifact={artifact} />
      ) : (
        <CodeBlock variant="source" className="rounded-none whitespace-pre-wrap break-words">
          {file?.text}
          {file?.truncated && "\n[…]"}
        </CodeBlock>
      )}
    </div>
  );
}
