export type FileKind = "image" | "markdown" | "svg" | "source" | "none";

const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const MARKDOWN = /\.(md|markdown)$/i;
const SVG = /\.svg$/i;
const SOURCE = /\.(txt|json|csv|log|py|ts|tsx|js|jsx|html|css|sh|yaml|yml|toml|xml)$/i;

/** How a file is previewed, from its name. Text kinds are read; images load as they are. */
export function fileKind(name: string): FileKind {
  if (IMAGE.test(name)) return "image";
  if (MARKDOWN.test(name)) return "markdown";
  if (SVG.test(name)) return "svg";
  return SOURCE.test(name) ? "source" : "none";
}

export const TEXT_LIMIT = 200_000;
export const FETCH_MAX = 5_000_000;
