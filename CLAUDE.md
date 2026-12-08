@AGENTS.md

## Repo notes

- This repository is public. Keep pull requests, commit messages, and code comments free of private paths, tokens, or personal details.
- Commits must use GitHub's private noreply email configured in local git config, never a personal email.
- The design canvas lives at `https://claude.ai/artifact/BAskMwaD6PktmpZSjhfi4h`. After changing a board the site uses, copy the updated HTML into `design/` in the same pull request.
- Cloudflare Workers preview deployments share the live `will-it-pop` D1 database (see `wrangler.jsonc`). Delete any test votes after checking a preview URL.
