import { defineConfig } from "vite";

// The playground is a static site: it must run on GitHub Pages with no server.
// `base: "./"` makes every asset URL relative, so the same build works at
// https://user.github.io/repo/ without hardcoding the repository name.
export default defineConfig({
  root: "web",
  base: "./",
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
    target: "es2022",
    // Monaco is large; a single chunk keeps the number of requests low for a tool
    // that is loaded once and then runs entirely offline.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("monaco-editor")) return "monaco";
          return undefined;
        },
      },
    },
  },
  worker: {
    format: "es",
  },
  server: {
    host: "0.0.0.0",
    port: 4173,
    strictPort: true,
    // The preview proxy reaches the dev server through a different host name.
    allowedHosts: true,
    fs: {
      // The web app imports the compiler and runtime from ../../packages.
      allow: [".."],
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 4173,
    strictPort: true,
    allowedHosts: true,
  },
});
