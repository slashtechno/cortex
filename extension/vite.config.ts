import { defineConfig } from "vite";

const file = (name: string) => `${import.meta.dirname}/${name}`;

export default defineConfig({
  base: "./",
  build: {
    modulePreload: false,
    rollupOptions: {
      input: { popup: file("popup.html"), background: file("background.ts"), page: file("page.ts") },
      output: { entryFileNames: "[name].js", assetFileNames: "[name][extname]" },
    },
  },
});
