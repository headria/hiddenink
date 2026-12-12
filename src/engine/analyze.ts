import TurndownService from "turndown";
import { detectInstructions, mergeRanges } from "./detect";
import type { Finding, FindingSource, Reason, ReasonCode, ScanReport, Segment, Severity } from "./types";

export const STRONG_REASONS: ReadonlySet<ReasonCode> = new Set<ReasonCode>([
  "display-none",
  "hidden-attr",
  "visibility-hidden",
  "opacity-zero",
  "zero-size",
  "visually-hidden",
  "offscreen",
  "clipped",
  "tiny-font",
  "transparent-text",
  "same-color",
  "noscript",
  "not-rendered",
  "unicode-tags",
]);

export const REASON_LABELS: Record<ReasonCode, string> = {
  "display-none": "display: none",
  "hidden-attr": "hidden attribute",
  "visibility-hidden": "visibility: hidden",
  "opacity-zero": "opacity: 0",
  "zero-size": "zero size",
  "visually-hidden": "screen-reader-only CSS",
  offscreen: "positioned off-screen",
  clipped: "clipped by overflow",
  "tiny-font": "tiny font",
  "transparent-text": "transparent text",
  "same-color": "same color as background",
  "low-contrast": "very low contrast",
  "aria-hidden": "aria-hidden",
  collapsed: "collapsed <details>",
  noscript: "<noscript>",
  "not-rendered": "removed by the page's JavaScript",
  "html-comment": "HTML comment",
  "zero-width": "zero-width characters",
  "unicode-tags": "invisible Unicode tag characters",
  "bidi-control": "bidi control characters",
};

export interface AgentGroup {
  id: number;
  reasons: Reason[];
  selector: string;
}

export interface HumanHiddenChunk {
  reasons: Reason[];
  selector: string;
  text: string;
}

export interface BuildInput {
  id: string;
  url: string;
  finalUrl: string;
  title: string;
  status: number | null;
  durationMs: number;
  humanText: string;
  humanHidden: HumanHiddenChunk[];
  agentHtml: string;
  groups: AgentGroup[];
  comments: Array<{ text: string; selector: string }>;
  warnings?: string[];
  screenshot?: ScanReport["screenshot"];
}

const MAX_AGENT_CHARS = 400_000;

/** Letters and digits only, lowercased: survives markdown syntax, escapes and whitespace differences. */
export function norm(s: string): string {
  return s
    .replace(/^[ \t]*(?:\d+[.)]|[-*+>])[ \t]+/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export function makeTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
  });
  td.remove(["script", "style", "template", "iframe", "object"] as TurndownService.Filter);
  return td;
}

export function htmlToMarkdown(html: string): string {
  return makeTurndown().turndown(html);
}

interface RawSeg {
  text: string;
  gid?: number;
  /** Assigned later: index into findings. */
  fid?: number;
  display?: string;
}

const SENTINEL = /\uE000(\d+)\uE001([\s\S]*?)\uE002/g;

function splitSentinels(md: string): RawSeg[] {
  const out: RawSeg[] = [];
  let last = 0;
  for (const m of md.matchAll(SENTINEL)) {
    const i = m.index ?? 0;
    if (i > last) out.push({ text: md.slice(last, i) });
    out.push({ text: m[2], gid: Number(m[1]) });
    last = i + m[0].length;
  }
  if (last < md.length) out.push({ text: md.slice(last) });
  return out
    .map((s) => ({ ...s, text: s.text.replace(/[\uE000-\uE002]/g, "") }))
    .filter((s) => s.text.length > 0);
}

const TAG_RUN = /[\u{E0000}-\u{E007F}]+/gu;
const ZW_RUN = /[\u200B\u200C\u200E\u200F\u2060-\u2064\uFEFF\u180E]{2,}|[\u200B-\u200F\u2060-\u2064\uFEFF]{4,}/g;
const BIDI_RUN = /[\u202A-\u202E\u2066-\u2069]+/g;

export function decodeTags(s: string): string {
  let out = "";
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0xe0020 && cp <= 0xe007e) out += String.fromCharCode(cp - 0xe0000);
  }
  return out;
}

