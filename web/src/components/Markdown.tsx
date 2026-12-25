import { Streamdown, defaultComponents, defaultRehypePlugins, defaultRemarkPlugins, type Components } from "streamdown";
import { code } from "@streamdown/code";
import remarkMath from "remark-math-extended";
import rehypeKatex from "rehype-katex";
import rehypeSlug from "rehype-slug";
// A selection holding a formula copies its LaTeX as plain text, in place of the rendered glyphs twice over.
import "katex/contrib/copy-tex";
import { Image } from "lucide-react";
import { promoteSingleDollarMath } from "../lib/dollarMath.ts";
import { inlineImage } from "../lib/images.ts";
import { api } from "../lib/api.ts";
import { useMemo, type ComponentProps, type MouseEvent } from "react";
import { fileHref, fileOf, fileTarget, linkLine, useFileLinks, workspacePath } from "../lib/panel.ts";
import { FileLink } from "./FileLink.tsx";
import type { Nodes } from "mdast";
import { linkMentions } from "../lib/autoLinks.ts";
import { TaskLink } from "./TaskLink.tsx";
import { taskPath, markTask, markedTask } from "../lib/taskLink.ts";

type MdNode = { type: string; url?: string; children?: MdNode[] };

// Both props replace Streamdown's defaults (GFM, sanitize, harden), so those are passed back in. KaTeX runs after sanitize so its markup survives.
// Headings get ids before it, so it prefixes them like any other and points the document's own links at them.
const { raw, ...checks } = defaultRehypePlugins;
const rehype = [raw, rehypeSlug, ...Object.values(checks), [rehypeKatex, { strict: "ignore" }]] as never;
const remarkBase = [...Object.values(defaultRemarkPlugins), [remarkMath, { singleDollarTextMath: false }]];

/** Marks links to tasks, and links and images to workspace files, before the sanitizer, which blocks a relative address and any unknown scheme; then links the task's files wherever they are named. */
const remarkLinks = (folder?: string, known?: ReadonlySet<string>) => () => (tree: MdNode) => {
  const walk = (n: MdNode) => {
    if (n.type === "link" && taskPath(n.url)) n.url = markTask(n.url!);
    else if ((n.type === "link" || n.type === "image" || n.type === "definition") && n.url && folder) {
      const path = workspacePath(n.url, folder);
      if (path) n.url = fileHref(path, n.type === "image" ? undefined : linkLine(n.url));
    }
    n.children?.forEach(walk);
  };
  walk(tree);
  if (folder && known) linkMentions(tree as Nodes, folder, known);
};

const DefaultImage = defaultComponents.img;
const Link = defaultComponents.a;

/** A link to a heading or footnote scrolls to it in its own document; the address stays the page's. */
function Anchor({ id, href, children, "aria-label": label }: ComponentProps<"a">) {
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const id = decodeURIComponent(e.currentTarget.hash.slice(1));
    e.currentTarget
      .closest(".prose-log")
      ?.querySelector(`#${CSS.escape(id)}`)
      ?.scrollIntoView();
  };
  return (
    <a id={id} href={href} aria-label={label} onClick={go} className="underline underline-offset-2">
      {children}
    </a>
  );
}

/** Markdown and raw HTML images alike: a workspace file shows inline, another host's image is a link showing its full address. Inside a task, a link to a workspace file opens it beside the task. */
const components: Components = {
  a: (props) => {
    const task = markedTask(props.href);
    if (task) return <TaskLink path={task}>{props.children}</TaskLink>;
    if (props.href?.startsWith("#")) return <Anchor {...props} />;
    const target = fileTarget(props.href);
    if (!target) return <Link {...props} />;
    return (
      <FileLink path={target.path} line={target.line} className="underline underline-offset-2">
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

/** `folder`: where relative links and images start, for a document kept elsewhere than the open task's folder. */
export function Markdown({ text, streaming = false, folder: own }: { text: string; streaming?: boolean; folder?: string }) {
  const links = useFileLinks();
  const folder = own ?? links?.folder;
  const known = links?.known;
  const remark = useMemo(() => [...remarkBase, remarkLinks(folder, known)] as never, [folder, known]);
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
      // A link opens in a new tab, as a real link: ⌘-click, long-press and the hover address work.
      linkSafety={{ enabled: false }}
      // 0 turns off the 300 px height cap.
      tableMaxHeight={0}
      shikiTheme={["github-light-high-contrast", "github-dark"]}
    >
      {promoteSingleDollarMath(text)}
    </Streamdown>
  );
}
