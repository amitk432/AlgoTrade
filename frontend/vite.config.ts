import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { defineConfig, loadEnv, type Plugin } from "vite";

/** Write .br and .gz next to each asset; nginx serves them as is, so the small server never compresses assets itself. */
function precompress(): Plugin {
  let outDir = "";
  return {
    name: "precompress",
    apply: "build",
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    closeBundle() {
      const dir = path.join(outDir, "assets");
      for (const file of readdirSync(dir)) {
        if (!/\.(js|css|svg)$/.test(file)) continue;
        const source = readFileSync(path.join(dir, file));
        writeFileSync(path.join(dir, `${file}.br`), brotliCompressSync(source));
        writeFileSync(path.join(dir, `${file}.gz`), gzipSync(source, { level: 9 }));
      }
    },
  };
}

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
    plugins: [precompress()],
    server: { proxy },
    preview: { proxy },
  };
});
