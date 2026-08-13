import type { Config } from "@react-router/dev/config";

export default {
  // No prerender() — this is a private, single-user tool, nothing to
  // prerender for SEO/anonymous first-paint. Build output is a pure static
  // SPA bundle (build/client/), served by app's Bun/Hono process — no
  // separate Node runtime needed at deploy time.
  ssr: false,
} satisfies Config;
