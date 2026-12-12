"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const STAGES = [
  "Loading the page like a person would…",
  "Letting its JavaScript settle…",
  "Fetching it the way an agent does…",
  "Converting the HTML to markdown…",
  "Looking for ink you can't see…",
];

export interface Example {
  label: string;
  /** Absolute URL, or a path on this site. */
  url: string;
}

export function ScanForm({
  initialUrl = "",
  compact = false,
  examples = [],
}: {
  initialUrl?: string;
  compact?: boolean;
  examples?: Example[];
}) {
  const router = useRouter();
  const [url, setUrl] = useState(initialUrl);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => void (timer.current && clearInterval(timer.current)), []);

  async function submit(e?: React.FormEvent, override?: string) {
    e?.preventDefault();
    const target = override ?? url;
    if (!target.trim() || busy) return;
    setBusy(true);
    setError(null);
    setStage(0);
    timer.current = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length - 1)), 1600);
    try {
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: target }),
      });
      const data = await res.json().catch(() => ({ error: "The server sent back something unexpected." }));
      if (!res.ok) throw new Error(data.error ?? `Scan failed (${res.status}).`);
      router.push(`/r/${data.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    } finally {
      if (timer.current) clearInterval(timer.current);
    }
  }

  return (
    <form className={compact ? "scan scan--compact" : "scan"} onSubmit={submit}>
      <div className="scan__row">
        <input
          className="scan__input"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://gitlab.example.com/group/project/-/work_items/42"
          aria-label="URL to scan"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={busy}
        />
        <button className="scan__button" type="submit" disabled={busy || !url.trim()}>
          {busy ? "Scanning…" : "Reveal"}
        </button>
      </div>
      {examples.length > 0 && !compact && (
        <div className="scan__examples">
          <span>Try:</span>
          {examples.map((ex) => (
            <button
              key={ex.url}
              type="button"
              className="scan__example"
              disabled={busy}
              onClick={() => {
                const full = ex.url.startsWith("/") ? window.location.origin + ex.url : ex.url;
                setUrl(full);
                void submit(undefined, full);
              }}
            >
              {ex.label}
            </button>
          ))}
        </div>
      )}
      <p className="scan__status" aria-live="polite">
        {busy ? STAGES[stage] : error ? <span className="scan__error">{error}</span> : null}
      </p>
    </form>
  );
}
