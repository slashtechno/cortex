// A Word document as clean HTML: mammoth keeps headings, lists, tables and images, and DOMPurify strips anything active.
import { useQuery } from "@tanstack/react-query";
import DOMPurify from "dompurify";
import mammoth from "mammoth";
import { Loading } from "../../Page.tsx";
import { FormError } from "../../Form.tsx";

export default function Docx({ path, data }: { path: string; data: ArrayBuffer }) {
  const html = useQuery({
    queryKey: ["docx", path, data.byteLength],
    retry: false,
    queryFn: async () => DOMPurify.sanitize((await mammoth.convertToHtml({ arrayBuffer: data })).value),
  });
  if (html.error) return <FormError error={html.error} />;
  if (!html.data) return <Loading />;
  return <div className="prose-log max-w-[var(--measure)] text-3" dangerouslySetInnerHTML={{ __html: html.data }} />;
}
