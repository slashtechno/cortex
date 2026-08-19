import { hc } from "hono/client";
import type { AppType } from "@cortex/app";

// Empty string = relative, same-origin — the production default. Caddy
// (web's container) reverse-proxies /api/* to `app` and serves the SPA
// build for everything else, so the browser only ever talks to one origin
// and the session cookie stays first-party. Dev mode (no Caddy in front of
// the Vite dev server) overrides this to reach `app` directly and cross-
// origin — see web/.env.development.
const API_URL = import.meta.env.VITE_API_URL ?? "";

// End-to-end typed client, zero codegen — `AppType` is inferred directly
// from app's Hono route definitions (see app/src/index.ts). Routes are
// mounted under /api there; `.api` here peels that prefix back off so every
// existing call site (`api.sessions...`, `api.auth.login...`) reads exactly
// as if the routes were mounted at the root. `credentials: "include"` is
// still needed in dev, where web and app really are cross-origin.
export const api = hc<AppType>(API_URL, { init: { credentials: "include" } }).api;

// Every mutation across the app follows the same shape: `res.ok` -> use the
// body, otherwise pull `{ error }` off the JSON body and fall back to a
// caller-supplied message. Centralizing it here removes ~15 copy-pasted
// try/catch triplets that all did this by hand.
export async function extractError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return body.error ?? fallback;
  } catch {
    return fallback;
  }
}
