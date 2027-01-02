import { ImportError, publish } from "@/lib/claudeImport";
import { claudeRoute } from "@/lib/claudeRoute";

export const dynamic = "force-dynamic";

/** { "version": "...", "shops": ["eBay: Casualking"], "accept": ["colour_photos"] } */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  claudeRoute(req, async (who) => {
    const b = (await req.json().catch(() => null)) as { version?: unknown; shops?: unknown; accept?: unknown } | null;
    if (typeof b?.version !== "string" || !b.version) throw new ImportError("version is needed: the one shown when the product was looked at.");
    if (!Array.isArray(b.shops) || !b.shops.length) throw new ImportError("shops is needed: the names of the shops to publish to, as shown under to_publish.");
    return publish(Number((await params).id), b.version, b.shops.map(String), Array.isArray(b.accept) ? b.accept.map(String) : [], who);
  }, 202);
