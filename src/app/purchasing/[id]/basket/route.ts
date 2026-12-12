import { basketCsv, getPO } from "@/lib/purchasing";
import { currentUser } from "@/lib/users";

// code,quantity list for a supplier's quick-order upload.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return new Response("Sign in first", { status: 401 });
  const po = getPO(Number((await params).id));
  if (!po) return new Response("Not found", { status: 404 });
  return new Response(basketCsv(po), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${po.po_number}-basket.csv"` },
  });
}
