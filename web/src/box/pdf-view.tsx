import { Text } from "@mantine/core";
import { useElementSize, useIntersection } from "@mantine/hooks";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import { Problem, Waiting } from "../components/ui.tsx";

pdfjs.GlobalWorkerOptions.workerSrc = worker;

const options = { cMapUrl: "/pdf/cmaps/", wasmUrl: "/pdf/wasm/" }; // copied there by vite.config.ts

/** A PDF, page below page, as wide as the panel. */
export default function PdfView({ file }: { file: Blob }) {
  const { ref, width } = useElementSize();
  const [pages, setPages] = useState(0);
  const [error, setError] = useState<Error>();
  if (error) return <Problem error={error} />;
  return (
    <div ref={ref}>
      <Document
        file={file}
        options={options}
        suspense={false} // so that errors come to onLoadError
        externalLinkTarget="_blank"
        loading={<Waiting />}
        error=""
        onItemClick={({ pageNumber }) => document.getElementById(`page-${pageNumber}`)?.scrollIntoView()}
        onLoadSuccess={({ numPages }) => setPages(numPages)}
        onLoadError={setError}
        onPassword={() => setError(new Error("This PDF has a password. Download it to open it."))}
      >
        {width > 0 &&
          Array.from({ length: pages }, (_, index) => (
            <PdfPage key={index} number={index + 1} width={width} />
          ))}
      </Document>
    </div>
  );
}

/** Drawn only while it is near the screen, because a long PDF would fill the browser's memory. */
function PdfPage({ number, width }: { number: number; width: number }) {
  const { ref, entry } = useIntersection({ rootMargin: "1000px" });
  const [shape, setShape] = useState(Math.SQRT2); // of A4, until the page is known
  return (
    <div ref={ref} id={`page-${number}`} style={{ height: width * shape, marginBottom: 8 }}>
      {entry?.isIntersecting && (
        <Page
          pageNumber={number}
          width={width}
          suspense={false}
          loading=""
          error={<Text c="dimmed">Page {number} cannot be shown.</Text>}
          onLoadSuccess={({ originalWidth, originalHeight }) => setShape(originalHeight / originalWidth)}
        />
      )}
    </div>
  );
}
