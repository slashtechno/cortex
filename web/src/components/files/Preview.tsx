// A file's contents by kind: media and documents from their bytes, everything else from core's text preview, with Source beside a rendered view.
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import Papa from "papaparse";
import type { FilePreview as PreviewData } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { bytes } from "../../lib/format.ts";
import { baseName, parent } from "../../lib/files.ts";
import { fileKind, fromBytes, type FileKind } from "../../lib/fileKind.ts";
import { lineOf } from "../../lib/panel.ts";
import { scrollToId } from "../../lib/anchors.ts";
import { Markdown } from "../Markdown.tsx";
import { Empty, Loading } from "../Page.tsx";
import { FormError } from "../Form.tsx";
import { Segmented } from "../Segmented.tsx";
import { Code } from "../code/Code.tsx";
import { Table } from "./previews/Table.tsx";
import { Zoom } from "./previews/Zoom.tsx";

const Pdf = lazy(() => import("./previews/Pdf.tsx"));
const Docx = lazy(() => import("./previews/Docx.tsx"));
const Sheets = lazy(() => import("./previews/Sheets.tsx"));

/** Past this, the source draws only the rows in view. */
const TALL_BYTES = 200 * 1024;

/** Kinds with a rendered view and their source. */
const RENDERED: FileKind[] = ["markdown", "html", "table"];

const NoPreview = () => <Empty title="No preview for this file" detail="Download it to open it." />;

/** The preview core sends: text, or that the file is binary. */
export const usePreviewText = (path: string) => useQuery({ queryKey: ["preview", path], queryFn: () => api.preview(path), retry: false });

/** The file's bytes; `version` is when it last changed, so a change loads it again. */
const rawSrc = (path: string, version: number) => `${api.rawUrl(path)}&v=${version}`;

function useBytes(path: string, version: number, enabled: boolean) {
  return useQuery({
    queryKey: ["bytes", path, version],
    enabled,
    retry: false,
    queryFn: async () => {
      const r = await fetch(rawSrc(path, version));
      if (!r.ok) throw new Error(`Could not read ${baseName(path)}: HTTP ${r.status}`);
      return r.arrayBuffer();
    },
  });
}

/** A Markdown file, opened at the heading its link names. */
function Prose({ path, text, at }: { path: string; text: string; at?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (at) scrollToId(box.current!, at);
  }, [at]);
  return (
    <div ref={box} className="max-w-[var(--measure)] text-3">
      <Markdown text={text} folder={parent(path)} />
    </div>
  );
}

function Rendered({ kind, path, data: { text, mtime }, at }: { kind: FileKind; path: string; data: PreviewData; at?: string }) {
  if (kind === "markdown") return <Prose path={path} text={text} at={at} />;
  if (kind === "table") {
    const rows = Papa.parse<string[]>(text.trimEnd(), { skipEmptyLines: true }).data;
    return <Table sheets={[{ name: baseName(path), rows }]} />;
  }
  // No scripts and an opaque origin, from the response's sandbox CSP and this attribute alike; only a tapped link leaves it, in a new tab.
  return (
    <iframe title={baseName(path)} src={`${rawSrc(path, mtime)}&render=1`} sandbox="allow-popups allow-popups-to-escape-sandbox" className="h-[70dvh] w-full rounded-1 border border-rule bg-white" />
  );
}

function FromText({ kind, path, data, at }: { kind: FileKind; path: string; data: PreviewData; at?: string }) {
  const line = lineOf(at);
  // A link to a line shows the source, where lines are.
  const [view, setView] = useState<"rendered" | "source">(line ? "source" : "rendered");
  const name = baseName(path);
  if (data.binary) return <NoPreview />;
  const source = <Code name={name} text={data.text} line={line} tall={data.text.length > TALL_BYTES} />;
  return (
    <>
      {RENDERED.includes(kind) && (
        <Segmented
          label="View"
          value={view}
          onChange={setView}
          options={[
            { value: "rendered", label: kind === "table" ? "Table" : "Rendered" },
            { value: "source", label: "Source" },
          ]}
          className="mb-3 w-fit"
        />
      )}
      {RENDERED.includes(kind) && view === "rendered" ? <Rendered kind={kind} path={path} data={data} at={at} /> : source}
      {data.truncated && <p className="mt-3 text-2 text-ink-3">Showing the first {bytes(data.text.length)}. Download the file for all of it.</p>}
    </>
  );
}

function FromBytes({ kind, path, version }: { kind: FileKind; path: string; version: number }) {
  const raw = useBytes(path, version, kind === "docx" || kind === "sheet");
  const [failed, setFailed] = useState(false);
  const fail = () => setFailed(true);
  const name = baseName(path);
  const src = rawSrc(path, version);
  if (failed) return <NoPreview />;
  if (kind === "image")
    return (
      <Zoom>
        <img src={src} alt={name} onError={fail} className="max-w-full rounded-1 border border-rule" />
      </Zoom>
    );
  // biome-ignore lint/a11y/useMediaCaption: workspace media has no caption track
  if (kind === "video") return <video src={src} onError={fail} controls playsInline preload="metadata" className="max-h-[70dvh] w-full rounded-1 bg-black" />;
  // biome-ignore lint/a11y/useMediaCaption: as above
  if (kind === "audio") return <audio src={src} onError={fail} controls preload="metadata" className="w-full" />;
  if (kind === "pdf")
    return (
      <Suspense fallback={<Loading />}>
        <Zoom>
          <Pdf url={src} />
        </Zoom>
      </Suspense>
    );
  if (raw.error) return <FormError error={raw.error} />;
  if (!raw.data) return <Loading />;
  const view: ReactNode = kind === "docx" ? <Docx path={path} data={raw.data} version={version} /> : <Sheets path={path} data={raw.data} version={version} />;
  return <Suspense fallback={<Loading />}>{view}</Suspense>;
}

/** `at`: the part to show, as in Panel. */
export function Preview({ path, at }: { path: string; at?: string }) {
  const kind = fileKind(path);
  const text = usePreviewText(path);
  if (text.error) return <FormError error={text.error} />;
  if (!text.data) return <Loading />;
  if (fromBytes(kind)) return <FromBytes key={text.data.mtime} kind={kind} path={path} version={text.data.mtime} />;
  return <FromText kind={kind} path={path} data={text.data} at={at} />;
}
