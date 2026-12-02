import tailwind from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

/**
 * Builds and serves the web app, on the local network too. Files are watched by polling, as tools
 * that save by replacing a file can otherwise be missed.
 */
export default defineConfig({
  plugins: [vue(), tailwind()],
  server: { port: 5173, host: true, watch: { usePolling: true, interval: 200 } },
});
