// Text cut to a length with a marked end, for model input and notifications; the screen cuts with CSS instead.

/** `text` at most `max` characters, the last one … when cut; counted in code points, so no emoji is split. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  // A code point is at most two code units, so only the start of a long text is split.
  const chars = Array.from(text.slice(0, max * 2));
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
}
