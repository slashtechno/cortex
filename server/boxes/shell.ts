/** Where a box's only user lives. */
export const home = "/home/dev";

/** One word for a shell, whatever is in it. */
export const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** Writes what it is given to a file, all at once: a program that starts meanwhile never reads half of it. */
export const writeTo = (path: string) => `cat > ${quote(path)}.$$ && mv ${quote(path)}.$$ ${quote(path)}`;
