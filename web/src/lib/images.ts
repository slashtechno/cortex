// Markdown images: only this origin's, data: and blob: load; any other host gets the URL in a request, so it is shown as a link.

/** Whether an image source may load inline on a page at `origin`. */
export function inlineImage(src: string, origin: string): boolean {
  if (!URL.canParse(src, origin)) return false;
  const u = new URL(src, origin);
  return u.protocol === "data:" || u.protocol === "blob:" || u.origin === origin;
}
