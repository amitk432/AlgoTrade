import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const backendUrl =
    env.BACKEND_URL || process.env.BACKEND_URL || "http://127.0.0.1:8000";

  const proxy = {
    "/api": {
      target: backendUrl,
      ws: true,
      changeOrigin: true,
    },
    "/health": {
      target: backendUrl,
      changeOrigin: true,
    },
  };

  return {
    server: { proxy },
    preview: { proxy },
  };
});
