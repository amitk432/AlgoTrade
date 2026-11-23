import { defineConfig } from "vite";

const backendUrl = process.env.BACKEND_URL || "http://localhost:8000";

export default defineConfig({
  server: {
    proxy: {
      "/api": {
        target: backendUrl,
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
