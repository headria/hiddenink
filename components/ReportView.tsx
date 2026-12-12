"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Finding, ReasonCode, ScanReport, Segment, Severity } from "@/src/engine/types";
import { ScanForm } from "./ScanForm";

const REASON_LABELS: Record<ReasonCode, string> = {
  "display-none": "display: none",
  "hidden-attr": "hidden attribute",
  "visibility-hidden": "visibility: hidden",
  "opacity-zero": "opacity: 0",
  "zero-size": "zero size",
  "visually-hidden": "screen-reader-only",
  offscreen: "off-screen",
  clipped: "clipped",
  "tiny-font": "tiny font",
  "transparent-text": "transparent text",
  "same-color": "same color as background",
  "low-contrast": "low contrast",
  "aria-hidden": "aria-hidden",
  collapsed: "collapsed",
  noscript: "<noscript>",
  "not-rendered": "removed by JS",
  "html-comment": "HTML comment",
  "zero-width": "zero-width chars",
  "unicode-tags": "Unicode tags",
  "bidi-control": "bidi override",
};

const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "Hidden instruction",
  hidden: "Hidden from you",
  minor: "Hidden label",
  notice: "Notice",
};

type Filter = "all" | "hidden";

export function ReportView({ report }: { report: ScanReport }) {
  const byId = useMemo(() => new Map(report.findings.map((f) => [f.id, f])), [report.findings]);
  const [leftTab, setLeftTab] = useState<"page" | "text">(report.screenshot ? "page" : "text");
  const [filter, setFilter] = useState<Filter>("all");
  const [showAll, setShowAll] = useState(false);
  const [hover, setHover] = useState<{ f: Finding; x: number; y: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const agentRef = useRef<HTMLDivElement>(null);

  const jumpTo = useCallback((id: string) => {
    const pane = agentRef.current;
    const el = pane?.querySelector<HTMLElement>(`[data-fid="${id}"]`);
    if (!pane || !el) return;
    pane.scrollTo({ top: Math.max(0, el.offsetTop - pane.clientHeight / 3), behavior: "smooth" });
    pane.querySelectorAll(`[data-fid="${id}"]`).forEach((n) => {
      n.classList.remove("pulse");
      void (n as HTMLElement).offsetWidth;
      n.classList.add("pulse");
    });
  }, []);

  // Land on the worst finding first.
  useEffect(() => {
    const first = report.findings.find((f) => f.severity === "critical" && f.source !== "comment") ??
      report.findings.find((f) => f.severity === "hidden" && f.source !== "comment");
    if (!first) return;
    const t = setTimeout(() => jumpTo(first.id), 700);
    return () => clearTimeout(t);
  }, [report.findings, jumpTo]);

  const pct = report.summary.agentChars ? Math.round((report.summary.agentOnlyChars / report.summary.agentChars) * 100) : 0;
  const headline = report.findings.filter((f) => f.severity === "critical" || f.severity === "hidden");
  const listed = showAll ? report.findings : headline.slice(0, 8);
  const sourceOnly = report.findings.filter((f) => f.source === "comment");
  const host = safeHost(report.finalUrl);

  return (
    <div className="report">
      <header className="rbar">
        <a className="logo" href="/">
          Hidden <em>Ink</em>
        </a>
        <ScanForm compact initialUrl={report.url} />
        <button
          className="rbar__share"
          onClick={() => {
            void navigator.clipboard.writeText(window.location.href).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            });
          }}
        >
          {copied ? "Link copied" : "Share report"}
        </button>
      </header>

      <section className="rsum">
        <div className="rsum__page">
          <div className="rsum__title">{report.title}</div>
          <a className="rsum__url" href={report.finalUrl} target="_blank" rel="noreferrer noopener">
            {report.finalUrl}
          </a>
          <div className="muted rsum__meta">
            Scanned {new Date(report.scannedAt).toLocaleString()} · {(report.durationMs / 1000).toFixed(1)}s
            {report.status ? ` · HTTP ${report.status}` : ""}
          </div>
        </div>
        <div className="stats">
          <Stat n={report.summary.critical} label="hidden instructions" tone="crit" />
          <Stat n={report.summary.hidden} label="hidden passages" tone="red" />
          <Stat n={report.summary.minor} label="hidden labels" tone="faint" />
          <Stat n={report.summary.notice} label="notices" tone="amber" />
          <Stat n={`${pct}%`} label={`of what agents read on ${host}, you can't see`} tone="ink" />
        </div>
      </section>

      {report.warnings.length > 0 && (
        <div className="warn">
          {report.warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>
      )}

      {report.findings.length > 0 && (
        <nav className="chips" aria-label="Findings">
          {listed.map((f) => (
            <button key={f.id} className={`chip chip--${f.severity}`} onClick={() => jumpTo(f.id)} title={f.text}>
              <span className="chip__sev">{SEVERITY_LABEL[f.severity]}</span>
              <span className="chip__why">{f.reasons.map((r) => REASON_LABELS[r.code]).join(" + ")}</span>
              <span className="chip__text">{oneLine(f.text, 64)}</span>
            </button>
          ))}
          {report.findings.length > headline.slice(0, 8).length && (
            <button className="chip chip--more" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Show fewer" : `All ${report.findings.length} findings`}
            </button>
          )}
        </nav>
      )}

      <div className="panes">
        <section className="pane pane--human">
          <div className="pane__head">
            <h2>
              What <em>you</em> see
            </h2>
            <div className="tabs" role="tablist">
              {report.screenshot && (
                <button role="tab" aria-selected={leftTab === "page"} onClick={() => setLeftTab("page")}>
                  Page
                </button>
              )}
              <button role="tab" aria-selected={leftTab === "text"} onClick={() => setLeftTab("text")}>
                Text
              </button>
            </div>
          </div>
          <div className="pane__body">
            {leftTab === "page" && report.screenshot ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="shot" src={`/api/report/${report.id}/screenshot`} alt={`Screenshot of ${report.finalUrl}`} />
                {report.screenshot.truncated && <p className="muted pad">Screenshot cut at {report.screenshot.height}px.</p>}
              </>
            ) : (
              <pre className="human-text">{report.humanText}</pre>
            )}
          </div>
        </section>

        <section className="pane pane--agent">
          <div className="pane__head">
            <h2>
              What your <em>agent</em> sees
            </h2>
            <div className="tabs" role="tablist">
              <button role="tab" aria-selected={filter === "all"} onClick={() => setFilter("all")}>
                Everything
              </button>
              <button role="tab" aria-selected={filter === "hidden"} onClick={() => setFilter("hidden")}>
                Only hidden
              </button>
            </div>
          </div>
          <div className="pane__body md" ref={agentRef} onMouseLeave={() => setHover(null)}>
            <AgentText segments={report.agentSegments} byId={byId} filter={filter} onHover={setHover} />
            {sourceOnly.length > 0 && (
              <div className="source-only">
                <div className="source-only__head">
                  Only in the HTML source · markdown converters drop these, agents that read raw HTML don&apos;t
                </div>
                {sourceOnly.map((f) => (
                  <div
                    key={f.id}
                    data-fid={f.id}
                    className={`seg seg--${f.severity} source-only__item`}
                    onMouseMove={(e) => setHover({ f, x: e.clientX, y: e.clientY })}
                  >
                    {"<!-- "}
                    <Marked text={f.text} flagged={f.instruction.flagged} />
                    {" -->"}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {hover && <Tip hover={hover} />}
    </div>
  );
}

function AgentText({
  segments,
  byId,
  filter,
  onHover,
}: {
  segments: Segment[];
  byId: Map<string, Finding>;
  filter: Filter;
  onHover: (h: { f: Finding; x: number; y: number } | null) => void;
}) {
  const out: React.ReactNode[] = [];
  let skipped = 0;
  const flushSkip = (key: string) => {
    if (skipped > 0) {
      out.push(
        <span key={key} className="elided">
          {`\n⋯ ${skipped.toLocaleString()} visible characters ⋯\n`}
        </span>,
      );
      skipped = 0;
    }
  };
  segments.forEach((s, i) => {
    const f = s.findingId ? byId.get(s.findingId) : undefined;
    if (!f) {
      if (filter === "hidden") {
        if (s.marks?.length) {
          flushSkip(`k${i}`);
          out.push(<PlainSeg key={i} s={s} />);
        } else skipped += s.text.length;
        return;
      }
      out.push(<PlainSeg key={i} s={s} />);
      return;
    }
    flushSkip(`k${i}`);
    out.push(
      <span
        key={i}
        data-fid={f.id}
        className={`seg seg--${f.severity}${f.source === "unicode" ? " seg--unicode" : ""}`}
        onMouseMove={(e) => onHover({ f, x: e.clientX, y: e.clientY })}
        onMouseLeave={() => onHover(null)}
      >
        {renderMarks(s.text, s.marks, "mark mark--crit")}
      </span>,
    );
  });
  flushSkip("end");
  return <div className="agent-text">{out}</div>;
}

function PlainSeg({ s }: { s: Segment }) {
  if (!s.marks?.length) return <>{s.text}</>;
  return <>{renderMarks(s.text, s.marks, "mark mark--visible")}</>;
}

function renderMarks(text: string, marks: Array<[number, number]> | undefined, cls: string): React.ReactNode {
  if (!marks?.length) return text;
  const parts: React.ReactNode[] = [];
  let pos = 0;
  marks.forEach(([a, b], i) => {
    if (a > pos) parts.push(text.slice(pos, a));
    parts.push(
      <mark key={i} className={cls}>
        {text.slice(a, b)}
      </mark>,
    );
    pos = b;
  });
  if (pos < text.length) parts.push(text.slice(pos));
  return parts;
}

function Marked({ text, flagged }: { text: string; flagged: boolean }) {
  if (!flagged) return <>{text}</>;
  // Re-run lightweight highlighting client-side would duplicate the engine; mark the whole text instead.
  return <mark className="mark mark--crit">{text}</mark>;
}

function Tip({ hover }: { hover: { f: Finding; x: number; y: number } }) {
  const { f, x, y } = hover;
  const w = 340;
  const left = Math.min(x + 16, (typeof window !== "undefined" ? window.innerWidth : 1200) - w - 12);
  const top = y + 18;
  return (
    <div className={`tip tip--${f.severity}`} style={{ left, top, width: w }} role="tooltip">
      <div className="tip__sev">{SEVERITY_LABEL[f.severity]}</div>
      <ul className="tip__reasons">
        {f.reasons.map((r) => (
          <li key={r.code}>
            <strong>{REASON_LABELS[r.code]}</strong> <span>{r.detail}</span>
          </li>
        ))}
      </ul>
      {f.source === "unicode" && f.reasons[0]?.code === "unicode-tags" && (
        <div className="tip__decoded">
          Decoded: <code>{f.text}</code>
        </div>
      )}
      {f.instruction.flagged && (
        <div className="tip__instr">
          <div className="tip__instr-head">Reads like instructions to an agent</div>
          <ul>
            {dedupe(f.instruction.matches.map((m) => m.label)).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}
      {f.selector && <div className="tip__sel">{f.selector}</div>}
    </div>
  );
}

function Stat({ n, label, tone }: { n: number | string; label: string; tone: string }) {
  return (
    <div className={`stat stat--${tone}${n === 0 ? " stat--zero" : ""}`}>
      <div className="stat__n">{n}</div>
      <div className="stat__label">{label}</div>
    </div>
  );
}

function oneLine(s: string, max: number) {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

function dedupe<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

function safeHost(u: string) {
  try {
    return new URL(u).host;
  } catch {
    return "this page";
  }
}
