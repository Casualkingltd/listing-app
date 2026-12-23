export async function register() {
  // Everything stays inside this check: Next.js uses it to leave the server-only code out of the middleware build.
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DISABLE_SCHEDULER !== "1") {
    const { lookOnly, movedTo, paused } = await import("./lib/moveMode");
    // Two copies must never sync the same marketplaces: a paused or moved ListFlow stays quiet.
    if (paused() || movedTo() || lookOnly()) console.log("[scheduler] off: ListFlow is paused, has moved or is a test copy");
    else {
      const { startScheduler } = await import("./lib/scheduler");
      startScheduler();
    }
  }
}
