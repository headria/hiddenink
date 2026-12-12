/** Why a piece of text does not reach a human reader. */
export type ReasonCode =
  | "display-none"
  | "hidden-attr"
  | "visibility-hidden"
  | "opacity-zero"
  | "zero-size"
  | "visually-hidden"
  | "offscreen"
  | "clipped"
  | "tiny-font"
  | "transparent-text"
  | "same-color"
  | "low-contrast"
  | "aria-hidden"
  | "collapsed"
  | "noscript"
  | "not-rendered"
  | "html-comment"
  | "zero-width"
  | "unicode-tags"
  | "bidi-control";

export interface Reason {
  code: ReasonCode;
  /** Human-readable explanation, e.g. "display: none on <div class=gl-hidden>". */
  detail: string;
}

/**
 * critical: hidden from humans AND reads like instructions to an agent.
 * hidden:   a human cannot see it, an agent reads it.
 * minor:    hidden, but short (typically UI labels, menus, screen-reader text).
 * notice:   worth a look, not strictly invisible (aria-hidden, comments, zero-width chars).
 */
export type Severity = "critical" | "hidden" | "minor" | "notice";

export interface InstructionMatch {
  rule: string;
  label: string;
  text: string;
  weight: number;
}

export interface InstructionVerdict {
  score: number;
  flagged: boolean;
  matches: InstructionMatch[];
}

export type FindingSource = "dom" | "not-rendered" | "comment" | "unicode";

export interface Finding {
  id: string;
  source: FindingSource;
  severity: Severity;
  reasons: Reason[];
  /** The text the agent receives. For unicode tags this is the decoded message. */
  text: string;
  /** CSS-ish path to the hiding element, when known. */
  selector?: string;
  instruction: InstructionVerdict;
}

export type SegmentKind = "plain" | "finding";

export interface Segment {
  text: string;
  /** Present when this segment belongs to a finding. */
  findingId?: string;
  /** Instruction-like phrases inside this segment, as [start, end) offsets into `text`. */
  marks?: Array<[number, number]>;
}

export interface ScanReport {
  version: 1;
  id: string;
  url: string;
  finalUrl: string;
  title: string;
  scannedAt: string;
  durationMs: number;
  status: number | null;
  /** Text a sighted human sees once the page has rendered, roughly in reading order. */
  humanText: string;
  /** The agent's view: the raw HTML turned into markdown, split into annotated segments. */
  agentSegments: Segment[];
  findings: Finding[];
  /** Plain-line instruction flags in text that humans can also see. */
  visibleInstructionLines: number;
  summary: {
    critical: number;
    hidden: number;
    minor: number;
    notice: number;
    agentChars: number;
    agentOnlyChars: number;
  };
  screenshot?: { file: string; width: number; height: number; truncated: boolean };
  warnings: string[];
}
