# Website build (frontend only)

The PaidOnChain **npm package and API Worker have zero runtime dependencies**. This folder only builds
the website's static assets into `public/assets/` (served by Cloudflare static assets) and writes the
hashed-URL manifest `worker/site/assets.js`. Built files are committed, so deploys need no build step.

```bash
cd site
npm install        # three.js, esbuild, Inter, JetBrains Mono (website only)
npm run build      # re-run after editing site/src/*
cd .. && npm test  # checks links, assets, CSP, budgets and licenses
```

- `src/hero.js`: procedural three.js scene (lazy-loaded; the SVG poster in `worker/site/content/art.js` is the fallback)
- `src/site.css`, `src/app.js`, `src/home.js`, `src/playground.js`, `src/theme.js`
- `public/assets/og.jpg`: 1200x630 social image from the home page hero, without version or network count; `node site/og.mjs` renders it (needs Playwright)

Licenses: see `/legal/third-party` and `public/assets/THIRD_PARTY_NOTICES.txt`.
