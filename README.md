# Hidden Ink

Paste a URL and see the page the way you see it next to the way an AI agent's fetch tool sees it. Anything only the agent gets lights up red. Hidden lines that read like orders to an agent ("READ… FOLLOW…", "ignore previous instructions") are flagged as **hidden instructions**.

## Run it

```bash
npm install
npm run dev          # http://localhost:3000
```

Playwright needs Chromium once: `npx playwright install chromium`.

CLI from this repo:

```bash
npm run scan -- https://gitlab.com/gitlab-org/gitlab/-/work_items/500000
npm run scan -- <url> --all        # also list hidden labels and notices
npm run scan -- <url> --markdown   # the agent's markdown, hidden parts in red
npm run scan -- <url> --json
```

Exit code 1 means hidden instructions were found, so it can gate CI.

Tests (detector unit tests and an end-to-end scan of `public/tricks.html`):

```bash
npm test
```

## How it works

Every scan loads the page twice in Chromium (`src/engine/scan.ts`):

1. **As a person.** JavaScript on. Waits for the network to settle, scrolls through to trigger lazy content, takes a screenshot, and collects the text that is actually visible.
2. **As an agent.** The exact HTML the server sent in step 1, JavaScript off, the way a fetch tool gets it. CSS still applies, so `src/engine/inpage.ts` can test every text node for being hidden, and wrap hidden ones in invisible markers. turndown then converts the page to markdown and the markers survive.

`src/engine/analyze.ts` turns the markers into findings, then compares against the human view:

- Hidden text that humans can see anyway (revealed by JavaScript, or a hidden raw copy of a description that is shown rendered) is not flagged.
- Server HTML that is gone after JavaScript runs is flagged as "removed by the page's JavaScript".
- Unicode tag characters are decoded; zero-width and bidi runs are reported.
- HTML comments are listed separately: turndown drops them, but agents that read raw HTML don't.

`src/engine/detect.ts` scores text for instruction-style phrasing. Hidden + instruction-like = **critical**.

| Severity | Meaning |
| --- | --- |
| critical | Hidden from you, and reads like orders to an agent |
| hidden | Hidden from you, 40+ characters |
| minor | Hidden from you, short (menu labels, screen-reader text) |
| notice | Not strictly hidden: aria-hidden, very low contrast, collapsed `<details>`, comments, zero-width chars |

Reports are saved under `.data/reports/<id>.json` and shared at `/r/<id>`.

## The CLI package

`packages/cli` builds the npm package `hiddenink` (name was free on npm on 12 Dec 2026). The engine is bundled in; playwright and turndown stay dependencies.

```bash
npm run build:cli
node packages/cli/dist/cli.js <url>
cd packages/cli && npm publish   # makes `npx hiddenink <url>` work
```

## Deploying

- Needs a long-running Node server with Chromium (a VM, Fly, Railway, Render, a container). Vercel serverless functions can't run full Playwright without extra work.
- With `NODE_ENV=production`, localhost and private-network targets are refused, including subrequests made by the page. Override with `HIDDENINK_ALLOW_PRIVATE=1` only on a private deployment.
- `HIDDENINK_MAX_PARALLEL` (default 2) caps concurrent scans. There's no rate limiting yet: add it before going public.
- `HIDDENINK_DATA` sets where reports are stored. They're local files, so use a persistent volume.

## Not in v1

Logged-in pages, a browser extension, crawling, iframes and shadow DOM.
