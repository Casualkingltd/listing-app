import { ImportError, importRow } from "@/lib/claudeImport";
import { claudeRoute } from "@/lib/claudeRoute";
import { findKeywords, getKeywords, readGiven, saveKeywords } from "@/lib/keywords";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

async function productOf({ params }: Ctx) {
  const row = importRow(Number((await params).id));
  if (!row.product_id) throw new ImportError("This product is not ready.", 409);
  return row.product_id;
}

/** The product's competitor keywords, as the AI is given them. */
export const GET = (req: Request, ctx: Ctx) => claudeRoute(req, async () => ({ keywords: getKeywords(await productOf(ctx)) }));

/**
 * { "source": "semrush", "words": [{ "word": "hi vis vest", "volume": 27100 }], "rivals": [{ "title": "...", "url": "https://..." }] } keeps researched keywords.
 * { "find": true, "query": "hi vis vest" } searches eBay and Amazon again. Neither changes a listing.
 */
export const POST = (req: Request, ctx: Ctx) =>
  claudeRoute(req, async () => {
    const id = await productOf(ctx);
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || typeof b !== "object") throw new ImportError("Send JSON.");
    if (b.source === undefined && b.find !== true) throw new ImportError('Send source and words, or "find": true.');
    if (b.source !== undefined) {
      const g = readGiven(b);
      if ("error" in g) throw new ImportError(g.error);
      saveKeywords(id, [g.source], g.words, g.rivals);
    }
    if (b.find === true) await findKeywords(id, typeof b.query === "string" ? b.query : null);
    return { keywords: getKeywords(id) };
  });
