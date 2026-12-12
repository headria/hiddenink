import type { Browser } from "playwright";
import { launch, scan, ScanError, type ScanResult } from "../engine/scan";

// One shared Chromium for the server process, relaunched if it dies.
const g = globalThis as unknown as { __hiBrowser?: Promise<Browser>; __hiActive?: number; __hiQueue?: Array<() => void> };
const MAX_PARALLEL = Number(process.env.HIDDENINK_MAX_PARALLEL ?? 2);
const MAX_WAITING = Number(process.env.HIDDENINK_MAX_WAITING ?? 8);

async function browser(): Promise<Browser> {
  if (g.__hiBrowser) {
    const b = await g.__hiBrowser.catch(() => undefined);
    if (b?.isConnected()) return b;
  }
  g.__hiBrowser = launch();
  return g.__hiBrowser;
}

async function slot(): Promise<() => void> {
  g.__hiActive ??= 0;
  g.__hiQueue ??= [];
  if (g.__hiActive >= MAX_PARALLEL) {
    if (g.__hiQueue.length >= MAX_WAITING) throw new ScanError("Hidden Ink is busy right now. Try again in a minute.", 503);
    await new Promise<void>((r) => g.__hiQueue!.push(r));
  }
  g.__hiActive++;
  return () => {
    g.__hiActive!--;
    g.__hiQueue!.shift()?.();
  };
}

export function allowPrivateTargets(): boolean {
  if (process.env.HIDDENINK_ALLOW_PRIVATE) return process.env.HIDDENINK_ALLOW_PRIVATE === "1";
  return process.env.NODE_ENV !== "production";
}

export async function runScan(url: string): Promise<ScanResult> {
  const release = await slot();
  try {
    return await scan(url, { browser: await browser(), allowPrivate: allowPrivateTargets(), screenshot: true });
  } finally {
    release();
  }
}
