// Counts ("1 file", "3 files"), for core's texts and the web app alike.
import pluralize from "pluralize";

/** "files", or "file" when `n` is 1. */
export const plural = (noun: string, n?: number) => pluralize(noun, n);

/** "1 file", "3 files". */
export const count = (n: number, noun: string) => pluralize(noun, n, true);
