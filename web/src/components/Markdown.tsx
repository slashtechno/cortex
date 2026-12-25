import { Streamdown, defaultComponents, defaultRehypePlugins, defaultRemarkPlugins, type Components } from "streamdown";
import { code } from "@streamdown/code";
import remarkMath from "remark-math-extended";
import rehypeKatex from "rehype-katex";
import rehypeSlug from "rehype-slug";
import remarkFrontmatter from "remark-frontmatter";
// A selection holding a formula copies its LaTeX as plain text, in place of the rendered glyphs twice over.
import "katex/contrib/copy-tex";
import { Image } from "lucide-react";
import { promoteSingleDollarMath } from "../lib/dollarMath.ts";
import { inlineImage } from "../lib/images.ts";
import { api } from "../lib/api.ts";
import { useMemo, type ComponentProps } from "react";
import { scrollToLink } from "../lib/anchors.ts";
import { fileHref, fileOf, fileTarget, linkPart, useFileLinks, workspacePath } from "../lib/panel.ts";
import { FileLink } from "./FileLink.tsx";
import type { Nodes, Root } from "mdast";
import { linkMentions } from "../lib/autoLinks.ts";
import { TaskLink } from "./TaskLink.tsx";
import { taskPath, markTask, markedTask } from "../lib/taskLink.ts";

type Hast = { tagName?: string; properties?: Record<string, unknown>; children?: Hast[] };

// Both props replace Streamdown's defaults (GFM, sanitize, harden), so those are passed back in. KaTeX runs after sanitize so its markup survives.
// Headings get ids before it, so it prefixes them like any other and points the document's own links at them.
const { raw, ...checks } = defaultRehypePlugins;
const remarkBase = [...Object.values(defaultRemarkPlugins), [remarkMath, { singleDollarTextMath: false }]];

/** A document's front matter, shown as the YAML it is; without this its last line reads as a heading. */
const frontMatter = [
  remarkFrontmatter,
  () => (tree: Root) => {
    const first = tree.children[0];
    if (first?.type === "yaml") tree.children[0] = { type: "code", lang: "yaml", value: first.value };
  },
];

/** Links the task's files wherever a reply names them. */
const remarkMentions = (folder?: string, known?: ReadonlySet<string>) => () => (tree: Nodes) => {
  if (folder && known) linkMentions(tree, folder, known);
};

/** Marks links to tasks, and links and images to workspace files, in Markdown and raw HTML alike. Runs before the sanitizer, which blocks a relative address and any unknown scheme. */
const rehypeLinks = (folder?: string) => () => (tree: Hast) => {
  const walk = ({ tagName, properties: p, children }: Hast) => {
    const key = tagName === "img" ? "src" : "href";
    const url = p?.[key];
    if ((tagName === "a" || tagName === "img") && typeof url === "string") {
      const path = folder && workspacePath(url, folder);
      if (key === "href" && taskPath(url)) p!.href = markTask(url);
      else if (path) p![key] = fileHref(path, key === "href" ? linkPart(url) : undefined);
    }
    children?.forEach(walk);
  };
  walk(tree);
};

const DefaultImage = defaultComponents.img;
const Link = defaultComponents.a;

/** A link to a heading or footnote scrolls to it in its own document; the address stays the page's. */
function Anchor({ id, href, children, "aria-label": label }: ComponentProps<"a">) {
  return (
    <a id={id} href={href} aria-label={label} onClick={scrollToLink} className="underline underline-offset-2">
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
      <FileLink path={target.path} at={target.at} className="underline underline-offset-2">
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
  const remark = useMemo(() => [...(own === undefined ? [] : frontMatter), ...remarkBase, remarkMentions(folder, known)] as never, [own, folder, known]);
  const rehype = useMemo(() => [raw, rehypeLinks(folder), rehypeSlug, ...Object.values(checks), [rehypeKatex, { strict: "ignore" }]] as never, [folder]);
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
