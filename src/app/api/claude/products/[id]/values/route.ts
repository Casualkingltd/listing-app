import { pickValue, values } from "@/lib/claudeValues";
import { ImportError } from "@/lib/claudeImport";
import { claudeRoute } from "@/lib/claudeRoute";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** The product's sizes, colours and details as eBay and Amazon take them, as under "Check values for each channel". */
export const GET = (req: Request, { params }: Ctx) => claudeRoute(req, async () => values(Number((await params).id)));
/** { "shop": "eBay: Casualking", "field": "Size", "value": "2XL", "use": "63" } */
export const POST = (req: Request, { params }: Ctx) =>
  claudeRoute(req, async (who) => {
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const s = (k: string) => {
      const v = b?.[k];
      if (typeof v !== "string" || !v.trim()) throw new ImportError(`${k} is needed.`);
      return v.trim();
    };
    return pickValue(Number((await params).id), { shop: s("shop"), field: s("field"), value: s("value"), use: s("use") }, who);
  });
