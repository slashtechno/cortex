import { Streamdown, defaultRehypePlugins, defaultRemarkPlugins } from "streamdown";
import { code } from "@streamdown/code";
import remarkMath from "remark-math-extended";
import rehypeKatex from "rehype-katex";
import { promoteSingleDollarMath } from "../lib/dollarMath.ts";

// Both props replace Streamdown's defaults (GFM, sanitize, harden), so those are passed back in. KaTeX runs after sanitize so its markup survives.
const rehype = [...Object.values(defaultRehypePlugins), [rehypeKatex, { strict: "ignore" }]] as never;
const remark = [...Object.values(defaultRemarkPlugins), [remarkMath, { singleDollarTextMath: false }]] as never;

export function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  return (
    <Streamdown
      className="prose-log"
      mode={streaming ? "streaming" : "static"}
      isAnimating={streaming}
      caret={streaming ? "block" : undefined}
      remarkPlugins={remark}
      rehypePlugins={rehype}
      plugins={{ code }}
      shikiTheme={["github-light-high-contrast", "github-dark"]}
    >
      {promoteSingleDollarMath(text)}
    </Streamdown>
  );
}
