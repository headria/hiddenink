# hiddenink

See a web page the way an AI agent's fetch tool sees it, and find everything you can't see.

```bash
npx hiddenink https://example.com
```

It loads the page twice: once like a person (JavaScript on, rendered), once like an agent's fetch tool (the raw HTML, turned into markdown). Text that only the agent gets is listed with the reason it's hidden: `display: none`, off-screen, white-on-white, zero font size, `<noscript>`, HTML comments, zero-width or Unicode tag characters, and more. Hidden lines that read like orders to an agent ("READ… and FOLLOW…", "ignore previous instructions") are flagged as hidden instructions.

The first run needs Chromium for Playwright: `npx playwright@1.65.0 install chromium`.

Options: `--all`, `--markdown`, `--json`, `--timeout <s>`, `--no-color`. Exit code 1 means hidden instructions were found, so it can gate CI.
