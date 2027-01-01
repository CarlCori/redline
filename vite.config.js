// Relative base so the build works from any subpath:
// https://<user>.github.io/<repo>/ , a custom domain, or the dev/preview server.
import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

export default defineConfig({
  base: './',
  define: {
    __VER__: JSON.stringify(pkg.version),
  },
});
