import { clickAndDropCsv } from "@/lib/shipping";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  return new Response(clickAndDropCsv(id), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="shipping-file-${id}.csv"` },
  });
}
