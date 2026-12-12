import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReportView } from "@/components/ReportView";
import { loadReport } from "@/src/server/store";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const report = await loadReport((await params).id);
  if (!report) return { title: "Report not found · Hidden Ink" };
  const host = new URL(report.finalUrl).host;
  const { critical, hidden } = report.summary;
  const description =
    critical > 0
      ? `${critical} hidden instruction${critical === 1 ? "" : "s"} for AI agents on ${host}, plus ${hidden} hidden passage${hidden === 1 ? "" : "s"}.`
      : `${hidden} passage${hidden === 1 ? "" : "s"} on ${host} that AI agents read but you can't see.`;
  return { title: `${host} · Hidden Ink`, description, openGraph: { title: `What AI agents see on ${host}`, description } };
}

export default async function ReportPage({ params }: Props) {
  const report = await loadReport((await params).id);
  if (!report) notFound();
  return <ReportView report={report} />;
}
