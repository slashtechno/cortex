/** Where a box's only user lives. */
export const home = "/home/dev";

/** One word for a shell, whatever is in it. */
export const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
