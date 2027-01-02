import { checkClaudeKey, type ClaudeCaller } from "./claudeKey";
import { ImportError } from "./claudeImport";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** Runs one request to Claude's entrance: the key first, then the work, with problems told in plain words. */
export async function claudeRoute(req: Request, work: (who: ClaudeCaller) => unknown, status = 200) {
  const who = checkClaudeKey(req);
  if (!who) return json({ error: "The key is missing or wrong. Make one in ListFlow, Settings → Claude." }, 401);
  try {
    return json(await work(who), status);
  } catch (e) {
    if (e instanceof ImportError) return json({ error: e.message, ...e.more }, e.status);
    console.error("[claude]", e);
    return json({ error: "ListFlow could not do that. Try again, and check the hosting logs if it happens twice." }, 500);
  }
}
