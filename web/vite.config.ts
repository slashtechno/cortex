import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import { CSP } from "@cortex/shared";

// Changes with every build; an open tab compares it with /build.json to notice a deploy.
const BUILD_ID = crypto.randomUUID();

export default defineConfig(({ command }) => ({
  define: command === "build" ? { __BUILD_ID__: JSON.stringify(BUILD_ID) } : {},
  plugins: [
    {
      name: "cortex-build-id",
      apply: "build",
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "build.json", source: JSON.stringify({ id: BUILD_ID }) });
      },
    },
    react(),
    tailwind(),
    // The worker only shows and clears notifications; with no injection point nothing is precached, so a build never serves stale files.
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      injectRegister: false,
      // A sign-in proxy in front lets the manifest through only with the browser's cookies.
      useCredentials: true,
      injectManifest: { injectionPoint: undefined },
      devOptions: { enabled: true, type: "module" },
      manifest: {
        name: "Cortex",
        short_name: "Cortex",
        start_url: "/",
        scope: "/",
        display: "standalone",
        // Sharing a link or text to Cortex from a phone opens Home with it in the composer.
        share_target: { action: "/", method: "GET", enctype: "application/x-www-form-urlencoded", params: { title: "title", text: "text", url: "url" } },
        background_color: "#fafafa",
        theme_color: "#fafafa",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ],
  // Libraries only lazy previews import; listed so the dev server bundles them at start instead of reloading the page on first use.
  optimizeDeps: { include: ["@pierre/diffs/react", "react-pdf", "mammoth", "dompurify", "read-excel-file/browser", "papaparse"] },
  // Core proxies the app to this server in development, so the address to open is core's.
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  preview: { headers: { "Content-Security-Policy": CSP } },
}));
