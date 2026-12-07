import { Streamdown, defaultComponents, defaultRehypePlugins, defaultRemarkPlugins, type Components } from "streamdown";
import { code } from "@streamdown/code";
import remarkMath from "remark-math-extended";
import rehypeKatex from "rehype-katex";
import { Image } from "lucide-react";
import { promoteSingleDollarMath } from "../lib/dollarMath.ts";
import { inlineImage } from "../lib/images.ts";
import { api } from "../lib/api.ts";
import { useMemo } from "react";
import { useFileLinks, workspacePath } from "../lib/panel.ts";
import { FileLink } from "./FileLink.tsx";

// Both props replace Streamdown's defaults (GFM, sanitize, harden), so those are passed back in. KaTeX runs after sanitize so its markup survives.
const rehype = [...Object.values(defaultRehypePlugins), [rehypeKatex, { strict: "ignore" }]] as never;
const remarkBase = [...Object.values(defaultRemarkPlugins), [remarkMath, { singleDollarTextMath: false }]];

// An https address on a reserved name, which never resolves: the sanitizer keeps it and the components below read it back.
const FILE = "https://file.cortex.invalid/";
type MdNode = { type: string; url?: string; children?: MdNode[] };

/** Marks links and images to workspace files before the sanitizer, which blocks a relative address and any unknown scheme. */
const remarkFiles = (folder: string) => () => (tree: MdNode) => {
  const walk = (n: MdNode) => {
    if ((n.type === "link" || n.type === "image") && n.url) {
      const path = workspacePath(n.url, folder);
      if (path) n.url = FILE + encodeURIComponent(path);
    }
    n.children?.forEach(walk);
  };
  walk(tree);
};
const fileOf = (href: unknown) => (typeof href === "string" && href.startsWith(FILE) ? decodeURIComponent(href.slice(FILE.length)) : null);

const DefaultImage = defaultComponents.img;
const Link = defaultComponents.a;

/** Markdown and raw HTML images alike: a workspace file shows inline, another host's image is a link showing its full address. Inside a task, a link to a workspace file opens it beside the chat. */
const components: Components = {
  a: (props) => {
    const path = fileOf(props.href);
    if (!path) return <Link {...props} />;
    return (
      <FileLink path={path} className="underline underline-offset-2">
        {props.children}
      </FileLink>
    );
  },
  img: (props) => {
    const src = typeof props.src === "string" ? props.src : "";
    const path = fileOf(src);
    if (path) return <DefaultImage {...props} src={api.rawUrl(path)} />;
    if (inlineImage(src, location.origin)) return <DefaultImage {...props} />;
    return (
      <Link node={props.node} href={src} title={props.alt || undefined}>
        <Image size={14} strokeWidth={1.75} aria-label="Image" className="mr-1 inline align-[-2px]" />
        <span className="break-all">{src}</span>
      </Link>
    );
  },
};

export function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const folder = useFileLinks()?.folder;
  const remark = useMemo(() => (folder ? [...remarkBase, remarkFiles(folder)] : remarkBase) as never, [folder]);
  return (
    <Streamdown
      className="prose-log"
      mode={streaming ? "streaming" : "static"}
      isAnimating={streaming}
      caret={streaming ? "block" : undefined}
      remarkPlugins={remark}
      rehypePlugins={rehype}
      components={components}
      plugins={{ code }}
      shikiTheme={["github-light-high-contrast", "github-dark"]}
    >
      {promoteSingleDollarMath(text)}
    </Streamdown>
  );
}
