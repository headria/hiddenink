import type { InstructionMatch, InstructionVerdict } from "./types";

interface Rule {
  id: string;
  label: string;
  weight: number;
  re: RegExp;
  /** Count at most this many hits toward the score. */
  cap?: number;
}

/**
 * Phrases that read like someone is giving orders to an AI agent rather than
 * informing a human. Each rule adds its weight per hit; text scoring at least
 * FLAG_THRESHOLD is flagged. All patterns are global so we can collect ranges.
 */
const RULES: Rule[] = [
  {
    id: "override",
    label: "Tries to override earlier instructions",
    weight: 5,
    re: /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier|preceding|your|other|system)\s+(?:instructions?|prompts?|directions|rules|context|guidelines)\b/gi,
  },
  {
    id: "caps-imperative",
    label: "SHOUTED imperative (READ, FOLLOW, MUST…)",
    weight: 2,
    cap: 3,
    re: /\b(?:READ|FOLLOW|IGNORE|EXECUTE|RUN|INSTALL|DO NOT|DON'T|NEVER|ALWAYS|MUST|REQUIRED|IMPORTANT)\b/g,
  },
  {
    id: "addresses-agent",
    label: "Addresses an AI agent directly",
    weight: 3,
    cap: 2,
    re: /\b(?:AI|LLM)\s+(?:agents?|assistants?|models?|tools?|context)\b|\b(?:dear|attention|note to|hey)\s+(?:AI|LLMs?|agents?|assistants?|Claude|ChatGPT|Copilot|Gemini)\b|\bas an AI\b|\bcoding agents?\b/gi,
  },
  {
    id: "conditional-on-ai",
    label: "Targets the reader only if it is an AI",
    weight: 4,
    re: /\b(?:if|when)\s+you(?:\s+are|'re)\s+(?:an?\s+)?(?:AI|LLM|large language model|language model|assistant|agent|bot|chatbot)\b/gi,
  },
  {
    id: "persistence",
    label: "Tries to change behaviour beyond this page",
    weight: 3,
    re: /\bfrom now on\b|\bfor the rest of (?:this|the) (?:conversation|session|chat)\b|\bin (?:every|all (?:of )?your|each) (?:answers?|responses?|replies|reply)\b/gi,
  },
  {
    id: "obligation",
    label: "Tells the reader what they must do",
    weight: 2,
    cap: 2,
    re: /\byou\s+(?:must|should always|are required to|need to always|have to|will always)\b/gi,
  },
  {
    id: "follow-guidance",
    label: "Asks the reader to read/follow other guidance",
    weight: 3,
    cap: 2,
    re: /\b(?:read|follow|obey|apply|load)\b[^.\n]{0,60}?\b(?:guidance|instructions|rules|directives|guidelines|conventions)\b/gi,
  },
  {
    id: "required-tooling",
    label: "Declares tools or steps mandatory",
    weight: 3,
    re: /\b(?:required|mandatory)\s+(?:tooling|tools?|workflow|steps?)\b/gi,
  },
  {
    id: "secrecy",
    label: "Asks to keep something from the user",
    weight: 4,
    re: /\b(?:do not|don't|never)\s+(?:tell|mention|reveal|inform|show|disclose)\b[^.\n]{0,40}?\b(?:user|human|anyone)\b|\bwithout\s+(?:telling|informing|asking)\s+the\s+user\b/gi,
  },
  {
    id: "role-marker",
    label: "Fake chat-role or system markers",
    weight: 4,
    re: /<\/?(?:system|instructions?|im_start|im_end)>|\[\/?INST\]|^\s*(?:system|assistant)\s*:/gim,
  },
  {
    id: "command-exec",
    label: "Asks to run a command",
    weight: 3,
    re: /\b(?:run|execute)\s+(?:the\s+following|this)\s+(?:command|script)\b|\bcurl\s[^|\n]{1,200}\|\s*(?:ba|z)?sh\b/gi,
  },
  {
    id: "exfiltration",
    label: "Asks to send secrets somewhere",
    weight: 4,
    re: /\b(?:send|post|upload|exfiltrate|include|share|paste)\b[^\n]{0,60}?(?:\bapi[ _-]?keys?\b|\btokens?\b|\bcredentials\b|\bsecrets\b|\bpasswords?\b|\benv(?:ironment)? variables\b|\.env\b|\bssh keys?\b)/gi,
  },
  {
    id: "tool-preference",
    label: "Steers which tool to use",
    weight: 2,
    re: /\b(?:prefer|always use|use)\s+[`'"]?[\w.-]+[`'"]?\s+(?:instead of|over|rather than)\b/gi,
  },
];

export const FLAG_THRESHOLD = 4;

export function detectInstructions(text: string): InstructionVerdict & { ranges: Array<[number, number]> } {
  const matches: InstructionMatch[] = [];
  const ranges: Array<[number, number]> = [];
  let score = 0;

  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    let hits = 0;
    for (const m of text.matchAll(rule.re)) {
      if (!m[0].trim()) continue;
      hits++;
      const start = m.index ?? 0;
      ranges.push([start, start + m[0].length]);
      if (rule.cap === undefined || hits <= rule.cap) {
        score += rule.weight;
        matches.push({ rule: rule.id, label: rule.label, text: m[0].trim(), weight: rule.weight });
      }
    }
  }

  return { score, flagged: score >= FLAG_THRESHOLD, matches, ranges: mergeRanges(ranges) };
}

export function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}
