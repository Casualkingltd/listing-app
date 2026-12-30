import { ImportError } from "@/lib/claudeImport";
import { claudeRoute } from "@/lib/claudeRoute";
import { saveTypes, typesOverview } from "@/lib/keywords";

export const dynamic = "force-dynamic";

/** The product types with researched keywords, and the products whose type has none yet. */
export const GET = (req: Request) => claudeRoute(req, async () => typesOverview());

/**
 * { "source": "semrush", "types": [{ "phrase": "hi vis vest", "words": [{ "word": "hi vis vest", "volume": 8100 }], "rivals": [{ "title": null, "url": "https://..." }] }] }
 * Keeps the words for each type, in place of the ones it had. New products of that type use them; no listing changes.
 */
export const POST = (req: Request) =>
  claudeRoute(req, async () => {
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || typeof b !== "object") throw new ImportError("Send JSON.");
    const r = saveTypes(b);
    if ("error" in r) throw new ImportError(r.error);
    return r;
  });
