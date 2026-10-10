import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    // The manifest only exists in a build; asking the dev router for it would crash the dev server.
    {
      name: "dev-no-manifest",
      configureServer(server) {
        server.middlewares.use("/manifest.webmanifest", (_req, res) => {
          res.statusCode = 404;
          res.end();
        });
      },
    },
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
      // manifest.icons are precached automatically; these public/ files
      // aren't referenced from the manifest or any JS import, so Workbox
      // needs to be told about them explicitly to precache them too.
      includeAssets: ["favicon.ico", "favicon-16.png", "favicon-32.png", "apple-touch-icon.png"],
      manifest: {
        name: "Cortex",
        short_name: "Cortex",
        description: "Full-stack autonomous agent",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "any",
        background_color: "#fafafa",
        theme_color: "#fafafa",
        // icon-{192,512}.png, icon-512-maskable.png, apple-touch-icon.png,
        // and favicon-{16,32}.png/favicon.ico are all generated from
        // icon.svg / icon-maskable.svg — see `bun run generate-icons`.
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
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
        // Push and notification-click handlers.
        importScripts: ["/push-sw.js"],
      },
    }),
  ],
  // Development talks to the running app (a trial instance, or `bun run` in app/); override with APP_URL.
  server: { port: 5173, proxy: { "/api": { target: process.env.APP_URL ?? "http://127.0.0.1:8102", changeOrigin: false, ws: true } } },
});
