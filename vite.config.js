import { defineConfig } from 'vite';

// Relative base so the build works from any subpath:
// https://<user>.github.io/<repo>/ , a custom domain, or the dev/preview server.
export default defineConfig({
  base: './',
});
