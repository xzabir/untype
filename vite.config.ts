import { defineConfig } from 'vite';

// The library is the product; index.html is just a page that uses it.
// `vite` serves that page for the demo, `vite build` bundles the library
// to dist/untype.js (declarations are emitted by tsc, see package.json).
export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      formats: ['es'],
      fileName: 'untype',
    },
    target: 'es2022',
    sourcemap: true,
    // Small enough to read, and worth reading. Leave the comments in.
    minify: false,
  },
});
