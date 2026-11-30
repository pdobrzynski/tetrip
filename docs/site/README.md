# tetrip docs site

The site at https://tetrip.dev. The pages are the markdown files in `docs/` (`HOME.md`, `DOCS.md`, `CLI.md`, `API.md`). Edit them there: `npm run dev` and `npm run build` copy them into `public/`.

```bash
npm ci
npm run dev      # local preview
npm run build    # output in dist/
```

Pushes to `master` that change `docs/**` deploy the site to Cloudflare Pages (`.github/workflows/docs.yml`).

Search uses Algolia DocSearch. Copy `.env.example` to `.env` and fill it in to try it locally. The deploy reads the same values from the repository's Actions variables.
