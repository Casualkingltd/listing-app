"use client";
import { useEffect, useState } from "react";
import { isStaleAppError, reloadForUpdate } from "@/components/staleApp";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const stale = isStaleAppError(error);
  const [reloading, setReloading] = useState(false);
  useEffect(() => {
    if (stale) setReloading(reloadForUpdate());
  }, [stale]);

  if (stale) {
    return (
      <div className="card narrow stack">
        <h1>ListFlow was updated</h1>
        <p className="muted">
          {reloading
            ? "Loading the new version... What you typed is kept, but photos and files need adding again."
            : "A new version is ready. Reload the page and press the button again. What you typed is kept, but photos and files need adding again."}
        </p>
        <div className="row">
          <button onClick={() => { try { sessionStorage.removeItem("stale-reload-at"); } catch {} reloadForUpdate(); }}>Reload</button>
          <a className="button secondary" href="/">Home</a>
        </div>
      </div>
    );
  }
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
