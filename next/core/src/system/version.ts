// The image's version and the repository its releases come from, both set when the image is built.
import { readFileSync } from "node:fs";

// The workspace root's package.json, copied into every image.
const own = (): string => (JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string }).version;

export const VERSION: string = process.env.CORTEX_VERSION || own();

/** `owner/name` on GitHub; unset (as in development) turns the release check off. */
export const REPO: string | null = /^[\w.-]+\/[\w.-]+$/.test(process.env.CORTEX_REPO ?? "") ? process.env.CORTEX_REPO! : null;

export const UPDATE_COMMAND = "docker compose pull && docker compose up -d --wait";
