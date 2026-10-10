import slugifyText from "@sindresorhus/slugify";

// A URL and folder safe name: transliterates accents and non-Latin letters, at most 40 characters. Empty when nothing usable is left.
export const slugify = (name: string) => slugifyText(name, { decamelize: false }).slice(0, 40).replace(/-+$/, "");
