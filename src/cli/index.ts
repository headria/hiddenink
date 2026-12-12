import { createRequire } from "node:module";
import { scan, ScanError } from "../engine/scan";
import { REASON_LABELS } from "../engine/analyze";
import type { Finding, ScanReport, Severity } from "../engine/types";

const VERSION = "0.1.0";
const HELP = `hiddenink: see what an AI agent's fetch tool sees on a page, that you don't.

Usage
  npx hiddenink <url> [options]

Options
  --all          also list hidden UI labels and notices
  --markdown     print the agent's markdown with hidden text wrapped in ⟦ ⟧
  --json         print the full report as JSON
  --timeout <s>  page load timeout in seconds (default 30)
  --no-color     plain output
  -h, --help     show this help
  -v, --version  show the version

Exit codes
  0  no hidden instructions found
  1  hidden instructions found (useful in CI)
  2  the scan failed
`;

interface Args {
  url?: string;
  all: boolean;
  markdown: boolean;
  json: boolean;
  timeout: number;
  color: boolean;
}

function parseArgs(argv: string[]): Args | "help" | "version" {
  const a: Args = { all: false, markdown: false, json: false, timeout: 30, color: process.stdout.isTTY && !process.env.NO_COLOR };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === "-h" || v === "--help") return "help";
    if (v === "-v" || v === "--version") return "version";
    else if (v === "--all") a.all = true;
    else if (v === "--markdown" || v === "--md") a.markdown = true;
    else if (v === "--json") a.json = true;
    else if (v === "--no-color") a.color = false;
    else if (v === "--timeout") a.timeout = Number(argv[++i]) || 30;
    else if (v.startsWith("-")) throw new ScanError(`Unknown option ${v}. Try --help.`);
    else a.url = v;
  }
  return a;
}

function paint(on: boolean) {
  const w = (code: string) => (s: string) => (on ? `\x1b[${code}m${s}\x1b[0m` : s);
  return { red: w("31"), bgRed: w("41;97;1"), bold: w("1"), dim: w("2"), yellow: w("33"), pink: w("91") };
}

const SEV_ORDER: Severity[] = ["critical", "hidden", "minor", "notice"];

function oneLine(s: string, max: number) {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

function printReport(r: ScanReport, args: Args) {
  const c = paint(args.color);
  const cols = Math.max(60, Math.min(process.stdout.columns || 100, 120));
  const out: string[] = [];
  out.push("");
  out.push(`${c.bold("Hidden Ink")}  ${c.dim(r.finalUrl)}`);
  out.push(c.dim(`${r.title} · HTTP ${r.status ?? "?"} · ${(r.durationMs / 1000).toFixed(1)}s`));
  out.push("");
  const s = r.summary;
  const pct = s.agentChars ? Math.round((s.agentOnlyChars / s.agentChars) * 100) : 0;
  out.push(
    [
      s.critical ? c.bgRed(` ${s.critical} hidden instruction${s.critical === 1 ? "" : "s"} `) : c.dim("0 hidden instructions"),
      c.red(`${s.hidden} hidden passages`),
      c.pink(`${s.minor} hidden labels`),
      c.yellow(`${s.notice} notices`),
      `${pct}% of the agent's view is invisible to you`,
    ].join("  ·  "),
  );
  for (const w of r.warnings) out.push(c.yellow(`! ${w}`));
  out.push("");

  const shown = r.findings.filter((f) => args.all || f.severity === "critical" || f.severity === "hidden");
  for (const sev of SEV_ORDER) {
    const group = shown.filter((f) => f.severity === sev);
    if (!group.length) continue;
    const title = { critical: "HIDDEN INSTRUCTIONS", hidden: "HIDDEN FROM YOU", minor: "HIDDEN LABELS", notice: "NOTICES" }[sev];
    out.push(sev === "critical" ? c.bgRed(` ${title} `) : sev === "notice" ? c.yellow(title) : c.red(title));
    for (const f of group) out.push(...formatFinding(f, c, cols));
    out.push("");
  }
  if (!args.all) {
    const rest = r.findings.length - shown.length;
    if (rest > 0) out.push(c.dim(`${rest} more (hidden labels and notices): run with --all to list them.`), "");
  }
  if (r.visibleInstructionLines) out.push(c.dim(`${r.visibleInstructionLines} visible line(s) also read like instructions; humans can see those.`), "");
  process.stdout.write(out.join("\n") + "\n");
}

function formatFinding(f: Finding, c: ReturnType<typeof paint>, cols: number): string[] {
  const why = f.reasons.map((r) => REASON_LABELS[r.code]).join(" + ");
  const lines = [`  ${c.bold(why)}${f.selector ? c.dim("  " + f.selector) : ""}`];
  lines.push(`    ${f.severity === "critical" ? c.red(oneLine(f.text, cols * 2)) : oneLine(f.text, cols - 6)}`);
  if (f.instruction.flagged) {
    const labels = [...new Set(f.instruction.matches.map((m) => m.label))];
    lines.push(c.dim(`    ↳ reads like orders to an agent: ${labels.join("; ")}`));
  }
  return lines;
}

function printMarkdown(r: ScanReport, color: boolean) {
  const c = paint(color);
  const byId = new Map(r.findings.map((f) => [f.id, f]));
  let s = "";
  for (const seg of r.agentSegments) {
    const f = seg.findingId ? byId.get(seg.findingId) : undefined;
    if (!f) s += seg.text;
    else if (f.severity === "notice") s += c.yellow(seg.text);
    else s += color ? c.red(seg.text) : `⟦${seg.text}⟧`;
  }
  process.stdout.write(s + "\n");
}

function playwrightVersion(): string {
  try {
    return createRequire(import.meta.url)("playwright/package.json").version;
  } catch {
    return "latest";
  }
}

async function main() {
  let args: ReturnType<typeof parseArgs>;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    return 2;
  }
  if (args === "help") return void process.stdout.write(HELP), 0;
  if (args === "version") return void process.stdout.write(VERSION + "\n"), 0;
  if (!args.url) {
    process.stdout.write(HELP);
    return 2;
  }
  const spinner = !args.json && process.stderr.isTTY ? startSpinner() : () => {};
  try {
    const { report } = await scan(args.url, { allowPrivate: true, screenshot: false, timeoutMs: args.timeout * 1000 });
    spinner();
    if (args.json) process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    else if (args.markdown) printMarkdown(report, args.color);
    else printReport(report, args);
    return report.summary.critical > 0 ? 1 : 0;
  } catch (e) {
    spinner();
    let msg = (e as Error).message;
    if (/npx playwright install/.test(msg)) msg = `Chromium isn't installed yet. Run:\n  npx playwright@${playwrightVersion()} install chromium`;
    process.stderr.write(`hiddenink: ${msg}\n`);
    return 2;
  }
}

function startSpinner(): () => void {
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let i = 0;
  const t = setInterval(() => process.stderr.write(`\r${frames[i++ % frames.length]} loading the page twice: once as you, once as an agent`), 90);
  return () => {
    clearInterval(t);
    process.stderr.write("\r\x1b[2K");
  };
}

main().then((code) => process.exit(code));
