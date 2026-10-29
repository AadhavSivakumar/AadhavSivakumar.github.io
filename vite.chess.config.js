import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

// The chess openings trainer (chess/index.html, src/chess/), built on its own
// into dist/chess/ AFTER the site's build, and only for the GitHub Pages copy
// (the owner: it "does not need to deploy to aadhav.dev"). .github/workflows/
// deploy.yml runs `npm run build:chess`; Cloudflare's build of aadhav.dev runs
// `npm run build` alone. A separate build, not a second input in
// vite.config.js: as a second input it shared a chunk with the site and
// renamed index-*.js, so the two copies of the site would no longer match.
// `npm run dev` serves it at /chess/ as it is.
const here = p => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  root: here('./chess'),
  base: '/chess/',
  publicDir: false,
  build: {
    outDir: here('./dist/chess'),
    emptyOutDir: true,
  },
})
