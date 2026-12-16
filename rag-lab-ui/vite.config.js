
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  return {
    plugins: [react()],
    server: {
      proxy: {
        "/openwebui-api": {
          target: "http://localhost:3000",
          changeOrigin: true,
          rewrite: (path) =>
            path.replace(/^\/openwebui-api/, "/api"),
          headers: {
            Authorization: `Bearer ${env.OPENWEBUI_API_KEY}`,
          },
        },

        "/edge-tts": {
          target: "http://localhost:5050",
          changeOrigin: true,
          rewrite: (path) =>
            path.replace(/^\/edge-tts/, ""),
          headers: {
            Authorization: `Bearer ${env.EDGE_TTS_API_KEY}`,
          },
        },

        "/wav2lip-api": {
          target: "http://localhost:8003",
          changeOrigin: true,
          rewrite: (path) =>
            path.replace(/^\/wav2lip-api/, ""),
        },

        "/service-manager": {
          target: "http://127.0.0.1:8010",
          changeOrigin: true,
          rewrite: (path) =>
            path.replace(/^\/service-manager/, ""),
        },
      },
    },
  };
});
