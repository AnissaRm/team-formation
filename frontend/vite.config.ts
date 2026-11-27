import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// In development, /api is forwarded to the FastAPI server, so the browser sees one
// origin (same as in production, where the API serves the built front end).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://localhost:8000",
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    restoreMocks: true,
  },
});
