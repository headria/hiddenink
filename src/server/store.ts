import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ScanReport } from "../engine/types";

const DIR = process.env.HIDDENINK_DATA ?? path.join(process.cwd(), ".data", "reports");
const ID = /^[A-Za-z0-9_-]{6,24}$/;
const MAX_REPORTS = Number(process.env.HIDDENINK_MAX_REPORTS ?? 2000);
let saves = 0;

export function validId(id: string): boolean {
  return ID.test(id);
}

export async function saveReport(report: ScanReport, screenshot?: Buffer): Promise<void> {
  await mkdir(DIR, { recursive: true });
  await writeFile(path.join(DIR, `${report.id}.json`), JSON.stringify(report));
  if (screenshot) await writeFile(path.join(DIR, `${report.id}.jpg`), screenshot);
  if (++saves % 50 === 0) await prune().catch(() => {});
}

/** Keep disk use bounded: drop the oldest reports past MAX_REPORTS. */
async function prune() {
  const files = (await readdir(DIR)).filter((f) => f.endsWith(".json"));
  if (files.length <= MAX_REPORTS) return;
  const withTimes = await Promise.all(files.map(async (f) => ({ f, t: (await stat(path.join(DIR, f))).mtimeMs })));
  withTimes.sort((a, b) => a.t - b.t);
  for (const { f } of withTimes.slice(0, files.length - MAX_REPORTS)) {
    const id = f.slice(0, -5);
    await rm(path.join(DIR, `${id}.json`), { force: true });
    await rm(path.join(DIR, `${id}.jpg`), { force: true });
  }
}

export async function loadReport(id: string): Promise<ScanReport | null> {
  if (!validId(id)) return null;
  try {
    return JSON.parse(await readFile(path.join(DIR, `${id}.json`), "utf8")) as ScanReport;
  } catch {
    return null;
  }
}

export async function loadScreenshot(id: string): Promise<Buffer | null> {
  if (!validId(id)) return null;
  try {
    return await readFile(path.join(DIR, `${id}.jpg`));
  } catch {
    return null;
  }
}
