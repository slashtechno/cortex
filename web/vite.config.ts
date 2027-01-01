import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";

const server = `http://127.0.0.1:${process.env.CORTEX_PORT ?? 8792}`;

export default defineConfig({
  plugins: [
    react(),
    // What PDFs need for scans and for Chinese, Japanese and Korean text. See pdf-view.tsx.
    viteStaticCopy({
      targets: ["cmaps", "wasm"].map((folder) => ({
        src: `../node_modules/pdfjs-dist/${folder}/*`,
        dest: `pdf/${folder}`,
        rename: { stripBase: true },
      })),
    }),
  ],
  // Pages open at the server's address in development too, so passkeys and cookies work the same.
  server: { proxy: { "/api": { target: server, ws: true, changeOrigin: false } } },
  build: { chunkSizeWarningLimit: 3000 },
});
