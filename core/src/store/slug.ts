// The slug a project or connection gets from its first name, for a folder or a tool's name; it never changes after.
import slugify from "@sindresorhus/slugify";

/** `fallback`: for a name with no letters to keep. A taken one gets a number, past `max` characters if it must. */
export function freeSlug(name: string, o: { fallback: string; taken: (slug: string) => boolean; max?: number }): string {
  // Again after the cut, which may leave a dash at the end.
  const base = slugify(slugify(name).slice(0, o.max)) || o.fallback;
  let slug = base;
  for (let n = 2; o.taken(slug); n++) slug = `${base}-${n}`;
  return slug;
}
