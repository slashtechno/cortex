// A PDF drawn page by page with pdf.js at the panel's width, so it reads the same on every browser, phones included.
import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "react-pdf/dist/Page/TextLayer.css";
import "react-pdf/dist/Page/AnnotationLayer.css";
import { Loading } from "../../Page.tsx";
import { FormError } from "../../Form.tsx";

pdfjs.GlobalWorkerOptions.workerSrc = worker;

export default function Pdf({ url }: { url: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [pages, setPages] = useState(0);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const o = new ResizeObserver(([e]) => setWidth(Math.floor(e!.contentRect.width)));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return (
    <div ref={box} className="min-w-0">
      <FormError error={error} />
      <Document file={url} externalLinkTarget="_blank" onLoadSuccess={(d) => setPages(d.numPages)} onLoadError={setError} loading={<Loading />} error={<span />}>
        {width > 0 && Array.from({ length: pages }, (_, i) => <Page key={i} pageNumber={i + 1} width={width} loading={null} className="mb-3 overflow-hidden rounded-1 border border-rule bg-white" />)}
      </Document>
    </div>
  );
}
