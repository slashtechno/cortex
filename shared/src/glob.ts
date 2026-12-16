// Patterns where only * is special, standing for any run of characters: mail address rules and gate rules' tool names.

/** Whether `text` matches `pattern` whole. A plain left-to-right scan, never a regular expression, since the text may come from anyone. */
export function globMatches(pattern: string, text: string): boolean {
  const parts = pattern.split("*");
  const first = parts[0]!;
  const last = parts.at(-1)!;
  if (parts.length === 1) return text === first;
  if (text.length < first.length + last.length || !text.startsWith(first) || !text.endsWith(last)) return false;
  // Each middle piece is found at its earliest place after the one before, which is enough when * is the only wildcard.
  let at = first.length;
  const end = text.length - last.length;
  for (const piece of parts.slice(1, -1)) {
    const hit = text.indexOf(piece, at);
    if (hit < 0 || hit + piece.length > end) return false;
    at = hit + piece.length;
  }
  return true;
}

/** Whether a rule's tool names bash, the only tool whose calls carry a command for a pattern to match. */
export const ruleTakesPattern = (tool: string): boolean => globMatches(tool.trim(), "bash");
