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

## Deploying (free, on Hugging Face Spaces)

The app needs a real Chromium on the server, so it ships as a Docker image built on Playwright's base image. Hugging Face Spaces runs it for free (16 GB RAM) at `https://<user>-hiddenink.hf.space`.

```bash
hf auth login                              # once, with a write token
deploy/huggingface.sh <hf-username>/hiddenink
```

The script uploads the files git tracks, with `deploy/space-README.md` as the Space's README, and Hugging Face builds the image. To try the image locally: `docker build -t hiddenink . && docker run -p 7860:7860 hiddenink`.

- In production, localhost and private-network targets are refused, including subrequests made by the page. `HIDDENINK_ALLOW_PRIVATE=1` lifts that on a private deployment.
- Each IP gets `HIDDENINK_SCANS_PER_10MIN` scans (default 8). `HIDDENINK_MAX_PARALLEL` (default 2) and `HIDDENINK_MAX_WAITING` (default 8) bound the queue.
- Reports live in `HIDDENINK_DATA` (`/tmp/hiddenink-reports` in the image), capped at `HIDDENINK_MAX_REPORTS` (default 2000). Free Spaces have no persistent disk, so report links stop working when the Space restarts or rebuilds.
- Free Spaces sleep after 48 hours without visits and wake on the next one.

## Not in v1

Logged-in pages, a browser extension, crawling, iframes and shadow DOM.
