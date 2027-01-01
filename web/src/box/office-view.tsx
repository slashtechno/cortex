import { DocxScrollViewer } from "@silurus/ooxml/docx";
import { PptxScrollViewer } from "@silurus/ooxml/pptx";
import { useEffect, useRef, useState } from "react";
import { Problem } from "../components/ui.tsx";

const viewers = { docx: DocxScrollViewer, pptx: PptxScrollViewer };

/** A Word document or a PowerPoint deck, to read. It can look a little different from Office. */
export default function OfficeView({ file, type }: { file: Blob; type: keyof typeof viewers }) {
  const place = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<Error>();
  useEffect(() => {
    let closed = false;
    const fail = (error: Error) => {
      if (!closed) setError(error);
    };
    const viewer = new viewers[type](place.current!, { onError: fail });
    file
      .arrayBuffer()
      .then((content) => (closed ? undefined : viewer.load(content)))
      .catch(fail);
    return () => {
      closed = true;
      viewer.destroy();
    };
  }, [file, type]);
  return (
    <>
      <Problem error={error} />
      <div ref={place} style={{ height: "100%" }} />
    </>
  );
}
