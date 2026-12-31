import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = `http://127.0.0.1:${process.env.CORTEX_PORT ?? 8792}`;

export default defineConfig({
  plugins: [react()],
  // Pages open at the server's address in development too, so passkeys and cookies work the same.
  server: { proxy: { "/api": { target: server, ws: true, changeOrigin: false } } },
  build: { chunkSizeWarningLimit: 900 },
});
