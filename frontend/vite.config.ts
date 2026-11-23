import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const backendUrl =
    env.BACKEND_URL || process.env.BACKEND_URL || "http://localhost:8000";

  return {
    server: {
      proxy: {
        "/api": {
          target: backendUrl,
          ws: true,
          changeOrigin: true,
        },
      },
    },
  };
});
