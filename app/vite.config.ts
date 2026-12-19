import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Porta fixa: o Tauri carrega http://localhost:1420 em desenvolvimento.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: "127.0.0.1" },
  build: { target: "es2022", outDir: "dist" },
  test: { environment: "jsdom", globals: true },
});
