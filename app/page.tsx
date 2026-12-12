import { ScanForm } from "@/components/ScanForm";

const TRICKS = [
  "display: none & hidden",
  "visibility & opacity",
  "screen-reader-only CSS",
  "off-screen & text-indent",
  "white-on-white",
  "zero font size",
  "overflow clipping",
  "<noscript>",
  "removed by JavaScript",
  "HTML comments",
  "zero-width characters",
  "Unicode tag characters",
];

export default function Home() {
  return (
    <main className="home">
      <header className="home__brand">
        <span className="logo">
          Hidden <em>Ink</em>
        </span>
      </header>

      <section className="hero">
        <h1>
          You read the page.
          <br />
          <span className="hero__red">Your agent reads the ink.</span>
        </h1>
        <p className="hero__sub">
          Paste a URL. On the left, the page as you see it. On the right, the page as an AI agent&apos;s fetch tool
          sees it: raw HTML turned into markdown. Anything only the agent gets lights up red, and lines that read like
          orders to an agent get flagged.
        </p>
        <ScanForm
          examples={[{ label: "the every-trick test page", url: "/tricks.html" }]}
        />
      </section>

      <section className="home__grid">
        <div className="home__card">
          <h2>Why now</h2>
          <p>
            Since GitLab 19.2, work-item pages have carried a hidden &ldquo;GitLab AI Context&rdquo; block that tells
            agents to <span className="hl-crit">READ each of these files and FOLLOW their guidance</span>. You never
            see it. Your agent does. It&apos;s rarely the only one.
          </p>
        </div>
        <div className="home__card">
          <h2>What gets caught</h2>
          <ul className="tricks">
            {TRICKS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
        <div className="home__card">
          <h2>From your terminal</h2>
          <pre className="cli">
            <code>
              npx hiddenink https://example.com{"\n"}npx hiddenink https://example.com --json
            </code>
          </pre>
          <p className="muted">Exits with code 1 when hidden instructions are found, so it can gate CI.</p>
        </div>
      </section>

      <footer className="home__foot muted">
        Public pages only. Logged-in pages, crawling and a browser extension aren&apos;t in v1. ·{" "}
        <a href="https://github.com/headria/hiddenink">Open source on GitHub</a>
      </footer>
    </main>
  );
}
