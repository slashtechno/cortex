// Cortex's version: the root package.json's.
import { readFileSync } from "node:fs";

// The workspace root's package.json, copied into every image.
const own = (): string => (JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string }).version;

export const VERSION: string = own();
