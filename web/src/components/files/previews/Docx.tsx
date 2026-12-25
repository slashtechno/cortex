// A Word document as clean HTML: mammoth keeps headings, lists, tables and images, and DOMPurify strips anything active.
import { useQuery } from "@tanstack/react-query";
import DOMPurify from "dompurify";
import mammoth from "mammoth";
import { Loading } from "../../Page.tsx";
import { FormError } from "../../Form.tsx";
import { scrollToLink } from "../../../lib/anchors.ts";

/** Clean HTML whose web links open in a new tab and whose ids are prefixed, as in Markdown. */
async function toHtml(data: ArrayBuffer): Promise<string> {
  const { value } = await mammoth.convertToHtml({ arrayBuffer: data });
  const { body } = new DOMParser().parseFromString(DOMPurify.sanitize(value, { SANITIZE_NAMED_PROPS: true }), "text/html");
  for (const a of body.querySelectorAll<HTMLAnchorElement>('a[href]:not([href^="#"])')) Object.assign(a, { target: "_blank", rel: "noreferrer" });
  return body.innerHTML;
}

export default function Docx({ path, data, version }: { path: string; data: ArrayBuffer; version: number }) {
  const html = useQuery({
    queryKey: ["docx", path, version],
    retry: false,
    queryFn: () => toHtml(data),
  });
  if (html.error) return <FormError error={html.error} />;
  if (!html.data) return <Loading />;
  return <div className="prose-log max-w-[var(--measure)] text-3" onClickCapture={scrollToLink} dangerouslySetInnerHTML={{ __html: html.data }} />;
}
