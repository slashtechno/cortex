// A value carried as an https address on a reserved name, which never resolves: the Markdown sanitizer keeps it where it drops a relative one.

/** `mark` wraps a value; `read` gives it back from a marked address, null for any other or a malformed one. */
export function marker(name: string) {
  const base = `https://${name}.cortex.invalid/`;
  return {
    mark: (value: string) => base + encodeURIComponent(value),
    read(href: unknown): string | null {
      if (typeof href !== "string" || !href.startsWith(base)) return null;
      try {
        return decodeURIComponent(href.slice(base.length));
      } catch {
        return null;
      }
    },
  };
}
