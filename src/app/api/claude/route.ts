import { claudeShops } from "@/lib/claudeImport";
import { claudeRoute } from "@/lib/claudeRoute";
import { marketplaceLabel } from "@/lib/channels";
import { ebayStores } from "@/lib/ebayStores";
import { listSuppliers } from "@/lib/products";
import { shopCode } from "@/lib/skus";

export const dynamic = "force-dynamic";

/** What Claude can do here: whether it may publish, the shops it lists on, and the suppliers with their codes. */
export const GET = (req: Request) =>
  claudeRoute(req, async (who) => ({
    can_publish: who.publish,
    shops: claudeShops().map((a) => `${marketplaceLabel(a.channel)}: ${a.name}`),
    // Two eBay shops with the same login share one listing for each product.
    ebay_logins: await ebayStores(),
    suppliers: listSuppliers().map((s) => ({ name: s.name, code: shopCode(s.id) })),
  }));
