// Simple in-memory rate limit: enough for one container. Resets on restart.
const WINDOW_MS = 10 * 60 * 1000;
const PER_IP = Number(process.env.HIDDENINK_SCANS_PER_10MIN ?? 8);
const hits = new Map<string, number[]>();

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "local").trim();
}

/** Returns seconds to wait, or 0 if this request may go ahead (and records it). */
export function rateLimit(ip: string): number {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= PER_IP) {
    hits.set(ip, recent);
    return Math.ceil((recent[0] + WINDOW_MS - now) / 1000);
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 10_000) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  return 0;
}
