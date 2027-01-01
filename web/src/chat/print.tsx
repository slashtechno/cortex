import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Session } from "../lib/api.ts";

const style = `
  body { font: 11pt/1.55 system-ui, sans-serif; color: #111; max-width: 46rem; margin: 2rem auto; }
  h1 { font-size: 18pt } h2, h3 { font-size: 12pt }
  pre { white-space: pre-wrap; background: #f4f4f2; padding: .7em; border-radius: 6px; font-size: 9pt }
  table { border-collapse: collapse } td, th { border: 1px solid #ccc; padding: .3em .6em }
  h1, h2, h3, tr { break-after: avoid }`;

/** Opens the browser's own print window with only the chat in it, which can save it as a PDF. */
export async function printChat(session: Session, steps: boolean) {
  const response = await fetch(`/api/sessions/${session.id}/export?format=markdown&steps=${steps}`);
  if (!response.ok) throw new Error("The chat could not be loaded");
  const text = await response.text();
  const frame = document.createElement("iframe");
  frame.style.display = "none";
  document.body.append(frame);
  const page = frame.contentDocument!;
  page.title = session.title; // the name the file gets
  page.head.append(Object.assign(page.createElement("style"), { textContent: style }));
  const root = createRoot(page.body.appendChild(page.createElement("div")));
  flushSync(() => root.render(<ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>));
  frame.contentWindow!.addEventListener("afterprint", () => frame.remove());
  frame.contentWindow!.print();
}
