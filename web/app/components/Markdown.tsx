import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math-extended";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { cn } from "../lib/cn.ts";
import { promoteSingleDollarMath } from "../lib/dollarMath.ts";

// No rehype-raw: raw HTML in the source is never rendered, only markdown syntax.
// Math is $$..$$, \(..\), \[..\] or a $..$ that promoteSingleDollarMath accepts; prices and amounts stay text. A backslash escapes a delimiter.
export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("markdown", "[&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]} rehypePlugins={[[rehypeKatex, { strict: "ignore" }]]}>
        {promoteSingleDollarMath(children)}
      </ReactMarkdown>
    </div>
  );
}
