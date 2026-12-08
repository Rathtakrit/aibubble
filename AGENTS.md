# AI Bubble rules

Public repository for [bubble.rathtakrit.com](https://bubble.rathtakrit.com). Every file, issue, pull request, and commit is public and cannot be taken back.

## Current state

- **Static site (`src/`).** Astro 7 with strict TypeScript, CSS, inline SVG charts, and `d3-force` running in a Web Worker (`src/scripts/layout.worker.ts`) with IndexedDB caching. Pages cover AI (`/`), dot-com (`/past/dotcom/`), housing (`/past/housing/`), Compare (`/compare/`), and `/404`.
- **Worker and database (`worker/`, `migrations/`).** Cloudflare Worker (`worker/index.ts`, `worker/vote-api.ts`) serves static assets from `dist/` and `/api/*` endpoints backed by Cloudflare D1 (`will-it-pop`, `migrations/0001_votes.sql`).
- **Content and design (`data/`, `docs/story/`, `design/`).** Sourced JSON datasets live in `data/` (`companies.json`, `values.json`, `deals.json`, `news.json`, `data/past/dotcom/`, `data/past/housing/`, and `data/cpi.json`). Story chapters live in `docs/story/`. Reference HTML boards live in `design/`.

## Never

- Commit secrets, keys, tokens, passwords, `.env` files, or private personal data.
- Publish AI-written copy without the owner's approval in a pull request.
- Push directly to `main`, force-push, or merge a pull request without owner approval.
- Say buy or sell, give financial advice, or predict prices.
- Add a paid service or new runtime dependency without the owner's OK.
- Invent visual design beyond `design/` without asking the owner.

## Always

- Keep an HTTPS source link on every company value, deal, news item, and CPI entry in `data/`.
- Write in plain words and explain investment terms the first time they appear.
- Keep desktop (`>= 900px`) and phone (`360x780` and `390x844`) clean. Touch targets must be at least `44px`, phone Story, Explore, and Compare must fit without vertical scroll on normal phones, and animations must respect `prefers-reduced-motion`.
- Keep Vote backward-compatible with existing `YYYY-MM` rows in D1. Quarters `Q1` through `Q4` map to end-of-quarter months `03`, `06`, `09`, and `12` through `2030-12`.

## Checks before finishing

- Run `npm run check` (`check:data`, `node --test`, `astro check`, and `astro build`).
- Run `npx playwright test` (desktop and phone suites in `tests/`).
- Playwright starts `astro preview` on port `4321` with `reuseExistingServer: false`. Free port `4321` first if another server holds it, and run only one Playwright suite at a time across sessions or worktrees.
