import { fileTrackingCsv, getOrderFile } from "@/lib/orderFiles";
import { requireUser } from "@/lib/users";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const id = Number((await params).id);
  const f = getOrderFile(id);
  if (!f?.tracked) return new Response("No order in this file has a tracking number yet.", { status: 404 });
  return new Response(fileTrackingCsv(id), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="tracking-orders-file-${id}.csv"`, "cache-control": "no-store" },
  });
}
