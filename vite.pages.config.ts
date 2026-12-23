import { defineConfig } from 'vite';

// The demo page (index.html + src/paper), built for GitHub Pages.
// Relative base, so the same build works under /untype/, a fork's
// name, or straight off disk. Output goes to _site/, which is what
// .github/workflows/pages.yml uploads.
export default defineConfig({
  base: './',
  build: {
    outDir: '_site',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: true,
  },
});
