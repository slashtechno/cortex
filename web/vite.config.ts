import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    tailwindcss(),
    reactRouter(),
    tsconfigPaths(),
    // generateSW builds a hash-based precache manifest from the actual build
    // output (Vite already content-hashes JS/CSS filenames) — the service
    // worker's own revision list changes whenever a build changes, so a
    // fresh deploy invalidates old caches automatically instead of needing
    // a manually-bumped CACHE_NAME the way the old Python app's sw.js did.
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: "auto",
      manifest: {
        name: "Cortex",
        short_name: "Cortex",
        description: "Full-stack autonomous agent",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "any",
        background_color: "#0d1117",
        theme_color: "#0d1117",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
        ],
      },
      workbox: {
        // /api/* responses are per-session, auth'd data (chat history,
        // vault key names, session status) — caching them in the SW's
        // Cache Storage would let a signed-out browser tab, or a stale
        // background sync, replay another session's data. Only the static
        // SPA shell is ever precached; every /api/* request bypasses the
        // SW entirely and goes straight to the network.
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        globIgnores: ["**/api/**"],
      },
    }),
  ],
  server: { port: 5173 },
});
