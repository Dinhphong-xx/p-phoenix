import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Standalone build for the Netlify deployment.
// Output goes to p-phoenix-deploy/dist/ (the publish dir in netlify.toml),
// NOT to client/dist/.
// (Copied from the P-POKER deploy; the extraction worker adjusts it if
// the P-Phoenix source does not use Tailwind.)
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "../dist",
    emptyOutDir: true,
  },
});
