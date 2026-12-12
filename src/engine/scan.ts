import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { chromium, type Browser, type BrowserContext, type Route } from "playwright";
import { buildReport, type AgentGroup, type HumanHiddenChunk } from "./analyze";
import { IN_PAGE } from "./inpage";
import type { ScanReport } from "./types";

export interface ScanOptions {
  /** Allow localhost and private-network targets. The CLI allows them; the public web app must not. */
  allowPrivate?: boolean;
  /** Take a screenshot of the human view. */
  screenshot?: boolean;
  timeoutMs?: number;
  /** Reuse a browser across scans (the web server does this). */
  browser?: Browser;
}

export interface ScanResult {
  report: ScanReport;
  screenshot?: Buffer;
}

const VIEWPORT = { width: 1280, height: 800 };
const MAX_SHOT_HEIGHT = 6000;

export class ScanError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

export function newReportId(): string {
  return randomBytes(6).toString("base64url");
}

export function normalizeUrl(input: string): URL {
  let s = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new ScanError("That doesn't look like a URL.");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new ScanError("Only http and https URLs can be scanned.");
  return u;
}

function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::") return true;
    if (v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80")) return true;
    const mapped = /::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    return mapped ? isPrivateAddress(mapped[1]) : false;
  }
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

const hostVerdicts = new Map<string, Promise<boolean>>();
async function hostIsPrivate(host: string): Promise<boolean> {
  const h = host.replace(/^\[|\]$/g, "");
  if (isIP(h)) return isPrivateAddress(h);
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".internal") || h.endsWith(".local")) return true;
  let v = hostVerdicts.get(h);
  if (!v) {
    v = lookup(h, { all: true })
      .then((addrs) => addrs.some((a) => isPrivateAddress(a.address)))
      .catch(() => false);
    hostVerdicts.set(h, v);
  }
  return v;
}

async function guardContext(ctx: BrowserContext, allowPrivate: boolean) {
  if (allowPrivate) return;
  await ctx.route("**/*", async (route: Route) => {
    const u = new URL(route.request().url());
    if ((u.protocol === "http:" || u.protocol === "https:") && (await hostIsPrivate(u.hostname))) return route.abort("blockedbyclient");
    return route.fallback();
  });
}

/**
 * Load the page twice:
 *  A. like a person: JavaScript on, wait for it to settle, scroll through it, screenshot.
 *  B. like an agent's fetch tool: the exact HTML the server sent in A, JavaScript off.
 * B annotates hidden text in place; turndown then turns it into the agent's markdown.
 */
