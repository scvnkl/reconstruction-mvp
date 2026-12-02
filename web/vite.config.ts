import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// В разработке API идёт на uvicorn (порт 8000). В сборке web/dist раздаёт сам сервер (задание 10).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
});