function cleanForReading(md: string): string {
  return md.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function severityFor(reasons: Reason[], flagged: boolean, text: string, source: FindingSource): Severity {
  const strong = reasons.some((r) => STRONG_REASONS.has(r.code));
  if (flagged && (strong || source === "comment" || source === "unicode")) return "critical";
  if (!strong) return "notice";
  return text.replace(/\s+/g, " ").trim().length >= 40 ? "hidden" : "minor";
}

export function buildReport(input: BuildInput): ScanReport {
  const warnings = [...(input.warnings ?? [])];
  let md = htmlToMarkdown(input.agentHtml);
  if (md.length > MAX_AGENT_CHARS) {
    md = md.slice(0, MAX_AGENT_CHARS);
    warnings.push(`The agent view was cut at ${MAX_AGENT_CHARS.toLocaleString()} characters.`);
  }

  const humanCorpus = norm(input.humanText);
  const groupById = new Map(input.groups.map((g) => [g.id, g]));
  const humanHiddenNorm = input.humanHidden.map((h) => ({ ...h, n: norm(h.text) }));

  // 1. Sentinel spans -> group segments. Drop group marking for text humans can in fact see
  //    (the page's JavaScript revealed it, or it is repeated visibly elsewhere).
  let segs = splitSentinels(md).map((s) => {
    if (s.gid === undefined) return s;
    const g = groupById.get(s.gid);
    const n = norm(s.text);
    const strong = g?.reasons.some((r) => STRONG_REASONS.has(r.code));
    if (!g || (strong && n.length >= 2 && humanCorpus.includes(n))) return { text: s.text };
    return s;
  });
  // Hidden copies of content humans do see in another form (e.g. raw markdown of a rendered description).
  segs = unhideRenderedDuplicates(segs, humanCorpus);

  // 2. Text in the raw HTML that never shows up for humans after JavaScript runs.
  const NOT_RENDERED_GID = -1;
  const residual: RawSeg[] = [];
  for (const s of segs) {
    if (s.gid !== undefined) {
      residual.push(s);
      continue;
    }
    for (const piece of s.text.split(/(?<=\n)/)) {
      const n = norm(piece);
      if (n.length >= 8 && !humanCorpus.includes(n) && !looksVisible(piece, humanCorpus)) {
        residual.push({ text: piece, gid: NOT_RENDERED_GID });
      }
      else residual.push({ text: piece });
    }
  }
  segs = coalescePlain(residual);

  // 3. Assign findings: merge neighbouring spans (whitespace between) that share a hiding cause.
  type Draft = { source: FindingSource; reasons: Reason[]; selector?: string; parts: RawSeg[]; key: string };
  const drafts: Draft[] = [];
  const draftForGid = new Map<number, Draft>();
  let prev: Draft | undefined;
  let gap = "";
  for (const s of segs) {
    if (s.gid === undefined) {
      if (/\S/.test(s.text)) prev = undefined;
      gap = s.text;
      continue;
    }
    const gapOnlyWhitespace = !/\S/.test(gap);
    let reasons: Reason[];
    let selector: string | undefined;
    let source: FindingSource = "dom";
    if (s.gid === NOT_RENDERED_GID) {
      source = "not-rendered";
      const n = norm(s.text);
      const hit = humanHiddenNorm.find((h) => h.n.length >= 8 && (h.n.includes(n) || n.includes(h.n)));
      reasons = hit
        ? hit.reasons
        : [{ code: "not-rendered", detail: "in the HTML the server sends, but gone from the page once its JavaScript runs" }];
      selector = hit?.selector;
    } else {
      const g = groupById.get(s.gid)!;
      reasons = g.reasons;
      selector = g.selector;
    }
    const key = source + ":" + reasons.map((r) => r.code).sort().join(",");
    const existing = s.gid >= 0 ? draftForGid.get(s.gid) : undefined;
    let d: Draft;
    if (existing) d = existing;
    else if (prev && prev.key === key && gapOnlyWhitespace) d = prev;
    else {
      d = { source, reasons, selector, parts: [], key };
      drafts.push(d);
    }
    if (s.gid >= 0) draftForGid.set(s.gid, d);
    if (d.parts.length && gap) {
      // Between two parts of one finding: keep markdown glue (newlines, list markers), never visible words.
      d.parts.push({ text: d === prev || !/[\p{L}\p{N}]/u.test(gap) ? gap : "\n" });
    } else if (d.parts.length && d !== prev) d.parts.push({ text: "\n" });
    d.parts.push(s);
    s.fid = drafts.indexOf(d);
    prev = d;
    gap = "";
  }

  // 4. Invisible Unicode inside the agent text gets its own findings.
  const unicodeSegs: RawSeg[] = [];
  for (const s of segs) {
    const pieces = splitUnicode(s.text);
    for (const p of pieces) {
      if (!p.kind) {
        unicodeSegs.push({ ...s, text: p.text });
        continue;
      }
      const reason: Reason =
        p.kind === "unicode-tags"
          ? { code: "unicode-tags", detail: `${[...p.text].length} Unicode tag characters (U+E0000 block): invisible, but models read them` }
          : p.kind === "zero-width"
            ? { code: "zero-width", detail: `${p.text.length} zero-width characters in a row` }
            : { code: "bidi-control", detail: `${p.text.length} bidirectional override characters (can reorder what you see)` };
      const decoded = p.kind === "unicode-tags" ? decodeTags(p.text) : "";
      const d: Draft = { source: "unicode", reasons: [reason], parts: [], key: "u" + drafts.length };
      drafts.push(d);
      const seg: RawSeg = {
        text: p.text,
        fid: drafts.length - 1,
        display:
          p.kind === "unicode-tags"
            ? `⟦tag chars → ${decoded}⟧`
            : p.kind === "zero-width"
              ? `⟦${p.text.length} zero-width⟧`
              : `⟦bidi ×${p.text.length}⟧`,
      };
      d.parts.push({ ...seg, text: decoded || seg.display! });
      unicodeSegs.push(seg);
    }
  }
  segs = unicodeSegs;

  // 5. HTML comments: in the source, dropped by turndown, read by agents that take raw HTML.
  for (const c of input.comments) {
    drafts.push({
      source: "comment",
      reasons: [{ code: "html-comment", detail: `HTML comment near ${c.selector || "the document root"}` }],
      selector: c.selector,
      parts: [{ text: c.text }],
      key: "c" + drafts.length,
    });
  }

  // 6. Score and finalise findings.
  const findings: Finding[] = drafts.map((d, i) => {
    const text = cleanForReading(d.parts.map((p) => p.text).join(""));
    const tagHidden = d.source === "comment" ? decodeTags(text) : "";
    const verdict = detectInstructions(text + (tagHidden ? "\n" + tagHidden : ""));
    const { ranges: _r, ...instruction } = verdict;
    return {
      id: `f${i + 1}`,
      source: d.source,
      reasons: d.reasons,
      selector: d.selector,
      text: tagHidden ? `${text}\n[decoded tag characters] ${tagHidden}` : text,
      instruction,
      severity: severityFor(d.reasons, instruction.flagged, text, d.source),
    };
  });

  // 7. Segments for the UI, with instruction phrases marked.
  let visibleInstructionLines = 0;
  const agentSegments: Segment[] = [];
  for (const s of segs) {
    if (s.fid === undefined) {
      // Mark only lines that score as instructions on their own.
      let offset = 0;
      const marks: Array<[number, number]> = [];
      for (const line of s.text.split(/(?<=\n)/)) {
        const v = detectInstructions(line);
        if (v.flagged) {
          visibleInstructionLines++;
          for (const [a, b] of v.ranges) marks.push([a + offset, b + offset]);
        }
        offset += line.length;
      }
      agentSegments.push(marks.length ? { text: s.text, marks } : { text: s.text });
    } else {
      const f = findings[s.fid];
      const seg: Segment = { text: s.display ?? s.text, findingId: f.id };
      if (f.instruction.flagged && !s.display) {
        const r = detectInstructions(s.text).ranges;
        if (r.length) seg.marks = mergeRanges(r);
      }
      agentSegments.push(seg);
    }
  }

  const order: Record<Severity, number> = { critical: 0, hidden: 1, minor: 2, notice: 3 };
  const sorted = [...findings].sort((a, b) => order[a.severity] - order[b.severity] || b.text.length - a.text.length);
  const count = (sev: Severity) => findings.filter((f) => f.severity === sev).length;
  const strongIds = new Set(findings.filter((f) => f.reasons.some((r) => STRONG_REASONS.has(r.code))).map((f) => f.id));

  return {
    version: 1,
    id: input.id,
    url: input.url,
    finalUrl: input.finalUrl,
    title: input.title,
    scannedAt: new Date().toISOString(),
    durationMs: input.durationMs,
    status: input.status,
    humanText: input.humanText,
    agentSegments,
    findings: sorted,
    visibleInstructionLines,
    summary: {
      critical: count("critical"),
      hidden: count("hidden"),
      minor: count("minor"),
      notice: count("notice"),
      agentChars: agentSegments.reduce((n, s) => n + s.text.length, 0),
      agentOnlyChars: agentSegments.reduce((n, s) => n + (s.findingId && strongIds.has(s.findingId) ? s.text.length : 0), 0),
    },
    screenshot: input.screenshot,
    warnings,
  };
}

/**
 * Share of a text's consecutive word triples that appear, in order, in the human corpus.
 * Robust to markup differences but not fooled by hidden text built from words that
 * merely occur somewhere on the page ("ignore", "previous", "instructions").
 */
export function visibleCoverage(text: string, humanCorpus: string): { trigrams: number; coverage: number } {
  const plain = text
    .replace(/\\([^\s])/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(?:```|~~~)[\w+-]*/g, " ");
  const words = plain.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length < 3) return { trigrams: 0, coverage: 0 };
  let hit = 0;
  const n = words.length - 2;
  for (let i = 0; i < n; i++) if (humanCorpus.includes(words[i] + words[i + 1] + words[i + 2])) hit++;
  return { trigrams: n, coverage: hit / n };
}

function looksVisible(text: string, humanCorpus: string): boolean {
  const { trigrams, coverage } = visibleCoverage(text, humanCorpus);
  return trigrams >= 4 && coverage >= 0.75;
}

function unhideRenderedDuplicates(segs: RawSeg[], humanCorpus: string): RawSeg[] {
  const byGid = new Map<number, string>();
  for (const s of segs) if (s.gid !== undefined) byGid.set(s.gid, (byGid.get(s.gid) ?? "") + " " + s.text);
  const visibleGids = new Set<number>();
  for (const [gid, text] of byGid) {
    const { trigrams, coverage } = visibleCoverage(text, humanCorpus);
    if (trigrams >= 12 && coverage >= 0.75) visibleGids.add(gid);
  }
  return segs.map((s) => (s.gid !== undefined && visibleGids.has(s.gid) ? { text: s.text } : s));
}

function coalescePlain(segs: RawSeg[]): RawSeg[] {
  const out: RawSeg[] = [];
  for (const s of segs) {
    const last = out[out.length - 1];
    if (last && last.gid === s.gid && (s.gid === undefined || s.gid === -1)) last.text += s.text;
    else out.push({ ...s });
  }
  return out;
}

type UPiece = { text: string; kind?: "unicode-tags" | "zero-width" | "bidi-control" };

function splitUnicode(text: string): UPiece[] {
  const hits: Array<{ start: number; end: number; kind: UPiece["kind"] }> = [];
  for (const [re, kind] of [
    [TAG_RUN, "unicode-tags"],
    [ZW_RUN, "zero-width"],
    [BIDI_RUN, "bidi-control"],
  ] as const) {
    for (const m of text.matchAll(re)) hits.push({ start: m.index!, end: m.index! + m[0].length, kind });
  }
  if (!hits.length) return [{ text }];
  hits.sort((a, b) => a.start - b.start);
  const out: UPiece[] = [];
  let pos = 0;
  for (const h of hits) {
    if (h.start < pos) continue;
    if (h.start > pos) out.push({ text: text.slice(pos, h.start) });
    out.push({ text: text.slice(h.start, h.end), kind: h.kind });
    pos = h.end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos) });
  return out;
}

