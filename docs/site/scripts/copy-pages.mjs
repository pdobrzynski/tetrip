// Copies the markdown pages from docs/ into public/, where the site fetches them.
import { copyFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const PAGES = ['HOME.md', 'DOCS.md', 'CLI.md', 'API.md']

for (const page of PAGES) {
  copyFileSync(fileURLToPath(new URL(`../../${page}`, import.meta.url)), fileURLToPath(new URL(`../public/${page}`, import.meta.url)))
}
