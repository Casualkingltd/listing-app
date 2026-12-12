"use client";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="card narrow stack">
      <h1>Something went wrong</h1>
      <p className="muted">
        The full message is in Railway: open Deployments, then Deploy Logs, and look for the lines just before this time.
        {error.digest ? ` Reference: ${error.digest}.` : ""}
      </p>
      {!error.digest && error.message && <p className="hint">Details (send this to support): {error.message.slice(0, 300)}</p>}
      <div className="row">
        <button onClick={() => reset()}>Try again</button>
        <a className="button secondary" href="/">Home</a>
      </div>
    </div>
  );
}
