import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/kdrive-api": {
        target: "https://api.infomaniak.com",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/kdrive-api/, ""),
      },
    },
  },
});
