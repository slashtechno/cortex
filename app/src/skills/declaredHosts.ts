// The hosts a skill declares in REQUIRES.hosts, read from its source text for the review card. Display only:
// nothing enforces them, and a literal list is all this finds.
export function extractDeclaredHosts(source: string): string[] {
  const match = source.match(/hosts\s*:\s*\[([^\]]*)\]/);
  if (!match) return [];
  const literals = [...match[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
  return [...new Set(literals)];
}
