// Links inside a shown document: to its own headings and footnotes, whose ids its sanitizer prefixed so they never meet the page's.
import type { MouseEvent } from "react";

const PREFIX = "user-content-";

/** Scrolls to the place a link names after #, inside `within`. */
export function scrollToId(within: Element, hash: string) {
  let id = hash;
  try {
    id = decodeURIComponent(hash);
  } catch {}
  within.querySelector(`#${CSS.escape(id.startsWith(PREFIX) ? id : PREFIX + id)}`)?.scrollIntoView();
}

/** For a link, or the root of a document that holds some: one to a place in the document scrolls there, and the address stays the page's. */
export function scrollToLink(e: MouseEvent) {
  const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
  if (!link) return;
  e.preventDefault();
  scrollToId(link.closest(".prose-log")!, link.hash.slice(1));
}
