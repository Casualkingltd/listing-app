// After a new version of ListFlow is deployed, a page that was already open still calls the
// old version's server actions (or loads its old script files). The server no longer knows
// them, so the press fails. The fix is simply to load the page again.

/** True for the errors an open page gets when the app was updated under it. */
export function isStaleAppError(e: unknown): boolean {
  const m = e instanceof Error ? `${e.name} ${e.message}` : String(e ?? "");
  return /Server Action .* was not found on the server|failed-to-find-server-action|ChunkLoadError|Loading chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(m);
}

const GUARD = "stale-reload-at";

/**
 * Reloads the page once. What was typed is kept: forms marked "sent" when they were
 * submitted are unmarked first, so FormMemory restores them after the reload.
 * Returns false (and does nothing) if it already reloaded in the last 30 seconds, so it never loops.
 */
export function reloadForUpdate(): boolean {
  try {
    const last = Number(sessionStorage.getItem(GUARD)) || 0;
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(GUARD, String(Date.now()));
    for (const k of Object.keys(sessionStorage)) if (k.startsWith("sent:")) sessionStorage.removeItem(k);
  } catch {
    /* storage off: still reload */
  }
  window.location.reload();
  return true;
}
