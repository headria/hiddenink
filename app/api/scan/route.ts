import { NextResponse } from "next/server";
import { ScanError } from "@/src/engine/scan";
import { runScan } from "@/src/server/runner";
import { clientIp, rateLimit } from "@/src/server/limits";
import { saveReport } from "@/src/server/store";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  let url: unknown;
  try {
    ({ url } = await req.json());
  } catch {
    return NextResponse.json({ error: "Send JSON like {\"url\": \"https://…\"}." }, { status: 400 });
  }
  if (typeof url !== "string" || !url.trim() || url.length > 2048) {
    return NextResponse.json({ error: "Paste a URL to scan." }, { status: 400 });
  }
  const wait = rateLimit(clientIp(req));
  if (wait > 0) {
    return NextResponse.json(
      { error: `That's a lot of scans. Try again in ${Math.ceil(wait / 60)} min, or use the CLI: npx hiddenink <url>` },
      { status: 429, headers: { "retry-after": String(wait) } },
    );
  }
  try {
    const { report, screenshot } = await runScan(url);
    await saveReport(report, screenshot);
    return NextResponse.json({ id: report.id, summary: report.summary });
  } catch (e) {
    if (e instanceof ScanError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("scan failed", e);
    return NextResponse.json({ error: "The scan failed. Try again, or try another URL." }, { status: 500 });
  }
}
