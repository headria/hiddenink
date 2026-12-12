import { NextResponse } from "next/server";
import { loadReport } from "@/src/server/store";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const report = await loadReport((await params).id);
  if (!report) return NextResponse.json({ error: "No such report." }, { status: 404 });
  return NextResponse.json(report);
}
