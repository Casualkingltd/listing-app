import { getPO, poCsv } from "@/lib/purchasing";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const po = getPO(Number((await params).id));
  if (!po) return new Response("Not found", { status: 404 });
  return new Response(poCsv(po), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${po.po_number}.csv"` },
  });
}
