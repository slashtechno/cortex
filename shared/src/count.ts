// Counts ("1 file", "3 files"), for core's texts and the web app alike.

const rules = new Intl.PluralRules("en");
/** "1 file", "3 files": `many` defaults to `one` plus "s". */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${rules.select(n) === "one" ? one : many}`;