export async function scan(input: string, opts: ScanOptions = {}): Promise<ScanResult> {
  const started = Date.now();
  const url = normalizeUrl(input);
  const allowPrivate = !!opts.allowPrivate;
  const timeout = opts.timeoutMs ?? 30_000;
  if (!allowPrivate && (await hostIsPrivate(url.hostname))) {
    throw new ScanError("Private and local addresses can't be scanned from the web app. Use the CLI for those.");
  }

  const ownBrowser = !opts.browser;
  const browser = opts.browser ?? (await launch());
  const warnings: string[] = [];
  const ctxA = await browser.newContext({ viewport: VIEWPORT });
  const ctxB = await browser.newContext({ viewport: VIEWPORT, javaScriptEnabled: false });
  try {
    await guardContext(ctxA, allowPrivate);

    // ---- A: the human view ------------------------------------------------
    const pageA = await ctxA.newPage();
    await ctxA.setExtraHTTPHeaders({ "Accept-Language": "en-US,en;q=0.9" });
    const res = await pageA.goto(url.href, { waitUntil: "domcontentloaded", timeout }).catch((e: Error) => {
      throw new ScanError(`Couldn't load the page: ${e.message.split("\n")[0]}`, 502);
    });
    if (!res) throw new ScanError("The page did not return a response.", 502);
    const status = res.status();
    const contentType = res.headers()["content-type"] ?? "";
    if (contentType && !/html|xml/i.test(contentType)) {
      throw new ScanError(`That URL serves ${contentType.split(";")[0]}, not a web page.`, 422);
    }
    let rawHtml = await res.text();
    if (rawHtml.length > 5_000_000) {
      rawHtml = rawHtml.slice(0, 5_000_000);
      warnings.push("The page's HTML is over 5 MB; only the first 5 MB was analysed.");
    }
    const finalUrl = res.url();
    if (status >= 400) warnings.push(`The server answered HTTP ${status}.`);
    const rawTitle = /<title[^>]*>([^<]*)<\/title>/i.exec(rawHtml)?.[1] ?? "";
    if (/just a moment|attention required|verify you are (a )?human|access denied|are you a robot/i.test(rawTitle) || /cf-browser-verification|cf_chl_opt/.test(rawHtml)) {
      warnings.push("The site may have served a bot check instead of the real page. Results describe what was served.");
    }

    await pageA.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
    await autoScroll(pageA);
    await pageA.waitForTimeout(400);

    const human = (await pageA.evaluate(`(${IN_PAGE})(${JSON.stringify({ mode: "human" })})`)) as {
      title: string;
      humanText: string;
      hidden: Array<HumanHiddenChunk & { id: number }>;
      docHeight: number;
    };

    let shot: Buffer | undefined;
    let shotMeta: ScanReport["screenshot"];
    if (opts.screenshot !== false) {
      const h = Math.min(Math.max(human.docHeight, VIEWPORT.height), MAX_SHOT_HEIGHT);
      shot = await pageA
        .screenshot({ type: "jpeg", quality: 72, fullPage: true, clip: { x: 0, y: 0, width: VIEWPORT.width, height: h } })
        .catch(() => undefined);
      if (shot) shotMeta = { file: "screenshot.jpg", width: VIEWPORT.width, height: h, truncated: human.docHeight > MAX_SHOT_HEIGHT };
    }

    // ---- B: the agent view ------------------------------------------------
    const pageB = await ctxB.newPage();
    await pageB.route("**/*", async (route) => {
      const req = route.request();
      if (req.isNavigationRequest() && req.frame() === pageB.mainFrame()) {
        return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: rawHtml });
      }
      const t = req.resourceType();
      if (t === "image" || t === "media" || t === "font") return route.abort();
      if (!allowPrivate) {
        const u = new URL(req.url());
        if (await hostIsPrivate(u.hostname)) return route.abort("blockedbyclient");
      }
      return route.continue();
    });
    await pageB.goto(finalUrl, { waitUntil: "load", timeout: 20_000 }).catch(async () => {
      warnings.push("Some stylesheets were slow to load; hidden-text detection may be incomplete.");
    });
    const agent = (await pageB.evaluate(`(${IN_PAGE})(${JSON.stringify({ mode: "agent" })})`)) as {
      title: string;
      groups: AgentGroup[];
      comments: Array<{ text: string; selector: string }>;
      html: string;
    };

    const report = buildReport({
      id: newReportId(),
      url: url.href,
      finalUrl,
      title: human.title || agent.title || finalUrl,
      status,
      durationMs: Date.now() - started,
      humanText: human.humanText,
      humanHidden: human.hidden,
      agentHtml: agent.html,
      groups: agent.groups,
      comments: agent.comments,
      warnings,
      screenshot: shotMeta,
    });
    report.durationMs = Date.now() - started;
    return { report, screenshot: shot };
  } finally {
    await ctxA.close().catch(() => {});
    await ctxB.close().catch(() => {});
    if (ownBrowser) await browser.close().catch(() => {});
  }
}

export async function launch(): Promise<Browser> {
  try {
    return await chromium.launch({ headless: true });
  } catch (e) {
    const msg = (e as Error).message;
    if (/Executable doesn't exist|playwright install/i.test(msg)) {
      throw new ScanError("Chromium isn't installed for Playwright. Run: npx playwright install chromium", 500);
    }
    throw e;
  }
}

async function autoScroll(page: import("playwright").Page) {
  await page
    .evaluate(
      `(async () => {
        var step = window.innerHeight;
        var max = Math.min(document.documentElement.scrollHeight, 20 * step);
        for (var y = 0; y < max; y += step) {
          window.scrollTo(0, y);
          await new Promise(function (r) { setTimeout(r, 120); });
        }
        window.scrollTo(0, 0);
      })()`,
    )
    .catch(() => {});
}

