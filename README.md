# The Bubble

**Everyone kept talking about the AI bubble, but has anyone actually seen it?**

The Bubble draws three economic bubbles — AI, dot-com and housing — as company bubbles sized by value, with money arrows between the companies and a timeline to move through the days.

**See it live:** https://bubble.rathtakrit.com

![Chapter 6, The circle: OpenAI, Nvidia, Oracle and AMD with money lines between them, above the timeline](docs/screenshots/story.png)

## What you can do

**Story.** Each bubble page opens in Story mode at chapter 1: AI in 11 chapters, dot-com in 9 and housing in 9. Read with **← Earlier** and **Next chapter →**, or open **All chapters**. On the last chapter, **Next chapter →** becomes **Explore any day**.

**Explore.** The compass button **Explore day by day** switches to the day-by-day view on the chapter's day. Drag the timeline, tap a dot, or use **← Earlier** / **Later →**. The bubbles resize and the news card explains what happened. The book button **Back to the story** returns.

**Follow the money.** Arrows show who paid whom, with a source for each deal. Click or tap a company to see its value on that day, its money lines and its news.

| Bubble | Money lines |
|---|---|
| AI | Investment (blue), Cloud deal (orange), Chip deal (teal) |
| Dot-com | Investment deal, Takeover deal, Capacity swap, Vendor loan |
| Housing | Investment deal, Takeover deal, Loan sale, Insurance, Short-term loan, Rescue |

Each bubble draws its first three kinds in blue, orange and teal, in that order. Any further kind is drawn in quiet ink.

**Compare.** Put two bubbles side by side on one scale. Pick each side's bubble and moment — Start, Lowest recorded, Peak recorded or Latest — and measure by Size or Change %. Swap A and B, or open the players and sources.

## Where the numbers come from

Every value, deal and news item links to its source on the page. The data is plain JSON anyone can read:

| File | Holds |
|---|---|
| `data/companies.json` | The companies |
| `data/values.json` | Their values over time (mostly year-end market values, plus peaks and the latest value) |
| `data/deals.json` | Money moving between them |
| `data/news.json` | The news items on the timeline |
| `data/past/dotcom/`, `data/past/housing/` | The same files for the past bubbles |

**Found a wrong number or a dead link?** Open an issue with the item and a better source.

## Run it yourself

Needs Node 22 (see `.nvmrc`).

```sh
npm ci               # install
npm run dev          # start a local copy; open the address it prints
npm run check        # data checks, unit tests, type check and a production build
npx playwright test  # browser checks of the timeline, story and Compare at both widths
```

## How it's made

This project is a bench test for an AI coding agent system that is being developed. Some features and fixes run overnight without supervision, and the developer will update the site as news about the AI bubble comes in.

Built with Astro, TypeScript and D3. The plan and every design decision are in [`docs/briefs/2026-11-23-aibubble.md`](docs/briefs/2026-11-23-aibubble.md). Rules for anyone (or any agent) changing this repo are in [`AGENTS.md`](AGENTS.md).

This project is made for fun. Not financial advice. Do not take anything for granted, as there may be mistakes.
