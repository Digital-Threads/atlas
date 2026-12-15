import { Demo, Icon, QuickStart, type Example } from "./explorer";

const repository = "https://github.com/Digital-Threads/atlas";

export function Site({examples}:{examples:Example[]}) {
  return (
    <>
      <header className="nav wrap" id="top">
        <a className="wordmark" href="#top"><span aria-hidden="true" />Atlas</a>
        <nav aria-label="Main">
          <a href="#demo">Demo</a>
          <a href="#local">Run locally</a>
          <a className="repo" href={repository} aria-label="Atlas on GitHub"><Icon name="github" /><span>GitHub</span></a>
        </nav>
      </header>
      <main>
        <div className="hero wrap">
          <h1>Follow a request <span>through NestJS.</span></h1>
          <p>Trace a route to the code, services and tables it touches.<br /> Explore your backend locally, without running it.</p>
          <div className="actions">
            <a className="button primary" href="#demo">Explore demo <Icon name="down" /></a>
            <a className="button" href="#local"><Icon name="terminal" />Run locally</a>
          </div>
        </div>
        <Demo examples={examples} />
        <section className="local wrap" aria-labelledby="local">
          <div>
            <h2 id="local" tabIndex={-1}>Run locally</h2>
            <p>Start in the root of this Atlas checkout with Node.js 22.13 or newer. The sample uses the same route and source as the demo.</p>
            <p>Open <a href="http://localhost:4317/flow.html">localhost:4317/flow.html</a>, select <strong>Find route</strong> and search for <code>POST /api/users</code>. Press Ctrl+C in the terminal to stop the server.</p>
            <p className="privacy"><Icon name="lock" />Keep the generated .atlas folder private. It contains paths and source excerpts.</p>
          </div>
          <QuickStart />
        </section>
      </main>
      <footer className="wrap"><a className="wordmark" href="#top"><span aria-hidden="true" />Atlas</a>
        <a href={repository + "#readme"}>Documentation <Icon name="out" /></a>
        <a href="./demo/THIRD-PARTY.txt">Viewer licenses</a>
      </footer>
    </>
  );
}
