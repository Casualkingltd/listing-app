import { claudeShops } from "@/lib/claudeImport";
import { claudeRoute } from "@/lib/claudeRoute";
import { marketplaceLabel } from "@/lib/channels";
import { listSuppliers } from "@/lib/products";
import { shopCode } from "@/lib/skus";

export const dynamic = "force-dynamic";

/** What Claude can do here: whether it may publish, the shops it lists on, and the suppliers with their codes. */
export const GET = (req: Request) =>
  claudeRoute(req, (who) => ({
    can_publish: who.publish,
    shops: claudeShops().map((a) => `${marketplaceLabel(a.channel)}: ${a.name}`),
    suppliers: listSuppliers().map((s) => ({ name: s.name, code: shopCode(s.id) })),
  }));
