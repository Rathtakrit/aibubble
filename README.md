# The Bubble

Everyone talks about the AI bubble. This site lets you see it.

The Bubble maps the AI, dot-com, and housing bubbles as company circles sized by market value, with money arrows showing who paid whom along a timeline. Every value, deal, and news item links to its source.

Live site at [bubble.rathtakrit.com](https://bubble.rathtakrit.com).

![Chapter 6, The circle, showing OpenAI, Nvidia, Oracle and AMD with money lines between them above the timeline](docs/screenshots/story.png)

## What you can do

- **Story.** Guided chapters walk through AI (11 chapters), dot-com (9), and housing (9). Open **All chapters** to jump around, or keep going past the last chapter into Explore mode.
- **Explore.** Move along the timeline day by day to watch bubbles resize, trace color-coded money arrows (investment, cloud, chip, takeover, loan, and rescue deals), and read sourced news cards.
- **Compare.** Put any two bubbles or company subsets side by side at Start, Lowest, Peak, or Latest. Measure by Size, Change %, or Growth, with an optional US CPI-U inflation adjustment toggle.
- **Will it pop?** Pick when you think the AI bubble pops (`Q1 2027` to `Q4 2030`, or `Never`) and view the live reader vote chart.

## Tech stack

- **Framework.** Astro 7 static site generation with strict TypeScript.
- **Languages.** TypeScript, CSS, Astro components, SQL (D1 database schema), Markdown (story chapters), and JSON (bubble and CPI datasets).
- **Visualization.** `d3-force` physics inside a Web Worker with IndexedDB layout caching, rendered with inline SVG.
- **Backend and hosting.** Cloudflare Workers serving static assets from `dist/` and `/api/*` vote endpoints backed by Cloudflare D1 (`will-it-pop`).
- **Testing.** Node's built-in test runner (`node --test`), `scripts/check-data.mjs` schema and link validation, `astro check`, and Playwright end-to-end tests at desktop and phone widths.

## Project layout

| Folder | Purpose |
|---|---|
| `src/` | Astro pages, UI components, TypeScript logic, Web Worker physics, and CSS |
| `data/` | Sourced JSON for AI, `past/dotcom/`, `past/housing/`, and `cpi.json` |
| `docs/story/` | Markdown chapters for all three bubbles |
| `worker/` | Cloudflare Worker entry point and `/api/*` vote handler |
| `migrations/` | SQLite / Cloudflare D1 migration (`0001_votes.sql`) |
| `scripts/` | Build helpers and dataset validation (`check-data.mjs`) |
| `tests/` | Playwright browser tests for story, timeline, compare, vote, and navigation |

## Run it locally

Requires Node 22 (see `.nvmrc`).

```sh
npm ci               # install dependencies
npm run dev          # start a local dev server
npm run check        # run data checks, unit tests, type checks, and production build
npx playwright test  # run desktop and phone browser checks
```

Built for learning and fun, not financial advice. Found a wrong number or dead link? Open an issue with the item and a better source. Rules for contributors and agents live in [`AGENTS.md`](AGENTS.md).
