// The web app's Content-Security-Policy: scripts, styles, images and fetches stay on this origin. Core sends it with every page and asset.
export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; worker-src 'self'; manifest-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'";

// Vite's dev server adds an inline React refresh script, and its client polls for a restart from a blob worker; only development sends this.
export const DEV_CSP = CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace("worker-src 'self'", "worker-src 'self' blob:");
