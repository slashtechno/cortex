// Wraps long lines, so text made of one huge line (JSON, minified HTML) can be paged by lines.
export const WRAP_CHARS = 2000;
// Room in a paged result for the note that names the next offset.
export const PAGE_NOTE_CHARS = 400;

/** Wraps lines longer than `WRAP_CHARS`, never between the halves of a surrogate pair. */
export function wrapLines(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      if (line.length <= WRAP_CHARS) return line;
      const parts: string[] = [];
      for (let i = 0; i < line.length; ) {
        let end = Math.min(i + WRAP_CHARS, line.length);
        if (end < line.length && /[\uDC00-\uDFFF]/.test(line[end]!)) end--;
        parts.push(line.slice(i, end));
        i = end;
      }
      return parts.join("\n");
    })
    .join("\n");
}
