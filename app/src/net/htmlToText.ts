// Readable text from an HTML document for model consumption: no scripts/styles/markup, link
// targets kept inline, block boundaries as newlines. A dependency-free pass — good enough that a
// fetched page costs a few KB of context instead of a few hundred, which is the point.

const DROP_TAGS = ["script", "style", "noscript", "svg", "template", "head", "iframe", "canvas"];
const BLOCK_TAGS =
  "p|div|br|li|ul|ol|h[1-6]|tr|table|thead|tbody|section|article|header|footer|nav|main|aside|blockquote|pre|hr|form|fieldset|dd|dt|dl|option|label";

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "©", reg: "®", trade: "™",
  mdash: "—", ndash: "–", hellip: "…", laquo: "«", raquo: "»", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
};

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

export function htmlToText(html: string): string {
  let s = html;
  for (const tag of DROP_TAGS) {
    s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi"), " ");
    // A body truncated mid-script (safeFetch's byte cap) leaves the tag unclosed — drop to the end.
    s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*$`, "i"), " ");
  }
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  // Links keep their target so the model can follow them without re-fetching the raw page.
  s = s.replace(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi, (_, href, inner) => {
    const text = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!text || /^(#|javascript:)/i.test(href)) return ` ${text} `;
    return ` ${text} (${href}) `;
  });
  s = s.replace(/<img\b[^>]*?alt\s*=\s*["']([^"']*)["'][^>]*>/gi, (_, alt) => (alt ? ` [image: ${alt}] ` : " "));
  s = s.replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, "gi"), "\n");
  s = s.replace(/<[^>]+>/g, " ");
  s = decodeEntities(s);
  return s
    .split("\n")
    .map((line) => line.replace(/[ \t\r\f\v ]+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n")
    .trim();
}

export function isHtmlContentType(headers: Record<string, string> | undefined, body: string): boolean {
  const ct = Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
  if (/text\/html|application\/xhtml/i.test(ct)) return true;
  return ct === "" && /^\s*(<!doctype html|<html)/i.test(body);
}
