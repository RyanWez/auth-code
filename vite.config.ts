import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// https://vite.dev/config/
export default defineConfig({
  base: "",
  plugins: [react(), tailwindcss()],
  build: {
    modulePreload: false,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          // Originkit avatars stay in their own lazy chunk ("/react/" below
          // would otherwise swallow @originkit/avatars/react into vendor-react).
          if (id.includes("@originkit/")) return;
          if (id.includes("@supabase/")) return "vendor-supabase";
          if (id.includes("motion") || id.includes("framer-motion")) return "vendor-motion";
          if (id.includes("@dnd-kit/")) return "vendor-dnd";
          if (id.includes("react-dom") || id.includes("/react/")) return "vendor-react";
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
